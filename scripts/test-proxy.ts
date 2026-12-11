// Checks the proxy's write rules (server.ts) against a running JiraFHIR server: what the
// app needs still works, everything else is refused, and each write leaves a Provenance.
// It creates and deletes test data, so run it only against a disposable copy.
// usage: bun scripts/test-proxy.ts http://localhost:8103/fhir
import { CS_KIND, EXT, SYS_ISSUE_KEY, SYS_SPACE_KEY } from "../src/model";

const FHIR = process.argv[2] ?? "http://localhost:8103/fhir";
if (/jirafhir\.exe\.xyz/.test(FHIR)) throw new Error("Refusing to run against production");
const A = "u-you", B = "u-joshbot";
let failures = 0;

async function req(as: string | null, method: string, path: string, body?: any, headers: Record<string, string> = {}) {
  const r = await fetch(`${FHIR}/${path}`, {
    method,
    headers: { accept: "application/fhir+json", "content-type": "application/fhir+json", ...(as ? { "x-jirafhir-acting-as": as } : {}), ...headers },
    body: typeof body === "string" ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, etag: r.headers.get("etag"), location: r.headers.get("location"), json };
}
function expect(name: string, got: number, want: number, json?: any) {
  const ok = got === want;
  if (!ok) failures++;
  const why = json?.resourceType === "OperationOutcome" ? ` · ${json.issue?.[0]?.diagnostics?.slice(0, 120)}` : "";
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${got}${ok ? "" : ` (wanted ${want})`}${why}`);
}
function assert(name: string, cond: boolean, detail = "") {
  if (!cond) failures++;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${detail ? ` · ${detail}` : ""}`);
}
const tx = (entry: any[]) => ({ resourceType: "Bundle", type: "transaction", entry });
const provFor = async (ref: string) => (await req(null, "GET", `Provenance?target=${ref}&_sort=-_lastUpdated`)).json.entry?.map((e: any) => e.resource) ?? [];

// ---- what the app does ----
console.log("# App writes still work");
const proj = (await req(null, "GET", "Group/proj-sig")).json;
const n = (proj.extension.find((e: any) => e.url === EXT.issueCounter)?.valueInteger ?? 0) + 1;
const bumped = { ...proj, extension: proj.extension.filter((e: any) => e.url !== EXT.issueCounter).concat({ url: EXT.issueCounter, valueInteger: n }) };
const task = {
  resourceType: "Task", status: "ready", intent: "order", priority: "routine", description: "proxy test issue",
  identifier: [{ system: SYS_ISSUE_KEY, value: `SIG-${n}` }], groupIdentifier: { system: SYS_SPACE_KEY, value: "SIG" },
  extension: [{ url: EXT.modifiedBy, valueReference: { reference: `Practitioner/${B}` } }],
};
let r = await req(A, "POST", "", tx([
  { resource: bumped, request: { method: "PUT", url: "Group/proj-sig", ifMatch: `W/"${proj.meta.versionId}"` } },
  { fullUrl: "urn:uuid:7b0b4f43-58c6-4b6e-9d0b-5b0ad1a8a001", resource: task, request: { method: "POST", url: "Task", ifNoneExist: `identifier=${SYS_ISSUE_KEY}|SIG-${n}` } },
]), { prefer: "return=representation" });
expect("create issue: counter bump + Task POST in one transaction", r.status, 200, r.json);
assert("transaction response has only the caller's 2 entries", r.json.entry?.length === 2);
const t1 = r.json.entry[1].resource;
assert("modified-by is stamped with the actor, not the body's value", t1.extension.find((e: any) => e.url === EXT.modifiedBy)?.valueReference?.reference === `Practitioner/${A}`);
let prov = await provFor(`Task/${t1.id}`);
assert("Provenance for the create", prov.length === 1 && prov[0].target[0].reference === `Task/${t1.id}/_history/1` && prov[0].agent[0].who.reference === `Practitioner/${A}` && prov[0].activity.coding[0].code === "CREATE",
  JSON.stringify(prov[0]?.target));
