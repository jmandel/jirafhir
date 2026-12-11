// Mapping between Jira concepts and plain FHIR R4 resources.
//
//   Project  -> Basic (code=project), identifier = project key
//   Sprint   -> Basic (code=sprint), subject = project
//   User     -> Practitioner
//   Issue    -> Task  (groupIdentifier = project key, identifier = issue key)
//   Comment  -> Communication (partOf = Task)
//   Activity -> Task/_history (version diffs)

export const BASE = "https://jirafhir.exe.xyz/fhir";
export const NS = "https://jirafhir.exe.xyz/fhir";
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
export const SYS_PROJECT_KEY = `${NS}/sid/project-key`;
export const SYS_SOURCE = `${NS}/sid/source-url`;
export const EXT = {
  sprint: `${NS}/StructureDefinition/sprint`,
  points: `${NS}/StructureDefinition/story-points`,
  rank: `${NS}/StructureDefinition/rank`,
  link: `${NS}/StructureDefinition/issue-link`,
  projectName: `${NS}/StructureDefinition/project-name`,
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
  jql: `${NS}/StructureDefinition/jql`,
  modifiedBy: `${NS}/StructureDefinition/modified-by`,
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

export type IssueType = "epic" | "story" | "task" | "bug" | "improvement" | "subtask";
export const ISSUE_TYPES: { id: IssueType; name: string }[] = [
  { id: "epic", name: "Epic" },
  { id: "story", name: "Story" },
  { id: "task", name: "Task" },
  { id: "bug", name: "Bug" },
  { id: "improvement", name: "Improvement" },
  { id: "subtask", name: "Sub-task" },
];

// Task.priority only has four codes; Jira's labels sit on top of them.
export type Priority = "stat" | "asap" | "urgent" | "routine";
export const PRIORITIES: { id: Priority; name: string }[] = [
  { id: "stat", name: "Highest" },
  { id: "asap", name: "High" },
  { id: "urgent", name: "Medium" },
  { id: "routine", name: "Low" },
];

export interface IssueLink { type: "blocks" | "is blocked by" | "relates to" | "duplicates" | "is duplicated by"; target: string }
/** A link is stored once, on the issue it was made from; the other issue shows the inverse. */
export const LINK_INVERSE: Record<IssueLink["type"], IssueLink["type"]> = {
  blocks: "is blocked by", "is blocked by": "blocks", "relates to": "relates to", duplicates: "is duplicated by", "is duplicated by": "duplicates",
};

export interface Issue {
  id: string;
  versionId?: string;
  key: string;
  project: string;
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

export interface Project { id: string; versionId?: string; key: string; name: string; description: string; lead?: string; color: string; source?: string; counter: number; raw?: any }
export interface Sprint { id: string; versionId?: string; project: string; name: string; goal?: string; state: "future" | "active" | "closed"; start?: string; end?: string; raw?: any }
export interface User { id: string; name: string; login?: string; avatar?: string }
export interface Comment { id: string; issue: string; author?: string; body: string; created: string; raw?: any }

const ext = (r: any, url: string) => (r.extension || []).find((e: any) => e.url === url);

export function taskToIssue(t: any): Issue {
  const col = t.businessStatus?.coding?.find((c: any) => c.system === CS_COLUMN)?.code as ColumnId | undefined;
  const column = col ?? (t.status === "cancelled" ? "done" : COLUMNS.find((c) => c.taskStatus === t.status)?.id ?? "todo");
  const reason = t.statusReason?.coding?.find((c: any) => c.system === CS_RESOLUTION)?.code as Resolution | undefined;
  return {
    id: t.id,
    versionId: t.meta?.versionId,
    key: t.identifier?.find((i: any) => i.system === SYS_ISSUE_KEY)?.value ?? t.id,
    project: t.groupIdentifier?.value ?? "",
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
      target: e.extension?.find((x: any) => x.url === "target")?.valueReference?.reference?.replace("Task/", ""),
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
    ...i.links.map((l) => ({ url: EXT.link, extension: [{ url: "type", valueCode: l.type }, { url: "target", valueReference: { reference: `Task/${l.target}` } }] })),
  ];
  const otherIds = (i.raw?.identifier || []).filter((x: any) => x.system !== SYS_ISSUE_KEY && x.system !== SYS_SOURCE);
  if (i.source) otherIds.push({ system: SYS_SOURCE, value: i.source });
  const t: any = {
    resourceType: "Task",
    ...(i.id ? { id: i.id } : {}),
    extension,
    identifier: [{ system: SYS_ISSUE_KEY, value: i.key }, ...otherIds],
    groupIdentifier: { system: SYS_PROJECT_KEY, value: i.project },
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
  return t;
}

export function basicToProject(b: any): Project {
  return {
    id: b.id,
    versionId: b.meta?.versionId,
    key: b.identifier?.find((i: any) => i.system === SYS_PROJECT_KEY)?.value,
    name: ext(b, EXT.projectName)?.valueString,
    description: ext(b, EXT.projectDesc)?.valueMarkdown ?? "",
    lead: ext(b, EXT.projectLead)?.valueReference?.reference?.replace("Practitioner/", ""),
    color: ext(b, EXT.projectColor)?.valueString ?? "#0C66E4",
    source: ext(b, EXT.projectSource)?.valueUrl,
    counter: ext(b, EXT.issueCounter)?.valueInteger ?? 0,
    raw: b,
  };
}

export function basicToSprint(b: any): Sprint {
  const p = ext(b, EXT.sprintPeriod)?.valuePeriod;
  return {
    id: b.id,
    versionId: b.meta?.versionId,
    project: b.subject?.reference?.replace("Basic/", ""),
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
    subject: { reference: `Basic/${s.project}` },
    extension: [
      ...(s.goal ? [{ url: EXT.sprintGoal, valueString: s.goal }] : []),
      { url: EXT.sprintState, valueCode: s.state },
      ...(s.start || s.end ? [{ url: EXT.sprintPeriod, valuePeriod: { ...(s.start ? { start: s.start } : {}), ...(s.end ? { end: s.end } : {}) } }] : []),
    ],
  };
}

export function practitionerToUser(p: any): User {
  const n = p.name?.[0];
  return {
    id: p.id,
    name: n?.text ?? [n?.given?.join(" "), n?.family].filter(Boolean).join(" ") ?? p.id,
    login: ext(p, EXT.githubLogin)?.valueString,
    avatar: p.photo?.[0]?.url,
  };
}

export function commToComment(c: any): Comment {
  return {
    id: c.id,
    issue: c.partOf?.[0]?.reference?.replace("Task/", ""),
    author: c.sender?.reference?.replace("Practitioner/", ""),
    body: c.payload?.[0]?.contentString ?? "",
    created: c.sent ?? c.meta?.lastUpdated,
    raw: c,
  };
}
