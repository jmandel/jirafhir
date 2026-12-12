// One-off for an existing server: moves wiki pages to the page building blocks (docs/page-blocks.md).
//
//   bun scripts/migrate-page-blocks.ts <hapi-base> [--dry-run] [--no-reindex]
//   e.g. bun scripts/migrate-page-blocks.ts http://localhost:8080/fhir --dry-run
//
// Run scripts/conformance.ts first (the new SearchParameters must exist before pages are written).
// For every page, template and draft (Composition with type wiki-page or wiki-template):
//  - a "## Facts" section becomes "## Properties" (page properties: any "Key: value" lines);
//  - the Connectathon track template declares its properties with types: Type, Work group, Kickoff
//    (date-time, within the event's kickoff-call window from its key dates), Leads (people);
//  - track pages: the kickoff date leaves the Links line ("Kickoff Dec 9, 2026, 3:00 pm CST ([Join](…))")
//    for a Kickoff property ("2026-12-09 3:00 pm CST"); the join link stays in Links as "Join the
//    kickoff call"; the track's leads (its Group's lead members) become a Leads property;
//  - event pages get a "## Tracks" section after Key dates: a live list of the pages made from the
//    track template, with the columns Leads, Kickoff and Sign-ups (a count of the responses whose
//    subject is the track's space); an event page that has the earlier list (Leads and Kickoff
//    only, as written by the first run) gets the Sign-ups column;
//  - then every page and draft is stamped as the proxy stamps a write (src/blocks/stamp.ts):
//    page-property, action-item, issue-link (references) and page-mention extensions.
// Each changed resource is a PUT with If-Match and a Provenance, in one transaction per resource.
// Templates go first, so pages are typed against their new declarations. Then a $reindex of
// Composition indexes the new SearchParameters (parent-page, from-template) on pages that did not
// change. Re-running changes nothing.
import { CS_WIKI, EXT_PAGE, compositionToPage, fhirSections, markdownToSections, sectionsToMarkdown, withNarrative, type Section } from "../src/wiki/model";
import { CAT_EXT_GROUP, spaceKindOf } from "../src/connectathon/model";
import { TRACK_LIST, dayIso, keyDatesOf } from "../src/connectathon/pages";
import { pageStamper } from "../src/blocks/stamp";

const args = process.argv.slice(2);
const HAPI = (args[0] ?? "").replace(/\/$/, "");
const DRY = args.includes("--dry-run");
if (!HAPI || HAPI.startsWith("--")) { console.error("usage: bun scripts/migrate-page-blocks.ts <hapi-base> [--dry-run] [--no-reindex]"); process.exit(2); }
if (/\.exe\.xyz/.test(HAPI)) throw new Error("Give HAPI itself (e.g. http://localhost:8080/fhir), not the public proxy");

