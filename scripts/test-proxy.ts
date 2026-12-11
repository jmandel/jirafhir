// Checks the proxy's write rules (server.ts) against a running JiraFHIR server: what the
// app needs still works, everything else is refused, and each write leaves a Provenance.
// It creates and deletes test data, so run it only against a disposable copy.
// usage: bun scripts/test-proxy.ts http://localhost:8103/fhir
import { CS_ISSUE_TYPE, CS_KIND, EXT, NS, SYS_ISSUE_KEY, SYS_SPACE_KEY } from "../src/model";
import { EXT_FORM, ownerOf } from "../src/forms/model";
import { mappingExtension } from "../src/forms/extract";
import { requestInput, requestedForm } from "../src/forms/requests";
import { CAT_EXT_GROUP } from "../src/connectathon/model";
import { Q_URL, participationUrl, resultUrl } from "../src/connectathon/questionnaires";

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

// ---- forms: Questionnaire and QuestionnaireResponse ----
console.log("# Forms");
const rnd = Math.random().toString(36).slice(2, 7);
const fid = `pt-form-${rnd}`, furl = `${NS}/Questionnaire/${fid}`;
const formBody = (extra: any = {}) => ({
  resourceType: "Questionnaire", id: fid, url: furl, version: "1", name: "ProxyTestForm", title: "Proxy test form", status: "draft",
  useContext: [{ code: { system: "http://terminology.hl7.org/CodeSystem/usage-context-type", code: "workflow" }, valueReference: { reference: "Group/proj-sig" } }],
  extension: [{ url: EXT_FORM.owner, valueReference: { reference: `Practitioner/${B}` } }],
  item: [{ linkId: "summary", type: "string", text: "Summary", required: true }, { linkId: "notes", type: "text", text: "Notes" }],
  ...extra,
});
expect("create a form without an account", (await req(null, "PUT", `Questionnaire/${fid}`, formBody())).status, 401);
r = await req(A, "PUT", `Questionnaire/${fid}`, formBody());
expect("create a form (PUT to a new id)", r.status, 201, r.json);
let f1 = r.json;
assert("form-owner is stamped with the actor, not the body's value", ownerOf(f1) === A, JSON.stringify(f1.extension));
assert("publisher is the actor's name", typeof f1.publisher === "string" && f1.publisher.length > 0 && f1.publisher !== B, f1.publisher);
prov = await provFor(`Questionnaire/${fid}`);
assert("Provenance for the form create", prov.length === 1 && prov[0].agent[0].who.reference === `Practitioner/${A}` && prov[0].activity.coding[0].code === "CREATE");
expect("someone else cannot edit the form", (await req(B, "PUT", `Questionnaire/${fid}`, { ...f1, title: "B's title" })).status, 403);
expect("someone else cannot delete the form", (await req(B, "DELETE", `Questionnaire/${fid}`)).status, 403);
expect("the url cannot change", (await req(A, "PUT", `Questionnaire/${fid}`, { ...f1, url: `${furl}-x` })).status, 403);
expect("the version cannot change in place", (await req(A, "PUT", `Questionnaire/${fid}`, { ...f1, version: "7" })).status, 403);
r = await req(B, "PUT", `Questionnaire/${fid}-v2`, { ...f1, id: `${fid}-v2`, version: "2", meta: undefined });
expect("someone else cannot add a version (same url, new id)", r.status, 403, r.json);
r = await req(A, "PUT", `Questionnaire/${fid}-dup`, { ...f1, id: `${fid}-dup`, meta: undefined });
expect("a second resource with the same url and version is refused", r.status, 409, r.json);
r = await req(A, "POST", "QuestionnaireResponse", { resourceType: "QuestionnaireResponse", questionnaire: `${furl}|1`, status: "completed", item: [{ linkId: "summary", answer: [{ valueString: "x" }] }] });
expect("no responses to a draft form", r.status, 403, r.json);
r = await req(A, "PUT", `Questionnaire/${fid}`, { ...f1, status: "active", extension: [{ url: EXT_FORM.owner, valueReference: { reference: `Practitioner/${B}` } }] }, { "if-match": `W/"${f1.meta.versionId}"` });
expect("owner publishes the form", r.status, 200, r.json);
f1 = r.json;
assert("the owner cannot be changed by an edit", ownerOf(f1) === A);

