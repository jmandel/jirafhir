// Connectathon on plain FHIR R4 (docs/connectathon-design.md):
//
//   Event          -> Group (a space) with Group.code = space-kind|event; its landing page is a
//                     QuestionnaireResponse to the Event page form (subject = the event Group)
//   Track          -> Group with Group.code = space-kind|track and extension part-of-event -> the event Group;
//                     its landing page is a QuestionnaireResponse to the Track page form (subject = the track Group)
//   Ordinary space -> Group with no space-kind code
//   Lead           -> Practitioner (telecom email); Group.member with extension member-role = lead
//   Sign-up        -> QuestionnaireResponse to the track's Participation form (subject = track Group, author = Practitioner)
//   Imported data  -> extension import-source on any resource: source page id / url, last edit, import date
//
// The accessors here read a landing-page response into a typed Track / EventPage without needing the
// Questionnaire (they walk the response by linkId), and turn one back into prefill values for
// prefillState / responseFrom.

import { NS } from "../model";
import { answerText, answersByLinkId, findItem, responseFrom, valueOf, type Answer, type PrefillValues, type QRItem, type Questionnaire, type QuestionnaireResponse } from "../forms/model";
import { EP, PP, TP } from "./questionnaires";

export const CS_SPACE_KIND = `${NS}/CodeSystem/space-kind`;
export type SpaceKind = "event" | "track";
export const CAT_EXT_GROUP = {
  /** On a track Group: valueReference -> the event Group it belongs to. */
  partOfEvent: `${NS}/StructureDefinition/part-of-event`,
  /** On Group.member: valueCode lead (more roles may follow). */
  memberRole: `${NS}/StructureDefinition/member-role`,
  /** On any imported resource: complex (url, page-id, title, last-edited-by, last-edited, imported, note). */
  importSource: `${NS}/StructureDefinition/import-source`,
  /** On a Practitioner: the organization name as written on the source page. */
  organizationName: `${NS}/StructureDefinition/organization-name`,
};

