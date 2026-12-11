// One-off migration for resolutions ("Won't do" and friends).
//   1. Creates the Task `resolution` SearchParameter (Task.statusReason).
//   2. Re-reads GitHub's state_reason for every closed imported issue and turns
//      "not planned" / "duplicate" into Task.status = cancelled + statusReason.
// Writes go straight to HAPI, like scripts/import.ts, so the new versions carry no
// modified-by and show as "System (import)" in history. Safe to re-run.
// usage: bun scripts/migrate-resolution.ts http://localhost:8080/fhir   (needs an authenticated gh CLI)
import { CS_RESOLUTION, EXT, RESOLUTIONS, SYS_SOURCE, type Resolution } from "../src/model";

const FHIR = process.argv[2] ?? "http://localhost:8080/fhir";

async function fhir(method: string, path: string, body?: any, headers: Record<string, string> = {}) {
  const r = await fetch(`${FHIR}/${path}`, {
    method,
    headers: { "content-type": "application/fhir+json", accept: "application/fhir+json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${text.slice(0, 2000)}`);
  return text ? JSON.parse(text) : null;
}

const spId = "task-resolution";
await fhir("PUT", `SearchParameter/${spId}`, {
  resourceType: "SearchParameter", id: spId, url: `${EXT.sprint.replace("/StructureDefinition/sprint", "")}/SearchParameter/${spId}`,
  name: "resolution", status: "active", description: "Resolution of a Done issue (done, wontdo, duplicate, cannotreproduce)",
  code: "resolution", base: ["Task"], type: "token", expression: "Task.statusReason",
});
console.log("search parameter ok; waiting for HAPI to pick it up");
await Bun.sleep(15000);

const GH: Record<string, Resolution> = { not_planned: "wontdo", duplicate: "duplicate" };
const tasks: any[] = [];
for (let url = "Task?status=completed&_count=500"; url;) {
  const b = await fhir("GET", url);
  tasks.push(...(b.entry || []).map((e: any) => e.resource));
  url = b.link?.find((l: any) => l.relation === "next")?.url?.replace(/^.*?\/fhir\//, "");
}
let changed = 0;
for (const t of tasks) {
  const src: string | undefined = t.identifier?.find((i: any) => i.system === SYS_SOURCE)?.value;
  const m = src?.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/);
  if (!m) continue;
  const p = Bun.spawnSync(["gh", "api", `repos/${m[1]}/issues/${m[2]}`, "--jq", ".state_reason"]);
  const reason = GH[p.stdout.toString().trim()];
  if (!reason) continue;
  const res = RESOLUTIONS.find((r) => r.id === reason)!;
  t.status = res.taskStatus;
  t.statusReason = { coding: [{ system: CS_RESOLUTION, code: res.id, display: res.name }], text: res.name };
  t.extension = (t.extension || []).filter((e: any) => e.url !== EXT.modifiedBy);
  await fhir("PUT", `Task/${t.id}`, t, { "if-match": `W/"${t.meta.versionId}"` });
  console.log(`${t.id}: ${res.name}`);
  changed++;
}
console.log(`checked ${tasks.length} completed Tasks, set ${changed} to cancelled`);
