// Forms and form responses in the kind registry (src/kinds.tsx): how the shared detail layout,
// FHIR view, comments, history and links show a Questionnaire and a QuestionnaireResponse.
import React from "react";
import { registerKind, type Change, type FieldRow, type Kind } from "../kinds";
import { CS_ISSUE_TYPE } from "../model";
import { getState } from "../store";
import { Icon } from "../ui";
import { readMapping } from "./extract";
import { viaOf } from "../agent/model";
import {
  EXT_FORM, formTitle, isPublic, issueOf, ownerOf, questions, requestOf, spaceOf, authorOf,
  type Questionnaire, type QuestionnaireResponse,
} from "./model";

const show = (v: any) => (v == null || v === "" || (Array.isArray(v) && !v.length) ? "—" : typeof v === "string" ? v : JSON.stringify(v));
const has = (r: any, url: string) => (r.extension || []).some((e: any) => e.url === url);

export const FORM_STATUS: Record<string, string> = { draft: "Draft", active: "Active", retired: "Retired", unknown: "Unknown" };
export const formLozenge = (status: string) =>
  <span className={`lozenge ${status === "active" ? "lozenge-done" : status === "draft" ? "lozenge-new" : "lozenge-cancelled"}`}>{FORM_STATUS[status] ?? status}</span>;
export const RESPONSE_STATUS: Record<string, string> = { "in-progress": "Draft", completed: "Submitted", amended: "Amended", "entered-in-error": "Entered in error", stopped: "Stopped" };
export const responseLozenge = (status: string) =>
  <span className={`lozenge ${status === "in-progress" ? "lozenge-new" : status === "completed" || status === "amended" ? "lozenge-done" : "lozenge-cancelled"}`}>{RESPONSE_STATUS[status] ?? status}</span>;

/** Space key of a form (from its useContext Group). */
export const formSpaceKey = (q: Questionnaire) => {
  const gid = spaceOf(q);
  return gid ? getState().spaces.find((s) => s.id === gid)?.key : undefined;
};
const personName = (id?: string) => (id ? getState().users.get(id)?.name ?? id : undefined);

function formDiff(a: Questionnaire, b: Questionnaire): Change[] {
  const out: Change[] = [];
  const add = (field: string, x: any, y: any) => { const f = show(x), t = show(y); if (f !== t) out.push({ field, from: f === "—" ? "None" : f, to: t === "—" ? "None" : t }); };
  add("Status", FORM_STATUS[a.status], FORM_STATUS[b.status]);
  add("Title", a.title, b.title);
  add("Space", formSpaceKey(a), formSpaceKey(b));
  add("Public", isPublic(a) ? "Yes" : "No", isPublic(b) ? "Yes" : "No");
  add("Creates issues in", readMapping(a)?.space, readMapping(b)?.space);
  const qa = questions(a).map((x) => x.item.text ?? x.item.linkId), qb = questions(b).map((x) => x.item.text ?? x.item.linkId);
  const added = qb.filter((x) => !qa.includes(x)), removed = qa.filter((x) => !qb.includes(x));
  if (added.length || removed.length) out.push({ field: "Questions", added, removed });
  else if (JSON.stringify(a.item) !== JSON.stringify(b.item)) out.push({ field: "Questions", from: `${qa.length}`, to: `${qb.length} (edited)` });
  if ((a.description ?? "") !== (b.description ?? "")) out.push({ field: "Description", text: [a.description ?? "", b.description ?? ""] });
  return out;
}

function formRows(q: Questionnaire): FieldRow[] {
  const m = readMapping(q);
  const rows: [string, string, string][] = [
    ["Title", "Questionnaire.title", show(q.title)],
    ["Name", "Questionnaire.name", show(q.name)],
    ["Form URL (canonical)", "Questionnaire.url", show(q.url)],
    ["Version", "Questionnaire.version (new version = new resource, same url)", show(q.version)],
    ["Status", "Questionnaire.status", show(q.status)],
    ["Space", "Questionnaire.useContext.valueReference", show(q.useContext?.map((u: any) => u.valueReference?.reference).filter(Boolean))],
    ["Owner", "extension: form-owner", show(q.extension?.find((e: any) => e.url === EXT_FORM.owner)?.valueReference?.reference)],
    ["Publisher", "Questionnaire.publisher", show(q.publisher)],
    ["Public fill link", "extension: form-public", isPublic(q) ? "true" : "—"],
    ["Creates an issue on submit", "extension: form-creates-issue", m ? `in ${m.space ?? "the form's space"}: ${m.fields.map((f) => f.target).join(", ")}` : "—"],
    ["Questions", "Questionnaire.item (linkId, type, enableWhen…)", `${questions(q).length} questions`],
    ["Changed", "Questionnaire.date · meta.lastUpdated", `${show(q.date)} · ${show(q.meta?.lastUpdated)}`],
  ];
  return rows.map(([field, element, value]) => ({ field, element, value }));
}

