// Loads projects, users, sprints, issues and comments into the FHIR server.
// usage: bun scripts/import.ts http://localhost:8080/fhir
import { readFileSync } from "fs";
import {
  CS_KIND, EXT, SYS_PROJECT_KEY, SYS_SOURCE, issueToTask, sprintToBasic,
  type ColumnId, type Issue, type IssueType, type Resolution, type Sprint,
} from "../src/model";

const FHIR = process.argv[2] ?? "http://localhost:8080/fhir";
const RAW = new URL("../data/raw/", import.meta.url).pathname;
const MAX_BODY = 20000;

async function fhir(method: string, path: string, body?: any) {
  const r = await fetch(`${FHIR}/${path}`, {
    method,
    headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${text.slice(0, 2000)}`);
  return text ? JSON.parse(text) : null;
}

async function transaction(resources: any[], size = 100) {
  for (let i = 0; i < resources.length; i += size) {
    const chunk = resources.slice(i, i + size);
    await fhir("POST", "", {
      resourceType: "Bundle",
      type: "transaction",
      entry: chunk.map((r) => ({ resource: r, request: { method: "PUT", url: `${r.resourceType}/${r.id}` } })),
    });
  }
}

// ---- search parameters (must exist before Tasks are indexed) ----
const searchParams = [
  { id: "task-sprint", code: "sprint", type: "reference", expression: `Task.extension('${EXT.sprint}').value`, target: ["Basic"], description: "Sprint the issue is planned into" },
  { id: "task-summary", code: "summary", type: "string", expression: "Task.description", description: "Issue summary text" },
  { id: "task-note", code: "text", type: "string", expression: "Task.description | Task.note.text", description: "Summary or description text" },
  { id: "task-label", code: "label", type: "token", expression: `Task.extension('${EXT.label}').value`, description: "Issue label" },
  { id: "task-resolution", code: "resolution", type: "token", expression: "Task.statusReason", description: "Resolution of a Done issue (done, wontdo, duplicate, cannotreproduce)" },
  { id: "basic-sprint-state", code: "sprint-state", type: "token", expression: `Basic.extension('${EXT.sprintState}').value`, description: "Sprint state (future, active, closed)" },
  { id: "basic-identifier-proj", code: "project-key", type: "token", expression: "Basic.identifier", description: "Project key" },
];
for (const sp of searchParams) {
  await fhir("PUT", `SearchParameter/${sp.id}`, {
    resourceType: "SearchParameter", id: sp.id, url: `${EXT.sprint.replace("/StructureDefinition/sprint", "")}/SearchParameter/${sp.id}`,
    name: sp.code, status: "active", description: sp.description, code: sp.code,
    base: [sp.id.startsWith("basic") ? "Basic" : "Task"], type: sp.type, expression: sp.expression,
    ...(sp.target ? { target: sp.target } : {}),
  });
}
console.log("search parameters ok");
// HAPI picks up new SearchParameters on a short refresh cycle.
await Bun.sleep(15000);

// ---- users ----
const names = new Map<string, string>();
for (const line of readFileSync(RAW + "names.tsv", "utf8").trim().split("\n")) {
  const [login, name] = line.split("\t");
  names.set(login, name || login);
}
const users = new Map<string, any>();
function user(login: string) {
  const id = "gh-" + login.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  if (!users.has(id)) {
    const display = names.get(login) || login;
    users.set(id, {
      resourceType: "Practitioner", id, active: true,
      extension: [{ url: EXT.githubLogin, valueString: login }],
      identifier: [{ system: "https://github.com", value: login }],
      name: [{ text: display }],
      photo: [{ contentType: "image/png", url: `https://avatars.githubusercontent.com/${login}?s=96` }],
    });
  }
  return id;
}
const local = (id: string, name: string) => {
  users.set(id, { resourceType: "Practitioner", id, active: true, name: [{ text: name }] });
  return id;
};
local("u-you", "Demo User");
local("u-securitywg", "HL7 Security WG");
local("u-importer", "Import Bot");
local("u-joshbot", "joshbot");
local("u-lloydbot", "lloydbot");

