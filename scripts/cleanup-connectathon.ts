// Delete from a FHIR server what scripts/import-connectathon.ts no longer creates: the per-track Result
// forms, the Report-out form, every response to them, and the Provenance that points at any of these.
// Straight to HAPI (not through the app's proxy, which refuses changes to connectathon forms).
//
//   bun scripts/cleanup-connectathon.ts http://localhost:8090/fhir [--dry-run]
//   bun scripts/cleanup-connectathon.ts https://… --yes [--dry-run]     (anything not on localhost needs --yes)
//
// Forms are found by their connectathon-form extension (result, report-out), every version. A Provenance
// whose targets are all being deleted is deleted; one that also points at something else keeps those
// targets and loses the deleted ones. Any other resource that still references a deleted record is
// listed and that record is left alone. Safe to run again: a second run finds nothing to do.
import { NS } from "../src/model";

const args = process.argv.slice(2);
const BASE = args.find((a) => /^https?:\/\//.test(a))?.replace(/\/$/, "");
const DRY = args.includes("--dry-run");
if (!BASE) { console.error("usage: bun scripts/cleanup-connectathon.ts <fhir base> [--dry-run] [--yes]"); process.exit(2); }
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(`${BASE}/`) && !args.includes("--yes")) {
  console.error(`${BASE} is not on localhost: pass --yes to clean it up (take a backup first).`);
  process.exit(2);
}

const FORM_ROLE_EXT = `${NS}/StructureDefinition/connectathon-form`;
const REMOVED_ROLES = ["result", "report-out"];
const H = { accept: "application/fhir+json", "content-type": "application/fhir+json" };

async function req(method: string, path: string, body?: any) {
  const r = await fetch(path.startsWith("http") ? path : `${BASE}/${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  const json = text ? JSON.parse(text) : undefined;
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(json?.issue || []).map((i: any) => i.diagnostics).join("; ") || text.slice(0, 300)}`);
  return json;
}
/** Every resource a search returns, following next links. */
async function searchAll(path: string) {
  const out: any[] = [];
  for (let url: string | undefined = path; url;) {
    const b = await req("GET", url);
    out.push(...(b.entry || []).map((e: any) => ({ ...e.resource, _mode: e.search?.mode })));
    url = b.link?.find((l: any) => l.relation === "next")?.url;
  }
  return out;
}
const ref = (r: any) => `${r.resourceType}/${r.id}`;
const unversioned = (s: string) => s.replace(/\/_history\/[^/]+$/, "");

// ---------- what goes ----------
const forms = (await searchAll("Questionnaire?_count=200")).filter((q) =>
  REMOVED_ROLES.includes((q.extension || []).find((e: any) => e.url === FORM_ROLE_EXT)?.valueCode));
const urls = [...new Set(forms.map((q) => q.url as string))];
const responses: any[] = [];
for (const url of urls) responses.push(...(await searchAll(`QuestionnaireResponse?questionnaire=${encodeURIComponent(url)}&_count=200`)));
const doomed = new Set([...forms, ...responses].map(ref));

// ---------- what points at it ----------
const referrers = new Map<string, any>();
const ids = (type: string) => [...doomed].filter((r) => r.startsWith(`${type}/`)).map((r) => r.split("/")[1]);
for (const type of ["Questionnaire", "QuestionnaireResponse"]) {
  const all = ids(type);
  for (let i = 0; i < all.length; i += 40) {
    const found = await searchAll(`${type}?_id=${all.slice(i, i + 40).join(",")}&_revinclude=*&_count=200`);
    for (const r of found) if (r._mode === "include" && !doomed.has(ref(r))) referrers.set(ref(r), r);
  }
}
const provDelete: any[] = [], provTrim: any[] = [], blockers: { by: string; refs: string[] }[] = [];
for (const r of referrers.values()) {
  if (r.resourceType === "Provenance") {
    const keep = (r.target || []).filter((t: any) => !doomed.has(unversioned(t.reference ?? "")));
    if (keep.length === 0) provDelete.push(r);
    else if (keep.length < (r.target || []).length) provTrim.push({ ...r, target: keep });
  } else {
    const refs = [...JSON.stringify(r).matchAll(/"reference":"([^"]+)"/g)].map((m) => unversioned(m[1])).filter((x) => doomed.has(x));
    blockers.push({ by: ref(r), refs });
  }
}
const blocked = new Set(blockers.flatMap((b) => b.refs));

const byRole = (role: string) => forms.filter((q) => (q.extension || []).some((e: any) => e.url === FORM_ROLE_EXT && e.valueCode === role)).length;
console.log(`${BASE}${DRY ? " (dry run)" : ""}:
  forms: ${byRole("result")} result, ${byRole("report-out")} report-out (${urls.length} canonical URLs)
  responses to them: ${responses.length}
  Provenance: ${provDelete.length} to delete, ${provTrim.length} to keep with fewer targets
  other references: ${blockers.length}${blockers.length ? `\n${blockers.map((b) => `    ${b.by} -> ${b.refs.join(", ")} (left in place)`).join("\n")}` : ""}`);
if (DRY || doomed.size + provDelete.length + provTrim.length === 0) { if (!DRY) console.log("Nothing to do."); process.exit(0); }

// ---------- delete: referrers first, then responses, then forms ----------
let n = 0;
for (const p of provTrim) { const { _mode, ...body } = p; await req("PUT", ref(p), body); n++; }
for (const p of provDelete) { await req("DELETE", ref(p)); n++; }
for (const r of [...responses, ...forms]) {
  if (blocked.has(ref(r))) continue;
  await req("DELETE", ref(r));
  n++;
}
console.log(`Done: ${n} writes (${provTrim.length} Provenance trimmed, ${provDelete.length} Provenance, ${responses.length - responses.filter((r) => blocked.has(ref(r))).length} responses and ${forms.length - forms.filter((q) => blocked.has(ref(q))).length} forms deleted).`);