export const FORM_KIND: Kind<Questionnaire> = {
  id: "form", name: "Form", plural: "Forms", resourceType: "Questionnaire",
  matches: () => true,
  parse: (r) => r,
  key: (q) => q.name ?? q.id ?? "form",
  title: formTitle,
  href: (q) => `/forms/${q.id}`,
  space: formSpaceKey,
  icon: () => <Icon name="form" />,
  status: { name: (q) => FORM_STATUS[q.status] ?? q.status, badge: (q) => formLozenge(q.status), done: (q) => q.status === "retired" },
  people: [{ label: "Owner", element: "extension: form-owner", of: ownerOf }],
  dates: [{ label: "Changed", element: "Questionnaire.date", of: (q) => q.date }],
  fhir: {
    rows: formRows,
    queries: (q) => [
      { label: "All versions", query: `Questionnaire?url=${q.url}` },
      { label: "Responses", query: `QuestionnaireResponse?questionnaire=${q.url}&_sort=-authored` },
      { label: "Form requests", query: `Task?code=${CS_ISSUE_TYPE}|fill-form&_sort=-_lastUpdated` },
    ],
  },
  // Only the owner can change a form, so every version is theirs.
  activity: { comments: true, who: (q) => ownerOf(q), created: () => undefined, diff: formDiff },
  views: ["gallery", "list"],
};
registerKind(FORM_KIND);

function responseRows(qr: QuestionnaireResponse): FieldRow[] {
  const rows: [string, string, string][] = [
    ["Form", "QuestionnaireResponse.questionnaire (url|version)", show(qr.questionnaire)],
    ["Status", "QuestionnaireResponse.status", show(qr.status)],
    ["Author", "QuestionnaireResponse.author", show(qr.author?.reference ?? qr.author?.display)],
    ["Submitted", "QuestionnaireResponse.authored", show(qr.authored)],
    ["About", "QuestionnaireResponse.subject", show(qr.subject?.reference)],
    ["Form request", "extension: form-request", show(requestOf(qr))],
    ["Issue it became", "extension: response-issue", show(issueOf(qr))],
    ["Answers", "QuestionnaireResponse.item (linkId, answer[x])", `${(qr.item || []).length} top-level items`],
  ];
  return rows.map(([field, element, value]) => ({ field, element, value }));
}

/** "Demo User", or "Demo User via agent (Claude)" when an agent token wrote this version. */
export const responseAuthorName = (qr: QuestionnaireResponse) => {
  const who = personName(authorOf(qr)) ?? qr.author?.display ?? "Anonymous";
  const via = viaOf(qr);
  return via ? `${who} via agent (${via.label})` : who;
};

export const FORM_RESPONSE_KIND: Kind<QuestionnaireResponse> = {
  id: "form-response", name: "Response", plural: "Responses", resourceType: "QuestionnaireResponse",
  matches: () => true,
  parse: (r) => r,
  key: (qr) => `Response ${qr.id?.slice(0, 8)}`,
  title: (qr) => `Response by ${responseAuthorName(qr)}${qr.authored ? `, ${new Date(qr.authored).toLocaleDateString()}` : ""}`,
  href: (qr) => `/responses/${qr.id}`,
  space: () => undefined,
  icon: () => <Icon name="form" />,
  status: { name: (qr) => RESPONSE_STATUS[qr.status] ?? qr.status, badge: (qr) => responseLozenge(qr.status), done: (qr) => qr.status === "completed" || qr.status === "amended" },
  people: [{ label: "Author", element: "QuestionnaireResponse.author", of: authorOf }],
  dates: [{ label: "Submitted", element: "QuestionnaireResponse.authored", of: (qr) => qr.authored }],
  fhir: {
    rows: responseRows,
    queries: (qr) => [
      { label: "Its form", query: `Questionnaire?url=${qr.questionnaire?.split("|")[0]}${qr.questionnaire?.includes("|") ? `&version=${qr.questionnaire.split("|")[1]}` : ""}` },
      ...(issueOf(qr) ? [{ label: "Issue it became", query: issueOf(qr)! }] : []),
      ...(requestOf(qr) ? [{ label: "Form request", query: requestOf(qr)! }] : []),
    ],
  },
  activity: {
    comments: true,
    who: (qr) => authorOf(qr),
    created: (qr) => qr.authored,
    diff: (a, b) => {
      const out: Change[] = [];
      if (a.status !== b.status) out.push({ field: "Status", from: RESPONSE_STATUS[a.status], to: RESPONSE_STATUS[b.status] });
      if (JSON.stringify(a.item) !== JSON.stringify(b.item)) out.push({ field: "Answers" });
      if (issueOf(a) !== issueOf(b)) out.push({ field: "Issue", from: issueOf(a) ?? "None", to: issueOf(b) ?? "None" });
      return out;
    },
  },
  views: ["list"],
};
registerKind(FORM_RESPONSE_KIND);

/** Whether a form request or issue mapping is present, for badges. */
export const createsIssues = (q: Questionnaire) => has(q, EXT_FORM.createsIssue);
