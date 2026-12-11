// Publishes the conformance resources the data refers to: CodeSystems and ValueSets
// for every coded value, a StructureDefinition for every extension, and an "issue"
// profile on Task. Each canonical URL resolves on this server, e.g.
// https://jirafhir.exe.xyz/fhir/StructureDefinition/sprint is StructureDefinition/sprint.
// Safe to re-run: everything is a PUT with a fixed id.
// usage: bun scripts/conformance.ts http://localhost:8080/fhir
import {
  COLUMNS, CS_COLUMN, CS_ISSUE_TYPE, CS_KIND, CS_LABEL, CS_LINK_TYPE, CS_SPRINT_STATE, EXT, ISSUE_TYPES, NS,
  PROFILE_ISSUE, SYS_ISSUE_KEY, SYS_PROJECT_KEY, SYS_SOURCE,
} from "../src/model";

const FHIR = process.argv[2] ?? "http://localhost:8080/fhir";
const DATE = "2026-12-11";
const PUBLISHER = "JiraFHIR";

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

const idOf = (url: string) => url.split("/").pop()!;
const pascal = (id: string) => id.replace(/(^|[-_ ])(\w)/g, (_, __, c) => c.toUpperCase());
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const common = (url: string, title: string, description: string) => ({
  text: { status: "generated", div: `<div xmlns="http://www.w3.org/1999/xhtml"><p><b>${esc(title)}</b></p><p>${esc(description)}</p></div>` },
  id: idOf(url), url, version: "1.0.0", name: pascal(idOf(url)), title, status: "active",
  experimental: false, date: DATE, publisher: PUBLISHER, description,
});

// ---- CodeSystems and their ValueSets ----
interface Code { code: string; display: string; definition?: string; property?: any[] }
function codeSystem(url: string, title: string, description: string, concept: Code[], extra: any = {}) {
  return { resourceType: "CodeSystem", ...common(url, title, description), caseSensitive: true, valueSet: url.replace("/CodeSystem/", "/ValueSet/"), content: "complete", count: concept.length, concept, ...extra };
}
function valueSet(cs: any) {
  return {
    resourceType: "ValueSet", ...common(cs.valueSet, cs.title, `All codes from the ${cs.title} code system.`),
    compose: { include: [{ system: cs.url }] },
  };
}

const LINK_TYPES: Code[] = [
  { code: "blocks", display: "blocks", definition: "This issue must be finished before the target can be." },
  { code: "is blocked by", display: "is blocked by", definition: "The target must be finished before this issue can be." },
  { code: "relates to", display: "relates to", definition: "The issues are related, with no ordering." },
  { code: "duplicates", display: "duplicates", definition: "This issue reports the same thing as the target." },
];

const codeSystems = [
  codeSystem(CS_KIND, "Kind of Basic resource", "What a Basic resource represents in JiraFHIR, in Basic.code.", [
    { code: "project", display: "Project", definition: "A project: identifier is the project key; extensions hold its name, lead, colour and issue counter." },
    { code: "sprint", display: "Sprint", definition: "A sprint: subject is the project; extensions hold its state, period and goal." },
    { code: "filter", display: "Saved filter", definition: "A saved JQL search: code.text is its name, author its owner, and the jql extension its query." },
  ]),
  codeSystem(CS_ISSUE_TYPE, "Issue type", "Jira issue types, carried in Task.code.",
    ISSUE_TYPES.map((t) => ({ code: t.id, display: t.name }))),
  codeSystem(CS_COLUMN, "Workflow column", "The board column an issue is in, carried in Task.businessStatus. The task-status property is the Task.status it is mirrored into.",
    COLUMNS.map((c) => ({ code: c.id, display: c.name, property: [{ code: "task-status", valueCode: c.taskStatus }, { code: "category", valueCode: c.category }] })),
    { property: [
      { code: "task-status", uri: "http://hl7.org/fhir/task-status", description: "Task.status written alongside this column", type: "code" },
      { code: "category", description: "Jira status category: new, indeterminate or done", type: "code" },
    ] }),
  codeSystem(CS_LINK_TYPE, "Issue link type", "How two issues are linked, in the type part of the issue-link extension.", LINK_TYPES),
  codeSystem(CS_SPRINT_STATE, "Sprint state", "Where a sprint is in its life cycle, in the sprint-state extension.", [
    { code: "future", display: "Future", definition: "Planned, not started." },
    { code: "active", display: "Active", definition: "In progress." },
    { code: "closed", display: "Closed", definition: "Completed." },
  ]),
];
// Labels are free text that people type, so this code system is a fragment: it lists
// the labels in use when this script last ran, and any other code is allowed too.
const labelsInUse = new Set<string>();
for (let url: string | undefined = `Task?_elements=extension&_count=1000`; url;) {
  const b: any = await fhir("GET", url.replace(/^.*?\/fhir\/?/, ""));
  for (const e of b.entry || []) for (const x of e.resource.extension || []) if (x.url === EXT.label && x.valueCoding?.code) labelsInUse.add(x.valueCoding.code);
  url = b.link?.find((l: any) => l.relation === "next")?.url;
}
const labelCs = {
  ...codeSystem(CS_LABEL, "Issue label", "Free-text labels on issues. Any code is allowed: this fragment lists the labels in use when it was last published. Search Task?label=… to find issues with a label.",
    [...labelsInUse].sort().map((code) => ({ code, display: code }))),
  content: "fragment",
};

