// One-off migration: spaces (projects) move from Basic (code=project) to Group.
//  1. Each Basic project becomes Group/<same id> (type practitioner, actual true): the key in
//     identifier, the name in Group.name, the other settings in the same extensions. Members
//     are the lead and everyone who reported, was assigned or commented in that space. If the
//     Group already exists (a re-run), its members are kept and the counter is the larger one.
//  2. Sprints whose subject is Basic/<id> are rewritten to Group/<id>.
//  3. The old Basic projects are deleted, with the Provenance records that point at them
//     (as the proxy does for a deleted issue); their versions stay in _history.
//  4. The link-target SearchParameter is PUT again: its target list is gone, so a link may
//     point at any resource. The project-key SearchParameter on Basic is deleted.
// Every write goes to HAPI directly with a Provenance by Import Bot (the proxy forbids
// creating Groups). Running it again changes nothing.
// usage: bun scripts/migrate-spaces.ts http://localhost:8080/fhir [--dry-run]
import {
  CS_KIND, EXT, NS, SYS_SPACE_KEY, groupToSpace, spaceToGroup, type Space,
} from "../src/model";
import { SEARCH_PARAMS, searchParameter } from "./search-params";

const FHIR = (process.argv[2] ?? "http://localhost:8080/fhir").replace(/\/$/, "");
const DRY = process.argv.includes("--dry-run");
const BOT = "u-importer";