const qrBody = (extra: any = {}) => ({ resourceType: "QuestionnaireResponse", questionnaire: `${furl}|1`, status: "in-progress", author: { reference: `Practitioner/${B}` }, item: [{ linkId: "summary", answer: [{ valueString: "proxy test answer" }] }], ...extra });
expect("anonymous response to a form that is not public", (await req(null, "POST", "QuestionnaireResponse", qrBody({ status: "completed" }))).status, 401);
expect("response to a form that does not exist", (await req(A, "POST", "QuestionnaireResponse", qrBody({ questionnaire: `${NS}/Questionnaire/nope-${rnd}` }))).status, 422);
r = await req(A, "POST", "QuestionnaireResponse", qrBody({ extension: [{ url: EXT_FORM.responseIssue, valueReference: { reference: "Task/sig-1" } }] }));
expect("save a draft response", r.status, 201, r.json);
let q1 = r.json;
assert("author is stamped with the actor", q1.author?.reference === `Practitioner/${A}`);
assert("a client cannot set response-issue", !q1.extension?.some((e: any) => e.url === EXT_FORM.responseIssue));
assert("Provenance for the response", (await provFor(`QuestionnaireResponse/${q1.id}`)).some((p: any) => p.agent[0].who.reference === `Practitioner/${A}`));
expect("someone else cannot edit the response", (await req(B, "PUT", `QuestionnaireResponse/${q1.id}`, { ...q1, status: "completed" })).status, 403);
expect("a response's form cannot change", (await req(A, "PUT", `QuestionnaireResponse/${q1.id}`, { ...q1, questionnaire: `${furl}|2` })).status, 403);
r = await req(A, "PUT", `QuestionnaireResponse/${q1.id}`, { ...q1, status: "completed" }, { "if-match": `W/"${q1.meta.versionId}"` });
expect("author submits the draft (in-progress -> completed)", r.status, 200, r.json);
q1 = r.json;
expect("completed -> in-progress is refused", (await req(A, "PUT", `QuestionnaireResponse/${q1.id}`, { ...q1, status: "in-progress" })).status, 403);
r = await req(A, "PUT", `QuestionnaireResponse/${q1.id}`, { ...q1, status: "amended" });
expect("completed -> amended", r.status, 200, r.json);
q1 = r.json;
expect("delete a form that has responses", (await req(A, "DELETE", `Questionnaire/${fid}`)).status, 409);
expect("someone else cannot delete the response", (await req(B, "DELETE", `QuestionnaireResponse/${q1.id}`)).status, 403);

// Public form: anonymous submissions.
r = await req(A, "PUT", `Questionnaire/${fid}`, { ...f1, extension: [...f1.extension, { url: EXT_FORM.public, valueBoolean: true }] });
expect("owner makes the form public", r.status, 200, r.json);
f1 = r.json;
expect("anonymous draft is refused", (await req(null, "POST", "QuestionnaireResponse", qrBody())).status, 403);
r = await req(null, "POST", "QuestionnaireResponse", qrBody({ status: "completed" }));
expect("anonymous submission to a public form", r.status, 201, r.json);
const qAnon = r.json;
assert("anonymous response's author is “Anonymous”", qAnon.author?.display === "Anonymous" && !qAnon.author?.reference, JSON.stringify(qAnon.author));
prov = await provFor(`QuestionnaireResponse/${qAnon.id}`);
assert("anonymous response has a Provenance with agent “Anonymous”", prov.length === 1 && prov[0].agent[0].who.display === "Anonymous");
expect("anonymous edit is refused", (await req(null, "PUT", `QuestionnaireResponse/${qAnon.id}`, { ...qAnon, status: "amended" })).status, 401);
expect("anonymous delete is refused", (await req(null, "DELETE", `QuestionnaireResponse/${qAnon.id}`)).status, 401);
expect("the form's owner may delete any response to it", (await req(A, "DELETE", `QuestionnaireResponse/${qAnon.id}`)).status, 200);

// New version: retire the old one (If-Match) and PUT the new one, in one transaction.
const v2id = `${fid}-v2`;
r = await req(A, "POST", "", tx([
  { resource: { ...f1, status: "retired" }, request: { method: "PUT", url: `Questionnaire/${fid}`, ifMatch: `W/"${f1.meta.versionId}"` } },
  { resource: { ...f1, id: v2id, version: "2", meta: undefined, item: [...f1.item, { linkId: "extra", type: "boolean", text: "Extra" }] }, request: { method: "PUT", url: `Questionnaire/${v2id}` } },
]), { prefer: "return=representation" });
expect("new version: retire old + PUT new in one transaction", r.status, 200, r.json);
assert("…answered with both resources", r.json.entry?.length === 2 && r.json.entry[0].resource?.status === "retired" && r.json.entry[1].resource?.version === "2");
const f2 = r.json.entry[1].resource;
r = await req(A, "POST", "QuestionnaireResponse", qrBody({ status: "completed" }));
expect("no new responses to a retired version", r.status, 403, r.json);

