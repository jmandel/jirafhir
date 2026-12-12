// Mapping between workspace concepts and plain FHIR R4 resources.
//
//   Space    -> Group (type=practitioner, actual=true), identifier = space key, member = Practitioner,
//               space-tracker = the trackers it uses (ordered; the first is Create's default)
//   Tracker  -> Basic (code=tracker), identifier = key prefix; counter, workflow, types, fields
//   Sprint   -> Basic (code=sprint), subject = the space's Group
//   User     -> Practitioner
//   Issue    -> Task  (identifier = issue key, issue-tracker -> its tracker, issue-space -> the space that owns it)
//   Comment  -> Communication (partOf = Task, or any other resource)
//   Activity -> Task/_history (version diffs)

export const BASE = "https://stoke.exe.xyz/fhir";
export const NS = "https://stoke.exe.xyz/fhir";
export const CS_KIND = `${NS}/CodeSystem/kind`;
export const CS_ISSUE_TYPE = `${NS}/CodeSystem/issue-type`;
/** Workflow state codes (Task.businessStatus): each tracker defines its own, in this one system. */
export const CS_STATE = `${NS}/CodeSystem/workflow-state`;
export const CS_LABEL = `${NS}/CodeSystem/label`;
export const CS_LINK_TYPE = `${NS}/CodeSystem/link-type`;
export const CS_SPRINT_STATE = `${NS}/CodeSystem/sprint-state`;
/** Profile every issue Task conforms to (published by scripts/conformance.ts). */
export const PROFILE_ISSUE = `${NS}/StructureDefinition/issue`;
/** Profile of a tracker Basic. */
export const PROFILE_TRACKER = `${NS}/StructureDefinition/tracker`;
export const CS_RESOLUTION = `${NS}/CodeSystem/resolution`;
/** Issue keys (FHIR-123, SIA-4): unique, because tracker key prefixes are. A key never changes. */
export const SYS_ISSUE_KEY = `${NS}/sid/issue-key`;
/** Tracker key prefix (Basic.identifier). */
export const SYS_TRACKER_KEY = `${NS}/sid/tracker-key`;
/** Space key (SIA, FHIRI): Group.identifier. The URL predates spaces. */
export const SYS_SPACE_KEY = `${NS}/sid/project-key`;
export const SYS_SOURCE = `${NS}/sid/source-url`;
/** The index token's system for a custom field: <NS>/field/<key> (as page properties use <NS>/property/<key>). */
export const fieldSystem = (key: string) => `${NS}/field/${key}`;
export const EXT = {
  sprint: `${NS}/StructureDefinition/sprint`,
  points: `${NS}/StructureDefinition/story-points`,
  rank: `${NS}/StructureDefinition/rank`,
  link: `${NS}/StructureDefinition/issue-link`,
  /** On Task: the tracker it belongs to (Reference(Basic)); never changes. */
  issueTracker: `${NS}/StructureDefinition/issue-tracker`,
  /** On Task: the space that owns it (Reference(Group)); changes when the issue moves. */
  issueSpace: `${NS}/StructureDefinition/issue-space`,
  /** On Task: one custom field value (complex: key, value[x], index). */
  issueField: `${NS}/StructureDefinition/issue-field`,
  /** On Group: a tracker the space uses (Reference(Basic)), in order; the first is Create's default. */
  spaceTracker: `${NS}/StructureDefinition/space-tracker`,
  // Tracker extensions on Basic.
  trackerCounter: `${NS}/StructureDefinition/tracker-counter`,
  trackerState: `${NS}/StructureDefinition/tracker-state`,
  trackerResolution: `${NS}/StructureDefinition/tracker-resolution`,
  trackerType: `${NS}/StructureDefinition/tracker-type`,
  trackerField: `${NS}/StructureDefinition/tracker-field`,
  trackerSource: `${NS}/StructureDefinition/tracker-source`,
  trackerReadOnly: `${NS}/StructureDefinition/tracker-read-only`,
  trackerDescription: `${NS}/StructureDefinition/tracker-description`,
  // Space extensions on Group; the URLs predate spaces (they were Basic projects).
  projectLead: `${NS}/StructureDefinition/project-lead`,
  projectDesc: `${NS}/StructureDefinition/project-description`,
  projectColor: `${NS}/StructureDefinition/project-color`,
  projectSource: `${NS}/StructureDefinition/project-source`,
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

// ---------- trackers ----------
// A tracker is what a Jira project is: a key prefix with its numbering, a workflow, issue types and
// fields. It is a Basic (code tracker) and cuts across spaces: an issue names its tracker and,
// separately, the space that owns it. Nothing here is a default: every tracker carries its own
// states, resolutions, types and fields, and the app reads them from it.

/** A workflow state. `category` groups states as Jira does; `taskStatus` is the Task.status it is written as (a done state: its resolution's). */
export interface WorkflowState { code: string; name: string; category: "new" | "indeterminate" | "done"; taskStatus: string; column?: string }
/** How an issue was resolved: Task.statusReason, with the Task.status a done issue is written as. */
export interface TrackerResolution { code: string; name: string; taskStatus: "completed" | "cancelled" }
/** An issue type (Task.code). `pickable` false: made by the app (a form request), never chosen by hand. */
export interface TrackerType { code: string; name: string; pickable: boolean }
export const FIELD_TYPES = ["text", "markdown", "choice", "date", "number", "link"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
/** A custom field: `key` is its name in queries (`workgroup`), `name` its label ("Work Group"). */
export interface FieldDef { key: string; name: string; type: FieldType; multiple: boolean; options?: string[] }
export interface Tracker {
  id: string; versionId?: string;
  /** The key prefix (FHIR, SIA): unique among trackers; issue keys are <key>-<n>. */
  key: string; name: string; description?: string;
  /** The number of the last key handed out. Only the proxy writes it (or a mirror's import). */
  counter: number;
  states: WorkflowState[]; resolutions: TrackerResolution[]; types: TrackerType[]; fields: FieldDef[];
  /** Where a mirrored tracker comes from (https://jira.hl7.org/projects/FHIR). */
  source?: string;
  /** A mirror: its issues are written only by its import, never through the app. */
  readOnly: boolean;
  raw?: any;
}

/** The workflow, resolutions and types of Stoke's own trackers, written into each one when it is created (scripts). */
export const STOKE_WORKFLOW: Pick<Tracker, "states" | "resolutions" | "types" | "fields"> = {
  states: [
    { code: "backlog", name: "Backlog", category: "new", taskStatus: "draft" },
    { code: "todo", name: "To Do", category: "new", taskStatus: "ready", column: "To Do" },
    { code: "inprogress", name: "In Progress", category: "indeterminate", taskStatus: "in-progress", column: "In Progress" },
    { code: "review", name: "In Review", category: "indeterminate", taskStatus: "in-progress", column: "In Review" },
    { code: "done", name: "Done", category: "done", taskStatus: "completed", column: "Done" },
  ],
  resolutions: [
    { code: "done", name: "Done", taskStatus: "completed" },
    { code: "wontdo", name: "Won't do", taskStatus: "cancelled" },
    { code: "duplicate", name: "Duplicate", taskStatus: "cancelled" },
    { code: "cannotreproduce", name: "Cannot reproduce", taskStatus: "cancelled" },
  ],
  types: [
    { code: "epic", name: "Epic", pickable: true },
    { code: "story", name: "Story", pickable: true },
    { code: "task", name: "Task", pickable: true },
    { code: "bug", name: "Bug", pickable: true },
    { code: "improvement", name: "Improvement", pickable: true },
    { code: "subtask", name: "Sub-task", pickable: true },
    // An open question to settle (a connectathon decision item): the question in the summary,
    // options, decision, rationale and evidence in the description; Done = decided.
    { code: "decision", name: "Decision", pickable: true },
    // A request for someone to fill in a form (src/forms/requests.ts): Task.input is the form's
    // canonical, Task.owner the person asked. Created from a form, never picked by hand.
    { code: "fill-form", name: "Form request", pickable: false },
  ],
  fields: [],
};

export const stateOf = (tr: Tracker | undefined, code: string) => tr?.states.find((s) => s.code === code);
export const stateName = (tr: Tracker | undefined, code: string) => stateOf(tr, code)?.name ?? code;
export const resolutionName = (tr: Tracker | undefined, code?: string) => (code ? tr?.resolutions.find((r) => r.code === code)?.name ?? code : undefined);
export const typeName = (tr: Tracker | undefined, code: string) => tr?.types.find((t) => t.code === code)?.name ?? code;
export const isDoneState = (tr: Tracker | undefined, code: string) => stateOf(tr, code)?.category === "done";
/** Board columns in workflow order: each column's name and the states shown in it (a drop lands in the first). */
export function boardColumns(tr: Tracker): { name: string; states: WorkflowState[] }[] {
  const out: { name: string; states: WorkflowState[] }[] = [];
  for (const s of tr.states) {
    if (!s.column) continue;
    const c = out.find((x) => x.name === s.column);
    if (c) c.states.push(s); else out.push({ name: s.column, states: [s] });
  }
  return out;
}
/** Where a new issue starts: the first "new" state on the board, else the first state. */
export const startState = (tr: Tracker) => (tr.states.find((s) => s.category === "new" && s.column) ?? tr.states[0]).code;
/** The backlog state (a "new" state off the board), if the workflow has one. */
export const backlogState = (tr: Tracker) => tr.states.find((s) => s.category === "new" && !s.column)?.code;
/** The status as people say it: the state's name, or for a done issue resolved otherwise than plainly ("Won't do"), the resolution. */
export function statusLabel(tr: Tracker | undefined, i: Pick<Issue, "status" | "done" | "resolution">) {
  const st = stateOf(tr, i.status);
  const res = tr?.resolutions.find((r) => r.code === i.resolution);
  if (st?.category === "done" && res && res.name !== st.name && tr?.resolutions[0]?.code !== res.code) return res.name;
  return st?.name ?? i.status;
}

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
  /** The tracker (Basic id): its prefix is the key's, its workflow and fields apply. */
  tracker: string;
  /** The space that owns the issue (Group id). */
  space: string;
  summary: string;
  description: string;
  /** Issue type code, from the tracker's types. */
  type: string;
  /** Workflow state code, from the tracker's states. */
  status: string;
  /** Task.status is completed or cancelled (a done-category state). */
  done: boolean;
  resolution?: string;
  priority: Priority;
  assignee?: string; // Practitioner id
  reporter?: string;
  labels: string[];
  /** Custom field values by field key, as written. */
  fields: Record<string, string[]>;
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

export interface Space { id: string; versionId?: string; key: string; name: string; description: string; lead?: string; color: string; source?: string; trackers: string[]; members: string[]; raw?: any }
export interface Sprint { id: string; versionId?: string; space: string /* Group id */; name: string; goal?: string; state: "future" | "active" | "closed"; start?: string; end?: string; raw?: any }
export interface User { id: string; name: string; login?: string; avatar?: string; email?: string }
/** `issue` is the Task id when the comment is on an issue; `about` is the full partOf reference. */
export interface Comment { id: string; issue: string; about: string; author?: string; body: string; created: string; raw?: any }

const ext = (r: any, url: string) => (r.extension || []).find((e: any) => e.url === url);
const exts = (r: any, url: string) => (r.extension || []).filter((e: any) => e.url === url);
const part = (e: any, url: string) => (e.extension || []).find((x: any) => x.url === url);
const refIdOf = (ref: string | undefined, type: string) => (ref?.startsWith(`${type}/`) ? ref.slice(type.length + 1) : undefined);
/** The tracker (Basic id) and owning space (Group id) a Task names. */
export const taskTrackerId = (t: any) => refIdOf(ext(t, EXT.issueTracker)?.valueReference?.reference, "Basic");
export const taskSpaceId = (t: any) => refIdOf(ext(t, EXT.issueSpace)?.valueReference?.reference, "Group");

/** A value as a search token: lower case, words joined by hyphens (as page properties index them). */
export const fieldToken = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);
/** "Work Group" -> "workgroup": a field's key in queries. */
export const fieldKey = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 64) || "field";

