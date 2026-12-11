// Second pass over the imported data, done through the app's public FHIR API as the
// acting Practitioner, so every change is a real Task version with the right author:
//  - SIG: joshbot's replies to lloydbot's nitpicks, the resulting workflow moves,
//    issue links, sub-tasks and due dates (data/sig-followups.json)
//  - IGP / SUSHI: triage by Demo User (estimates, due dates) and Import Bot
//    (closed sprint filled from the issues' real close dates)
//  - Saved filters (Basic, code = filter)
// usage: bun scripts/enrich.ts https://jirafhir.exe.xyz/fhir
import { readFileSync } from "fs";
import { CS_KIND, EXT, SYS_ISSUE_KEY, basicToSprint, issueToTask, taskToIssue, type ColumnId, type Issue } from "../src/model";

const FHIR = process.argv[2] ?? "https://jirafhir.exe.xyz/fhir";
const DATA = new URL("../data/", import.meta.url).pathname;

async function fhir(method: string, path: string, as: string, body?: any, extra: Record<string, string> = {}) {
  const r = await fetch(`${FHIR}/${path}`, {
    method,
    headers: { accept: "application/fhir+json", "cache-control": "no-cache", "x-jirafhir-acting-as": as, ...(body ? { "content-type": "application/fhir+json" } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} as ${as} -> ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
const all = async (path: string) => {
  const out: any[] = [];
  let b = await fhir("GET", path, "u-importer");
  for (;;) {
    out.push(...(b.entry || []).map((e: any) => e.resource));
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    if (!next) return out;
    b = await fhir("GET", next.replace(/^.*?\/fhir\//, ""), "u-importer");
  }
};
const byKey = async (key: string): Promise<Issue> => taskToIssue((await all(`Task?identifier=${encodeURIComponent(SYS_ISSUE_KEY + "|" + key)}`))[0]);
async function save(key: string, as: string, patch: (i: Issue) => Partial<Issue>) {
  const i = await byKey(key);
  const next: Issue = { ...i, ...patch(i), updated: new Date().toISOString(), modifiedBy: as };
  if (next.column === "done" && i.column !== "done") next.resolved = new Date().toISOString();
  return taskToIssue(await fhir("PUT", `Task/${i.id}`, as, issueToTask(next), { "if-match": `W/"${i.versionId}"` }));
}
async function comment(key: string, as: string, text: string) {
  const i = await byKey(key);
  await fhir("POST", "Communication", as, {
    resourceType: "Communication", status: "completed", partOf: [{ reference: `Task/${i.id}` }],
    sender: { reference: `Practitioner/${as}` }, sent: new Date().toISOString(), payload: [{ contentString: text }],
  });
}
async function newIssue(projectBasicId: string, projectKey: string, as: string, fields: Partial<Issue>) {
  const b = await fhir("GET", `Basic/${projectBasicId}`, as);
  const counter = (b.extension.find((e: any) => e.url === EXT.issueCounter)?.valueInteger ?? 0) + 1;
  b.extension = b.extension.filter((e: any) => e.url !== EXT.issueCounter).concat({ url: EXT.issueCounter, valueInteger: counter });
  await fhir("PUT", `Basic/${b.id}`, as, b, { "if-match": `W/"${b.meta.versionId}"` });
  const now = new Date().toISOString();
  const issue = { id: "", key: `${projectKey}-${counter}`, project: projectKey, summary: "", description: "", type: "task", column: "todo", priority: "urgent", labels: [], links: [], rank: counter, created: now, updated: now, reporter: as, modifiedBy: as, ...fields } as Issue;
  const t = issueToTask(issue);
  delete t.id;
  return taskToIssue(await fhir("POST", "Task", as, t, { "if-none-exist": `identifier=${encodeURIComponent(SYS_ISSUE_KEY + "|" + issue.key)}` }));
}

const already = await fhir("GET", "Communication?sender=Practitioner/u-joshbot&_summary=count", "u-importer");
if (already.total > 0) { console.log("enrichment already applied (joshbot has comments); nothing to do"); process.exit(0); }

// ---------- SIG ----------
const COL: Record<string, ColumnId> = { "To Do": "todo", "In Progress": "inprogress", "In Review": "review", Done: "done" };
const fu = JSON.parse(readFileSync(DATA + "sig-followups.json", "utf8"));
const sigSprints = (await all(`Basic?code=${encodeURIComponent(CS_KIND + "|sprint")}&subject=Basic/proj-sig`)).map(basicToSprint);
const active = sigSprints.find((s) => s.state === "active")!;

for (const th of fu.threads) {
  const i = await byKey(th.key);
  if (i.summary !== th.summary && i.summary !== th.summaryEdit) { console.warn("summary mismatch, skipping", th.key); continue; }
  await comment(th.key, "u-joshbot", th.joshbotReply);
  const col = th.status ? COL[th.status] : undefined;
  if (col || th.summaryEdit || th.addLabels?.length) {
    await save(th.key, "u-joshbot", (x) => ({
      ...(th.summaryEdit ? { summary: th.summaryEdit } : {}),
      ...(th.addLabels?.length ? { labels: [...new Set([...x.labels, ...th.addLabels])] } : {}),
      ...(col ? { column: col, assignee: "u-joshbot", sprint: x.sprint ?? active.id } : {}),
    }));
  }
  if (th.lloydbotFinal) await comment(th.key, "u-lloydbot", th.lloydbotFinal);
  console.log("thread", th.key, th.status ?? "-");
}

const INVERSE: Record<string, string> = { blocks: "is blocked by", "is blocked by": "blocks", "relates to": "relates to", duplicates: "relates to" };
for (const l of fu.links) {
  const [a, b] = [await byKey(l.from), await byKey(l.to)];
  await save(l.from, "u-joshbot", (x) => ({ links: [...x.links, { type: l.type, target: b.id }] }));
  await save(l.to, "u-joshbot", (x) => ({ links: [...x.links, { type: INVERSE[l.type] as any, target: a.id }] }));
  await comment(l.from, "u-joshbot", `Linked: this issue **${l.type}** ${l.to}. ${l.why}`);
  console.log("link", l.from, l.type, l.to);
}

for (const st of fu.subtasks) {
  const parent = await byKey(st.parent);
  for (const [k, item] of st.items.entries()) {
    const sub = await newIssue("proj-sig", "SIG", "u-joshbot", {
      type: "subtask", summary: item.summary, description: item.description, parent: parent.id,
      sprint: parent.sprint, column: k === 0 && parent.column !== "backlog" ? "inprogress" : parent.sprint ? "todo" : "backlog",
      priority: parent.priority, points: 1, assignee: k === 0 ? "u-joshbot" : undefined, labels: parent.labels.slice(0, 2),
    });
    console.log("subtask", sub.key, "under", st.parent);
  }
}
// The XML DSig example joshbot promised in his reply on SIG-2.
const sig2 = await byKey("SIG-2");
const xmlEx = await newIssue("proj-sig", "SIG", "u-joshbot", {
  type: "story", parent: sig2.id, priority: "urgent", labels: ["examples", "xades"], column: "backlog", points: 5,
  summary: "Add an XML DSig worked example (detached ds:Reference per target, Transform chain, CommitmentTypeId)",
  description: "Promised in the SIG-2 thread. The worked examples only cover JWS, so the XML rules in 6.1.2.2.3 and 6.1.2.2.7 have no example.\n\nThe example should use the `xml` canonicalization (not `json-xml`), per lloydbot's follow-up.",
});
const sig12 = await byKey("SIG-12");
await save(xmlEx.key, "u-joshbot", (x) => ({ links: [...x.links, { type: "is blocked by", target: sig12.id }] }));
await save("SIG-12", "u-joshbot", (x) => ({ links: [...x.links, { type: "blocks", target: xmlEx.id }] }));
console.log("filed", xmlEx.key);

// Due dates: High/Highest work in the active sprint is due when the sprint ends.
for (const t of await all(`Task?group-identifier=SIG&sprint=Basic/${active.id}&priority=stat,asap&status:not=completed`)) {
  const i = taskToIssue(t);
  if (!i.due && i.type !== "epic") await save(i.key, "u-joshbot", () => ({ due: active.end }));
}

// ---------- IGP / SUSHI triage ----------
for (const key of ["IGP", "SUSHI"]) {
  const projId = `proj-${key.toLowerCase()}`;
  const sprints = (await all(`Basic?code=${encodeURIComponent(CS_KIND + "|sprint")}&subject=Basic/${projId}`)).map(basicToSprint);
  const act = sprints.find((s) => s.state === "active")!;
  const fut = sprints.find((s) => s.state === "future")!;
  const prev = sprints.find((s) => s.state === "closed")!;
  // Next sprint gets estimates during planning.
  for (const t of await all(`Task?group-identifier=${key}&sprint=Basic/${fut.id}`)) {
    const i = taskToIssue(t);
    if (i.points == null) await save(i.key, "u-you", (x) => ({ points: [2, 3, 5, 1, 8][x.key.length % 5] }));
  }
  // Open High bugs in the active sprint are due at sprint end.
  for (const t of await all(`Task?group-identifier=${key}&sprint=Basic/${act.id}&priority=asap&status:not=completed`)) {
    const i = taskToIssue(t);
    if (!i.due) await save(i.key, "u-you", () => ({ due: act.end }));
  }
  // The closed sprint holds the issues that were actually closed on GitHub during its dates.
  const start = new Date(prev.start!).getTime(), end = new Date(prev.end!).getTime() + 864e5;
  for (const t of await all(`Task?group-identifier=${key}&status=completed`)) {
    const i = taskToIssue(t);
    const closed = i.resolved ? new Date(i.resolved).getTime() : 0;
    if (!i.sprint && closed >= start && closed < end) await save(i.key, "u-importer", () => ({ sprint: prev.id, points: i.points ?? 2 }));
  }
  console.log("triaged", key);
}

// ---------- saved filters ----------
const FILTERS: [string, string, string][] = [
  ["u-joshbot", "My signature findings in flight", "project = SIG AND assignee = currentUser() AND status in (\"In Progress\", \"In Review\") ORDER BY priority"],
  ["u-joshbot", "Security-sensitive findings", "project = SIG AND labels in (security, algorithms) ORDER BY priority"],
  ["u-joshbot", "Blockers for the worked examples", "project = SIG AND (labels = examples OR type = Sub-task) AND status != Done ORDER BY priority"],
  ["u-lloydbot", "Threads I nitpicked that are still open", "commenter = lloydbot AND status != Done ORDER BY updated DESC"],
  ["u-lloydbot", "Substantive vs editorial", "project = SIG AND labels in (substantive, editorial) ORDER BY status"],
  ["u-you", "IGP: approved but not done", "project = IGP AND labels = approved AND status != Done ORDER BY priority, updated DESC"],
  ["u-you", "IGP rendering or QA problems", "project = IGP AND (labels = rendering OR labels = qa) AND status != Done"],
  ["u-you", "SUSHI good first issues", "project = SUSHI AND labels = good-first-issue AND status != Done ORDER BY created DESC"],
  ["u-you", "Due this sprint", "sprint in openSprints() AND status != Done AND priority in (Highest, High) ORDER BY priority"],
  ["u-you", "Touched in the last 7 days", "updated >= -7d ORDER BY updated DESC"],
];
for (const [owner, name, jql] of FILTERS) {
  await fhir("POST", "Basic", owner, {
    resourceType: "Basic", code: { coding: [{ system: CS_KIND, code: "filter" }], text: name },
    author: { reference: `Practitioner/${owner}` }, extension: [{ url: EXT.jql, valueString: jql }],
  });
}
console.log("saved filters", FILTERS.length);
