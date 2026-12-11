// One-off migration for two-sided issue links and the new SearchParameters (link-target, due,
// rank, and priority-order / status-order, which make ORDER BY priority and status sort by meaning).
//  1. PUT every SearchParameter in search-params.ts (idempotent).
//  2. Links used to be written on both issues (enrich.ts did that). Now a link is stored
//     once and the other side is found with `Task?link-target=Task/x`, so the mirrored copy
//     is dropped: "blocks" is kept over "is blocked by", "duplicates" over the "relates to"
//     enrich.ts wrote back, and of two "relates to" the one on the smaller id. Each change
//     is a normal PUT with If-Match, recorded as made by Import Bot.
//  3. HAPI only indexes resources when they are written, so `$reindex` all Tasks and wait.
// Talks to HAPI directly (the public proxy allows neither SearchParameter writes nor $reindex).
// usage: bun scripts/migrate-links.ts http://localhost:8080/fhir [--dry-run]
import { LINK_INVERSE, issueToTask, taskToIssue, type Issue, type IssueLink } from "../src/model";
import { SEARCH_PARAMS, searchParameter } from "./search-params";

const FHIR = process.argv[2] ?? "http://localhost:8080/fhir";
const DRY = process.argv.includes("--dry-run");

async function fhir(method: string, path: string, body?: any, extra: Record<string, string> = {}) {
  const r = await fetch(`${FHIR}/${path}`, {
    method,
    headers: { accept: "application/fhir+json", "cache-control": "no-cache", ...(body ? { "content-type": "application/fhir+json" } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 500)}`);
  return t ? JSON.parse(t) : null;
}
const all = async (path: string) => {
  const out: any[] = [];
  let b = await fhir("GET", path);
  for (;;) {
    out.push(...(b.entry || []).map((e: any) => e.resource));
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    if (!next) return out;
    b = await fhir("GET", next.replace(/^.*?\/fhir\//, ""));
  }
};

// ---- 1. search parameters ----
if (!DRY) {
  for (const sp of SEARCH_PARAMS) await fhir("PUT", `SearchParameter/${sp.id}`, searchParameter(sp));
  console.log(`PUT ${SEARCH_PARAMS.length} SearchParameters; waiting for HAPI to load them`);
  await Bun.sleep(20000);
}

// ---- 2. drop mirrored link copies ----
const issues = new Map((await all("Task?_count=1000")).map((t) => [t.id, taskToIssue(t)]));
const PREFER: IssueLink["type"][] = ["blocks", "duplicates", "relates to", "is duplicated by", "is blocked by"];
const drop = new Map<string, IssueLink[]>(); // issue id -> links to remove
for (const a of issues.values()) for (const la of a.links) {
  const b = issues.get(la.target);
  const lb = b?.links.find((l) => l.target === a.id && (l.type === LINK_INVERSE[la.type] || (l.type === "relates to" && la.type === "duplicates")));
  if (!b || !lb) continue;
  const keepA = PREFER.indexOf(la.type) < PREFER.indexOf(lb.type) || (la.type === lb.type && a.id < b.id);
  if (keepA) drop.set(b.id, [...(drop.get(b.id) ?? []), lb]);
}
for (const [id, links] of drop) {
  const i = issues.get(id)!;
  const kept = i.links.filter((l) => !links.includes(l));
  console.log(`${i.key}: drop ${links.map((l) => `“${l.type} ${issues.get(l.target)?.key}”`).join(", ")} (kept on the other issue)`);
  if (DRY) continue;
  const next: Issue = { ...i, links: kept, modifiedBy: "u-importer", updated: new Date().toISOString() };
  await fhir("PUT", `Task/${id}`, issueToTask(next), { "if-match": `W/"${i.versionId}"` });
}
console.log(`${drop.size} issues had mirrored link copies`);
if (DRY) process.exit(0);

// ---- 3. reindex ----
const job = await fhir("POST", "$reindex", { resourceType: "Parameters", parameter: [{ name: "url", valueString: "Task?" }] }, { prefer: "respond-async" });
const statusUrl = job.issue?.map((x: any) => x.diagnostics).join(" ").match(/\$hapi\.fhir\.reindex-status\?_jobId=[\w-]+/)?.[0];
console.log(`$reindex started: ${statusUrl ?? JSON.stringify(job)}`);
const linked = [...issues.values()].filter((i) => i.links.length && !(drop.get(i.id)?.length === i.links.length)).length;
for (let t = 0; ; t++) {
  // In progress: an OperationOutcome; finished: a batch-response Bundle holding the report.
  const st = statusUrl ? await fhir("GET", statusUrl) : null;
  const status: string = (st?.issue ?? st?.entry?.[0]?.response?.outcome?.issue)?.[0]?.diagnostics ?? "";
  const indexed = (await fhir("GET", "Task?link-target:missing=false&_summary=count")).total;
  console.log(`  ${status.split("\n").filter((l) => /job|Duration|Changed/.test(l)).join("; ")} · ${indexed} of ${linked} Tasks with links indexed`);
  if (!/progress|not yet started/i.test(status) && indexed >= linked) break;
  if (t > 120) throw new Error("reindex did not finish within 20 minutes; check the HAPI logs");
  await Bun.sleep(10000);
}
console.log("done: Task?link-target=Task/<id> now finds the inward side of each link");