// ---------- Group kinds ----------
export const spaceKindOf = (g: any): SpaceKind | undefined => g?.code?.coding?.find((c: any) => c.system === CS_SPACE_KIND)?.code;
export const isEventGroup = (g: any) => spaceKindOf(g) === "event";
export const isTrackGroup = (g: any) => spaceKindOf(g) === "track";
/** Group id of the event a track Group belongs to. */
export const eventOfTrack = (g: any) =>
  (g?.extension || []).find((e: any) => e.url === CAT_EXT_GROUP.partOfEvent)?.valueReference?.reference?.replace(/^Group\//, "") as string | undefined;
export const spaceKindCode = (kind: SpaceKind) => ({ coding: [{ system: CS_SPACE_KIND, code: kind, display: kind === "event" ? "Connectathon event" : "Connectathon track" }] });
/** Practitioner ids of a Group's members with a given role (lead). */
export const membersWithRole = (g: any, role = "lead") =>
  (g?.member || []).filter((m: any) => (m.extension || []).some((e: any) => e.url === CAT_EXT_GROUP.memberRole && e.valueCode === role))
    .map((m: any) => m.entity?.reference?.replace(/^Practitioner\//, "")).filter(Boolean) as string[];
export const leadMember = (practitionerId: string) => ({
  extension: [{ url: CAT_EXT_GROUP.memberRole, valueCode: "lead" }], entity: { reference: `Practitioner/${practitionerId}` },
});

// ---------- import source ----------
export interface ImportSource { url?: string; pageId?: string; title?: string; lastEditedBy?: string; lastEdited?: string; imported: string; note?: string }
export function importSourceExt(s: ImportSource) {
  const sub = (url: string, key: string, v?: string) => (v ? [{ url, [key]: v }] : []);
  return {
    url: CAT_EXT_GROUP.importSource,
    extension: [
      ...sub("url", "valueUri", s.url), ...sub("page-id", "valueString", s.pageId), ...sub("title", "valueString", s.title),
      ...sub("last-edited-by", "valueString", s.lastEditedBy), ...sub("last-edited", "valueDateTime", s.lastEdited),
      ...sub("imported", "valueDate", s.imported), ...sub("note", "valueString", s.note),
    ],
  };
}
export function importSourceOf(r: any): ImportSource | undefined {
  const e = (r?.extension || []).find((x: any) => x.url === CAT_EXT_GROUP.importSource);
  if (!e) return undefined;
  const v = (u: string) => { const x = e.extension?.find((y: any) => y.url === u); return x ? valueOf(x) : undefined; };
  return { url: v("url"), pageId: v("page-id"), title: v("title"), lastEditedBy: v("last-edited-by"), lastEdited: v("last-edited"), imported: v("imported"), note: v("note") };
}

// ---------- typed views ----------
export interface Lead { name: string; email?: string; org?: string; note?: string }
export interface LinkRef { label?: string; url?: string }
export interface Kickoff {
  date?: string; time?: string; platform?: string; link?: string; meetingId?: string; passcode?: string;
  recording?: string; recordingText?: string; slides?: string; asWritten?: string;
}
export type Status = "proposed" | "confirmed";
export interface Role { name: string; description?: string; status?: Status }
export interface Step { action?: string; precondition?: string; successCriteria?: string; bonus?: string; testScripts?: string }
export interface Scenario { name: string; description?: string; roles: string[]; status?: Status; steps: Step[] }
export interface Track {
  title: string; shortDescription?: string; longDescription?: string; type?: string;
  trackReport?: string; trackReportText?: string; workGroup?: string; relatedTracks?: string;
  callForParticipants?: string; prerequisites?: string; justification?: string; clinicalInput?: string;
  leads: Lead[]; leadEmails?: string;
  specifications: LinkRef[]; expectedParticipants: string[]; zulip: LinkRef[];
  kickoff: Kickoff;
  roles: Role[]; scenarios: Scenario[]; scenarioNotes?: string; testScripts?: string; testingTools: string[]; security?: string;
  otherSections: { heading?: string; text?: string }[]; links: LinkRef[];
}
export const emptyTrack = (title = ""): Track => ({
  title, leads: [], specifications: [], expectedParticipants: [], zulip: [], kickoff: {}, roles: [], scenarios: [], testingTools: [], otherSections: [], links: [],
});

export type KeyDateKind = "proposals-due" | "lead-kickoff" | "touchpoint" | "early-bird" | "drop-date" | "kickoff-window" | "info-session" | "event" | "ballot" | "other";
export interface KeyDate {
  kind?: KeyDateKind; label: string; audience?: "track-leads" | "participants" | "everyone"; start?: string; end?: string;
  asWritten?: string; link?: string; agenda: string[]; notes?: string; basis?: "stated" | "derived" | "inferred"; resources: LinkRef[];
}
export interface EventPage {
  name: string; shortName?: string; number?: number; status?: "candidate" | "confirmed" | "cancelled"; start?: string; end?: string;
  datesAsWritten?: string; format?: string; url?: string;
  administrator: { name?: string; role?: string; emails: string[] };
  expectation?: string;
  registration: { url?: string; earlyBird?: string; earlyBirdAsWritten?: string; fees?: string };
  keyDates: KeyDate[]; links: (LinkRef & { note?: string })[]; participantChecklist: string[]; leadChecklist: string[]; notes?: string;
}

// ---------- reading responses ----------
/** All instances of an item (repeating groups or questions) among `items`. */
const all = (items: QRItem[] | undefined, linkId: string) => (items || []).filter((i) => i.linkId === linkId);
const answers = (items: QRItem[] | undefined, linkId: string): Answer[] => all(items, linkId).flatMap((i) => i.answer || []);
/** Plain values: codes for choices (so status = "proposed"), the text of anything else. */
const plain = (a: Answer) => (a.valueCoding ? a.valueCoding.code ?? a.valueCoding.display : a.valueString ?? answerText(a));
const one = (items: QRItem[] | undefined, linkId: string): string | undefined => { const a = answers(items, linkId)[0]; return a ? plain(a) || undefined : undefined; };
/** Display text (for open-choice answers such as Type, where the label is the value). */
const oneText = (items: QRItem[] | undefined, linkId: string): string | undefined => { const a = answers(items, linkId)[0]; return a ? answerText(a) || undefined : undefined; };
const many = (items: QRItem[] | undefined, linkId: string): string[] => answers(items, linkId).map(plain).filter(Boolean) as string[];
const inst = (items: QRItem[] | undefined, linkId: string) => all(items, linkId).map((g) => g.item || []);
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;

export function trackFromResponse(qr: QuestionnaireResponse): Track {
  const it = qr.item;
  const k = inst(it, TP.kickoff)[0];
  return {
    ...defined({
      title: one(it, TP.title) ?? "", shortDescription: one(it, TP.shortDescription), longDescription: one(it, TP.longDescription), type: oneText(it, TP.type),
      trackReport: one(it, TP.trackReport), trackReportText: one(it, TP.trackReportText), workGroup: one(it, TP.workGroup), relatedTracks: one(it, TP.relatedTracks),
      callForParticipants: one(it, TP.callForParticipants), prerequisites: one(it, TP.prerequisites), justification: one(it, TP.justification), clinicalInput: one(it, TP.clinicalInput),
      leadEmails: one(it, TP.leadEmails), scenarioNotes: one(it, TP.scenarioNotes), testScripts: one(it, TP.testScripts), security: one(it, TP.security),
    }),
    title: one(it, TP.title) ?? "",
    leads: inst(it, TP.leads).map((g) => defined({ name: one(g, TP.leadName) ?? "", email: one(g, TP.leadEmail), org: one(g, TP.leadOrg), note: one(g, TP.leadNote) })),
    specifications: inst(it, TP.specs).map((g) => defined({ label: one(g, TP.specLabel), url: one(g, TP.specUrl) })),
    expectedParticipants: many(it, TP.expected),
    zulip: inst(it, TP.zulip).map((g) => defined({ label: one(g, TP.zulipLabel), url: one(g, TP.zulipUrl) })),
    kickoff: k ? defined({
      date: one(k, TP.kickoffDate), time: one(k, TP.kickoffTime), platform: oneText(k, TP.kickoffPlatform), link: one(k, TP.kickoffLink),
      meetingId: one(k, TP.kickoffMeetingId), passcode: one(k, TP.kickoffPasscode), recording: one(k, TP.kickoffRecording),
      recordingText: one(k, TP.kickoffRecordingText), slides: one(k, TP.kickoffSlides), asWritten: one(k, TP.kickoffAsWritten),
    }) : {},
    roles: inst(it, TP.roles).map((g) => defined({ name: one(g, TP.roleName) ?? "", description: one(g, TP.roleDescription), status: one(g, TP.roleStatus) as Status | undefined })),
    scenarios: inst(it, TP.scenarios).map((g) => ({
      ...defined({ name: one(g, TP.scenarioName) ?? "", description: one(g, TP.scenarioDescription), status: one(g, TP.scenarioStatus) as Status | undefined }),
      name: one(g, TP.scenarioName) ?? "",
      roles: many(g, TP.scenarioRoles),
      steps: inst(g, TP.steps).map((s) => defined({
        action: one(s, TP.stepAction), precondition: one(s, TP.stepPrecondition), successCriteria: one(s, TP.stepSuccess), bonus: one(s, TP.stepBonus), testScripts: one(s, TP.stepTestScripts),
      })),
    })),
    testingTools: many(it, TP.testingTools),
    otherSections: inst(it, TP.other).map((g) => defined({ heading: one(g, TP.otherHeading), text: one(g, TP.otherText) })),
    links: inst(it, TP.links).map((g) => defined({ label: one(g, TP.linkLabel), url: one(g, TP.linkUrl) })),
  };
}

/** An open-choice answer kept exactly as written: the option only when its label matches exactly, otherwise the text. */
function exactChoice(q: Questionnaire | undefined, linkId: string, v?: string): PrefillValues[string] {
  if (!v) return undefined;
  const opt = q && findItem(q, linkId)?.item.answerOption?.find((o) => o.valueCoding?.display === v);
  return opt ? { valueCoding: opt.valueCoding } : { valueString: v };
}

/**
 * A Track as prefill values for the Track page form (prefillState / responseFrom). Pass the form so
 * the open-choice Type keeps its exact wording (prefill otherwise matches option labels ignoring case).
 */
export function trackValues(t: Track, q?: Questionnaire): PrefillValues {
  const k = t.kickoff || {};
  return {
    [TP.title]: t.title, [TP.shortDescription]: t.shortDescription, [TP.longDescription]: t.longDescription, [TP.type]: exactChoice(q, TP.type, t.type),
    [TP.trackReport]: t.trackReport, [TP.trackReportText]: t.trackReportText, [TP.workGroup]: t.workGroup, [TP.relatedTracks]: t.relatedTracks,
    [TP.callForParticipants]: t.callForParticipants, [TP.prerequisites]: t.prerequisites, [TP.justification]: t.justification, [TP.clinicalInput]: t.clinicalInput,
    [TP.leads]: t.leads.map((l) => ({ [TP.leadName]: l.name, [TP.leadEmail]: l.email, [TP.leadOrg]: l.org, [TP.leadNote]: l.note })),
    [TP.leadEmails]: t.leadEmails,
    [TP.specs]: t.specifications.map((s) => ({ [TP.specLabel]: s.label, [TP.specUrl]: s.url })),
    [TP.expected]: t.expectedParticipants,
    [TP.zulip]: t.zulip.map((z) => ({ [TP.zulipLabel]: z.label, [TP.zulipUrl]: z.url })),
    [TP.kickoff]: {
      [TP.kickoffDate]: k.date, [TP.kickoffTime]: k.time, [TP.kickoffPlatform]: k.platform, [TP.kickoffLink]: k.link, [TP.kickoffMeetingId]: k.meetingId,
      [TP.kickoffPasscode]: k.passcode, [TP.kickoffRecording]: k.recording, [TP.kickoffRecordingText]: k.recordingText, [TP.kickoffSlides]: k.slides, [TP.kickoffAsWritten]: k.asWritten,
    },
    [TP.roles]: t.roles.map((r) => ({ [TP.roleName]: r.name, [TP.roleDescription]: r.description, [TP.roleStatus]: r.status })),
    [TP.scenarios]: t.scenarios.map((s) => ({
      [TP.scenarioName]: s.name, [TP.scenarioDescription]: s.description, [TP.scenarioRoles]: s.roles, [TP.scenarioStatus]: s.status,
      [TP.steps]: s.steps.map((st) => ({ [TP.stepAction]: st.action, [TP.stepPrecondition]: st.precondition, [TP.stepSuccess]: st.successCriteria, [TP.stepBonus]: st.bonus, [TP.stepTestScripts]: st.testScripts })),
    })),
    [TP.scenarioNotes]: t.scenarioNotes, [TP.testScripts]: t.testScripts, [TP.testingTools]: t.testingTools, [TP.security]: t.security,
    [TP.other]: t.otherSections.map((o) => ({ [TP.otherHeading]: o.heading, [TP.otherText]: o.text })),
    [TP.links]: t.links.map((l) => ({ [TP.linkLabel]: l.label, [TP.linkUrl]: l.url })),
  };
}

/** A track page response for a track Group. */
export function trackResponse(q: Questionnaire, t: Track, trackGroupId: string, fields: Partial<QuestionnaireResponse> = {}): QuestionnaireResponse {
  return responseFrom(q, trackValues(t, q), { subject: { reference: `Group/${trackGroupId}` }, ...fields });
}

export function eventFromResponse(qr: QuestionnaireResponse): EventPage {
  const it = qr.item;
  const admin = inst(it, EP.admin)[0], reg = inst(it, EP.registration)[0];
  const num = answers(it, EP.number)[0]?.valueInteger;
  return {
    ...defined({
      shortName: one(it, EP.shortName), number: num, status: one(it, EP.status) as EventPage["status"], start: one(it, EP.start), end: one(it, EP.end),
      datesAsWritten: one(it, EP.datesAsWritten), format: one(it, EP.format), url: one(it, EP.url), expectation: one(it, EP.expectation), notes: one(it, EP.notes),
    }),
    name: one(it, EP.name) ?? "",
    administrator: { ...defined({ name: one(admin, EP.adminName), role: one(admin, EP.adminRole) }), emails: many(admin, EP.adminEmail) },
    registration: defined({ url: one(reg, EP.regUrl), earlyBird: one(reg, EP.earlyBird), earlyBirdAsWritten: one(reg, EP.earlyBirdAsWritten), fees: one(reg, EP.fees) }),
    keyDates: inst(it, EP.keyDates).map((g) => ({
      ...defined({
        kind: one(g, EP.kdKind) as KeyDateKind | undefined, audience: one(g, EP.kdAudience) as KeyDate["audience"], start: one(g, EP.kdStart), end: one(g, EP.kdEnd),
        asWritten: one(g, EP.kdAsWritten), link: one(g, EP.kdLink), notes: one(g, EP.kdNotes), basis: one(g, EP.kdBasis) as KeyDate["basis"],
      }),
      label: one(g, EP.kdLabel) ?? "",
      agenda: many(g, EP.kdAgenda),
      resources: inst(g, EP.kdResources).map((r) => defined({ label: one(r, EP.kdResLabel), url: one(r, EP.kdResUrl) })),
    })),
    links: inst(it, EP.links).map((g) => defined({ label: one(g, EP.linkLabel), url: one(g, EP.linkUrl), note: one(g, EP.linkNote) })),
    participantChecklist: many(it, EP.participantChecklist),
    leadChecklist: many(it, EP.leadChecklist),
  };
}

export function eventValues(e: EventPage): PrefillValues {
  return {
    [EP.name]: e.name, [EP.shortName]: e.shortName, [EP.number]: e.number, [EP.status]: e.status, [EP.start]: e.start, [EP.end]: e.end,
    [EP.datesAsWritten]: e.datesAsWritten, [EP.format]: e.format, [EP.url]: e.url,
    [EP.admin]: { [EP.adminName]: e.administrator.name, [EP.adminRole]: e.administrator.role, [EP.adminEmail]: e.administrator.emails },
    [EP.expectation]: e.expectation,
    [EP.registration]: { [EP.regUrl]: e.registration.url, [EP.earlyBird]: e.registration.earlyBird, [EP.earlyBirdAsWritten]: e.registration.earlyBirdAsWritten, [EP.fees]: e.registration.fees },
    [EP.keyDates]: e.keyDates.map((d) => ({
      [EP.kdKind]: d.kind, [EP.kdLabel]: d.label, [EP.kdAudience]: d.audience, [EP.kdStart]: d.start, [EP.kdEnd]: d.end, [EP.kdAsWritten]: d.asWritten,
      [EP.kdLink]: d.link, [EP.kdAgenda]: d.agenda, [EP.kdNotes]: d.notes, [EP.kdBasis]: d.basis,
      [EP.kdResources]: d.resources.map((r) => ({ [EP.kdResLabel]: r.label, [EP.kdResUrl]: r.url })),
    })),
    [EP.links]: e.links.map((l) => ({ [EP.linkLabel]: l.label, [EP.linkUrl]: l.url, [EP.linkNote]: l.note })),
    [EP.participantChecklist]: e.participantChecklist, [EP.leadChecklist]: e.leadChecklist, [EP.notes]: e.notes,
  };
}

export function eventResponse(q: Questionnaire, e: EventPage, eventGroupId: string, fields: Partial<QuestionnaireResponse> = {}): QuestionnaireResponse {
  return responseFrom(q, eventValues(e), { subject: { reference: `Group/${eventGroupId}` }, ...fields });
}

// ---------- template rows ----------
/** Help text and placeholders from the "Propose a Track" template (templates.json, older copy 79510863). */
const TEMPLATE_TEXT: RegExp[] = [
  /Describe each type of system that could participate/i,
  /Describe the different scenarios participating systems can engage in/i,
  /^\s*Role \d+ Name:?\s*$/i,
  /^\s*Scenario Step \d+ Name:?\s*$/i,
  /^\s*(?:Action|Precondition|Success Criteria|Bonus point):?\s*$/i,
];
const has = (s?: string) => Boolean(s && s.trim());
const isTemplateText = (s?: string) => Boolean(s && TEMPLATE_TEXT.some((re) => re.test(s)));
/** The track's roles and scenarios without the template's unfilled placeholder rows. */
export const realRoles = (t: Track) => t.roles.filter((r) => has(r.name) && !(isTemplateText(r.name) && !has(r.description)));
export const realScenarios = (t: Track) => t.scenarios.filter((s) => has(s.name) && !(isTemplateText(s.name) && s.steps.every((st) => [st.action, st.successCriteria].every((v) => !has(v) || isTemplateText(v)))));

// ---------- sign-ups ----------
export interface Choice { code?: string; label: string }
/** One sign-up: a response to a track's Participation form. */
export interface Participant {
  id: string; org: string; system: string; version?: string; roles: Choice[]; example: boolean;
  author?: string; authored?: string; status: QuestionnaireResponse["status"];
}
export function participantFromResponse(qr: QuestionnaireResponse): Participant {
  const m = answersByLinkId(qr);
  const text = (linkId: string) => { const a = m.get(linkId)?.[0]; return a ? answerText(a) || undefined : undefined; };
  return {
    id: qr.id ?? "", org: text(PP.org) ?? "", system: text(PP.system) ?? "", version: text(PP.version),
    roles: (m.get(PP.roles) || []).map((a) => (a.valueCoding ? { code: a.valueCoding.code, label: a.valueCoding.display ?? a.valueCoding.code ?? "" } : { label: answerText(a) })).filter((c) => c.label),
    example: valueOf(m.get(PP.example)?.[0] ?? {}) === true,
    author: qr.author?.reference?.replace(/^Practitioner\//, ""), authored: qr.authored, status: qr.status,
  };
}

// ---------- text ----------
const ABBREV = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|St|vs|etc|e\.g|i\.e|approx|Inc|No|Fig)\.$/i;
/**
 * Splits imported text into its first sentence and the rest, without rewording anything: the first
 * sentence ends at ". ", "! " or "? " (not after a common abbreviation such as "Dr.") or at a line break.
 */
export function splitFirstSentence(text?: string): [string, string] {
  const t = (text ?? "").trim();
  if (!t) return ["", ""];
  const nl = t.indexOf("\n");
  const re = /[.!?](?=\s)/g;
  let m: RegExpExecArray | null;
  let end = -1;
  while ((m = re.exec(t))) {
    if (nl >= 0 && m.index > nl) break;
    if (m[0] === "." && ABBREV.test(t.slice(Math.max(0, m.index - 8), m.index + 1))) continue;
    end = m.index + 1;
    break;
  }
  if (end < 0) end = nl >= 0 ? nl : t.length;
  return [t.slice(0, end).trim(), t.slice(end).trim()];
}
export const firstSentence = (text?: string) => splitFirstSentence(text)[0];
