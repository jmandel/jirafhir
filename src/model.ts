// Mapping between workspace concepts and plain FHIR R4 resources.
//
//   Space    -> Group (type=practitioner, actual=true), identifier = space key, member = Practitioner
//   Sprint   -> Basic (code=sprint), subject = the space's Group
//   User     -> Practitioner
//   Issue    -> Task  (groupIdentifier = space key, identifier = issue key)
//   Comment  -> Communication (partOf = Task, or any other resource)
//   Activity -> Task/_history (version diffs)

export const BASE = "https://stoke.exe.xyz/fhir";
export const NS = "https://stoke.exe.xyz/fhir";
export const CS_KIND = `${NS}/CodeSystem/kind`;
export const CS_ISSUE_TYPE = `${NS}/CodeSystem/issue-type`;
export const CS_COLUMN = `${NS}/CodeSystem/workflow-column`;
export const CS_LABEL = `${NS}/CodeSystem/label`;
export const CS_LINK_TYPE = `${NS}/CodeSystem/link-type`;
export const CS_SPRINT_STATE = `${NS}/CodeSystem/sprint-state`;
/** Profile every issue Task conforms to (published by scripts/conformance.ts). */
export const PROFILE_ISSUE = `${NS}/StructureDefinition/issue`;
export const CS_RESOLUTION = `${NS}/CodeSystem/resolution`;
export const SYS_ISSUE_KEY = `${NS}/sid/issue-key`;
/** Space key (SIA, PCT): Group.identifier and Task.groupIdentifier. The URL predates spaces. */
export const SYS_SPACE_KEY = `${NS}/sid/project-key`;
export const SYS_SOURCE = `${NS}/sid/source-url`;
export const EXT = {
  sprint: `${NS}/StructureDefinition/sprint`,
  points: `${NS}/StructureDefinition/story-points`,
  rank: `${NS}/StructureDefinition/rank`,
  link: `${NS}/StructureDefinition/issue-link`,
  // Space extensions on Group; the URLs predate spaces (they were Basic projects).
  projectLead: `${NS}/StructureDefinition/project-lead`,
  projectDesc: `${NS}/StructureDefinition/project-description`,
  projectColor: `${NS}/StructureDefinition/project-color`,
  projectSource: `${NS}/StructureDefinition/project-source`,
  issueCounter: `${NS}/StructureDefinition/issue-counter`,
  sprintGoal: `${NS}/StructureDefinition/sprint-goal`,
  sprintState: `${NS}/StructureDefinition/sprint-state`,
  sprintPeriod: `${NS}/StructureDefinition/sprint-period`,
  githubLogin: `${NS}/StructureDefinition/github-login`,
  label: `${NS}/StructureDefinition/label`,
  query: `${NS}/StructureDefinition/query`,
  modifiedBy: `${NS}/StructureDefinition/modified-by`,
  /** On Provenance: the patch (JSON Patch or FHIRPath Patch) a PATCH request sent; parts format (code) and document (string). */
  patch: `${NS}/StructureDefinition/provenance-patch`,
  /** On Provenance: this version restores an earlier one (valueUri Type/id/_history/n; a uri because HAPI strips versions from references). */
  restoredFrom: `${NS}/StructureDefinition/restored-from`,
};

export type ColumnId = "backlog" | "todo" | "inprogress" | "review" | "done";
export const COLUMNS: { id: ColumnId; name: string; taskStatus: string; category: "new" | "indeterminate" | "done" }[] = [
  { id: "backlog", name: "Backlog", taskStatus: "draft", category: "new" },
  { id: "todo", name: "To Do", taskStatus: "ready", category: "new" },
  { id: "inprogress", name: "In Progress", taskStatus: "in-progress", category: "indeterminate" },
  { id: "review", name: "In Review", taskStatus: "in-progress", category: "indeterminate" },
  { id: "done", name: "Done", taskStatus: "completed", category: "done" },
];
// How a Done issue ended. Done maps to Task.status = completed; the rest are
// Task.status = cancelled, with the reason in Task.statusReason.
export type Resolution = "done" | "wontdo" | "duplicate" | "cannotreproduce";
export const RESOLUTIONS: { id: Resolution; name: string; taskStatus: "completed" | "cancelled" }[] = [
  { id: "done", name: "Done", taskStatus: "completed" },
  { id: "wontdo", name: "Won't do", taskStatus: "cancelled" },
  { id: "duplicate", name: "Duplicate", taskStatus: "cancelled" },
  { id: "cannotreproduce", name: "Cannot reproduce", taskStatus: "cancelled" },
];
export const resolutionName = (r?: Resolution) => RESOLUTIONS.find((x) => x.id === r)?.name;
export const BOARD_COLUMNS: ColumnId[] = ["todo", "inprogress", "review", "done"];