/** One custom field value as an issue-field extension: key, the typed value, and the search token. */
export function fieldExtension(def: Pick<FieldDef, "key" | "type">, value: string): any {
  const v = value.trim();
  const typed = def.type === "markdown" ? { valueMarkdown: v } : def.type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? { valueDate: v }
    : def.type === "number" && v !== "" && Number.isFinite(Number(v)) ? { valueDecimal: Number(v) } : def.type === "link" && /^https?:\/\//.test(v) ? { valueUri: v } : { valueString: v };
  const token = def.type === "markdown" ? "" : def.type === "date" ? v.slice(0, 10) : fieldToken(v);
  return {
    url: EXT.issueField,
    extension: [{ url: "key", valueCode: def.key }, { url: "value", ...typed }, ...(token ? [{ url: "index", valueCoding: { system: fieldSystem(def.key), code: token } }] : [])],
  };
}
const fieldValueText = (e: any): string => {
  const v = part(e, "value") ?? {};
  return String(v.valueString ?? v.valueMarkdown ?? v.valueDate ?? v.valueDecimal ?? v.valueUri ?? "");
};

export function taskToIssue(t: any): Issue {
  const reason = t.statusReason?.coding?.find((c: any) => c.system === CS_RESOLUTION)?.code as string | undefined;
  const fields: Record<string, string[]> = {};
  for (const e of exts(t, EXT.issueField)) {
    const k = part(e, "key")?.valueCode;
    if (k) (fields[k] ??= []).push(fieldValueText(e));
  }
  return {
    id: t.id,
    versionId: t.meta?.versionId,
    key: t.identifier?.find((i: any) => i.system === SYS_ISSUE_KEY)?.value ?? t.id,
    tracker: taskTrackerId(t) ?? "",
    space: taskSpaceId(t) ?? "",
    summary: t.description ?? "",
    description: t.note?.[0]?.text ?? "",
    type: t.code?.coding?.find((c: any) => c.system === CS_ISSUE_TYPE)?.code ?? "",
    status: t.businessStatus?.coding?.find((c: any) => c.system === CS_STATE)?.code ?? "",
    done: t.status === "completed" || t.status === "cancelled",
    resolution: reason,
    priority: (t.priority ?? "urgent") as Priority,
    assignee: t.owner?.reference?.replace("Practitioner/", ""),
    reporter: t.requester?.reference?.replace("Practitioner/", ""),
    labels: exts(t, EXT.label).map((e: any) => e.valueCoding?.code),
    fields,
    modifiedBy: ext(t, EXT.modifiedBy)?.valueReference?.reference?.replace("Practitioner/", ""),
    sprint: ext(t, EXT.sprint)?.valueReference?.reference?.replace("Basic/", ""),
    points: ext(t, EXT.points)?.valueDecimal,
    rank: ext(t, EXT.rank)?.valueDecimal ?? 0,
    parent: t.partOf?.[0]?.reference?.replace("Task/", ""),
    links: exts(t, EXT.link).map((e: any) => ({
      type: part(e, "type")?.valueCode,
      target: linkTarget(part(e, "target")?.valueReference?.reference),
    })),
    created: t.authoredOn ?? t.meta?.lastUpdated,
    updated: t.lastModified ?? t.meta?.lastUpdated,
    resolved: t.executionPeriod?.end,
    due: t.restriction?.period?.end,
    source: t.identifier?.find((i: any) => i.system === SYS_SOURCE)?.value,
    raw: t,
  };
}

