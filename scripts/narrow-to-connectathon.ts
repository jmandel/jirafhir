// One-off for an existing server: narrow Stoke to Connectathon only.
//
//   bun scripts/narrow-to-connectathon.ts <fhir-base> --dry-run [--archive <dir>]
//   bun scripts/narrow-to-connectathon.ts <fhir-base> --archive <dir> [--yes]
//
// Talks to HAPI directly (not through the app's proxy). Anything not on localhost needs --yes.
//
// 1. Deletes the SIG, IGP and SUSHI spaces (Group/proj-sig, proj-igp, proj-sushi) and everything that belongs only
//    to them: their issues, epics and form requests (Task), comments on those (Communication), sprints and the
//    saved filters written for them (Basic), their forms (Questionnaire with useContext -> the Group) and the
//    responses to those forms, pages about them (Composition), Provenance whose target is any of these, and the
//    Practitioners nothing else refers to (the imported HL7 and GitHub authors). Never deleted: u-joshbot,
//    u-lloydbot, u-you, u-importer, an account with github-login jmandel or jmandel-bot, the owner of an agent
//    token, and anyone a kept resource refers to.
// 2. Folds the SMART Imaging Access event into Connectathon 44: Group/smart-imaging-2027-01-track (SIA) becomes a
//    track of Group/cat44; its page is a copy of the cat44 Track page template and says that it runs as a virtual
//    session on Jan 21 2027; Group/smart-imaging-2027-01 (SIAJAN), its home page and its Track page template are
//    deleted. Pages, decisions, forms and sign-ups already hang off the track, so they stay.
// 3. Writes two saved filters on the SMART Imaging issues (SEED_FILTERS) when missing.
//
// Before writing anything it archives every resource it will delete or change, current version and _history, as
// <dir>/<Type>.ndjson (current) and <Type>.history.ndjson (every version), with <dir>/manifest.json (counts).
// Changes go in one transaction (with a Provenance by u-importer for each), deletes in a second one (HAPI checks
// references across the whole transaction, so Provenance and authors go with what they point at). A kept
// resource that would point at a deleted one stops the script before anything is written.
// Re-running it finds nothing to do.

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { CS_KIND, EXT } from "../src/model";
import { CAT_EXT_GROUP } from "../src/connectathon/model";
import { EXT_PAGE, withNarrative } from "../src/wiki/model";