export type IssueType = "epic" | "story" | "task" | "bug" | "improvement" | "subtask" | "decision" | "fill-form";
export const ISSUE_TYPES: { id: IssueType; name: string }[] = [
  { id: "epic", name: "Epic" },
  { id: "story", name: "Story" },
  { id: "task", name: "Task" },
  { id: "bug", name: "Bug" },
  { id: "improvement", name: "Improvement" },
  { id: "subtask", name: "Sub-task" },
  // An open question to settle (a connectathon decision item): the question in the summary,
  // options, decision, rationale and evidence in the description; Done = decided.
  { id: "decision", name: "Decision" },
  // A request for someone to fill in a form (src/forms/requests.ts): Task.input is the form's
  // canonical, Task.owner the person asked. Created from a form, never picked by hand.
  { id: "fill-form", name: "Form request" },
];
/** Issue types a person can pick when creating or retyping an issue. */
export const PICKABLE_TYPES = ISSUE_TYPES.filter((t) => t.id !== "fill-form");

// Task.priority only has four codes; the five-level labels sit on top of them.
export type Priority = "stat" | "asap" | "urgent" | "routine";
export const PRIORITIES: { id: Priority; name: string }[] = [
  { id: "stat", name: "Highest" },
  { id: "asap", name: "High" },
  { id: "urgent", name: "Medium" },
  { id: "routine", name: "Low" },
];

/**
 * `target` is a Task id for a link to another issue, or `Type/id` for a link to any other
 * resource (a form, a response, ...). The extension stores a full Reference either way.
 */
export interface IssueLink { type: "blocks" | "is blocked by" | "relates to" | "duplicates" | "is duplicated by"; target: string }
/** IssueLink.target -> Reference.reference, and back. */
export const linkRef = (target: string) => (target.includes("/") ? target : `Task/${target}`);
export const linkTarget = (ref: string) => (ref?.startsWith("Task/") ? ref.slice(5) : ref);
/** A link is stored once, on the issue it was made from; the other issue shows the inverse. */
export const LINK_INVERSE: Record<IssueLink["type"], IssueLink["type"]> = {
  blocks: "is blocked by", "is blocked by": "blocks", "relates to": "relates to", duplicates: "is duplicated by", "is duplicated by": "duplicates",
};

export interface Issue {
  id: string;
  versionId?: string;
  key: string;
  space: string; // space key (Task.groupIdentifier)
  summary: string;
  description: string;
  type: IssueType;
  column: ColumnId;
  resolution?: Resolution; // set only when column is done
  priority: Priority;
  assignee?: string; // Practitioner id
  reporter?: string;
  labels: string[];
  sprint?: string; // Basic id
  points?: number;
  rank: number;
  parent?: string; // Task id (epic or parent issue)
  links: IssueLink[];
  created: string;
  updated: string;
  resolved?: string;
  due?: string;
  source?: string;
  modifiedBy?: string;
  raw?: any;
}

export interface Space { id: string; versionId?: string; key: string; name: string; description: string; lead?: string; color: string; source?: string; counter: number; members: string[]; raw?: any }
export interface Sprint { id: string; versionId?: string; space: string /* Group id */; name: string; goal?: string; state: "future" | "active" | "closed"; start?: string; end?: string; raw?: any }
export interface User { id: string; name: string; login?: string; avatar?: string; email?: string }
/** `issue` is the Task id when the comment is on an issue; `about` is the full partOf reference. */
export interface Comment { id: string; issue: string; about: string; author?: string; body: string; created: string; raw?: any }

const ext = (r: any, url: string) => (r.extension || []).find((e: any) => e.url === url);

