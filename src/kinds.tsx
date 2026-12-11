// The kind registry: one entry per kind of object in a space (issues now; forms and form
// responses next). The generic building blocks read it: the detail layout and its FHIR view
// (field-to-element table, Validate), comments and history on any resource, links to any
// resource, and the list view. See docs/workspace-design.md, "Kind registry".
//
// To add a kind: describe it as a `Kind<T>` and call `registerKind(kind)` once at start-up
// (e.g. from the module that renders it). Nothing else needs to change for it to get comments,
// history, Provenance, the FHIR view, and to be linkable from issues.
import React from "react";
import {
  COLUMNS, ISSUE_TYPES, PRIORITIES, PROFILE_ISSUE, resolutionName, taskToIssue, SYS_ISSUE_KEY, SYS_SPACE_KEY, groupToSpace,
  type Issue, type IssueLink, type Space,
} from "./model";
import { getState } from "./store";
import { StatusLozenge, TypeIcon, fmtDate } from "./ui";

/** Ids of the kinds this round knows about. Forms and form responses are built by stream F/I. */
export type KindId = "issue" | "space" | "form" | "form-response" | (string & {});

/** One row of the FHIR view's "Where each field lives" table. */
export interface FieldRow { field: string; element: string; value: string }

/** A change between two versions, for the History tab. `text` is a long-text before/after shown as a diff. */
export interface Change { field: string; from?: string; to?: string; added?: string[]; removed?: string[]; text?: [string, string] }

export interface Kind<T = any> {
  id: KindId;
  /** "Issue", "Form", "Form response": used in labels such as "Validate against the issue profile". */
  name: string;
  plural: string;
  /** The FHIR resource type every object of this kind is stored as. */
  resourceType: string;
  /** Canonical of the profile its resources conform to (offers "Validate against the … profile"). */
  profile?: string;
  /** Whether a resource of `resourceType` is of this kind (an issue is a Task with an issue key). */
  matches(r: any): boolean;
  /** FHIR resource -> the app's view of it. */
  parse(r: any): T;
  /** Short handle shown in links and lists (SIG-23, a form's name). */
  key(x: T): string;
  title(x: T): string;
  /** Global URL of its detail page (/browse/SIG-23, /forms/<id>). */
  href(x: T): string;
  /** Key of the space it belongs to, if any. */
  space(x: T): string | undefined;
  /** Small leading icon in lists and link rows. */
  icon?(x: T): React.ReactNode;
  /** Status lozenge; `done` strikes the key through in link rows. */
  status?: { name(x: T): string; badge(x: T): React.ReactNode; done(x: T): boolean };
  /** People and dates, with the element each lives in (design table "people", "dates"). */
  people?: { label: string; element: string; of(x: T): string | undefined }[];
  dates?: { label: string; element: string; of(x: T): string | undefined }[];
  fhir: {
    /** The field-to-element table of the FHIR view. */
    rows(x: T, r: any): FieldRow[];
    /** Extra FHIR console shortcuts for this object. */
    queries?(x: T, r: any): { label: string; query: string }[];
  };
  activity: {
    /** Comments (Communication.partOf -> this resource) are offered. */
    comments: boolean;
    /** Who wrote a version: the editor, or the creator for the first version. */
    who(x: T, created: boolean): string | undefined;
    /** When the object was created (the first version's time). */
    created(x: T): string | undefined;
    /** What changed between two consecutive versions. Without it History lists versions only. */
    diff?(a: T, b: T): Change[];
  };
  /** Views a space offers for this kind (design: List for any kind, Board with a status, Gallery for forms). */
  views: ("list" | "board" | "gallery")[];
}

const registry = new Map<KindId, Kind>();
export function registerKind<T>(k: Kind<T>) { registry.set(k.id, k as Kind); }
export const kindById = (id: KindId) => registry.get(id);
export const allKinds = () => [...registry.values()];

/** The kind a resource belongs to, or a plain fallback so any resource can still be shown and linked. */
export function kindFor(r: any): Kind {
  for (const k of registry.values()) if (k.resourceType === r?.resourceType && k.matches(r)) return k;
  return fallbackKind(r?.resourceType ?? "Resource");
}

/** Any other resource: title from title / name / id, no status. */
export function fallbackKind(resourceType: string): Kind<any> {
  return {
    id: resourceType, name: resourceType, plural: resourceType, resourceType, matches: () => true, parse: (r) => r,
    key: (r) => `${resourceType}/${r.id}`,
    title: (r) => r.title ?? (typeof r.name === "string" ? r.name : r.name?.[0]?.text) ?? r.code?.text ?? `${resourceType}/${r.id}`,
    href: (r) => `/fhir-console?q=${encodeURIComponent(`${resourceType}/${r.id}`)}`,
    space: () => undefined,
    fhir: { rows: () => [] },
    activity: { comments: true, who: () => undefined, created: (r) => r.meta?.lastUpdated },
    views: ["list"],
  };
}