/** The Task.status an issue is written as: its state's, or for a done state its resolution's. */
export function taskStatusOf(i: Pick<Issue, "status" | "resolution">, tr: Tracker): string {
  const st = stateOf(tr, i.status);
  if (!st) throw new Error(`${i.status} is not a state of tracker ${tr.key}`);
  if (st.category !== "done") return st.taskStatus;
  return tr.resolutions.find((r) => r.code === i.resolution)?.taskStatus ?? st.taskStatus;
}

/** The issue as a Task. Its tracker gives the Task.status of its state and the field types; the key is the proxy's to assign on create. */
export function issueToTask(i: Issue, tr: Tracker): any {
  const st = stateOf(tr, i.status);
  const done = st?.category === "done";
  const res = i.resolution ? tr.resolutions.find((r) => r.code === i.resolution) : undefined;
  const own = [EXT.sprint, EXT.points, EXT.rank, EXT.link, EXT.label, EXT.modifiedBy, EXT.issueTracker, EXT.issueSpace, EXT.issueField];
  const keepExt = (i.raw?.extension || []).filter((e: any) => !own.includes(e.url));
  const extension = [
    { url: EXT.issueTracker, valueReference: { reference: `Basic/${i.tracker}` } },
    { url: EXT.issueSpace, valueReference: { reference: `Group/${i.space}` } },
    ...keepExt,
    ...(i.sprint ? [{ url: EXT.sprint, valueReference: { reference: `Basic/${i.sprint}` } }] : []),
    ...(i.points != null ? [{ url: EXT.points, valueDecimal: i.points }] : []),
    { url: EXT.rank, valueDecimal: i.rank },
    ...i.labels.map((l) => ({ url: EXT.label, valueCoding: { system: CS_LABEL, code: l } })),
    ...Object.entries(i.fields).flatMap(([k, vs]) => {
      const def = tr.fields.find((f) => f.key === k) ?? { key: k, type: "text" as const };
      return vs.filter((v) => v.trim()).map((v) => fieldExtension(def, v));
    }),
    ...(i.modifiedBy ? [{ url: EXT.modifiedBy, valueReference: { reference: `Practitioner/${i.modifiedBy}` } }] : []),
    ...i.links.map((l) => ({ url: EXT.link, extension: [{ url: "type", valueCode: l.type }, { url: "target", valueReference: { reference: linkRef(l.target) } }] })),
  ];
  const otherIds = (i.raw?.identifier || []).filter((x: any) => x.system !== SYS_ISSUE_KEY && x.system !== SYS_SOURCE);
  if (i.source) otherIds.push({ system: SYS_SOURCE, value: i.source });
  const t: any = {
    resourceType: "Task",
    ...(i.id ? { id: i.id } : {}),
    extension,
    identifier: [...(i.key ? [{ system: SYS_ISSUE_KEY, value: i.key }] : []), ...otherIds],
    status: taskStatusOf(i, tr),
    ...(res ? { statusReason: { coding: [{ system: CS_RESOLUTION, code: res.code, display: res.name }], text: res.name } } : {}),
    businessStatus: { coding: [{ system: CS_STATE, code: i.status, display: st?.name ?? i.status }], text: st?.name ?? i.status },
    intent: "order",
    priority: i.priority,
    code: { coding: [{ system: CS_ISSUE_TYPE, code: i.type, display: typeName(tr, i.type) }] },
    description: i.summary,
    ...(i.parent ? { partOf: [{ reference: `Task/${i.parent}` }] } : {}),
    executionPeriod: { start: i.created, ...(done ? { end: i.resolved ?? new Date().toISOString() } : {}) },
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

export function basicToTracker(b: any): Tracker {
  const states = exts(b, EXT.trackerState).map((e: any) => ({
    code: part(e, "code")?.valueCode, name: part(e, "name")?.valueString, category: part(e, "category")?.valueCode,
    taskStatus: part(e, "taskStatus")?.valueCode, ...(part(e, "column") ? { column: part(e, "column").valueString } : {}),
  }));
  return {
    id: b.id,
    versionId: b.meta?.versionId,
    key: b.identifier?.find((i: any) => i.system === SYS_TRACKER_KEY)?.value ?? b.id,
    name: b.code?.text ?? b.id,
    description: ext(b, EXT.trackerDescription)?.valueMarkdown,
    counter: ext(b, EXT.trackerCounter)?.valueInteger ?? 0,
    states,
    resolutions: exts(b, EXT.trackerResolution).map((e: any) => ({ code: part(e, "code")?.valueCode, name: part(e, "name")?.valueString, taskStatus: part(e, "taskStatus")?.valueCode })),
    types: exts(b, EXT.trackerType).map((e: any) => ({ code: part(e, "code")?.valueCode, name: part(e, "name")?.valueString, pickable: part(e, "pickable")?.valueBoolean !== false })),
    fields: exts(b, EXT.trackerField).map((e: any) => ({
      key: part(e, "key")?.valueCode, name: part(e, "name")?.valueString, type: part(e, "type")?.valueCode, multiple: part(e, "multiple")?.valueBoolean === true,
      ...((e.extension || []).some((x: any) => x.url === "option") ? { options: (e.extension || []).filter((x: any) => x.url === "option").map((x: any) => x.valueString) } : {}),
    })),
    source: ext(b, EXT.trackerSource)?.valueUrl,
    readOnly: ext(b, EXT.trackerReadOnly)?.valueBoolean === true,
    raw: b,
  };
}

export function trackerToBasic(t: Tracker): any {
  return {
    resourceType: "Basic",
    ...(t.id ? { id: t.id } : {}),
    meta: { profile: [PROFILE_TRACKER] },
    identifier: [{ system: SYS_TRACKER_KEY, value: t.key }],
    code: { coding: [{ system: CS_KIND, code: "tracker" }], text: t.name },
    extension: [
      ...(t.description ? [{ url: EXT.trackerDescription, valueMarkdown: t.description }] : []),
      { url: EXT.trackerCounter, valueInteger: t.counter },
      ...t.states.map((s) => ({ url: EXT.trackerState, extension: [
        { url: "code", valueCode: s.code }, { url: "name", valueString: s.name }, { url: "category", valueCode: s.category }, { url: "taskStatus", valueCode: s.taskStatus },
        ...(s.column ? [{ url: "column", valueString: s.column }] : []),
      ] })),
      ...t.resolutions.map((r) => ({ url: EXT.trackerResolution, extension: [{ url: "code", valueCode: r.code }, { url: "name", valueString: r.name }, { url: "taskStatus", valueCode: r.taskStatus }] })),
      ...t.types.map((x) => ({ url: EXT.trackerType, extension: [{ url: "code", valueCode: x.code }, { url: "name", valueString: x.name }, ...(x.pickable ? [] : [{ url: "pickable", valueBoolean: false }])] })),
      ...t.fields.map((f) => ({ url: EXT.trackerField, extension: [
        { url: "key", valueCode: f.key }, { url: "name", valueString: f.name }, { url: "type", valueCode: f.type }, ...(f.multiple ? [{ url: "multiple", valueBoolean: true }] : []),
        ...(f.options ?? []).map((o) => ({ url: "option", valueString: o })),
      ] })),
      ...(t.source ? [{ url: EXT.trackerSource, valueUrl: t.source }] : []),
      ...(t.readOnly ? [{ url: EXT.trackerReadOnly, valueBoolean: true }] : []),
    ],
  };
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
    trackers: exts(g, EXT.spaceTracker).map((e: any) => refIdOf(e.valueReference?.reference, "Basic")).filter(Boolean),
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
      ...s.trackers.map((t) => ({ url: EXT.spaceTracker, valueReference: { reference: `Basic/${t}` } })),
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
    space: b.subject?.reference?.replace(/^Group\//, ""),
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