r = await req(A, "POST", "", tx([
  { resource: bumped, request: { method: "PUT", url: "Group/proj-sig", ifMatch: `W/"${proj.meta.versionId}"` } },
  { resource: { ...task, identifier: [{ system: SYS_ISSUE_KEY, value: "SIG-x" }] }, request: { method: "POST", url: "Task" } },
]));
expect("create with a stale counter version is refused as a whole", r.status, 409, r.json);

r = await req(B, "PUT", `Task/${t1.id}`, { ...t1, description: "edited by B" }, { "if-match": `W/"1"` });
expect("edit Task (If-Match)", r.status, 200, r.json);
assert("single PUT answers with the resource, a W/ ETag and a Location", r.json.meta?.versionId === "2" && r.etag === 'W/"2"' && /Task\/.+\/_history\/2$/.test(r.location ?? ""), `${r.etag} ${r.location}`);
prov = await provFor(`Task/${t1.id}`);
assert("Provenance for the update, on the new version", prov.some((p: any) => p.target[0].reference === `Task/${t1.id}/_history/2` && p.agent[0].who.reference === `Practitioner/${B}` && p.activity.coding[0].code === "UPDATE"));
r = await req(B, "PUT", `Task/${t1.id}`, { ...t1, description: "stale" }, { "if-match": `W/"1"` });
expect("edit with a stale If-Match is a conflict", r.status, 409, r.json);

r = await req(A, "POST", "Communication", { resourceType: "Communication", status: "completed", partOf: [{ reference: `Task/${t1.id}` }], sender: { reference: `Practitioner/${B}` }, payload: [{ contentString: "hi" }] });
expect("comment", r.status, 201, r.json);
const c1 = r.json;
assert("comment sender is stamped with the actor", c1.sender?.reference === `Practitioner/${A}`);
r = await req(A, "PUT", `Communication/${c1.id}`, { ...c1, payload: [{ contentString: "hi, edited" }] }, { "if-match": `W/"1"` });
expect("edit own comment", r.status, 200, r.json);
const c1v2 = r.json;

r = await req(B, "POST", "Basic", { resourceType: "Basic", code: { coding: [{ system: CS_KIND, code: "sprint" }], text: "Proxy test sprint" }, subject: { reference: "Group/proj-sig" }, extension: [{ url: EXT.sprintState, valueCode: "future" }] });
expect("create sprint", r.status, 201, r.json);
const sprint = r.json;
r = await req(A, "PUT", `Basic/${sprint.id}`, { ...sprint, extension: [{ url: EXT.sprintState, valueCode: "active" }] });
expect("anyone may edit a sprint", r.status, 200, r.json);

r = await req(A, "POST", "Basic", { resourceType: "Basic", code: { coding: [{ system: CS_KIND, code: "filter" }], text: "proxy test filter" }, author: { reference: `Practitioner/${B}` }, extension: [{ url: EXT.jql, valueString: "project = SIG" }] });
expect("save filter", r.status, 201, r.json);
const filter = r.json;
assert("filter author is stamped with the actor", filter.author?.reference === `Practitioner/${A}`);

const cur = (await req(null, "GET", `Task/${t1.id}`)).json;
r = await req(B, "POST", "", tx([{ resource: { ...cur, status: "draft" }, request: { method: "PUT", url: `Task/${t1.id}`, ifMatch: `W/"${cur.meta.versionId}"` } }]));
expect("complete-sprint style transaction of Task PUTs", r.status, 200, r.json);

// Spaces: anyone may add or remove members; each change leaves a Provenance.
const g0 = (await req(null, "GET", "Group/proj-sig")).json;
const others = (g0.member || []).filter((m: any) => m.entity?.reference !== "Practitioner/u-importer");
r = await req(B, "PUT", "Group/proj-sig", { ...g0, member: [...others, { entity: { reference: "Practitioner/u-importer" } }] }, { "if-match": `W/"${g0.meta.versionId}"` });
expect("anyone may add a member to a space", r.status, 200, r.json);
const g1 = r.json;
assert("Provenance for the member change", (await provFor("Group/proj-sig")).some((p: any) => p.target[0].reference === `Group/proj-sig/_history/${g1.meta.versionId}` && p.agent[0].who.reference === `Practitioner/${B}`));
r = await req(A, "PUT", "Group/proj-sig", { ...g1, member: others }, { "if-match": `W/"${g1.meta.versionId}"` });
expect("anyone may remove a member", r.status, 200, r.json);