// Form requests: a fill-form Task closed by the response that answers it (form-request extension).
const bump = async () => {
  const g = (await req(null, "GET", "Group/proj-sig", undefined, { "cache-control": "no-cache" })).json;
  const k = (g.extension.find((e: any) => e.url === EXT.issueCounter)?.valueInteger ?? 0) + 1;
  return { k, entry: { resource: { ...g, extension: g.extension.filter((e: any) => e.url !== EXT.issueCounter).concat({ url: EXT.issueCounter, valueInteger: k }) }, request: { method: "PUT", url: "Group/proj-sig", ifMatch: `W/"${g.meta.versionId}"` } } };
};
const fillTask = (k: number, extra: any = {}) => ({
  resourceType: "Task", status: "ready", intent: "order", priority: "urgent", description: "Fill in: proxy test form",
  identifier: [{ system: SYS_ISSUE_KEY, value: `SIG-${k}` }], groupIdentifier: { system: SYS_SPACE_KEY, value: "SIG" },
  code: { coding: [{ system: CS_ISSUE_TYPE, code: "fill-form" }] }, owner: { reference: `Practitioner/${B}` }, requester: { reference: `Practitioner/${A}` },
  input: requestInput(`${furl}|2`), ...extra,
});
let b0 = await bump();
r = await req(A, "POST", "", tx([b0.entry, { resource: fillTask(b0.k, { owner: undefined }), request: { method: "POST", url: "Task" } }]));
expect("form request without an owner is refused", r.status, 422, r.json);
r = await req(A, "POST", "", tx([b0.entry, { resource: fillTask(b0.k, { input: requestInput(`${NS}/Questionnaire/nope-${rnd}`) }), request: { method: "POST", url: "Task" } }]));
expect("form request for a form that does not exist is refused", r.status, 422, r.json);
r = await req(A, "POST", "", tx([b0.entry, { fullUrl: "urn:uuid:7b0b4f43-58c6-4b6e-9d0b-5b0ad1a8a0f1", resource: fillTask(b0.k), request: { method: "POST", url: "Task" } }]), { prefer: "return=representation" });
expect("ask someone to fill in a form (fill-form Task)", r.status, 200, r.json);
const ask = r.json.entry[1].resource;
const q2body = (extra: any = {}) => qrBody({ questionnaire: `${furl}|2`, status: "completed", extension: [{ url: EXT_FORM.request, valueReference: { reference: `Task/${ask.id}` } }], ...extra });
expect("anonymous answer to a request is refused", (await req(null, "POST", "QuestionnaireResponse", q2body())).status, 403);
// another form, same request -> refused
const oid = `pt-other-${rnd}`;
r = await req(A, "PUT", `Questionnaire/${oid}`, { ...formBody(), id: oid, url: `${NS}/Questionnaire/${oid}`, status: "active" });
expect("create a second form", r.status, 201, r.json);
expect("answering a request with another form is refused", (await req(B, "POST", "QuestionnaireResponse", q2body({ questionnaire: `${NS}/Questionnaire/${oid}|1` }))).status, 422);
r = await req(B, "POST", "QuestionnaireResponse", q2body({ status: "in-progress" }));
expect("a draft based on the request", r.status, 201, r.json);
let qReq = r.json;
assert("…leaves the request open", (await req(null, "GET", `Task/${ask.id}`)).json.status === "ready");
r = await req(B, "PUT", `QuestionnaireResponse/${qReq.id}`, { ...qReq, status: "completed" }, { "if-match": `W/"${qReq.meta.versionId}"` });
expect("submitting it", r.status, 200, r.json);
qReq = r.json;
let askNow = (await req(null, "GET", `Task/${ask.id}`)).json;
assert("…moves the request to Done in the same transaction", askNow.status === "completed" && askNow.businessStatus?.coding?.[0]?.code === "done" && askNow.statusReason?.coding?.[0]?.code === "done",
  `${askNow.status} ${askNow.businessStatus?.coding?.[0]?.code}`);