// ---- projects ----
const projects: any[] = [];
function project(id: string, key: string, name: string, desc: string, color: string, source: string, lead: string, counter: number) {
  projects.push({
    resourceType: "Basic", id,
    code: { coding: [{ system: CS_KIND, code: "project" }] },
    identifier: [{ system: SYS_PROJECT_KEY, value: key }],
    extension: [
      { url: EXT.projectName, valueString: name },
      { url: EXT.projectDesc, valueMarkdown: desc },
      { url: EXT.projectColor, valueString: color },
      { url: EXT.projectSource, valueUrl: source },
      { url: EXT.projectLead, valueReference: { reference: `Practitioner/${lead}` } },
      { url: EXT.issueCounter, valueInteger: counter },
    ],
  });
}

const sprints: Sprint[] = [];
const issues: Issue[] = [];
const comments: any[] = [];
const now = new Date();
const daysAgo = (d: number) => new Date(now.getTime() - d * 864e5).toISOString();

// ---- source 1: our own review of build.fhir.org/signatures.html ----
// data/sig-findings.json was written by a review agent reading the spec text and
// examples directly (no existing tracker tickets were consulted).
{
  const P = "SIG";
  const sigPage = "https://build.fhir.org/signatures.html";
  const findings: any[] = JSON.parse(readFileSync(new URL("../data/sig-findings.json", import.meta.url).pathname, "utf8"));
  project("proj-sig", P, "FHIR Digital Signatures (R6) review",
    `A review of the R6 CI-build [Digital Signatures](${sigPage}) page (Security Work Group, heading for **Normative**).\n\nEach issue quotes the spec text it is about and proposes a resolution. The findings come from reading the page, its examples (including decoding the example JWS and certificate) and the pages it links to. They were filed by joshbot, with follow-up nitpicks from lloydbot, and were not copied from any existing tracker.`,
    "#6E5DC6", sigPage, "u-joshbot", 0);
  sprints.push({ id: "sprint-sig-1", project: "proj-sig", name: "SIG Sprint 1 · Ballot triage", state: "active", start: daysAgo(3).slice(0, 10), end: daysAgo(-11).slice(0, 10), goal: "Triage the High-priority review findings before the next R6 ballot" });
  sprints.push({ id: "sprint-sig-2", project: "proj-sig", name: "SIG Sprint 2 · Examples", state: "future", goal: "Rebuild the worked examples so they verify" });
  const epicIds = new Map<string, string>();
  let n = 0;
  const ordered = [...findings.filter((f) => f.type === "epic"), ...findings.filter((f) => f.type !== "epic")];
  for (const [ix, f] of ordered.entries()) {
    n++;
    const id = `sig-${n}`;
    if (f.type === "epic") epicIds.set(f.summary, id);
    const parent = f.epic ? epicIds.get(f.epic) : undefined;
    const examples = /example/i.test(f.epic ?? "") || (f.labels || []).includes("examples");
    const sprint = f.type === "epic" ? undefined : f.priority === "asap" || f.priority === "stat" ? "sprint-sig-1" : examples ? "sprint-sig-2" : undefined;
    issues.push({
      id, key: `${P}-${n}`, project: P, type: f.type, summary: f.summary,
      description: `${f.section ? `**Section:** ${f.section}\n\n` : ""}${f.description}`,
      column: f.type === "epic" ? "inprogress" : sprint ? "todo" : "backlog", priority: f.priority,
      labels: f.labels || [], links: [], rank: ix, parent, sprint,
      points: f.type === "epic" ? undefined : ({ stat: 5, asap: 3, urgent: 2, routine: 1 } as any)[f.priority],
      created: daysAgo(4), updated: daysAgo(4), reporter: "u-joshbot", source: sigPage,
    });
  }
  // lloydbot's follow-up nitpicks on joshbot's findings (data/sig-lloydbot.json), where present
  const nitsPath = new URL("../data/sig-lloydbot.json", import.meta.url).pathname;
  const nits: { index: number; summary: string; comments: string[] }[] = (await Bun.file(nitsPath).exists()) ? JSON.parse(readFileSync(nitsPath, "utf8")) : [];
  for (const nit of nits) {
    const issue = issues.find((i) => i.project === P && i.summary === nit.summary);
    if (!issue) { console.warn("lloydbot: no issue for", nit.summary); continue; }
    nit.comments.forEach((body, k) => comments.push({
      resourceType: "Communication", id: `c-${issue.id}-lloydbot-${k}`, status: "completed",
      partOf: [{ reference: `Task/${issue.id}` }], sender: { reference: "Practitioner/u-lloydbot" },
      sent: new Date(now.getTime() - (3.5 - k * 0.4 - (nit.index % 7) * 0.05) * 864e5).toISOString(),
      payload: [{ contentString: body }],
    }));
  }
  projects.find((p) => p.id === "proj-sig").extension.find((e: any) => e.url === EXT.issueCounter).valueInteger = n;
}