// Comments and links on any resource, not just issues.
r = await req(A, "POST", "Communication", { resourceType: "Communication", status: "completed", partOf: [{ reference: "Group/proj-sig" }], payload: [{ contentString: "a comment on the space" }] });
expect("comment on a non-issue resource", r.status, 201, r.json);
const cg = r.json;
expect("someone else cannot delete it", (await req(B, "DELETE", `Communication/${cg.id}`)).status, 403);
expect("its author can", (await req(A, "DELETE", `Communication/${cg.id}`)).status, 200);
const t2 = (await req(null, "GET", `Task/${t1.id}`)).json;
r = await req(A, "PUT", `Task/${t1.id}`, { ...t2, extension: [...t2.extension, { url: EXT.link, extension: [{ url: "type", valueCode: "relates to" }, { url: "target", valueReference: { reference: "Group/proj-sig" } }] }] }, { "if-match": `W/"${t2.meta.versionId}"` });
expect("link an issue to a non-issue resource", r.status, 200, r.json);
const inward = (await req(null, "GET", `Task?link-target=Group/proj-sig&_elements=id`, undefined, { "cache-control": "no-cache" })).json;
assert("Task?link-target= finds it", (inward.entry || []).some((e: any) => e.resource.id === t1.id), `${inward.total ?? inward.entry?.length} found`);