const args = process.argv.slice(2);
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const BASE = (args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--archive") ?? "").replace(/\/$/, "");
const DRY = args.includes("--dry-run");
if (!BASE) { console.error("usage: bun scripts/narrow-to-connectathon.ts <fhir-base> [--dry-run] [--archive <dir>] [--yes]"); process.exit(2); }
if (!DRY && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(BASE) && !args.includes("--yes")) { console.error(`${BASE} is not on localhost; pass --yes to write to it.`); process.exit(2); }
const ARCHIVE = opt("--archive") ? resolve(opt("--archive")!) : undefined;
if (!DRY && !ARCHIVE) { console.error("Writing needs --archive <dir> (where to keep what it deletes or changes)."); process.exit(2); }

// ---------- what goes ----------
const REMOVED_SPACES: Record<string, string> = { "proj-sig": "SIG", "proj-igp": "IGP", "proj-sushi": "SUSHI", "smart-imaging-2027-01": "SIAJAN" };
const REMOVED_KEYS = new Set(Object.values(REMOVED_SPACES));
const EVENT = "cat44", SIA_TRACK = "smart-imaging-2027-01-track", OLD_SIA_TEMPLATE = "template-smart-imaging-2027-01-track", CAT_TEMPLATE = "template-cat44-track";
/** Must match smartImagingSession() in src/connectathon/source.ts, so a re-import changes nothing. */
const SIA_SESSION = "Runs as a virtual session on Jan 21, 2027, 10:00–12:00 and 13:00–14:00 ET (separate from the Jan 12–14 event days).";
const KEEP_PEOPLE = new Set(["u-joshbot", "u-lloydbot", "u-you", "u-importer"]);
const KEEP_LOGINS = new Set(["jmandel", "jmandel-bot"]);
/** Saved filters written for the removed spaces (or for sprints, which only they had). */
const REMOVED_FILTER = /\bproject\s*(?:=|!=|in|not in)\s*\(?[^)]*\b(?:SIG|IGP|SUSHI|SIAJAN)\b|\b(?:open|closed|future)Sprints\(\)|\bsprint\s*(?:=|in)|\bcommenter\s*=\s*lloydbot\b/i;
/** Saved filters on Connectathon data, written when missing (the removed spaces had the only examples). */
const SEED_FILTERS = [
  { id: "filter-sia-open-decisions", name: "Open SMART Imaging decisions", author: "u-joshbot", query: "project = SIA AND type = Decision AND status != Done ORDER BY key" },
  { id: "filter-sia-github", name: "SMART Imaging GitHub issues and proposals", author: "u-lloydbot", query: "project = SIA AND labels in (github, dec-17-proposal) ORDER BY status" },
];
const TYPES = ["Group", "Task", "Communication", "Provenance", "Basic", "Questionnaire", "QuestionnaireResponse", "Composition", "Practitioner", "Device", "Subscription"];
/** Types that hold only conformance or definitions (never deleted, never point at data). */
const CONFORMANCE = new Set(["CodeSystem", "ValueSet", "StructureDefinition", "SearchParameter"]);

// ---------- HTTP ----------
async function req(method: string, path: string, body?: any) {
  const r = await fetch(`${BASE}/${path}`, { method, headers: { accept: "application/fhir+json", "cache-control": "no-cache", ...(body ? { "content-type": "application/fhir+json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  const json = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  return { status: r.status, ok: r.ok, json };
}
async function searchAll(path: string) {
  const out: any[] = [];
  let b = (await req("GET", path)).json;
  for (;;) {
    if (b?.resourceType !== "Bundle") throw new Error(`GET ${path}: ${JSON.stringify(b).slice(0, 500)}`);
    for (const e of b.entry || []) if (e.resource) out.push(e.resource);
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    if (!next) break;
    b = (await req("GET", next.replace(/^.*?\/fhir\/?/, ""))).json;
  }
  return out;
}

// ---------- load ----------
const counts = (await req("GET", "$get-resource-counts")).json;
const unknown = (counts?.parameter || []).map((p: any) => p.name).filter((t: string) => !TYPES.includes(t) && !CONFORMANCE.has(t));
for (const t of unknown) {
  const n = (await req("GET", `${t}?_summary=count`)).json?.total ?? 0;
  if (n) { console.error(`The server holds ${n} ${t} resources, which this script does not know about; stopping.`); process.exit(1); }
}
const all = new Map<string, any>(); // "Type/id" -> current resource
for (const t of TYPES) for (const r of await searchAll(`${t}?_count=500`)) all.set(`${t}/${r.id}`, r);
const key = (r: any) => `${r.resourceType}/${r.id}`;
const refsOf = (r: any): string[] => {
  const out: string[] = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "reference" && typeof x === "string") out.push(x.replace(/\/_history\/.*$/, "")); else walk(x); }
  };
  walk(r);
  return out;
};
const ofType = (t: string) => [...all.values()].filter((r) => r.resourceType === t);
const ext = (r: any, url: string) => (r.extension || []).find((e: any) => e.url === url);
const code = (cc: any) => cc?.coding?.[0]?.code;

// ---------- decide ----------
const del = new Map<string, string>(); // "Type/id" -> why
const drop = (r: any, why: string) => { if (!del.has(key(r))) del.set(key(r), why); };
const removedGroupRefs = new Set(Object.keys(REMOVED_SPACES).map((id) => `Group/${id}`));
for (const id of Object.keys(REMOVED_SPACES)) if (all.has(`Group/${id}`)) drop(all.get(`Group/${id}`), `space ${REMOVED_SPACES[id]}`);
for (const t of ofType("Task")) if (REMOVED_KEYS.has(t.groupIdentifier?.value) || refsOf(t).some((x) => removedGroupRefs.has(x))) drop(t, `issue in ${t.groupIdentifier?.value}`);
for (const q of ofType("Questionnaire")) if ((q.useContext || []).some((u: any) => removedGroupRefs.has(u.valueReference?.reference))) drop(q, "form of a removed space");
for (const c of ofType("Composition")) if (removedGroupRefs.has(c.subject?.reference)) drop(c, "page of a removed space");
for (const b of ofType("Basic")) {
  const kind = code(b.code);
  if (kind === "sprint" && removedGroupRefs.has(b.subject?.reference)) drop(b, "sprint of a removed space");
  if (kind === "filter" && REMOVED_FILTER.test(ext(b, EXT.query)?.valueString ?? "")) drop(b, "saved filter for a removed space, sprints or SIG comments");
}
for (const s of ofType("Subscription")) if (refsOf(s).some((x) => removedGroupRefs.has(x)) || new RegExp(`\\b(${[...REMOVED_KEYS].join("|")})\\b|${Object.keys(REMOVED_SPACES).join("|")}`).test(JSON.stringify([s.criteria, s.extension, s._criteria]))) drop(s, "Subscription to a removed space");
// Follow what hangs off deleted resources until nothing changes: comments, responses, form requests, sub-tasks, Provenance.
const deletedQuestionnaireUrls = () => new Set([...del.keys()].filter((k) => k.startsWith("Questionnaire/")).map((k) => all.get(k).url).filter(Boolean));
for (let changed = true; changed;) {
  changed = false;
  const n = del.size;
  const qUrls = deletedQuestionnaireUrls();
  for (const r of all.values()) {
    if (del.has(key(r)) || !["Communication", "Provenance", "QuestionnaireResponse", "Task"].includes(r.resourceType)) continue;
    const hit = refsOf(r).find((x) => del.has(x));
    if (r.resourceType === "QuestionnaireResponse" && qUrls.has(String(r.questionnaire ?? "").split("|")[0])) drop(r, "response to a removed form");
    else if (hit && r.resourceType === "Provenance") drop(r, `Provenance of ${hit}`);
    else if (hit && r.resourceType === "Communication") drop(r, `comment on ${hit}`);
    else if (hit && r.resourceType === "QuestionnaireResponse") drop(r, `response tied to ${hit}`);
    else if (hit && r.resourceType === "Task" && (code(r.code) === "fill-form" || (r.partOf || []).some((p: any) => del.has(p.reference)))) drop(r, `form request or sub-task of ${hit}`);
    if (del.size !== n) changed = true;
  }
}

// ---------- the SMART Imaging fold ----------
const changes = new Map<string, { r: any; what: string[]; create?: boolean }>();
const change = (k: string, f: (r: any) => string | undefined) => {
  const cur = changes.get(k)?.r ?? all.get(k);
  if (!cur) return;
  const r = structuredClone(cur);
  const what = f(r);
  if (what) changes.set(k, { r, what: [...(changes.get(k)?.what || []), what] });
};
const catTemplate = all.get(`Composition/${CAT_TEMPLATE}`);
for (const g of ofType("Group")) {
  if (del.has(key(g))) continue;
  change(key(g), (r) => {
    const e = ext(r, CAT_EXT_GROUP.partOfEvent);
    if (!e || !removedGroupRefs.has(e.valueReference?.reference)) return;
    e.valueReference = { reference: `Group/${EVENT}` };
    return `part-of-event -> Group/${EVENT}`;
  });
}
change(`Group/${SIA_TRACK}`, (r) => {
  const d = ext(r, EXT.projectDesc);
  if (!d || d.valueMarkdown.startsWith(SIA_SESSION)) return;
  d.valueMarkdown = `${SIA_SESSION} ${d.valueMarkdown}`;
  return "description starts with the Jan 21 session";
});
// The event's description counts its tracks ("… for the 26 tracks."), as the import writes it.
const trackCount = ofType("Group").filter((g) => !del.has(key(g)) && ext(changes.get(key(g))?.r ?? g, CAT_EXT_GROUP.partOfEvent)?.valueReference?.reference === `Group/${EVENT}`).length;
change(`Group/${EVENT}`, (r) => {
  const d = ext(r, EXT.projectDesc);
  const m = d && / for the (\d+) tracks\.$/.exec(d.valueMarkdown);
  if (!m || Number(m[1]) === trackCount) return;
  d.valueMarkdown = d.valueMarkdown.replace(/ for the \d+ tracks\.$/, ` for the ${trackCount} tracks.`);
  return `description counts ${trackCount} tracks`;
});
for (const c of ofType("Composition")) {
  if (del.has(key(c))) continue;
  change(key(c), (r) => {
    const e = ext(r, EXT_PAGE.fromTemplate);
    if (!e || !String(e.valueUri).startsWith(`Composition/${OLD_SIA_TEMPLATE}/`) && e.valueUri !== `Composition/${OLD_SIA_TEMPLATE}`) return;
    if (!catTemplate) throw new Error(`Composition/${CAT_TEMPLATE} is missing`);
    e.valueUri = `Composition/${CAT_TEMPLATE}/_history/${catTemplate.meta.versionId}`;
    return `from-template -> ${e.valueUri}`;
  });
  if (c.subject?.reference === `Group/${SIA_TRACK}` && (c.category || []).some((cc: any) => code(cc) === "home")) {
    change(key(c), (r) => {
      const s = (r.section || []).find((x: any) => code(x.code) === "summary");
      const md = s && ext(s, EXT_PAGE.markdown);
      if (!md || md.valueMarkdown.startsWith(SIA_SESSION)) return;
      md.valueMarkdown = `${SIA_SESSION} ${md.valueMarkdown}`;
      return "summary starts with the Jan 21 session";
    });
  }
}
for (const f of SEED_FILTERS) {
  if (all.has(`Basic/${f.id}`)) continue;
  changes.set(`Basic/${f.id}`, { create: true, what: [`create saved filter “${f.name}”: ${f.query}`], r: {
    resourceType: "Basic", id: f.id, code: { coding: [{ system: CS_KIND, code: "filter" }], text: f.name },
    author: { reference: `Practitioner/${f.author}` }, extension: [{ url: EXT.query, valueString: f.query }],
  } });
}
for (const [k, c] of changes) if (c.r.resourceType === "Composition") changes.set(k, { ...c, r: withNarrative(c.r) });

// ---------- people ----------
const kept = () => [...all.values()].filter((r) => !del.has(key(r))).map((r) => changes.get(key(r))?.r ?? r);
const protectedPeople = new Set(KEEP_PEOPLE);
for (const p of ofType("Practitioner")) if (KEEP_LOGINS.has(String(ext(p, EXT.githubLogin)?.valueString ?? "").toLowerCase())) protectedPeople.add(p.id);
for (const b of ofType("Basic")) if (code(b.code) === "agent-token" && b.author?.reference) protectedPeople.add(b.author.reference.replace(/^Practitioner\//, ""));
for (const d of ofType("Device")) for (const ref of refsOf(d)) if (ref.startsWith("Practitioner/")) protectedPeople.add(ref.slice(13));
const usedByDeleted = new Set([...del.keys()].flatMap((k) => refsOf(all.get(k))).filter((x) => x.startsWith("Practitioner/")));
const usedByKept = new Set(kept().filter((r) => r.resourceType !== "Practitioner").flatMap(refsOf).filter((x) => x.startsWith("Practitioner/")));
for (const p of ofType("Practitioner")) {
  const k = key(p);
  if (protectedPeople.has(p.id) || usedByKept.has(k)) continue;
  if (usedByDeleted.has(k)) drop(p, "only in removed spaces");
  else if (p.id.startsWith("gh-") || p.id === "u-securitywg") drop(p, "imported HL7 or GitHub author no data refers to");
}
// Provenance whose agent is a deleted person goes too (it can only be about deleted data at this point, or it would have kept the person).
for (const r of all.values()) if (r.resourceType === "Provenance" && !del.has(key(r)) && refsOf(r).some((x) => del.has(x))) drop(r, "Provenance by a removed author");

// ---------- safety: nothing kept may point at something deleted ----------
const qUrls = deletedQuestionnaireUrls();
const dangling: string[] = [];
for (const r of kept()) {
  for (const x of refsOf(r)) if (del.has(x)) dangling.push(`${key(r)} -> ${x}`);
  const canon = String(r.questionnaire ?? "").split("|")[0];
  if (qUrls.has(canon)) dangling.push(`${key(r)} -> ${canon}`);
  const tpl = ext(r, EXT_PAGE.fromTemplate)?.valueUri;
  if (tpl && del.has(String(tpl).replace(/\/_history\/.*$/, ""))) dangling.push(`${key(r)} -> ${tpl}`);
}
const lostHistory = [...del.keys()].filter((k) => k.startsWith("Provenance/")).filter((k) => (all.get(k).target || []).some((t: any) => !del.has(String(t.reference).replace(/\/_history\/.*$/, "")) && all.has(String(t.reference).replace(/\/_history\/.*$/, ""))));

// ---------- report ----------
const byType = new Map<string, string[]>();
for (const k of del.keys()) byType.set(k.split("/")[0], [...(byType.get(k.split("/")[0]) || []), k]);
console.log(`${BASE}: ${all.size} resources read (${TYPES.join(", ")})\n`);
console.log(`Delete ${del.size}:`);
for (const t of TYPES) {
  const ks = byType.get(t);
  if (!ks) continue;
  const why = new Map<string, number>();
  for (const k of ks) { const w = del.get(k)!.replace(/ ([A-Z][A-Za-z]+)\/\S+$/, " a deleted $1"); why.set(w, (why.get(w) ?? 0) + 1); }
  console.log(`  ${t.padEnd(22)} ${String(ks.length).padStart(4)}   e.g. ${ks.slice(0, 4).map((k) => k.split("/")[1]).join(", ")}`);
  for (const [w, n] of why) console.log(`  ${"".padEnd(28)}${String(n).padStart(4)} ${w}`);
}
console.log(`\nChange or create ${changes.size}:`);
for (const [k, c] of changes) console.log(`  ${k}: ${c.what.join("; ")}`);
const keptPeople = ofType("Practitioner").filter((p) => !del.has(key(p)));
console.log(`\nKept: ${kept().length} resources, ${keptPeople.length} Practitioners (protected: ${[...protectedPeople].filter((id) => all.has(`Practitioner/${id}`)).join(", ")})`);
const keptOthers = keptPeople.filter((p) => !protectedPeople.has(p.id));
const byWhom = (id: string) => kept().filter((r) => r.resourceType !== "Practitioner" && refsOf(r).includes(`Practitioner/${id}`)).map(key);
console.log(`Kept because kept data names them: ${keptOthers.length} (${[...new Set(keptOthers.map((p) => p.id.replace(/-.*/, "-*")))].join(", ")}); ${keptOthers.filter((p) => !p.id.startsWith("cat-")).map((p) => `${p.id} (${byWhom(p.id).slice(0, 2).join(", ")})`).join(", ") || "all Connectathon leads"}`);
if (lostHistory.length) console.log(`Note: ${lostHistory.length} deleted Provenance also name a kept resource (e.g. ${lostHistory.slice(0, 3).join(", ")})`);
if (dangling.length) { console.error(`\nStopping: ${dangling.length} kept references would point at deleted resources:\n  ${dangling.slice(0, 30).join("\n  ")}`); process.exit(1); }
if (!del.size && !changes.size) { console.log("\nNothing to do."); process.exit(0); }

// ---------- archive ----------
if (ARCHIVE) {
  if (existsSync(ARCHIVE) && readdirSync(ARCHIVE).length) { console.error(`${ARCHIVE} is not empty; give a new archive directory.`); process.exit(2); }
  mkdirSync(ARCHIVE, { recursive: true });
  const manifest: any = { base: BASE, written: new Date().toISOString(), dryRun: DRY, types: {} as Record<string, any> };
  const touched = [...new Set([...del.keys(), ...changes.keys()])].filter((k) => all.has(k));
  for (const t of TYPES) {
    const ks = touched.filter((k) => k.startsWith(`${t}/`));
    if (!ks.length) continue;
    const history: any[] = [];
    for (const k of ks) history.push(...(await searchAll(`${k}/_history?_count=500`)));
    writeFileSync(join(ARCHIVE, `${t}.ndjson`), ks.map((k) => JSON.stringify(all.get(k))).join("\n") + "\n");
    writeFileSync(join(ARCHIVE, `${t}.history.ndjson`), history.map((r) => JSON.stringify(r)).join("\n") + "\n");
    manifest.types[t] = { deleted: ks.filter((k) => del.has(k)).length, changed: ks.filter((k) => changes.has(k)).length, versions: history.length };
  }
  manifest.deleted = Object.fromEntries([...del].map(([k, why]) => [k, why]));
  manifest.changed = Object.fromEntries([...changes].map(([k, c]) => [k, c.what]));
  writeFileSync(join(ARCHIVE, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`\nArchive: ${ARCHIVE} (${Object.entries(manifest.types).map(([t, v]: any) => `${t} ${v.deleted + v.changed}/${v.versions} versions`).join(", ")})`);
}
if (DRY) { console.log("\nDry run: nothing written."); process.exit(0); }

// ---------- write ----------
const AUTO_VERSION = "http://hapifhir.io/fhir/StructureDefinition/auto-version-references-at-path";
const provenance = (target: string, note: string, create = false) => ({
  resourceType: "Provenance", meta: { extension: [{ url: AUTO_VERSION, valueString: "target" }] },
  target: [{ reference: target }], recorded: new Date().toISOString(), reason: [{ text: note }],
  activity: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-DataOperation", code: create ? "CREATE" : "UPDATE", display: create ? "create" : "revise" }] },
  agent: [{ type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "author", display: "Author" }] }, who: { reference: "Practitioner/u-importer" } }],
});
async function transaction(entry: any[], what: string) {
  if (!entry.length) return;
  const res = await req("POST", "", { resourceType: "Bundle", type: "transaction", entry });
  if (!res.ok) throw new Error(`${what} failed (HTTP ${res.status}): ${JSON.stringify(res.json?.issue ?? res.json).slice(0, 2000)}`);
  console.log(`${what}: ${entry.length} entries ok`);
}
await transaction([...changes].flatMap(([k, c]) => {
  const { meta, ...body } = c.r;
  return [
    { resource: body, request: { method: "PUT", url: k, ...(c.create ? {} : { ifMatch: `W/"${meta.versionId}"` }) } },
    { resource: provenance(k, `Narrow to Connectathon: ${c.what.join("; ")}`, c.create), request: { method: "POST", url: "Provenance" } },
  ];
}), "changes");
await transaction([...del.keys()].map((k) => ({ request: { method: "DELETE", url: k } })), "deletes");
let left = 0;
for (const k of del.keys()) if ((await req("GET", k)).status !== 410) left++;
console.log(left ? `${left} resources still readable after the delete` : `Done: ${del.size} deleted, ${changes.size} changed. Re-run to check: it should find nothing to do.`);
process.exit(left ? 1 : 0);