// ---- extensions ----
type Ctx = "Task" | "Basic" | "Practitioner";
interface ExtDef { url: string; title: string; description: string; context: Ctx; max: "1" | "*"; type: string; targets?: string[]; binding?: string }
const defs: ExtDef[] = [
  { url: EXT.sprint, title: "Sprint", description: "The sprint (a Basic with code sprint) the issue is planned into.", context: "Task", max: "1", type: "Reference", targets: ["Basic"] },
  { url: EXT.points, title: "Story points", description: "Estimate in story points.", context: "Task", max: "1", type: "decimal" },
  { url: EXT.rank, title: "Rank", description: "Order of the issue in the backlog and on the board; lower comes first. A decimal so an issue can be placed between two others without renumbering.", context: "Task", max: "1", type: "decimal" },
  { url: EXT.label, title: "Label", description: "A label on the issue. Repeats, one per label. Searchable as Task?label=.", context: "Task", max: "*", type: "Coding" },
  { url: EXT.modifiedBy, title: "Last modified by", description: "The Practitioner who saved this version. Stamped by the JiraFHIR proxy on every write; the matching Provenance resource is the full audit record.", context: "Task", max: "1", type: "Reference", targets: ["Practitioner"] },
  { url: EXT.projectName, title: "Project name", description: "Display name of the project.", context: "Basic", max: "1", type: "string" },
  { url: EXT.projectDesc, title: "Project description", description: "Description of the project, in Markdown.", context: "Basic", max: "1", type: "markdown" },
  { url: EXT.projectLead, title: "Project lead", description: "The project lead.", context: "Basic", max: "1", type: "Reference", targets: ["Practitioner"] },
  { url: EXT.projectColor, title: "Project colour", description: "CSS colour used for the project's avatar, e.g. #6E5DC6.", context: "Basic", max: "1", type: "string" },
  { url: EXT.projectSource, title: "Project source", description: "Where the project's issues came from, e.g. a GitHub repository.", context: "Basic", max: "1", type: "url" },
  { url: EXT.issueCounter, title: "Issue counter", description: "Number of the last issue key handed out; the next issue is KEY-(counter+1). Bumped under If-Match in the same transaction that creates the Task.", context: "Basic", max: "1", type: "integer" },
  { url: EXT.sprintGoal, title: "Sprint goal", description: "What the sprint aims to achieve.", context: "Basic", max: "1", type: "string" },
  { url: EXT.sprintState, title: "Sprint state", description: "future, active or closed. Searchable as Basic?sprint-state=.", context: "Basic", max: "1", type: "code", binding: CS_SPRINT_STATE },
  { url: EXT.sprintPeriod, title: "Sprint period", description: "Start and end dates of the sprint.", context: "Basic", max: "1", type: "Period" },
  { url: EXT.jql, title: "JQL", description: "The JQL text of a saved filter.", context: "Basic", max: "1", type: "string" },
  { url: EXT.githubLogin, title: "GitHub login", description: "The person's GitHub login, used for @mentions and the avatar.", context: "Practitioner", max: "1", type: "string" },
];
const vsOf = (cs: string) => cs.replace("/CodeSystem/", "/ValueSet/");