// ---- what is refused ----
console.log("# Refused");
expect("no account", (await req(null, "PUT", `Task/${t1.id}`, cur)).status, 401);
r = await req(B, "PUT", `Communication/${c1.id}`, { ...c1v2, payload: [{ contentString: "B rewrote A's comment" }] });
expect("edit someone else's comment", r.status, 403, r.json);
r = await req(B, "POST", "", tx([{ resource: { ...c1v2, payload: [{ contentString: "via transaction" }] }, request: { method: "PUT", url: `Communication/${c1.id}` } }]));
expect("edit someone else's comment inside a transaction", r.status, 403, r.json);
r = await req(B, "DELETE", `Communication/${c1.id}`);
expect("delete someone else's comment", r.status, 403, r.json);
assert("A's comment is untouched", (await req(null, "GET", `Communication/${c1.id}`)).json.payload[0].contentString === "hi, edited");
r = await req(B, "POST", "", tx([{ request: { method: "DELETE", url: "Task?status=draft" } }]));
expect("conditional DELETE inside a transaction", r.status, 403, r.json);
r = await req(B, "POST", "", tx([{ resource: cur, request: { method: "PUT", url: `Task?identifier=${SYS_ISSUE_KEY}|SIG-${n}` } }]));
expect("conditional PUT inside a transaction", r.status, 403, r.json);
expect("conditional DELETE", (await req(B, "DELETE", "Communication?part-of=Task/sig-1")).status, 403);
expect("conditional PUT", (await req(B, "PUT", `Task?identifier=${SYS_ISSUE_KEY}|SIG-${n}`, cur)).status, 403);
expect("POST to an existing id", (await req(B, "POST", `Task/${t1.id}`, cur)).status, 403);
expect("batch Bundle", (await req(B, "POST", "", { resourceType: "Bundle", type: "batch", entry: [] })).status, 400);
expect("GET entry inside a transaction", (await req(B, "POST", "", tx([{ request: { method: "GET", url: "Task" } }]))).status, 403);
expect("unparsable JSON", (await req(B, "PUT", `Task/${t1.id}`, "{not json")).status, 400);
expect("PATCH", (await req(B, "PATCH", `Task/${t1.id}`, [{ op: "replace", path: "/description", value: "x" }], { "content-type": "application/json-patch+json" })).status, 405);
expect("operation: $meta-delete", (await req(B, "POST", `Task/${t1.id}/$meta-delete`, { resourceType: "Parameters" })).status, 403);
expect("operation: $expunge", (await req(B, "POST", `Task/$expunge`)).status, 403);
expect("id in URL and body differ", (await req(B, "PUT", `Task/${t1.id}`, { ...cur, id: "sig-1" })).status, 400);
expect("body type differs from URL", (await req(B, "PUT", `Task/${t1.id}`, { ...c1v2, id: t1.id })).status, 400);
expect("write a Provenance directly", (await req(B, "POST", "Provenance", { resourceType: "Provenance", target: [{ reference: "Task/sig-1" }], recorded: new Date().toISOString(), agent: [{ who: { reference: `Practitioner/${A}` } }] })).status, 403);
expect("write a Provenance in a transaction", (await req(B, "POST", "", tx([{ resource: { resourceType: "Provenance", target: [{ reference: "Task/sig-1" }], recorded: new Date().toISOString(), agent: [{ who: { reference: `Practitioner/${A}` } }] }, request: { method: "POST", url: "Provenance" } }]))).status, 403);
expect("edit a Practitioner", (await req(B, "PUT", `Practitioner/${A}`, { resourceType: "Practitioner", id: A, name: [{ text: "pwned" }] })).status, 403);
const proj2 = (await req(null, "GET", "Group/proj-sig")).json;
const ext2 = (p: any, url: string, v: any) => ({ ...p, extension: p.extension.map((e: any) => (e.url === url ? { url, ...v } : e)) });
expect("rename a space", (await req(B, "PUT", "Group/proj-sig", { ...proj2, name: "pwned" })).status, 403);
expect("change a space's colour", (await req(B, "PUT", "Group/proj-sig", ext2(proj2, EXT.projectColor, { valueString: "#000000" }))).status, 403);
expect("bump the counter by 2", (await req(B, "PUT", "Group/proj-sig", ext2(proj2, EXT.issueCounter, { valueInteger: n + 2 }))).status, 403);
expect("reset the counter", (await req(B, "PUT", "Group/proj-sig", ext2(proj2, EXT.issueCounter, { valueInteger: 1 }))).status, 403);
expect("bump the counter and add a member at once", (await req(B, "PUT", "Group/proj-sig", { ...ext2(proj2, EXT.issueCounter, { valueInteger: n + 1 }), member: [...(proj2.member || []), { entity: { reference: "Practitioner/u-you" } }] })).status, 403);
expect("add a non-Practitioner member", (await req(B, "PUT", "Group/proj-sig", { ...proj2, member: [...(proj2.member || []), { entity: { reference: "Task/sig-1" } }] })).status, 403);
expect("delete a space", (await req(B, "DELETE", "Group/proj-sig")).status, 403);
expect("create a space", (await req(B, "POST", "Group", { ...proj2, id: undefined, meta: undefined, identifier: [{ system: SYS_SPACE_KEY, value: "PWN" }] })).status, 403);
expect("create a project as a Basic", (await req(B, "POST", "Basic", { resourceType: "Basic", code: { coding: [{ system: CS_KIND, code: "project" }] }, identifier: [{ system: SYS_SPACE_KEY, value: "PWN" }] })).status, 403);
expect("turn a sprint into a project", (await req(B, "PUT", `Basic/${sprint.id}`, { ...sprint, code: { coding: [{ system: CS_KIND, code: "project" }] } })).status, 403);
expect("Basic of another kind", (await req(B, "POST", "Basic", { resourceType: "Basic", code: { text: "anything" } })).status, 403);
expect("edit someone else's filter", (await req(B, "PUT", `Basic/${filter.id}`, { ...filter, extension: [{ url: EXT.jql, valueString: "x" }] })).status, 403);
expect("delete someone else's filter", (await req(B, "DELETE", `Basic/${filter.id}`)).status, 403);

// ---- read-only operations ----
console.log("# Reads");
r = await req(null, "POST", `Task/$validate?profile=${encodeURIComponent(`${EXT.sprint.replace("/sprint", "/issue")}`)}`, cur);
expect("$validate needs no account", r.status, 200, null);

// ---- clean up, as the app's delete does ----
console.log("# Clean up");
expect("owner deletes own filter", (await req(A, "DELETE", `Basic/${filter.id}`)).status, 200);
expect("delete sprint", (await req(B, "DELETE", `Basic/${sprint.id}`)).status, 200);
r = await req(B, "POST", "", tx([{ request: { method: "DELETE", url: `Communication/${c1.id}` } }, { request: { method: "DELETE", url: `Task/${t1.id}` } }]));
expect("delete issue with someone else's comment in one transaction", r.status, 200, r.json);
assert("its Provenance is gone too", (await provFor(`Task/${t1.id}`)).length === 0);

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