export function taskToIssue(t: any): Issue {
  const col = t.businessStatus?.coding?.find((c: any) => c.system === CS_COLUMN)?.code as ColumnId | undefined;
  const column = col ?? (t.status === "cancelled" ? "done" : COLUMNS.find((c) => c.taskStatus === t.status)?.id ?? "todo");
  const reason = t.statusReason?.coding?.find((c: any) => c.system === CS_RESOLUTION)?.code as Resolution | undefined;
  return {
    id: t.id,
    versionId: t.meta?.versionId,
    key: t.identifier?.find((i: any) => i.system === SYS_ISSUE_KEY)?.value ?? t.id,
    space: t.groupIdentifier?.value ?? "",
    summary: t.description ?? "",
    description: t.note?.[0]?.text ?? "",
    type: (t.code?.coding?.find((c: any) => c.system === CS_ISSUE_TYPE)?.code ?? "task") as IssueType,
    column,
    resolution: column !== "done" ? undefined : reason ?? (t.status === "cancelled" ? "wontdo" : "done"),
    priority: (t.priority ?? "urgent") as Priority,
    assignee: t.owner?.reference?.replace("Practitioner/", ""),
    reporter: t.requester?.reference?.replace("Practitioner/", ""),
    labels: (t.extension || []).filter((e: any) => e.url === EXT.label).map((e: any) => e.valueCoding?.code),
    modifiedBy: ext(t, EXT.modifiedBy)?.valueReference?.reference?.replace("Practitioner/", ""),
    sprint: ext(t, EXT.sprint)?.valueReference?.reference?.replace("Basic/", ""),
    points: ext(t, EXT.points)?.valueDecimal,
    rank: ext(t, EXT.rank)?.valueDecimal ?? 0,
    parent: t.partOf?.[0]?.reference?.replace("Task/", ""),
    links: (t.extension || []).filter((e: any) => e.url === EXT.link).map((e: any) => ({
      type: e.extension?.find((x: any) => x.url === "type")?.valueCode,
      target: linkTarget(e.extension?.find((x: any) => x.url === "target")?.valueReference?.reference),
    })),
    created: t.authoredOn ?? t.meta?.lastUpdated,
    updated: t.lastModified ?? t.meta?.lastUpdated,
    resolved: t.executionPeriod?.end,
    due: t.restriction?.period?.end,
    source: t.identifier?.find((i: any) => i.system === SYS_SOURCE)?.value,
    raw: t,
  };
}

export function issueToTask(i: Issue): any {
  const col = COLUMNS.find((c) => c.id === i.column)!;
  const res = i.column === "done" ? RESOLUTIONS.find((r) => r.id === (i.resolution ?? "done"))! : undefined;
  const keepExt = (i.raw?.extension || []).filter((e: any) => ![EXT.sprint, EXT.points, EXT.rank, EXT.link, EXT.label, EXT.modifiedBy].includes(e.url));
  const extension = [
    ...keepExt,
    ...(i.sprint ? [{ url: EXT.sprint, valueReference: { reference: `Basic/${i.sprint}` } }] : []),
    ...(i.points != null ? [{ url: EXT.points, valueDecimal: i.points }] : []),
    { url: EXT.rank, valueDecimal: i.rank },
    ...i.labels.map((l) => ({ url: EXT.label, valueCoding: { system: CS_LABEL, code: l } })),
    ...(i.modifiedBy ? [{ url: EXT.modifiedBy, valueReference: { reference: `Practitioner/${i.modifiedBy}` } }] : []),
    ...i.links.map((l) => ({ url: EXT.link, extension: [{ url: "type", valueCode: l.type }, { url: "target", valueReference: { reference: linkRef(l.target) } }] })),
  ];
  const otherIds = (i.raw?.identifier || []).filter((x: any) => x.system !== SYS_ISSUE_KEY && x.system !== SYS_SOURCE);
  if (i.source) otherIds.push({ system: SYS_SOURCE, value: i.source });
  const t: any = {
    resourceType: "Task",
    ...(i.id ? { id: i.id } : {}),
    extension,
    identifier: [{ system: SYS_ISSUE_KEY, value: i.key }, ...otherIds],
    groupIdentifier: { system: SYS_SPACE_KEY, value: i.space },
    status: res?.taskStatus ?? col.taskStatus,
    ...(res ? { statusReason: { coding: [{ system: CS_RESOLUTION, code: res.id, display: res.name }], text: res.name } } : {}),
    businessStatus: { coding: [{ system: CS_COLUMN, code: col.id, display: col.name }], text: col.name },
    intent: "order",
    priority: i.priority,
    code: { coding: [{ system: CS_ISSUE_TYPE, code: i.type, display: ISSUE_TYPES.find((x) => x.id === i.type)?.name }] },
    description: i.summary,
    ...(i.parent ? { partOf: [{ reference: `Task/${i.parent}` }] } : {}),
    executionPeriod: { start: i.created, ...(i.column === "done" ? { end: i.resolved ?? new Date().toISOString() } : {}) },
    authoredOn: i.created,
    lastModified: i.updated,
    ...(i.reporter ? { requester: { reference: `Practitioner/${i.reporter}` } } : {}),
    ...(i.assignee ? { owner: { reference: `Practitioner/${i.assignee}` } } : {}),
    ...(i.due ? { restriction: { period: { end: i.due } } } : {}),
    ...(i.description ? { note: [{ text: i.description }] } : {}),
  };
  // Elements the issue fields don't cover (a form request's input and output) are kept as they are.
  for (const k of ["input", "output", "focus", "for", "basedOn"]) if (i.raw?.[k]) t[k] = i.raw[k];
  return t;
}