async function fhir(method: string, path: string, body?: any, extra: Record<string, string> = {}) {
  const r = await fetch(path.startsWith("http") ? path : `${HAPI}/${path}`, {
    method, headers: { accept: "application/fhir+json", "cache-control": "no-cache", ...(body ? { "content-type": "application/fhir+json" } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 500)}`);
  return t ? JSON.parse(t) : null;
}
const read = (path: string) => fhir("GET", path).catch(() => undefined);
async function all(path: string) {
  const out: any[] = [];
  for (let b = await fhir("GET", path); b;) {
    out.push(...(b.entry || []).map((e: any) => e.resource));
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    b = next ? await fhir("GET", next) : null;
  }
  return out;
}

const groups = new Map((await all("Group?_count=500")).map((g: any) => [g.id, g]));
const accounts = new Map((await all("Practitioner?_count=1000&_elements=id,name")).map((p: any) => [p.id, p.name?.[0]?.text ?? p.id]));
const comps = (await all(`Composition?type=${encodeURIComponent(`${CS_WIKI}|wiki-page`)},${encodeURIComponent(`${CS_WIKI}|wiki-template`)}&_count=500`));
const isTpl = (c: any) => c.type?.coding?.some((x: any) => x.code === "wiki-template");
const isHome = (c: any) => (c.category || []).some((cc: any) => cc.coding?.some((x: any) => x.code === "home"));
const draftOf = (c: any) => c.extension?.find((e: any) => e.url === EXT_PAGE.draftOf)?.valueReference?.reference?.replace(/^Composition\//, "");
const pageOf = (c: any) => (draftOf(c) ? comps.find((x) => x.id === draftOf(c)) : c);

// The kickoff-call window, from an event page's key dates ("2026-12-08 – 2026-12-18: Host your Track Kick Off Call!").
const windowOf = (eventGroupId?: string) => {
  const ev = comps.find((c) => isHome(c) && !draftOf(c) && c.subject?.reference === `Group/${eventGroupId}`);
  const d = ev && keyDatesOf(compositionToPage(ev)).find((k) => /kick ?off call/i.test(k.text) && k.start && k.end);
  return d ? { start: d.start!, end: d.end! } : undefined;
};

/** Edit the page's Markdown; sections are rebuilt from it (so "## Facts" becomes a coded Properties section). */
function migrateMarkdown(c: any): string {
  const page = pageOf(c) ?? c;
  const g = groups.get(page.subject?.reference?.replace(/^Group\//, ""));
  let secs: Section[] = markdownToSections(sectionsToMarkdown(compositionToPage(c).sections).replace(/^##\s+Facts\s*$/gim, "## Properties"));
  const sec = (title: string) => secs.find((s) => (s.title ?? "").toLowerCase() === title.toLowerCase());
  const props = () => { let s = sec("Properties"); if (!s) { s = { title: "Properties", code: "properties", markdown: "" }; const at = secs.findIndex((x) => x.code === "links"); secs.splice(at >= 0 ? at + 1 : secs.length, 0, s); } return s; };
  const hasProp = (key: string) => new RegExp(`^\\s*[-*+]\\s+${key}\\s*:`, "im").test(sec("Properties")?.markdown ?? "");
  const addProp = (line: string) => { const s = props(); s.markdown = [s.markdown.trimEnd(), line].filter(Boolean).join("\n"); };
  if (isTpl(c) && /track/.test(page.id) && spaceKindOf(g) === "event") {
    // The track template: declared keys with types (one line each, the type in the hint).
    const w = windowOf(g.id);
    const decl = ["- Type: <!-- text -->", "- Work group: <!-- text -->", `- Kickoff: <!-- date-time${w ? `; within ${w.start} – ${w.end}` : ""} -->`, "- Leads: <!-- people -->"];
    const s = props();
    const hint = "<!-- Shown in the header and in the event's track list. The comment after each key is its type. -->";
    if (!/date-time/.test(s.markdown)) s.markdown = [hint, ...decl].join("\n");
    const links = sec("Links");
    if (links) links.markdown = links.markdown.replace(/ Kickoff: write the date as Mon D, YYYY so the event page can list it\./, "").replace(/^- Kickoff .*\(\[Join\]\(https:\/\/…\)\)\s*$/m, "- [Join the kickoff call](https://…)");
  } else if (!isTpl(c) && isHome(page) && spaceKindOf(g) === "track") {
    const links = sec("Links");
    const lines = (links?.markdown ?? "").split("\n");
    const k = lines.findIndex((l) => /^\s*[-*+]\s+Kick-?off\b/i.test(l));
    if (k >= 0) {
      const text = lines[k].replace(/^\s*[-*+]\s+/, "");
      const join = /\(\[Join\]\((\S+?)\)\)/.exec(text)?.[1];
      const day = dayIso(text);
      const time = /\b\d{4},\s*(.*?)\s*(?:\(\[Join\]|$)/.exec(text)?.[1]?.trim();
      if (day && !hasProp("Kickoff")) addProp(`- Kickoff: ${day}${time ? ` ${time}` : ""}`);
      lines.splice(k, 1, ...(join ? [`- [Join the kickoff call](${join})`] : []));
      links!.markdown = lines.join("\n");
    }
    const leads = (g.member || []).filter((m: any) => (m.extension || []).some((e: any) => e.url === CAT_EXT_GROUP.memberRole && e.valueCode === "lead"))
      .map((m: any) => accounts.get(m.entity?.reference?.replace(/^Practitioner\//, "")) as string | undefined).filter(Boolean);
    if (leads.length && !hasProp("Leads")) addProp(`- Leads: ${[...new Set(leads)].join(", ")}`);
  } else if (!isTpl(c) && isHome(page) && spaceKindOf(g) === "event" && !secs.some((s) => /```pages/.test(s.markdown))) {
    const at = secs.findIndex((s) => s.code === "key-dates");
    secs.splice(at >= 0 ? at + 1 : secs.length, 0, { title: "Tracks", markdown: TRACK_LIST });
  } else if (!isTpl(c) && isHome(page) && spaceKindOf(g) === "event") {
    // The first track list had no sign-up counts: give it the Sign-ups column (only when untouched).
    for (const s of secs) if (s.markdown.includes(TRACK_LIST_V1)) s.markdown = s.markdown.replace(TRACK_LIST_V1, TRACK_LIST);
  }
  return sectionsToMarkdown(secs);
}