assert("…with the response as its output", askNow.output?.some((o: any) => o.valueReference?.reference === `QuestionnaireResponse/${qReq.id}`));
assert("…stamped and with a Provenance by the responder", askNow.extension?.find((e: any) => e.url === EXT.modifiedBy)?.valueReference?.reference === `Practitioner/${B}`
  && (await provFor(`Task/${ask.id}`)).some((p: any) => p.target[0].reference === `Task/${ask.id}/_history/${askNow.meta.versionId}` && p.agent[0].who.reference === `Practitioner/${B}`));
assert("…and the input is kept", requestedForm(askNow) === `${furl}|2`);

// Form -> issue: a form with the form-creates-issue mapping.
const mid = `pt-bug-${rnd}`, murl = `${NS}/Questionnaire/${mid}`;
const mapped = {
  ...formBody(), id: mid, url: murl, status: "active",
  extension: [{ url: EXT_FORM.public, valueBoolean: true }, mappingExtension({ space: "SIG", fields: [{ target: "summary", linkId: "summary" }, { target: "description", linkId: "notes" }, { target: "type", value: "bug" }], labels: ["from-form"] })],
};
r = await req(A, "PUT", `Questionnaire/${mid}`, mapped);
expect("create a form that creates issues", r.status, 201, r.json);
const counter = async () => (await req(null, "GET", "Group/proj-sig", undefined, { "cache-control": "no-cache" })).json.extension.find((e: any) => e.url === EXT.issueCounter)?.valueInteger;
const c0 = await counter();
r = await req(null, "POST", "QuestionnaireResponse", { resourceType: "QuestionnaireResponse", questionnaire: `${murl}|1`, status: "completed", item: [{ linkId: "summary", answer: [{ valueString: "Anonymous bug from proxy test" }] }, { linkId: "notes", answer: [{ valueString: "details" }] }] });
expect("anonymous bug report", r.status, 201, r.json);
const qBug = r.json;
const issueRef = qBug.extension?.find((e: any) => e.url === EXT_FORM.responseIssue)?.valueReference?.reference;
assert("the response links to the new issue (response-issue)", /^Task\/[^/]+$/.test(issueRef ?? ""), issueRef);
const made = issueRef ? (await req(null, "GET", issueRef)).json : {};
assert("the issue is in the mapped space with the next key", made.groupIdentifier?.value === "SIG" && made.identifier?.find((i: any) => i.system === SYS_ISSUE_KEY)?.value === `SIG-${c0 + 1}` && (await counter()) === c0 + 1,
  `${made.identifier?.[0]?.value} counter ${c0}`);
assert("summary, type and labels come from the mapping", made.description === "Anonymous bug from proxy test" && made.code?.coding?.[0]?.code === "bug" && made.extension?.some((e: any) => e.url === EXT.label && e.valueCoding?.code === "from-form"));
assert("the issue links back to the response", made.extension?.some((e: any) => e.url === EXT.link && e.extension?.find((x: any) => x.url === "target")?.valueReference?.reference === `QuestionnaireResponse/${qBug.id}`));
assert("no reporter for an anonymous report", !made.requester);
prov = issueRef ? await provFor(issueRef) : [];
assert("the issue has a CREATE Provenance with agent “Anonymous”", prov.length === 1 && prov[0].activity.coding[0].code === "CREATE" && prov[0].agent[0].who.display === "Anonymous");
r = await req(A, "POST", "QuestionnaireResponse", { resourceType: "QuestionnaireResponse", questionnaire: `${murl}|1`, status: "in-progress", item: [{ linkId: "summary", answer: [{ valueString: "Signed-in bug" }] }] });
expect("signed-in draft bug report", r.status, 201, r.json);
let qBug2 = r.json;
assert("a draft creates no issue", !qBug2.extension && (await counter()) === c0 + 1);
r = await req(A, "PUT", `QuestionnaireResponse/${qBug2.id}`, { ...qBug2, status: "completed" });
expect("submitting the draft", r.status, 200, r.json);
qBug2 = r.json;
const issue2 = qBug2.extension?.find((e: any) => e.url === EXT_FORM.responseIssue)?.valueReference?.reference;
const made2 = issue2 ? (await req(null, "GET", issue2)).json : {};
assert("…creates the issue, reported by the author", made2.requester?.reference === `Practitioner/${A}` && made2.identifier?.[0]?.value === `SIG-${c0 + 2}`, made2.identifier?.[0]?.value);
r = await req(A, "PUT", `QuestionnaireResponse/${qBug2.id}`, { ...qBug2, status: "amended", extension: undefined });
expect("amending it", r.status, 200, r.json);
assert("…creates no second issue and keeps the link", (await counter()) === c0 + 2 && r.json.extension?.[0]?.valueReference?.reference === issue2);
r = await req(B, "DELETE", issue2!);
expect("deleting the issue (anyone may delete an issue)", r.status, 200, r.json);
assert("…drops the response's link to it in the same transaction", !(await req(null, "GET", `QuestionnaireResponse/${qBug2.id}`)).json.extension);