// ---------- issues: Task with the issue profile ----------
const statusName = (i: Issue) => (i.column === "done" && i.resolution && i.resolution !== "done" ? resolutionName(i.resolution)! : COLUMNS.find((c) => c.id === i.column)!.name);

/** Changes between consecutive Task versions, in Jira's "X changed the Status" style. */
function issueDiff(a: Issue, b: Issue): Change[] {
  const s = getState();
  const user = (id?: string) => (id ? s.users.get(id)?.name ?? id : undefined);
  const data = s.data[b.space];
  const sprint = (id?: string) => (id ? data?.sprints.find((x) => x.id === id)?.name ?? id : undefined);
  const issue = (id?: string) => (id ? data?.issues.get(id)?.key ?? id : undefined);
  const out: Change[] = [];
  const none = (x: any) => (x == null || x === "" ? "None" : String(x));
  const add = (field: string, x: any, y: any) => { if (none(x) !== none(y)) out.push({ field, from: none(x), to: none(y) }); };
  const list = (field: string, xs: string[], ys: string[]) => {
    const added = ys.filter((y) => !xs.includes(y)), removed = xs.filter((x) => !ys.includes(x));
    if (added.length || removed.length) out.push({ field, added, removed });
  };
  add(a.column === "done" && b.column === "done" ? "Resolution" : "Status", statusName(a), statusName(b));
  add("Summary", a.summary, b.summary);
  add("Assignee", user(a.assignee), user(b.assignee));
  add("Priority", PRIORITIES.find((p) => p.id === a.priority)?.name, PRIORITIES.find((p) => p.id === b.priority)?.name);
  add("Type", ISSUE_TYPES.find((t) => t.id === a.type)?.name, ISSUE_TYPES.find((t) => t.id === b.type)?.name);
  add("Sprint", sprint(a.sprint), sprint(b.sprint));
  add("Story points", a.points, b.points);
  list("Labels", a.labels, b.labels);
  add("Parent", issue(a.parent), issue(b.parent));
  add("Due date", fmtDate(a.due), fmtDate(b.due));
  const link = (l: IssueLink) => `${l.type} ${issue(l.target)}`;
  list("Links", a.links.map(link), b.links.map(link));
  if (a.description !== b.description) out.push({ field: "Description", text: [a.description, b.description] });
  if (a.rank !== b.rank && !out.length) out.push({ field: "Rank" });
  return out;
}

/** How each Jira field is stored on the Task, with the value it has right now. */
function issueRows(i: Issue, t: any): FieldRow[] {
  const ext = (url: string) => (t.extension || []).filter((e: any) => e.url.endsWith(url));
  const show = (v: any) => (v == null || v === "" || (Array.isArray(v) && !v.length) ? "—" : typeof v === "string" ? v : JSON.stringify(v));
  const rows: [string, string, string][] = [
    ["Key", "Task.identifier (issue-key)", show(t.identifier?.find((x: any) => x.system?.endsWith("issue-key"))?.value)],
    ["Space", "Task.groupIdentifier", show(t.groupIdentifier?.value)],
    ["Summary", "Task.description", show(t.description)],
    ["Description", "Task.note[0].text", t.note?.[0]?.text ? `${t.note[0].text.length} characters of Markdown` : "—"],
    ["Status", "Task.businessStatus + Task.status", `${show(t.businessStatus?.coding?.[0]?.code)} / ${show(t.status)}`],
    ["Resolution", "Task.statusReason (status completed or cancelled)", show(t.statusReason?.coding?.[0]?.code)],
    ["Type", "Task.code", show(t.code?.coding?.[0]?.code)],
    ["Priority", "Task.priority", show(t.priority)],
    ["Assignee", "Task.owner", show(t.owner?.reference)],
    ["Reporter", "Task.requester", show(t.requester?.reference)],
    ["Parent / epic", "Task.partOf", show(t.partOf?.map((x: any) => x.reference))],
    ["Sprint", "extension: sprint", show(ext("/sprint")[0]?.valueReference?.reference)],
    ["Labels", "extension: label (×n)", show(ext("/label").map((e: any) => e.valueCoding?.code))],
    ["Story points", "extension: story-points", show(ext("/story-points")[0]?.valueDecimal)],
    ["Links", "extension: issue-link (×n) · inward: Task?link-target", `${ext("/issue-link").length} stored here; links from other issues: Task?link-target=Task/${t.id}`],
    ["Rank", "extension: rank", show(ext("/rank")[0]?.valueDecimal)],
    ["Created", "Task.authoredOn", show(t.authoredOn)],
    ["Updated", "Task.lastModified · meta.lastUpdated", `${show(t.lastModified)} · ${show(t.meta?.lastUpdated)}`],
    ["Last edited by", "extension: modified-by", show(ext("/modified-by")[0]?.valueReference?.reference)],
    ["Resolved", "Task.executionPeriod.end", show(t.executionPeriod?.end)],
    ["Due", "Task.restriction.period.end", show(t.restriction?.period?.end)],
    ["Source", "Task.identifier (source-url)", show(i.source)],
  ];
  return rows.map(([field, element, value]) => ({ field, element, value }));
}