export function groupToSpace(g: any): Space {
  return {
    id: g.id,
    versionId: g.meta?.versionId,
    key: g.identifier?.find((i: any) => i.system === SYS_SPACE_KEY)?.value,
    name: g.name ?? g.id,
    description: ext(g, EXT.projectDesc)?.valueMarkdown ?? "",
    lead: ext(g, EXT.projectLead)?.valueReference?.reference?.replace("Practitioner/", ""),
    color: ext(g, EXT.projectColor)?.valueString ?? "#0C66E4",
    source: ext(g, EXT.projectSource)?.valueUrl,
    counter: ext(g, EXT.issueCounter)?.valueInteger ?? 0,
    members: (g.member || []).map((m: any) => m.entity?.reference?.replace("Practitioner/", "")).filter(Boolean),
    raw: g,
  };
}

/** A space as a Group: a set of Practitioners (its members), with the space's settings in extensions. */
export function spaceToGroup(s: Space): any {
  return {
    resourceType: "Group",
    ...(s.id ? { id: s.id } : {}),
    extension: [
      ...(s.description ? [{ url: EXT.projectDesc, valueMarkdown: s.description }] : []),
      { url: EXT.projectColor, valueString: s.color },
      ...(s.source ? [{ url: EXT.projectSource, valueUrl: s.source }] : []),
      ...(s.lead ? [{ url: EXT.projectLead, valueReference: { reference: `Practitioner/${s.lead}` } }] : []),
      { url: EXT.issueCounter, valueInteger: s.counter },
    ],
    identifier: [{ system: SYS_SPACE_KEY, value: s.key }],
    type: "practitioner",
    actual: true,
    name: s.name,
    member: s.members.map((id) => ({ entity: { reference: `Practitioner/${id}` } })),
  };
}

export function basicToSprint(b: any): Sprint {
  const p = ext(b, EXT.sprintPeriod)?.valuePeriod;
  return {
    id: b.id,
    versionId: b.meta?.versionId,
    space: b.subject?.reference?.replace(/^(Group|Basic)\//, ""), // Basic: before the move to Group
    name: b.code?.text ?? "Sprint",
    goal: ext(b, EXT.sprintGoal)?.valueString,
    state: ext(b, EXT.sprintState)?.valueCode ?? "future",
    start: p?.start,
    end: p?.end,
    raw: b,
  };
}

export function sprintToBasic(s: Sprint): any {
  return {
    resourceType: "Basic",
    ...(s.id ? { id: s.id } : {}),
    code: { coding: [{ system: CS_KIND, code: "sprint" }], text: s.name },
    subject: { reference: `Group/${s.space}` },
    extension: [
      ...(s.goal ? [{ url: EXT.sprintGoal, valueString: s.goal }] : []),
      { url: EXT.sprintState, valueCode: s.state },
      ...(s.start || s.end ? [{ url: EXT.sprintPeriod, valuePeriod: { ...(s.start ? { start: s.start } : {}), ...(s.end ? { end: s.end } : {}) } }] : []),
    ],
  };
}

export function practitionerToUser(p: any): User {
  const n = p.name?.[0];
  const login: string | undefined = ext(p, EXT.githubLogin)?.valueString;
  return {
    id: p.id,
    name: n?.text ?? [n?.given?.join(" "), n?.family].filter(Boolean).join(" ") ?? p.id,
    login,
    avatar: p.photo?.[0]?.url ?? (login && /^[A-Za-z0-9-]{1,39}$/.test(login) ? `https://avatars.githubusercontent.com/${login}?s=96` : undefined),
    email: p.telecom?.find((t: any) => t.system === "email")?.value,
  };
}

export function commToComment(c: any): Comment {
  return {
    id: c.id,
    issue: c.partOf?.[0]?.reference?.replace("Task/", ""),
    about: c.partOf?.[0]?.reference ?? "",
    author: c.sender?.reference?.replace("Practitioner/", ""),
    body: c.payload?.[0]?.contentString ?? "",
    created: c.sent ?? c.meta?.lastUpdated,
    raw: c,
  };
}