async function fhir(method: string, path: string, body?: any, extra: Record<string, string> = {}) {
  const r = await fetch(`${FHIR}/${path}`, {
    method,
    headers: { accept: "application/fhir+json", "cache-control": "no-cache", ...(body ? { "content-type": "application/fhir+json" } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok && !(method === "GET" && r.status === 404) && !(method === "GET" && r.status === 410)) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 500)}`);
  if (!r.ok) return null;
  return t ? JSON.parse(t) : null;
}
const all = async (path: string) => {
  const out: any[] = [];
  let b = await fhir("GET", path);
  for (;;) {
    out.push(...(b.entry || []).map((e: any) => e.resource));
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    if (!next) return out;
    b = await fhir("GET", next.replace(/^.*?\/fhir\/?/, ""));
  }
};
const ext = (r: any, url: string) => (r.extension || []).find((e: any) => e.url === url);
/** Basic projects kept their name in an extension; a Group has Group.name. */
const PROJECT_NAME = `${NS}/StructureDefinition/project-name`;
const ref = (id?: string) => id?.replace(/^Practitioner\//, "");

function provenance(target: string, activity: "CREATE" | "UPDATE") {
  return {
    resourceType: "Provenance",
    meta: { extension: [{ url: "http://hapifhir.io/fhir/StructureDefinition/auto-version-references-at-path", valueString: "target" }] },
    target: [{ reference: target }],
    recorded: new Date().toISOString(),
    activity: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-DataOperation", code: activity, display: activity === "CREATE" ? "create" : "revise" }] },
    agent: [{
      type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "author", display: "Author" }] },
      who: { reference: `Practitioner/${BOT}` },
    }],
    reason: [{ text: "migrate-spaces: projects move from Basic to Group" }],
  };
}
async function transaction(entries: { resource?: any; method: "PUT" | "DELETE"; url: string; ifMatch?: string; prov?: "CREATE" | "UPDATE" }[]) {
  if (!entries.length) return;
  const entry: any[] = [];
  for (const e of entries) {
    entry.push({ ...(e.resource ? { resource: e.resource } : {}), request: { method: e.method, url: e.url, ...(e.ifMatch ? { ifMatch: e.ifMatch } : {}) } });
    if (e.prov) entry.push({ resource: provenance(e.url, e.prov), request: { method: "POST", url: "Provenance" } });
  }
  await fhir("POST", "", { resourceType: "Bundle", type: "transaction", entry });
}

// ---- who took part in each space ----
const basics = await all(`Basic?code=${encodeURIComponent(CS_KIND + "|project")}&_count=100`);
const groups = await all(`Group?identifier=${encodeURIComponent(SYS_SPACE_KEY + "|")}&_count=100`);
const keys = new Set([...basics, ...groups].map((r) => r.identifier?.find((i: any) => i.system === SYS_SPACE_KEY)?.value).filter(Boolean));
console.log(`${basics.length} Basic project(s), ${groups.length} Group space(s): ${[...keys].join(", ") || "none"}`);

const taskSpace = new Map<string, string>(); // Task id -> space key
const people = new Map<string, Set<string>>(); // space key -> Practitioner ids
for (const key of keys) {
  const ids = new Set<string>();
  for (const t of await all(`Task?group-identifier=${encodeURIComponent(key)}&_elements=owner,requester&_count=1000`)) {
    taskSpace.set(t.id, key);
    for (const r of [t.owner?.reference, t.requester?.reference]) if (r?.startsWith("Practitioner/")) ids.add(ref(r)!);
  }
  people.set(key, ids);
}
for (const c of await all("Communication?_elements=partOf,sender&_count=1000")) {
  const key = taskSpace.get(c.partOf?.[0]?.reference?.replace(/^Task\//, "") ?? "");
  const who = c.sender?.reference;
  if (key && who?.startsWith("Practitioner/")) people.get(key)!.add(ref(who)!);
}

// ---- 1. Basic project -> Group ----
let changed = 0;
for (const b of basics) {
  const key = b.identifier?.find((i: any) => i.system === SYS_SPACE_KEY)?.value;
  const existing = await fhir("GET", `Group/${b.id}`);
  const lead = ref(ext(b, EXT.projectLead)?.valueReference?.reference);
  const counter = Math.max(ext(b, EXT.issueCounter)?.valueInteger ?? 0, existing ? groupToSpace(existing).counter : 0);
  const members = new Set([...(lead ? [lead] : []), ...(people.get(key) ?? []), ...(existing ? groupToSpace(existing).members : [])]);
  const space: Space = {
    id: b.id, key, name: ext(b, PROJECT_NAME)?.valueString ?? key,
    description: ext(b, EXT.projectDesc)?.valueMarkdown ?? "",
    color: ext(b, EXT.projectColor)?.valueString ?? "#0C66E4",
    source: ext(b, EXT.projectSource)?.valueUrl, lead, counter, members: [...members].sort(),
  };
  const g = spaceToGroup(space);
  if (existing && JSON.stringify(spaceToGroup(groupToSpace(existing))) === JSON.stringify(g)) { console.log(`Group/${b.id} (${key}) already up to date`); continue; }
  console.log(`${existing ? "update" : "create"} Group/${b.id} (${key}): "${space.name}", counter ${counter}, ${members.size} members`);
  changed++;
  if (!DRY) await transaction([{ resource: g, method: "PUT", url: `Group/${b.id}`, ...(existing ? { ifMatch: `W/"${existing.meta.versionId}"` } : {}), prov: existing ? "UPDATE" : "CREATE" }]);
}
// Groups made without a Basic (a fresh import) still get anyone missing from their members.
for (const gr of groups) {
  if (basics.some((b) => b.id === gr.id)) continue;
  const s = groupToSpace(gr);
  const members = new Set([...s.members, ...(s.lead ? [s.lead] : []), ...(people.get(s.key) ?? [])]);
  if (members.size === s.members.length) { console.log(`Group/${gr.id} (${s.key}) already up to date`); continue; }
  console.log(`update Group/${gr.id} (${s.key}): ${members.size - s.members.length} member(s) added`);
  changed++;
  if (!DRY) await transaction([{ resource: { ...gr, member: [...members].sort().map((id) => ({ entity: { reference: `Practitioner/${id}` } })) }, method: "PUT", url: `Group/${gr.id}`, ifMatch: `W/"${gr.meta.versionId}"`, prov: "UPDATE" }]);
}

// ---- 2. sprint subjects ----
const sprints = await all(`Basic?code=${encodeURIComponent(CS_KIND + "|sprint")}&_count=500`);
const stale = sprints.filter((s) => s.subject?.reference?.startsWith("Basic/"));
console.log(`${sprints.length} sprints, ${stale.length} still pointing at a Basic project`);
changed += stale.length;
if (!DRY) await transaction(stale.map((s) => {
  const { meta, ...rest } = s;
  return { resource: { ...rest, subject: { reference: s.subject.reference.replace(/^Basic\//, "Group/") } }, method: "PUT" as const, url: `Basic/${s.id}`, ifMatch: `W/"${meta.versionId}"`, prov: "UPDATE" as const };
}));

// ---- 3. delete the Basic projects ----
// Like the proxy does when an issue is deleted, a Basic's Provenance records (counter bumps)
// go with it, in the same transaction; HAPI refuses the delete while they point at it.
for (const b of basics) {
  const provs = await all(`Provenance?target=Basic/${b.id}&_elements=id&_count=500`);
  console.log(`delete Basic/${b.id} and its ${provs.length} Provenance record(s)`);
  changed++;
  if (!DRY) await transaction([...provs.map((p) => ({ method: "DELETE" as const, url: `Provenance/${p.id}` })), { method: "DELETE", url: `Basic/${b.id}` }]);
}

// ---- 4. search parameters ----
const sp = SEARCH_PARAMS.find((x) => x.id === "task-link-target")!;
const curSp = await fhir("GET", `SearchParameter/${sp.id}`);
if (!curSp || curSp.target?.length) {
  console.log("PUT SearchParameter/task-link-target (any target type)");
  changed++;
  if (!DRY) await fhir("PUT", `SearchParameter/${sp.id}`, searchParameter(sp));
}
if (await fhir("GET", "SearchParameter/basic-identifier-proj")) {
  console.log("delete SearchParameter/basic-identifier-proj");
  changed++;
  if (!DRY) await fhir("DELETE", "SearchParameter/basic-identifier-proj");
}

console.log(DRY ? `dry run: ${changed} change(s) would be made` : `${changed} change(s) made`);
if (!DRY && changed) {
  const after = await all(`Group?identifier=${encodeURIComponent(SYS_SPACE_KEY + "|")}&_count=100`);
  for (const g of after.map(groupToSpace)) console.log(`  Group/${g.id} ${g.key} counter ${g.counter}, ${g.members.length} members, lead ${g.lead}`);
}
