// The custom SearchParameters JiraFHIR relies on, shared by import.ts and the migrations.
// HAPI indexes a resource when it is written, so adding one to a loaded server needs a reindex.
import { CS_COLUMN, EXT, NS } from "../src/model";

export const SEARCH_PARAMS: { id: string; base: string; code: string; type: string; expression: string; target?: string[]; description: string }[] = [
  { id: "task-sprint", base: "Task", code: "sprint", type: "reference", expression: `Task.extension('${EXT.sprint}').value`, target: ["Basic"], description: "Sprint the issue is planned into" },
  { id: "task-summary", base: "Task", code: "summary", type: "string", expression: "Task.description", description: "Issue summary text" },
  { id: "task-note", base: "Task", code: "text", type: "string", expression: "Task.description | Task.note.text", description: "Summary or description text" },
  { id: "task-label", base: "Task", code: "label", type: "token", expression: `Task.extension('${EXT.label}').value`, description: "Issue label" },
  { id: "task-resolution", base: "Task", code: "resolution", type: "token", expression: "Task.statusReason", description: "Resolution of a Done issue (done, wontdo, duplicate, cannotreproduce)" },
  { id: "task-link-target", base: "Task", code: "link-target", type: "reference", expression: `Task.extension('${EXT.link}').extension('target').value`, target: ["Task"], description: "Issue this one links to (blocks, relates to, duplicates); search it to find inward links" },
  { id: "task-due", base: "Task", code: "due", type: "date", expression: "Task.restriction.period.end", description: "Due date" },
  { id: "task-rank", base: "Task", code: "rank", type: "number", expression: `Task.extension('${EXT.rank}').value`, description: "Backlog order" },
  // Token sorts are alphabetical (asap < routine < stat < urgent), so ORDER BY priority and
  // status sort on these numbers instead.
  { id: "task-priority-order", base: "Task", code: "priority-order", type: "number", expression: "Task.priority.select(iif($this = 'stat', 1, iif($this = 'asap', 2, iif($this = 'urgent', 3, 4))))", description: "Priority as a number: 1 Highest (stat) to 4 Low (routine)" },
  { id: "task-status-order", base: "Task", code: "status-order", type: "number", expression: `Task.businessStatus.coding.where(system = '${CS_COLUMN}').code.select(iif($this = 'backlog', 1, iif($this = 'todo', 2, iif($this = 'inprogress', 3, iif($this = 'review', 4, 5)))))`, description: "Workflow column as a number: 1 Backlog to 5 Done" },
  { id: "basic-sprint-state", base: "Basic", code: "sprint-state", type: "token", expression: `Basic.extension('${EXT.sprintState}').value`, description: "Sprint state (future, active, closed)" },
  { id: "basic-identifier-proj", base: "Basic", code: "project-key", type: "token", expression: "Basic.identifier", description: "Project key" },
];

export function searchParameter(sp: (typeof SEARCH_PARAMS)[number]) {
  return {
    resourceType: "SearchParameter", id: sp.id, url: `${NS}/SearchParameter/${sp.id}`,
    name: sp.code, status: "active", description: sp.description, code: sp.code,
    base: [sp.base], type: sp.type, expression: sp.expression,
    ...(sp.target ? { target: sp.target } : {}),
  };
}