// Reads and $validate stay open.
expect("Questionnaire/$validate needs no account", (await req(null, "POST", "Questionnaire/$validate", { ...f2, meta: undefined })).status, 200);
expect("QuestionnaireResponse/$validate needs no account", (await req(null, "POST", "QuestionnaireResponse/$validate", { ...qReq, meta: undefined })).status, 200);
r = await req(null, "GET", `Questionnaire?url=${encodeURIComponent(furl)}`);
expect("search forms by url", r.status, 200);
assert("…finds both versions", r.json.total === 2 || r.json.entry?.length === 2);

// Clean up: the issue + response pairs go together (they refer to each other).
console.log("# Clean up forms");
r = await req(A, "POST", "", tx([{ request: { method: "DELETE", url: issueRef! } }, { request: { method: "DELETE", url: `QuestionnaireResponse/${qBug.id}` } }]));
expect("delete an issue with the response that created it", r.status, 200, r.json);
r = await req(A, "POST", "", tx([{ request: { method: "DELETE", url: `Task/${ask.id}` } }, { request: { method: "DELETE", url: `QuestionnaireResponse/${qReq.id}` } }]));
expect("form owner deletes a request with its response", r.status, 200, r.json);
for (const id of [q1.id, qBug2.id]) expect(`author deletes QuestionnaireResponse/${id}`, (await req(A, "DELETE", `QuestionnaireResponse/${id}`)).status, 200);
for (const id of [v2id, fid, oid, mid]) expect(`owner deletes Questionnaire/${id} (no responses left)`, (await req(A, "DELETE", `Questionnaire/${id}`)).status, 200);