function extensionSD(d: ExtDef) {
  const valueType: any = { code: d.type, ...(d.targets ? { targetProfile: d.targets.map((t) => `http://hl7.org/fhir/StructureDefinition/${t}`) } : {}) };
  const element: any[] = [
    { id: "Extension", path: "Extension", short: d.title, definition: d.description, min: 0, max: d.max },
    { id: "Extension.extension", path: "Extension.extension", max: "0" },
    { id: "Extension.url", path: "Extension.url", fixedUri: d.url },
    {
      id: "Extension.value[x]", path: "Extension.value[x]", min: 1, type: [valueType],
      ...(d.binding ? { binding: { strength: "required", valueSet: vsOf(d.binding) } } : {}),
    },
  ];
  if (d.url === EXT.label) element.push(
    { id: "Extension.value[x].system", path: "Extension.value[x].system", min: 1, fixedUri: CS_LABEL },
    { id: "Extension.value[x].code", path: "Extension.value[x].code", min: 1 },
  );
  return sd(d.url, d.title, d.description, [{ type: "element", expression: d.context }], element);
}

function sd(url: string, title: string, description: string, context: any[], element: any[]) {
  return {
    resourceType: "StructureDefinition", ...common(url, title, description),
    fhirVersion: "4.0.1", kind: "complex-type", abstract: false, context,
    type: "Extension", baseDefinition: "http://hl7.org/fhir/StructureDefinition/Extension", derivation: "constraint",
    differential: { element },
  };
}

// issue-link is complex: one "type" part (code) and one "target" part (Reference(Task)).
const linkSD = sd(EXT.link, "Issue link", "A link from this issue to another one (blocks, is blocked by, relates to, duplicates). Repeats, one per link. Stored on one side only; the other issue shows the inverse.",
  [{ type: "element", expression: "Task" }], [
    { id: "Extension", path: "Extension", short: "Issue link", definition: "A link from this issue to another one.", min: 0, max: "*" },
    { id: "Extension.extension", path: "Extension.extension", slicing: { discriminator: [{ type: "value", path: "url" }], rules: "closed" }, min: 2 },
    { id: "Extension.extension:type", path: "Extension.extension", sliceName: "type", short: "Link type", definition: "How this issue relates to the target.", min: 1, max: "1" },
    { id: "Extension.extension:type.extension", path: "Extension.extension.extension", max: "0" },
    { id: "Extension.extension:type.url", path: "Extension.extension.url", fixedUri: "type" },
    { id: "Extension.extension:type.value[x]", path: "Extension.extension.value[x]", min: 1, type: [{ code: "code" }], binding: { strength: "required", valueSet: vsOf(CS_LINK_TYPE) } },
    { id: "Extension.extension:target", path: "Extension.extension", sliceName: "target", short: "Linked issue", definition: "The other issue.", min: 1, max: "1" },
    { id: "Extension.extension:target.extension", path: "Extension.extension.extension", max: "0" },
    { id: "Extension.extension:target.url", path: "Extension.extension.url", fixedUri: "target" },
    { id: "Extension.extension:target.value[x]", path: "Extension.extension.value[x]", min: 1, type: [{ code: "Reference", targetProfile: ["http://hl7.org/fhir/StructureDefinition/Task"] }] },
    { id: "Extension.url", path: "Extension.url", fixedUri: EXT.link },
    { id: "Extension.value[x]", path: "Extension.value[x]", max: "0" },
  ]);