/** The event page's track list as the first migration wrote it (before its Sign-ups count column). */
const TRACK_LIST_V1 = "```pages\nfrom template \"Track page\"\nshow title, Leads, Kickoff\n```";

const stamp = pageStamper(read);
const ordered = [...comps.filter(isTpl), ...comps.filter((c) => !isTpl(c))];
let changed = 0;
// Compared by content, not key order: HAPI returns elements in its own order.
const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canon(v[k])])) : v;
const strip = (c: any) => JSON.stringify(canon({ ...c, meta: undefined, text: undefined }));
for (const c of ordered) {
  const md = migrateMarkdown(c);
  const { meta: _m, ...rest } = c;
  const next0 = withNarrative({ ...rest, section: fhirSections(markdownToSections(md)) });
  const next = await stamp(next0, c);
  if (strip(next) === strip(c)) continue;
  changed++;
  const before = sectionsToMarkdown(compositionToPage(c).sections);
  console.log(`${DRY ? "would change" : "change"} Composition/${c.id} (${c.title})${before !== md ? ": text" : ": stamps only"}`);
  if (DRY) continue;
  await fhir("POST", "", {
    resourceType: "Bundle", type: "transaction", entry: [
      { resource: next, request: { method: "PUT", url: `Composition/${c.id}`, ifMatch: `W/"${c.meta.versionId}"` } },
      { resource: {
        resourceType: "Provenance", target: [{ reference: `Composition/${c.id}` }], recorded: new Date().toISOString(),
        meta: { extension: [{ url: "http://hapifhir.io/fhir/StructureDefinition/auto-version-references-at-path", valueString: "target" }] },
        activity: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-DataOperation", code: "UPDATE", display: "revise" }] },
        reason: [{ text: "scripts/migrate-page-blocks.ts: Facts become Properties; derived page-property, action-item, issue-link and page-mention extensions" }],
        agent: [{ who: { display: "scripts/migrate-page-blocks.ts" } }],
      }, request: { method: "POST", url: "Provenance" } },
    ],
  });
}
console.log(`${comps.length} pages, templates and drafts; ${changed} ${DRY ? "would change" : "changed"}`);
if (DRY || args.includes("--no-reindex")) process.exit(0);

const t = Date.now();
const job = await fhir("POST", "$reindex", { resourceType: "Parameters", parameter: [{ name: "url", valueString: "Composition?" }] }, { prefer: "respond-async" });
const statusUrl = JSON.stringify(job).match(/\$hapi\.fhir\.reindex-status\?_jobId=[\w-]+/)?.[0];
if (!statusUrl) throw new Error(`$reindex did not return a job: ${JSON.stringify(job).slice(0, 500)}`);
for (let i = 0; ; i++) {
  const st = await fhir("GET", statusUrl);
  const status: string = (st?.issue ?? st?.entry?.[0]?.response?.outcome?.issue)?.[0]?.diagnostics ?? "";
  if (/fail|error/i.test(status) && !/progress/i.test(status)) throw new Error(`$reindex failed: ${status}`);
  if (!/progress|not yet started|queued/i.test(status)) break;
  if (i > 180) throw new Error("$reindex did not finish within 30 minutes; check the HAPI logs");
  await Bun.sleep(5000);
}
console.log(`$reindex of Composition done in ${Math.round((Date.now() - t) / 1000)} s`);