// ---- sources 2 & 3: GitHub issue trackers ----
const GH_RESOLUTION: Record<string, Resolution> = { COMPLETED: "done", NOT_PLANNED: "wontdo", DUPLICATE: "duplicate" };
type GH = { number: number; title: string; body: string; state: string; stateReason?: string; labels: { name: string }[]; author: { login: string }; assignees: { login: string }[]; createdAt: string; updatedAt: string; closedAt: string | null; comments: { author: { login: string } | null; body: string; createdAt: string }[]; url: string };

function importGithub(opts: { file: string; key: string; projId: string; name: string; desc: string; color: string; repo: string; lead: string; epicLabels: string[]; sprintSize: number }) {
  const data: GH[] = JSON.parse(readFileSync(RAW + opts.file, "utf8"));
  data.sort((a, b) => a.number - b.number);
  const P = opts.key;
  const active = `sprint-${P.toLowerCase()}-active`;
  const next = `sprint-${P.toLowerCase()}-next`;
  sprints.push({ id: `sprint-${P.toLowerCase()}-prev`, project: opts.projId, name: `${P} Sprint 41`, state: "closed", start: daysAgo(24).slice(0, 10), end: daysAgo(11).slice(0, 10), goal: "Clear the triage queue" });
  sprints.push({ id: active, project: opts.projId, name: `${P} Sprint 42`, state: "active", start: daysAgo(10).slice(0, 10), end: daysAgo(-4).slice(0, 10), goal: `Ship the approved ${opts.name} fixes` });
  sprints.push({ id: next, project: opts.projId, name: `${P} Sprint 43`, state: "future" });
  let maxN = 0;

  // epics derived from the most common topical labels
  const epicIds = new Map<string, string>();
  for (const label of opts.epicLabels) {
    const id = `${P.toLowerCase()}-epic-${label.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;
    epicIds.set(label, id);
    issues.push({
      id, key: `${P}-E${epicIds.size}`, project: P, type: "epic", summary: `${label[0].toUpperCase()}${label.slice(1)} work`,
      description: `Groups every ${opts.repo} issue carrying the GitHub label **${label}**.`, column: "inprogress", priority: "urgent",
      labels: [label], links: [], rank: -100 + epicIds.size, created: data[0].createdAt, updated: now.toISOString(), reporter: "u-importer",
    });
  }

  const open = data.filter((d) => d.state === "OPEN");
  const sprintOpen = new Set(open.filter((d) => d.assignees.length || d.labels.some((l) => ["Approved", "bug", "good first issue", "check-fixed"].includes(l.name))).slice(-opts.sprintSize).map((d) => d.number));
  const nextOpen = new Set(open.filter((d) => !sprintOpen.has(d.number)).slice(-5).map((d) => d.number));
  const recentlyClosed = new Set(data.filter((d) => d.state === "CLOSED").sort((a, b) => b.closedAt!.localeCompare(a.closedAt!)).slice(0, 8).map((d) => d.number));

  for (const d of data) {
    maxN = Math.max(maxN, d.number);
    const ln = d.labels.map((l) => l.name);
    const type: IssueType = ln.includes("bug") ? "bug" : ln.includes("enhancement") ? "improvement" : /feature|support|allow|add /i.test(d.title) ? "story" : "task";
    let column: ColumnId = "backlog";
    let sprint: string | undefined;
    if (d.state === "CLOSED") { column = "done"; if (recentlyClosed.has(d.number)) sprint = active; }
    else if (sprintOpen.has(d.number)) {
      sprint = active;
      column = ln.includes("check-fixed") ? "review" : d.assignees.length ? "inprogress" : "todo";
    } else if (nextOpen.has(d.number)) { sprint = next; column = "todo"; }
    const epicLabel = opts.epicLabels.find((l) => ln.includes(l));
    const body = (d.body || "").length > MAX_BODY ? d.body.slice(0, MAX_BODY) + "\n\n…(truncated)" : d.body || "";
    issues.push({
      id: `${P.toLowerCase()}-${d.number}`, key: `${P}-${d.number}`, project: P, type, column,
      priority: ln.includes("bug") ? "asap" : "urgent",
      summary: d.title, description: body,
      labels: ln.map((l) => l.toLowerCase().replace(/\s+/g, "-")),
      reporter: user(d.author.login), assignee: d.assignees[0] ? user(d.assignees[0].login) : undefined,
      sprint, rank: d.number, parent: epicLabel ? epicIds.get(epicLabel) : undefined, links: [],
      // GitHub's "closed as not planned" / "duplicate" become Task.status = cancelled.
      resolution: d.state !== "CLOSED" ? undefined : GH_RESOLUTION[d.stateReason ?? ""] ?? "done",
      points: sprint ? [1, 2, 3, 5, 8][d.number % 5] : undefined,
      created: d.createdAt, updated: d.updatedAt, resolved: d.closedAt ?? undefined, source: d.url,
    });
    d.comments.forEach((c, ix) => {
      if (!c.author) return;
      comments.push({
        resourceType: "Communication", id: `c-${P.toLowerCase()}-${d.number}-${ix}`, status: "completed",
        partOf: [{ reference: `Task/${P.toLowerCase()}-${d.number}` }],
        sender: { reference: `Practitioner/${user(c.author.login)}` }, sent: c.createdAt,
        payload: [{ contentString: c.body.length > MAX_BODY ? c.body.slice(0, MAX_BODY) + "\n\n…(truncated)" : c.body }],
      });
    });
  }
  // "Duplicate of #123" / "see #123" style references become issue links
  for (const i of issues.filter((x) => x.project === P && x.type !== "epic")) {
    const refs = new Set([...i.description.matchAll(/(?:^|\s)#(\d{2,5})\b/g)].map((m) => Number(m[1])));
    for (const r of refs) {
      const target = `${P.toLowerCase()}-${r}`;
      if (target !== i.id && issues.some((x) => x.id === target)) i.links.push({ type: /duplicate/i.test(i.description) ? "duplicates" : "relates to", target });
    }
  }
  project(opts.projId, P, opts.name, opts.desc, opts.color, `https://github.com/${opts.repo}/issues`, user(opts.lead), maxN);
}

importGithub({
  file: "HL7_fhir-ig-publisher.json", key: "IGP", projId: "proj-igp", name: "FHIR IG Publisher", repo: "HL7/fhir-ig-publisher",
  desc: "Issues from the [HL7/fhir-ig-publisher](https://github.com/HL7/fhir-ig-publisher/issues) GitHub tracker: the tool that builds every FHIR Implementation Guide. Issue numbers match GitHub.",
  color: "#E2483D", lead: "grahamegrieve", epicLabels: ["rendering", "QA", "Loader"], sprintSize: 18,
});
importGithub({
  file: "FHIR_sushi.json", key: "SUSHI", projId: "proj-sushi", name: "SUSHI (FSH compiler)", repo: "FHIR/sushi",
  desc: "Issues from the [FHIR/sushi](https://github.com/FHIR/sushi/issues) GitHub tracker: the reference compiler for FHIR Shorthand (FSH). Issue numbers match GitHub.",
  color: "#1F845A", lead: "cmoesel", epicLabels: [], sprintSize: 14,
});

console.log({ users: users.size, projects: projects.length, sprints: sprints.length, issues: issues.length, comments: comments.length });
await transaction([...users.values(), ...projects, ...sprints.map((s) => sprintToBasic(s))]);
console.log("users/projects/sprints loaded");
// epics first so partOf targets exist
issues.sort((a, b) => (a.type === "epic" ? 0 : 1) - (b.type === "epic" ? 0 : 1));
await transaction(issues.map((i) => issueToTask(i)), 10000); // one bundle: links point across issues
console.log("issues loaded");
await transaction(comments);
console.log("comments loaded");