// ---- connectathon: lead members, decision issues, connectathon forms ----
// Needs the connectathon import (scripts/import-connectathon.ts) on the server.
console.log("# Connectathon");
const SIA = "smart-imaging-2027-01-track";
{
  const g = (await req(null, "GET", `Group/${SIA}`)).json;
  const role = (code: string, url = CAT_EXT_GROUP.memberRole) => ({ extension: [{ url, valueCode: code }], entity: { reference: "Practitioner/u-importer" } });
  const base = (g.member || []).filter((m: any) => m.entity?.reference !== "Practitioner/u-importer");
  r = await req(B, "PUT", `Group/${SIA}`, { ...g, member: [...base, role("lead")] }, { "if-match": `W/"${g.meta.versionId}"` });
  expect("add a member with member-role lead to a track", r.status, 200, r.json);
  const g2 = r.json;
  expect("member-role with an unknown role", (await req(B, "PUT", `Group/${SIA}`, { ...g2, member: [...base, role("boss")] })).status, 403);
  expect("another extension on a member", (await req(B, "PUT", `Group/${SIA}`, { ...g2, member: [...base, role("lead", `${NS}/StructureDefinition/anything`)] })).status, 403);
  expect("member-role on a non-Practitioner member", (await req(B, "PUT", `Group/${SIA}`, { ...g2, member: [...base, { ...role("lead"), entity: { reference: "Group/cat44" } }] })).status, 403);
  expect("change a track's event (part-of-event)", (await req(B, "PUT", `Group/${SIA}`, { ...g2, extension: g2.extension.map((e: any) => (e.url === CAT_EXT_GROUP.partOfEvent ? { url: e.url, valueReference: { reference: "Group/cat44" } } : e)) })).status, 403);
  expect("create a track Group", (await req(B, "POST", "Group", { ...g2, id: undefined, meta: undefined, identifier: [{ system: SYS_SPACE_KEY, value: "PWN" }] })).status, 403);
  r = await req(A, "PUT", `Group/${SIA}`, { ...g2, member: base }, { "if-match": `W/"${g2.meta.versionId}"` });
  expect("remove the lead member again", r.status, 200, r.json);
}
{
  // A decision issue in the track space, created as the app does (counter bump + Task POST).
  const g = (await req(null, "GET", `Group/${SIA}`)).json;
  const k = (g.extension.find((e: any) => e.url === EXT.issueCounter)?.valueInteger ?? 0) + 1;
  const gb = { ...g, extension: g.extension.filter((e: any) => e.url !== EXT.issueCounter).concat({ url: EXT.issueCounter, valueInteger: k }) };
  const dec = {
    resourceType: "Task", status: "ready", intent: "order", priority: "routine", description: "proxy test decision",
    code: { coding: [{ system: CS_ISSUE_TYPE, code: "decision", display: "Decision" }] },
    identifier: [{ system: SYS_ISSUE_KEY, value: `SIA-${k}` }], groupIdentifier: { system: SYS_SPACE_KEY, value: "SIA" },
  };
  r = await req(A, "POST", "", tx([
    { resource: gb, request: { method: "PUT", url: `Group/${SIA}`, ifMatch: `W/"${g.meta.versionId}"` } },
    { fullUrl: "urn:uuid:7b0b4f43-58c6-4b6e-9d0b-5b0ad1a8a0d1", resource: dec, request: { method: "POST", url: "Task" } },
  ]), { prefer: "return=representation" });
  expect("create a decision issue in a track space", r.status, 200, r.json);
  const d = r.json.entry?.[1]?.resource;
  const found = (await req(null, "GET", `Task?code=${encodeURIComponent(`${CS_ISSUE_TYPE}|decision`)}&group-identifier=SIA&_elements=id`, undefined, { "cache-control": "no-cache" })).json;
  assert("Task?code=…|decision finds it", (found.entry || []).some((e: any) => e.resource.id === d?.id));
  if (d) expect("delete the decision issue", (await req(A, "DELETE", `Task/${d.id}`)).status, 200);
}
{
  // Connectathon forms are generated by the import, not edited through the proxy.
  const tp = (await req(null, "GET", `Questionnaire?url=${encodeURIComponent(Q_URL.trackPage)}`)).json.entry?.[0]?.resource;
  expect("edit the Track page form", (await req(A, "PUT", `Questionnaire/${tp.id}`, { ...tp, title: "pwned" })).status, 403);
  expect("delete the Track page form", (await req(A, "DELETE", `Questionnaire/${tp.id}`)).status, 403);
  expect("add a version of the Track page form", (await req(A, "POST", "Questionnaire", { ...tp, id: undefined, meta: undefined, version: "99" })).status, 403);
  expect("create a new form claiming to be a connectathon form", (await req(A, "POST", "Questionnaire", { ...tp, id: undefined, meta: undefined, url: undefined })).status, 403);

  // Shared pages (track page, event page, report-out): any account amends; one per subject; author kept.
  const subject = { reference: "Group/proj-sig" };
  const page = (status: string, text: string) => ({ resourceType: "QuestionnaireResponse", questionnaire: Q_URL.trackPage, status, subject, item: [{ linkId: "title", answer: [{ valueString: text }] }] });
  expect("anonymous track page", (await req(null, "POST", "QuestionnaireResponse", page("completed", "anon"))).status, 401);
  expect("track page without a Group subject", (await req(A, "POST", "QuestionnaireResponse", { ...page("completed", "x"), subject: { reference: "Practitioner/u-you" } })).status, 422);
  r = await req(A, "POST", "QuestionnaireResponse", page("completed", "Proxy test track"));
  expect("create a track page for a Group", r.status, 201, r.json);
  const tp1 = r.json;
  expect("a second track page for the same Group", (await req(B, "POST", "QuestionnaireResponse", page("completed", "dup"))).status, 409);
  r = await req(B, "PUT", `QuestionnaireResponse/${tp1.id}`, { ...tp1, status: "amended", item: [{ linkId: "title", answer: [{ valueString: "Proxy test track (edited by B)" }] }] }, { "if-match": `W/"${tp1.meta.versionId}"` });
  expect("another account amends the shared track page", r.status, 200, r.json);
  const tp2 = r.json;
  assert("…author stays the original author", tp2.author?.reference === `Practitioner/${A}`, tp2.author?.reference);
  assert("…and the Provenance names the editor", (await provFor(`QuestionnaireResponse/${tp1.id}`)).some((p: any) => p.target[0].reference.endsWith(`/_history/${tp2.meta.versionId}`) && p.agent[0].who.reference === `Practitioner/${B}`));
  expect("anonymous amend of a track page", (await req(null, "PUT", `QuestionnaireResponse/${tp1.id}`, { ...tp2, status: "amended" })).status, 401);
  expect("move a track page to another subject", (await req(B, "PUT", `QuestionnaireResponse/${tp1.id}`, { ...tp2, status: "amended", subject: { reference: "Group/cat44" } })).status, 403);
  expect("someone else deletes the shared track page", (await req(B, "DELETE", `QuestionnaireResponse/${tp1.id}`)).status, 403);
  expect("its author deletes it", (await req(A, "DELETE", `QuestionnaireResponse/${tp1.id}`)).status, 200);
  r = await req(A, "POST", "QuestionnaireResponse", { ...page("in-progress", ""), questionnaire: Q_URL.reportOut, item: [] });
  expect("create a report-out draft for a Group", r.status, 201, r.json);
  const ro = r.json;
  r = await req(B, "PUT", `QuestionnaireResponse/${ro.id}`, { ...ro, status: "completed" });
  expect("another account submits the shared report-out", r.status, 200, r.json);
  expect("its author deletes the report-out", (await req(A, "DELETE", `QuestionnaireResponse/${ro.id}`)).status, 200);
  const evp = (await req(null, "GET", `QuestionnaireResponse?questionnaire=${encodeURIComponent(Q_URL.eventPage)}&subject=Group/cat44`)).json.entry?.[0]?.resource;
  expect("a second event page for an event", (await req(A, "POST", "QuestionnaireResponse", { ...evp, id: undefined, meta: undefined })).status, 409);

  // Participation: any account signs up; only the author edits.
  const part = { resourceType: "QuestionnaireResponse", questionnaire: participationUrl(SIA), status: "completed", subject: { reference: `Group/${SIA}` }, item: [{ linkId: "org", answer: [{ valueString: "Proxy Test Org" }] }, { linkId: "system", answer: [{ valueString: "Proxy Test System" }] }] };
  expect("anonymous sign-up", (await req(null, "POST", "QuestionnaireResponse", part)).status, 401);
  r = await req(A, "POST", "QuestionnaireResponse", part);
  expect("sign up a system", r.status, 201, r.json);
  const p1 = r.json;
  expect("someone else edits the sign-up", (await req(B, "PUT", `QuestionnaireResponse/${p1.id}`, { ...p1, status: "amended" })).status, 403);
  expect("its author amends the sign-up", (await req(A, "PUT", `QuestionnaireResponse/${p1.id}`, { ...p1, status: "amended" })).status, 200);
  expect("someone else deletes the sign-up", (await req(B, "DELETE", `QuestionnaireResponse/${p1.id}`)).status, 403);
  expect("its author deletes the sign-up", (await req(A, "DELETE", `QuestionnaireResponse/${p1.id}`)).status, 200);

  // Result: any account records one; only the author updates it.
  const res = { resourceType: "QuestionnaireResponse", questionnaire: resultUrl(SIA), status: "completed", subject: { reference: `Group/${SIA}` }, item: [{ linkId: "result", answer: [{ valueCoding: { system: `${resultUrl(SIA)}/answers`, code: "pass", display: "Pass" } }] }] };
  expect("anonymous result", (await req(null, "POST", "QuestionnaireResponse", res)).status, 401);
  r = await req(B, "POST", "QuestionnaireResponse", res);
  expect("record a result", r.status, 201, r.json);
  const r1 = r.json;
  r = await req(A, "POST", "QuestionnaireResponse", res);
  expect("a second result for the same track (results are not shared pages)", r.status, 201, r.json);
  const r2 = r.json;
  expect("someone else updates the result", (await req(A, "PUT", `QuestionnaireResponse/${r1.id}`, { ...r1, status: "amended" })).status, 403);
  expect("its author updates the result", (await req(B, "PUT", `QuestionnaireResponse/${r1.id}`, { ...r1, status: "amended" })).status, 200);
  expect("its author deletes the result", (await req(B, "DELETE", `QuestionnaireResponse/${r1.id}`)).status, 200);
  if (r2?.id) expect("…and the other one", (await req(A, "DELETE", `QuestionnaireResponse/${r2.id}`)).status, 200);
}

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
