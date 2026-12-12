// The custom SearchParameters Stoke relies on, published by conformance.ts.
// HAPI indexes a resource when it is written, so adding one to a loaded server needs a reindex.
import { CS_COLUMN, EXT, NS } from "../src/model";
import { EXT_PAGE } from "../src/wiki/model";
import { EXT_PROP } from "../src/blocks/properties";
import { EXT_ACTION } from "../src/blocks/checklist";
import { EXT_MENTION } from "../src/blocks/model";

export interface SearchParamDef { id: string; base: string; code: string; type: string; expression: string; target?: string[]; description: string; component?: { id: string; expression: string }[] }
export const SEARCH_PARAMS: SearchParamDef[] = [
  { id: "task-sprint", base: "Task", code: "sprint", type: "reference", expression: `Task.extension('${EXT.sprint}').value`, target: ["Basic"], description: "Sprint the issue is planned into" },
  { id: "task-summary", base: "Task", code: "summary", type: "string", expression: "Task.description", description: "Issue summary text" },
  { id: "task-note", base: "Task", code: "text", type: "string", expression: "Task.description | Task.note.text", description: "Summary or description text" },
  { id: "task-label", base: "Task", code: "label", type: "token", expression: `Task.extension('${EXT.label}').value`, description: "Issue label" },
  { id: "task-resolution", base: "Task", code: "resolution", type: "token", expression: "Task.statusReason", description: "Resolution of a Done issue (done, wontdo, duplicate, cannotreproduce)" },
  { id: "task-link-target", base: "Task", code: "link-target", type: "reference", expression: `Task.extension('${EXT.link}').extension('target').value`, description: "What this issue links to (blocks, relates to, duplicates): another issue or any other resource; search it to find inward links" },
  { id: "task-due", base: "Task", code: "due", type: "date", expression: "Task.restriction.period.end", description: "Due date" },
  { id: "task-rank", base: "Task", code: "rank", type: "number", expression: `Task.extension('${EXT.rank}').value`, description: "Backlog order" },
  // Token sorts are alphabetical (asap < routine < stat < urgent), so ORDER BY priority and
  // status sort on these numbers instead.
  { id: "task-priority-order", base: "Task", code: "priority-order", type: "number", expression: "Task.priority.select(iif($this = 'stat', 1, iif($this = 'asap', 2, iif($this = 'urgent', 3, 4))))", description: "Priority as a number: 1 Highest (stat) to 4 Low (routine)" },
  { id: "task-status-order", base: "Task", code: "status-order", type: "number", expression: `Task.businessStatus.coding.where(system = '${CS_COLUMN}').code.select(iif($this = 'backlog', 1, iif($this = 'todo', 2, iif($this = 'inprogress', 3, iif($this = 'review', 4, 5)))))`, description: "Workflow column as a number: 1 Backlog to 5 Done" },
  // Wiki pages and what the proxy derives from their Markdown (src/blocks, docs/page-blocks.md).
  { id: "composition-parent-page", base: "Composition", code: "parent-page", type: "reference", expression: `Composition.extension('${EXT_PAGE.parent}').value`, target: ["Composition"], description: "The page this page sits under (child pages of a page)" },
  { id: "composition-from-template", base: "Composition", code: "from-template", type: "uri", expression: `Composition.extension('${EXT_PAGE.fromTemplate}').value`, description: "The template version a page was made from (Composition/<id>/_history/<n>); from-template:below=Composition/<id>/_history/ finds every page made from a template" },
  { id: "composition-property", base: "Composition", code: "property", type: "token", expression: `Composition.extension('${EXT_PROP}').extension('index').value`, description: "A page property as key|value (value lower case, words joined by hyphens; people by Practitioner id; dates as YYYY-MM-DD), e.g. property=<base>/property/status|scheduled, <base> being https://stoke.exe.xyz/fhir" },
  { id: "composition-link-target", base: "Composition", code: "link-target", type: "reference", expression: `Composition.extension('${EXT.link}').extension('target').value`, description: "What a page refers to ([[…]], ![[…]], a template or form a live list names): search it to find the pages that refer to a page" },
  { id: "composition-mentioned", base: "Composition", code: "mentioned", type: "reference", expression: `Composition.extension('${EXT_MENTION}').value`, target: ["Practitioner"], description: "Someone @-mentioned in the page" },
  { id: "composition-action-owner", base: "Composition", code: "action-owner", type: "reference", expression: `Composition.extension('${EXT_ACTION}').extension('owner').value`, target: ["Practitioner"], description: "Pages with an action item for this person (open or done)" },
  { id: "composition-action-done", base: "Composition", code: "action-done", type: "token", expression: `Composition.extension('${EXT_ACTION}').extension('done').value`, description: "Pages with an action item that is done (true) or open (false)" },
  // Owner and state of the same item, correlated: a FHIR composite would be the natural form, but
  // HAPI refuses reference components, and its composite index did not keep a string owner and the
  // done flag of one repeating extension together (in a probe, owner A open + owner B done matched
  // "A done"), so each item carries an index token instead.
  { id: "composition-action-owner-done", base: "Composition", code: "action-owner-done", type: "token", expression: `Composition.extension('${EXT_ACTION}').extension('index').value`, description: "Pages with an action item for this person in this state, in the same item: action-owner-done=<base>/Practitioner/<id>|false (open) or |true (done)" },
  { id: "basic-sprint-state", base: "Basic", code: "sprint-state", type: "token", expression: `Basic.extension('${EXT.sprintState}').value`, description: "Sprint state (future, active, closed)" },
];

export function searchParameter(sp: (typeof SEARCH_PARAMS)[number]) {
  return {
    resourceType: "SearchParameter", id: sp.id, url: `${NS}/SearchParameter/${sp.id}`,
    name: sp.code, status: "active", description: sp.description, code: sp.code,
    base: [sp.base], type: sp.type, expression: sp.expression,
    ...(sp.target ? { target: sp.target } : {}),
    ...(sp.component ? { component: sp.component.map((c) => ({ definition: `${NS}/SearchParameter/${c.id}`, expression: c.expression })) } : {}),
  };
}