// ---- the issue profile on Task ----
const taskExts: [string, string, string][] = [
  ["sprint", EXT.sprint, "1"], ["storyPoints", EXT.points, "1"], ["rank", EXT.rank, "1"], ["label", EXT.label, "*"],
  ["issueLink", EXT.link, "*"], ["modifiedBy", EXT.modifiedBy, "1"],
];
const issueProfile = {
  resourceType: "StructureDefinition",
  ...common(PROFILE_ISSUE, "Issue", "A Jira issue as a Task: the key in identifier, the project in groupIdentifier, the summary in description, the Markdown description in note, the column in businessStatus and the type in code."),
  fhirVersion: "4.0.1", kind: "resource", abstract: false, type: "Task",
  baseDefinition: "http://hl7.org/fhir/StructureDefinition/Task", derivation: "constraint",
  differential: { element: [
    { id: "Task", path: "Task" },
    { id: "Task.extension", path: "Task.extension", slicing: { discriminator: [{ type: "value", path: "url" }], rules: "open" } },
    ...taskExts.map(([name, url, max]) => ({ id: `Task.extension:${name}`, path: "Task.extension", sliceName: name, min: 0, max, type: [{ code: "Extension", profile: [url] }] })),
    { id: "Task.identifier", path: "Task.identifier", slicing: { discriminator: [{ type: "value", path: "system" }], rules: "open" }, min: 1 },
    { id: "Task.identifier:issueKey", path: "Task.identifier", sliceName: "issueKey", short: "Issue key, e.g. SIG-23", min: 1, max: "1" },
    { id: "Task.identifier:issueKey.system", path: "Task.identifier.system", min: 1, fixedUri: SYS_ISSUE_KEY },
    { id: "Task.identifier:issueKey.value", path: "Task.identifier.value", min: 1 },
    { id: "Task.identifier:source", path: "Task.identifier", sliceName: "source", short: "Where the issue was imported from, e.g. a GitHub issue URL", min: 0, max: "1" },
    { id: "Task.identifier:source.system", path: "Task.identifier.system", min: 1, fixedUri: SYS_SOURCE },
    { id: "Task.groupIdentifier", path: "Task.groupIdentifier", short: "Project key", min: 1 },
    { id: "Task.groupIdentifier.system", path: "Task.groupIdentifier.system", min: 1, fixedUri: SYS_PROJECT_KEY },
    { id: "Task.groupIdentifier.value", path: "Task.groupIdentifier.value", min: 1 },
    { id: "Task.partOf", path: "Task.partOf", short: "Epic or parent issue", max: "1" },
    { id: "Task.businessStatus", path: "Task.businessStatus", short: "Board column", min: 1, binding: { strength: "required", valueSet: vsOf(CS_COLUMN) } },
    { id: "Task.priority", path: "Task.priority", short: "stat, asap, urgent, routine = Highest, High, Medium, Low", min: 1 },
    { id: "Task.code", path: "Task.code", short: "Issue type", min: 1, binding: { strength: "required", valueSet: vsOf(CS_ISSUE_TYPE) } },
    { id: "Task.description", path: "Task.description", short: "Summary", min: 1 },
    { id: "Task.requester", path: "Task.requester", short: "Reporter", type: [{ code: "Reference", targetProfile: ["http://hl7.org/fhir/StructureDefinition/Practitioner"] }] },
    { id: "Task.owner", path: "Task.owner", short: "Assignee", type: [{ code: "Reference", targetProfile: ["http://hl7.org/fhir/StructureDefinition/Practitioner"] }] },
    { id: "Task.note", path: "Task.note", short: "Description (Markdown)", max: "1" },
  ] },
};

const resources = [
  ...codeSystems, labelCs,
  ...codeSystems.map(valueSet), valueSet(labelCs),
  ...defs.map(extensionSD), linkSD, issueProfile,
];
// Every canonical must resolve on this server, so the id is the last part of the URL.
for (const r of resources) if (r.url !== `${NS}/${r.resourceType}/${r.id}`) throw new Error(`id/url mismatch: ${r.url}`);

// Ask the server to generate a snapshot from each differential, then store it with the
// snapshot, so validators that don't generate snapshots can use it too.
for (const r of resources) {
  if (r.resourceType === "StructureDefinition") {
    await fhir("PUT", `StructureDefinition/${r.id}`, r);
    const withSnap = await fhir("POST", "StructureDefinition/$snapshot", { resourceType: "Parameters", parameter: [{ name: "definition", resource: r }] });
    (r as any).snapshot = withSnap.snapshot;
  }
  await fhir("PUT", `${r.resourceType}/${r.id}`, r);
  console.log(`${r.resourceType}/${r.id}`);
}
console.log(`${resources.length} conformance resources ok`);