export const ISSUE_KIND: Kind<Issue> = {
  id: "issue", name: "Issue", plural: "Issues", resourceType: "Task", profile: PROFILE_ISSUE,
  matches: (r) => (r.identifier || []).some((x: any) => x.system === SYS_ISSUE_KEY),
  parse: taskToIssue,
  key: (i) => i.key,
  title: (i) => i.summary,
  href: (i) => `/browse/${i.key}`,
  space: (i) => i.space,
  icon: (i) => <TypeIcon type={i.type} />,
  status: { name: statusName, badge: (i) => <StatusLozenge column={i.column} resolution={i.resolution} />, done: (i) => i.column === "done" },
  people: [
    { label: "Assignee", element: "Task.owner", of: (i) => i.assignee },
    { label: "Reporter", element: "Task.requester", of: (i) => i.reporter },
  ],
  dates: [
    { label: "Created", element: "Task.authoredOn", of: (i) => i.created },
    { label: "Updated", element: "Task.lastModified", of: (i) => i.updated },
    { label: "Resolved", element: "Task.executionPeriod.end", of: (i) => i.resolved },
    { label: "Due", element: "Task.restriction.period.end", of: (i) => i.due },
  ],
  fhir: {
    rows: issueRows,
    queries: (i) => [
      ...(i.parent ? [{ label: "Epic + siblings", query: `Task?_id=${i.parent}&_revinclude=Task:part-of` }] : []),
      { label: "Inward links", query: `Task?link-target=Task/${i.id}` },
    ],
  },
  activity: {
    comments: true,
    // Versions written by the import scripts carry no editor.
    who: (i, created) => (created ? i.reporter : i.modifiedBy),
    created: (i) => i.created,
    diff: issueDiff,
  },
  views: ["board", "list"],
};
registerKind(ISSUE_KIND);

// ---------- spaces: Group with a space key ----------
// Not listed in a space (it is the space), but linkable and shown by name wherever a
// reference to one turns up (an issue link, a form's useContext).
export const SPACE_KIND: Kind<Space> = {
  id: "space", name: "Space", plural: "Spaces", resourceType: "Group",
  matches: (r) => (r.identifier || []).some((x: any) => x.system === SYS_SPACE_KEY),
  parse: groupToSpace,
  key: (s) => s.key,
  title: (s) => s.name,
  href: (s) => `/s/${s.key}`,
  space: (s) => s.key,
  icon: (s) => <span className="proj-avatar sm" style={{ background: s.color }}>{s.key.slice(0, 2)}</span>,
  people: [{ label: "Lead", element: "extension: project-lead", of: (s) => s.lead }],
  fhir: {
    rows: (s, g) => [
      { field: "Key", element: "Group.identifier (project-key)", value: s.key },
      { field: "Name", element: "Group.name", value: s.name },
      { field: "Members", element: "Group.member.entity", value: `${(g.member || []).length} Practitioners` },
      { field: "Lead", element: "extension: project-lead", value: s.lead ? `Practitioner/${s.lead}` : "—" },
      { field: "Description", element: "extension: project-description", value: s.description ? `${s.description.length} characters of Markdown` : "—" },
      { field: "Colour", element: "extension: project-color", value: s.color },
      { field: "Issue counter", element: "extension: issue-counter", value: String(s.counter) },
    ],
    queries: (s) => [{ label: "Issues", query: `Task?group-identifier=${s.key}` }, { label: "Sprints", query: `Basic?subject=Group/${s.id}` }],
  },
  activity: { comments: true, who: () => undefined, created: (s) => s.raw?.meta?.lastUpdated },
  views: [],
};
registerKind(SPACE_KIND);
