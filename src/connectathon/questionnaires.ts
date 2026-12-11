// The Connectathon forms, generated as plain R4 Questionnaires (docs/connectathon-design.md):
//
//   Event page      one form for every event: key dates (with join links), quick links, checklists
//   Track page      one form for every track, built from templates.json#trackTemplate; a track's
//                   landing page is a response to it (subject = the track Group)
//   Participation   one form per track: the sign-up, with that track's roles and scenarios as choices
//   Result          one form per track: one response per recorded outcome (scenario x systems)
//   Report-out      the FMG "Connectathon Track Report" (templates.json#reportOutTemplate), FMM 2 fields
//                   marked with the fmm2-evidence extension and "(FMM 2)" in their text
//
// Everything here is pure: the builders take the template JSON or a Track and return a Questionnaire.
// Canonical URLs are stable (no random ids), so the import can PUT them again and responses keep
// resolving. Answer option codes are stable slugs, so $validate can check answers across versions.

import { NS } from "../model";
import { computerName, slug, withHelp, USAGE_CONTEXT_TYPE, SPACE_CONTEXT_CODE, type AnswerOption, type QItem, type Questionnaire } from "../forms/model";
import type { Track } from "./model";

export const CAT_EXT = {
  /** On a report-out item: this field is FMM 2 evidence (valueBoolean true). */
  fmm2: `${NS}/StructureDefinition/fmm2-evidence`,
  /** On a Questionnaire: what it is in the connectathon model (valueCode: event-page | track-page | participation | result | report-out). */
  formRole: `${NS}/StructureDefinition/connectathon-form`,
};
export type FormRole = "event-page" | "track-page" | "participation" | "result" | "report-out";
/** Shared pages: one response per subject (the event or track Group), and any account may amend it (server.ts). */
export const SHARED_FORM_ROLES: FormRole[] = ["event-page", "track-page", "report-out"];

export const Q_ID = { eventPage: "connectathon-event-page", trackPage: "connectathon-track-page", reportOut: "connectathon-report-out" };
export const Q_URL = {
  eventPage: `${NS}/Questionnaire/${Q_ID.eventPage}`,
  trackPage: `${NS}/Questionnaire/${Q_ID.trackPage}`,
  reportOut: `${NS}/Questionnaire/${Q_ID.reportOut}`,
};
/** Per-track forms: ids are the track Group id plus a suffix (e.g. cat44-pct-participation). */
export const participationId = (trackGroupId: string) => `${trackGroupId}-participation`.slice(0, 64);
export const resultId = (trackGroupId: string) => `${trackGroupId}-result`.slice(0, 64);
export const participationUrl = (trackGroupId: string) => `${NS}/Questionnaire/${participationId(trackGroupId)}`;
export const resultUrl = (trackGroupId: string) => `${NS}/Questionnaire/${resultId(trackGroupId)}`;

export const FORM_DATE = "2026-12-11T00:00:00Z";

// ---------- small builders ----------
type Opts = Partial<QItem> & { help?: string | null };
function item(linkId: string, text: string, type: QItem["type"], o: Opts = {}): QItem {
  const { help, ...rest } = o;
  const i: QItem = { linkId, text, type, ...rest };
  return help ? withHelp(i, help) : i;
}
const group = (linkId: string, text: string, items: QItem[], o: Opts = {}) => item(linkId, text, "group", { ...o, item: [...(o.item || []), ...items] });
const heading = (linkId: string, text: string): QItem => ({ linkId, text, type: "display" });
const codes = (system: string, xs: [string, string][]): AnswerOption[] => xs.map(([code, display]) => ({ valueCoding: { system, code, display } }));

/** A stable option code for a free-text label (role or scenario name), unique within `taken`. */
export function optionCode(label: string, taken: Set<string>): string {
  const base = slug(label, 40) || "option";
  let code = base, n = 2;
  while (taken.has(code)) code = `${base}-${n++}`;
  taken.add(code);
  return code;
}

function form(id: string, title: string, role: FormRole, description: string, item: QItem[], spaces: string[]): Questionnaire {
  return {
    resourceType: "Questionnaire", id, url: `${NS}/Questionnaire/${id}`, version: "1", name: computerName(title), title,
    status: "active", date: FORM_DATE, publisher: "JiraFHIR Connectathon import", description,
    extension: [{ url: CAT_EXT.formRole, valueCode: role }],
    useContext: spaces.map((g) => ({ code: { system: USAGE_CONTEXT_TYPE, code: SPACE_CONTEXT_CODE }, valueReference: { reference: `Group/${g}` } })),
    item,
  };
}
export const formRoleOf = (q: Questionnaire) => q.extension?.find((e: any) => e.url === CAT_EXT.formRole)?.valueCode as FormRole | undefined;

// ---------- event page ----------
export const EP = {
  name: "name", shortName: "shortName", number: "number", status: "status", start: "start", end: "end", datesAsWritten: "datesAsWritten",
  format: "format", url: "url",
  admin: "administrator", adminName: "administrator.name", adminRole: "administrator.role", adminEmail: "administrator.email",
  expectation: "expectation",
  registration: "registration", regUrl: "registration.url", earlyBird: "registration.earlyBird", earlyBirdAsWritten: "registration.earlyBirdAsWritten", fees: "registration.fees",
  keyDates: "keyDates", kdKind: "keyDates.kind", kdLabel: "keyDates.label", kdAudience: "keyDates.audience", kdStart: "keyDates.start", kdEnd: "keyDates.end",
  kdAsWritten: "keyDates.asWritten", kdLink: "keyDates.link", kdAgenda: "keyDates.agenda", kdNotes: "keyDates.notes", kdBasis: "keyDates.basis",
  kdResources: "keyDates.resources", kdResLabel: "keyDates.resources.label", kdResUrl: "keyDates.resources.url",
  links: "links", linkLabel: "links.label", linkUrl: "links.url", linkNote: "links.note",
  participantChecklist: "participantChecklist", leadChecklist: "leadChecklist", notes: "notes",
} as const;

export const KEY_DATE_KINDS: [string, string][] = [
  ["proposals-due", "Track proposals due"], ["lead-kickoff", "Track-lead kickoff call"], ["touchpoint", "Track-lead touchpoint"],
  ["early-bird", "Early-bird registration closes"], ["drop-date", "Final date to drop a track"], ["kickoff-window", "Track kickoff window"],
  ["info-session", "Participant information session"], ["event", "Event"], ["ballot", "Ballot"], ["other", "Other"],
];
export const BASIS: [string, string][] = [["stated", "Stated in a source"], ["derived", "Derived from sources"], ["inferred", "Inferred; needs confirmation"]];

export function eventPageQuestionnaire(eventGroups: string[] = []): Questionnaire {
  const sys = `${Q_URL.eventPage}/answers`;
  return form(Q_ID.eventPage, "Connectathon event page", "event-page",
    "The landing page of a Connectathon event space: dates, key dates with their join links, quick links and checklists. The track index is generated from the track spaces, not kept here.",
    [
      item(EP.name, "Event name", "string", { required: true }),
      item(EP.shortName, "Short name", "string", { help: "e.g. CAT44" }),
      item(EP.number, "Connectathon number", "integer", { help: "Used to spot text copied from earlier events (\"Connectathon 43\")." }),
      item(EP.status, "Status", "choice", { answerOption: codes(sys, [["candidate", "Candidate (not confirmed)"], ["confirmed", "Confirmed"], ["cancelled", "Cancelled"]]) }),
      item(EP.start, "First day", "date"),
      item(EP.end, "Last day", "date"),
      item(EP.datesAsWritten, "Dates as written", "string"),
      item(EP.format, "Format", "string", { help: "In person (where) or virtual, and the time zone." }),
      item(EP.url, "Event page (source)", "url"),
      group(EP.admin, "Connectathon administrator", [
        item(EP.adminName, "Name", "string"), item(EP.adminRole, "Role", "string"), item(EP.adminEmail, "Email", "string", { repeats: true }),
      ]),
      item(EP.expectation, "Expectation of participants", "text"),
      group(EP.registration, "Registration", [
        item(EP.regUrl, "Registration link", "url"), item(EP.earlyBird, "Early-bird cut-off", "date"),
        item(EP.earlyBirdAsWritten, "Early-bird cut-off as written", "string"), item(EP.fees, "Fees", "text"),
      ]),
      group(EP.keyDates, "Key dates", [
        item(EP.kdKind, "Kind", "choice", { answerOption: codes(sys, KEY_DATE_KINDS) }),
        item(EP.kdLabel, "What happens", "string", { required: true }),
        item(EP.kdAudience, "For", "choice", { answerOption: codes(sys, [["track-leads", "Track leads"], ["participants", "Participants"], ["everyone", "Everyone"]]) }),
        item(EP.kdStart, "Date (or first day)", "date"),
        item(EP.kdEnd, "Last day (for a range)", "date"),
        item(EP.kdAsWritten, "Date and time as written", "string"),
        item(EP.kdLink, "Join link", "url"),
        item(EP.kdAgenda, "Agenda", "string", { repeats: true }),
        item(EP.kdNotes, "Notes", "text"),
        item(EP.kdBasis, "Basis", "choice", { answerOption: codes(sys, BASIS) }),
        group(EP.kdResources, "Resources", [item(EP.kdResLabel, "Label", "string"), item(EP.kdResUrl, "Link", "url")], { repeats: true }),
      ], { repeats: true }),
      group(EP.links, "Quick links", [item(EP.linkLabel, "Label", "string", { required: true }), item(EP.linkUrl, "Link", "url"), item(EP.linkNote, "Note", "string")], { repeats: true, help: "A quick link with no target is flagged on the event dashboard." }),
      item(EP.participantChecklist, "Participant checklist", "string", { repeats: true }),
      item(EP.leadChecklist, "Track-lead checklist", "string", { repeats: true }),
      item(EP.notes, "Notes", "text"),
    ], eventGroups);
}

// ---------- track page ----------
export const TP = {
  title: "title", shortDescription: "shortDescription", longDescription: "longDescription", type: "type",
  trackReport: "trackReport", trackReportText: "trackReport.text", workGroup: "workGroup", relatedTracks: "relatedTracks",
  callForParticipants: "callForParticipants", prerequisites: "prerequisites", justification: "justification", clinicalInput: "clinicalInput",
  leads: "leads", leadName: "leads.name", leadEmail: "leads.email", leadOrg: "leads.org", leadNote: "leads.note", leadEmails: "leadEmails",
  specs: "specifications", specLabel: "specifications.label", specUrl: "specifications.url",
  expected: "expectedParticipants",
  zulip: "zulip", zulipLabel: "zulip.label", zulipUrl: "zulip.url",
  kickoff: "kickoff", kickoffDate: "kickoff.date", kickoffTime: "kickoff.time", kickoffPlatform: "kickoff.platform", kickoffLink: "kickoff.link",
  kickoffMeetingId: "kickoff.meetingId", kickoffPasscode: "kickoff.passcode", kickoffRecording: "kickoff.recording",
  kickoffRecordingText: "kickoff.recording.text", kickoffSlides: "kickoff.slides", kickoffAsWritten: "kickoff.asWritten",
  roles: "roles", roleName: "roles.name", roleDescription: "roles.description", roleStatus: "roles.status",
  scenarios: "scenarios", scenarioName: "scenarios.name", scenarioDescription: "scenarios.description", scenarioRoles: "scenarios.roles",
  scenarioStatus: "scenarios.status", steps: "scenarios.steps", stepAction: "scenarios.steps.action", stepPrecondition: "scenarios.steps.precondition",
  stepSuccess: "scenarios.steps.successCriteria", stepBonus: "scenarios.steps.bonus", stepTestScripts: "scenarios.steps.testScripts",
  scenarioNotes: "scenarioNotes", testScripts: "testScripts", testingTools: "testingTools", security: "security",
  other: "otherSections", otherHeading: "otherSections.heading", otherText: "otherSections.text",
  links: "pageLinks", linkLabel: "pageLinks.label", linkUrl: "pageLinks.url",
} as const;

export const PROPOSED_OR_CONFIRMED: [string, string][] = [["proposed", "Proposed"], ["confirmed", "Confirmed"]];

/**
 * The track page form. Labels, order and help text come from templates.json#trackTemplate; the
 * template's "people" leads become a repeating name/email/org group, its kickoff a group with the date,
 * join link and recording as separate questions, and its role and scenario tables repeating groups.
 * Only the title, lead names, role names and scenario names are required: everything else is checked by
 * the readiness rules, so a lead can save a page that is still incomplete.
 */
export function trackPageQuestionnaire(template: any, eventGroups: string[] = []): Questionnaire {
  const sys = `${Q_URL.trackPage}/answers`;
  const f = (linkId: string) => (template?.fields || []).find((x: any) => x.linkId === linkId) ?? {};
  const label = (linkId: string, fallback: string) => f(linkId).field ?? fallback;
  const help = (linkId: string) => f(linkId).help ?? undefined;
  const col = (linkId: string, n: number) => f(linkId).columns?.[n] ?? {};
  const typeOptions = (f("type").observedValues || []).map((v: string) => [optionCodeStatic(v), v] as [string, string]);
  return form(Q_ID.trackPage, "Connectathon track page", "track-page",
    "The landing page of a Connectathon track space, from the HL7 \"Propose a Track\" template (fields as on the Connectathon 44 pages). Leads edit it as a form; the readiness checklist is computed from it.",
    [
      heading("h-track", "Track"),
      item(TP.title, label("title", "Title"), "string", { required: true, help: help("title") }),
      item(TP.shortDescription, label("shortDescription", "Short Description"), "text", { help: help("shortDescription") }),
      item(TP.longDescription, label("longDescription", "Long Description"), "text", { help: help("longDescription") }),
      item(TP.type, label("type", "Type"), "open-choice", { answerOption: codes(sys, typeOptions), help: help("type") }),
      item(TP.trackReport, label("trackReport", "Track Report"), "url", { help: help("trackReport") }),
      item(TP.trackReportText, "Track Report (as written, when not a link)", "string"),
      item(TP.workGroup, label("workGroup", "Associated Work Group"), "text", { help: help("workGroup") }),
      item(TP.relatedTracks, label("relatedTracks", "Related Tracks?"), "text", { help: help("relatedTracks") }),
      item(TP.callForParticipants, label("callForParticipants", "Call for participants"), "text", { help: help("callForParticipants") }),
      item(TP.prerequisites, label("prerequisites", "Track Prerequisites"), "text", { help: help("prerequisites") }),
      item(TP.justification, label("justification", "Justification and Objectives"), "text", { help: help("justification") }),
      item(TP.clinicalInput, label("clinicalInput", "Clinical input requested (if any)"), "text", { help: help("clinicalInput") }),

      heading("h-leads", "Leads"),
      group(TP.leads, label("leads", "Track Lead(s)"), [
        item(TP.leadName, "Name", "string", { required: true }),
        item(TP.leadEmail, "Email", "string"),
        item(TP.leadOrg, "Organization", "string"),
        item(TP.leadNote, "Note", "string", { help: "e.g. \"supporting\", \"proposed lead\"" }),
      ], { repeats: true, help: "One entry per lead, so each email sits with its name." }),
      item(TP.leadEmails, `${label("leadEmails", "Track Lead Email(s)")} (as written)`, "text", { help: "The separate email field of the Confluence template, kept as written." }),

      heading("h-specs", "Specifications and participants"),
      group(TP.specs, label("specifications", "Specification Information"), [item(TP.specLabel, "Specification", "string"), item(TP.specUrl, "Link", "url")], { repeats: true, help: help("specifications") }),
      item(TP.expected, label("expectedParticipants", "Expected Participants"), "string", { repeats: true, help: help("expectedParticipants") }),

      heading("h-comm", "Communication"),
      group(TP.zulip, label("zulip", "Zulip stream"), [item(TP.zulipLabel, "Stream / topic", "string"), item(TP.zulipUrl, "Link", "url")], { repeats: true, help: help("zulip") }),
      group(TP.kickoff, label("kickoff", "Track Kick off Call"), [
        item(TP.kickoffDate, "Date", "date"),
        item(TP.kickoffTime, "Time (with time zone)", "string"),
        item(TP.kickoffPlatform, "Platform", "open-choice", { answerOption: codes(sys, [["zoom", "Zoom"], ["teams", "Teams"], ["other", "Other"]]) }),
        item(TP.kickoffLink, col("kickoff", 0).field ?? "Join link (Zoom/Teams)", "url"),
        item(TP.kickoffMeetingId, "Meeting ID", "string"),
        item(TP.kickoffPasscode, "Passcode", "string"),
        item(TP.kickoffRecording, "Recording", "url", { help: "Post the recording link after the call." }),
        item(TP.kickoffRecordingText, "Recording (as written, when not a link)", "string"),
        item(TP.kickoffSlides, "Agenda / slides", "string"),
        item(TP.kickoffAsWritten, "Kick-off call as written", "text"),
      ], { help: help("kickoff") }),

      heading("h-testing", "Testing scenario"),
      group(TP.roles, label("roles", "System Roles"), [
        item(TP.roleName, "Role name", "string", { required: true }),
        item(TP.roleDescription, "Description / capabilities", "text"),
        item(TP.roleStatus, "Status", "choice", { answerOption: codes(sys, PROPOSED_OR_CONFIRMED), help: "Proposed: drafted from sources, not yet agreed by the track." }),
      ], { repeats: true, help: help("roles") }),
      group(TP.scenarios, label("scenarios", "Scenarios"), [
        item(TP.scenarioName, "Scenario name", "string", { required: true }),
        item(TP.scenarioDescription, "Description", "text"),
        item(TP.scenarioRoles, "Roles involved", "string", { repeats: true }),
        item(TP.scenarioStatus, "Status", "choice", { answerOption: codes(sys, PROPOSED_OR_CONFIRMED) }),
        group(TP.steps, "Steps", [
          item(TP.stepAction, "Action", "text"),
          item(TP.stepPrecondition, "Precondition", "text"),
          item(TP.stepSuccess, "Success Criteria", "text"),
          item(TP.stepBonus, "Bonus point", "text"),
          item(TP.stepTestScripts, "TestScript(s)", "string"),
        ], { repeats: true }),
      ], { repeats: true, help: help("scenarios") }),
      item(TP.scenarioNotes, "Notes on the scenarios", "text"),
      item(TP.testScripts, label("testScripts", "TestScript(s)"), "text", { help: help("testScripts") }),
      item(TP.testingTools, "Testing tools", "string", { repeats: true }),
      item(TP.security, label("security", "Security and Privacy Considerations"), "text", { help: help("security") }),

      heading("h-more", "More"),
      group(TP.other, "Other sections", [item(TP.otherHeading, "Heading", "string"), item(TP.otherText, "Text", "text")], { repeats: true }),
      group(TP.links, "Links on the page", [item(TP.linkLabel, "Label", "string"), item(TP.linkUrl, "Link", "url")], { repeats: true }),
    ], eventGroups);
}
/** Option codes for fixed lists (no collision handling needed). */
const optionCodeStatic = (label: string) => slug(label, 40) || "option";

// ---------- participation (per track) ----------
export const PP = {
  org: "org", system: "system", version: "version", independent: "independent", affiliation: "affiliation",
  roles: "roles", scenarios: "scenarios",
  endpoints: "endpoints", endpointUrl: "endpoints.url", endpointKind: "endpoints.kind", endpointNotes: "endpoints.notes",
  contact: "contact", contactName: "contact.name", contactEmail: "contact.email",
  example: "example", notes: "notes",
} as const;

/** Answer options for a track's roles and scenarios; codes are stable slugs of the names. */
export function trackOptions(track: Pick<Track, "roles" | "scenarios">, system: string) {
  const rt = new Set<string>(), st = new Set<string>();
  return {
    roles: track.roles.filter((r) => r.name?.trim()).map((r) => ({ valueCoding: { system, code: optionCode(r.name, rt), display: r.name } })),
    scenarios: track.scenarios.filter((s) => s.name?.trim()).map((s) => ({ valueCoding: { system, code: optionCode(s.name, st), display: s.name } })),
  };
}

/** The sign-up form for one track: choices are that track's roles and scenarios (free text if it has none yet). */
export function participationQuestionnaire(trackGroupId: string, track: Track): Questionnaire {
  const url = participationUrl(trackGroupId);
  const o = trackOptions(track, `${url}/answers`);
  const choice = (linkId: string, text: string, options: AnswerOption[], help: string) =>
    options.length ? item(linkId, text, "choice", { repeats: true, answerOption: options, help }) : item(linkId, text, "string", { repeats: true, help: `${help} (The track has not listed any yet.)` });
  return form(participationId(trackGroupId), `${track.title}: participation`, "participation",
    `Sign up a system for the ${track.title} track. One response per system; the roster, the independence count and the FMM 2 check are computed from these.`,
    [
      item(PP.org, "Organization", "string", { required: true, help: "The company or group that develops the system." }),
      item(PP.system, "System / product name", "string", { required: true }),
      item(PP.version, "Version", "string"),
      item(PP.independent, "Independently developed codebase?", "boolean", { required: true, help: "Yes if no other participating system shares its codebase, vendor or parent company." }),
      item(PP.affiliation, "Affiliated with (other participating organization or system)", "string", { repeats: true, help: "Same parent company, consulting firm or shared codebase. Affiliated systems count once toward FMM 2." }),
      choice(PP.roles, "Roles this system plays", o.roles, "Pick every system role you will test."),
      choice(PP.scenarios, "Scenarios you plan to test", o.scenarios, "Pick the scenarios you will try."),
      group(PP.endpoints, "Endpoints", [
        item(PP.endpointUrl, "URL", "url"), item(PP.endpointKind, "What it is", "string", { help: "e.g. FHIR base, authorization server, WADO-RS base" }), item(PP.endpointNotes, "Notes", "string"),
      ], { repeats: true, help: "Do not put credentials here: this form is visible to everyone in the space." }),
      group(PP.contact, "Contact", [item(PP.contactName, "Name", "string"), item(PP.contactEmail, "Email", "string")]),
      item(PP.example, "Example data (not a real sign-up)", "boolean"),
      item(PP.notes, "Notes", "text"),
    ], [trackGroupId]);
}

// ---------- result (per track) ----------
export const RP = { scenario: "scenario", systems: "systems", result: "result", notes: "notes", recordedBy: "recordedBy", testedOn: "testedOn", example: "example" } as const;
export const RESULTS: [string, string][] = [["pass", "Pass"], ["partial", "Partial"], ["fail", "Fail"], ["not-tested", "Not tested"]];
export const resultSystem = (trackGroupId: string) => `${resultUrl(trackGroupId)}/answers`;

/** One recorded outcome: a scenario, the participant systems involved, and pass / partial / fail / not tested. */
export function resultQuestionnaire(trackGroupId: string, track: Track): Questionnaire {
  const url = resultUrl(trackGroupId);
  const o = trackOptions(track, `${url}/answers`);
  return form(resultId(trackGroupId), `${track.title}: test result`, "result",
    `One response per tested combination in the ${track.title} track: the scenario, the systems that took part (as named in their participation responses), and the outcome. The results matrix and the FMM 2 check read these.`,
    [
      o.scenarios.length
        ? item(RP.scenario, "Scenario", "choice", { required: true, answerOption: o.scenarios })
        : item(RP.scenario, "Scenario", "string", { required: true }),
      item(RP.systems, "Participant systems involved", "string", { repeats: true, required: true, help: "System names as given in their participation responses (or QuestionnaireResponse/<id>)." }),
      item(RP.result, "Result", "choice", { required: true, answerOption: codes(`${url}/answers`, RESULTS) }),
      item(RP.notes, "Notes", "text"),
      item(RP.recordedBy, "Recorded by", "string"),
      item(RP.testedOn, "Tested on", "date"),
      item(RP.example, "Example data (not a real result)", "boolean"),
    ], [trackGroupId]);
}

// ---------- report-out (FMG template) ----------
/** linkIds of the report-out form (the template's own, plus a few for its table columns and Yes/No + text fields). */
export const RO = {
  track: "track", event: "event", preparedBy: "preparedBy", date: "date", trackPage: "trackPage",
  history: "history",
  artifactKind: "s1.artifactKind", artifacts: "s1.artifacts", changed: "s1.changed", changedDetail: "s1.changed.detail", ordinal: "s1.ordinal",
  systems: "s3.systems", sysName: "s3.systems.system", sysOrg: "s3.systems.org", sysRoles: "s3.systems.roles", sysScenarios: "s3.systems.scenarios", sysIndependent: "s3.systems.independent",
  count: "s3.count", affiliated: "s3.affiliated", affiliatedDetail: "s3.affiliated.detail", observers: "s3.observers",
  scope: "s4.scope", scenarios: "s4.scenarios", coverage: "s4.coverage", outOfScope: "s4.outOfScope", realisticData: "s4.realisticData", realisticDetail: "s4.realisticData.detail",
  threeSystems: "s5.threeSystems", meaning: "s5.meaning", perScenario: "s5.perScenario", partial: "s5.partial",
  achievements: "s6", issues: "s7.issues", jira: "s7.jira", carried: "s7.carried", links: "s8", nextSteps: "s9",
  submit: "s10.submit", submitLink: "s10.link", attestation: "s10.attestation", attestConfirm: "s10.attestation.confirm", attestName: "s10.attestation.name", attestDate: "s10.attestation.date",
} as const;
/** Report-out artifact table columns (s1.artifacts.*), in template order. */
export const RO_ARTIFACT_COLS = ["artifact", "version", "link", "currentFmm", "targetFmm", "connectathonNumber", "coverage", "changes"] as const;
export const RO_HISTORY_ROWS = ["ig", "current", "prior", "total", "sequence", "sinceRelease", "thisCycle", "lastTested"] as const;

const ITEM_TYPE: Record<string, QItem["type"]> = { text: "string", longText: "text", url: "url", date: "date", integer: "integer", boolean: "boolean", choice: "choice", email: "string" };

/**
 * The FMG Connectathon Track Report as a form: sections 1 and 3-10 (the template has no section 2).
 * FMM 2 fields carry the fmm2-evidence extension and "(FMM 2)" in their text; the FMM 2 check in
 * fmm.ts lists the ones still empty when a target FMM is 2 or higher.
 */
export function reportOutQuestionnaire(template: any, eventGroups: string[] = []): Questionnaire {
  const sys = `${Q_URL.reportOut}/answers`;
  const fields: any[] = template?.fields || [];
  const f = (linkId: string) => fields.find((x) => x.linkId === linkId) ?? {};
  const fmm = (linkId: string): Partial<QItem> => (f(linkId).fmm2 ? { extension: [{ url: CAT_EXT.fmm2, valueBoolean: true }] } : {});
  const text = (linkId: string, fallback = linkId) => `${f(linkId).field ?? fallback}${f(linkId).fmm2 ? " (FMM 2)" : ""}`;
  const simple = (linkId: string, type?: QItem["type"], extra: Opts = {}) =>
    item(linkId, text(linkId), type ?? ITEM_TYPE[f(linkId).type] ?? "string", { ...fmm(linkId), help: f(linkId).help, ...extra });
  /** Template "boolean+text": a Yes/No question and a text field for the explanation. */
  const yesNoText = (linkId: string, detail: string, detailText: string, onlyIfYes: boolean) => [
    simple(linkId, "boolean"),
    item(detail, detailText, "text", { ...fmm(linkId), ...(onlyIfYes ? { enableWhen: [{ question: linkId, operator: "=" as const, answerBoolean: true }] } : {}) }),
  ];
  const cols = (linkId: string) => f(linkId).columns || f(linkId).rows || [];
  const tableItems = (linkId: string, ids: readonly string[]) => cols(linkId).map((c: any, n: number) =>
    item(`${linkId}.${ids[n] ?? `c${n}`}`, c.field, ITEM_TYPE[c.type] ?? "string", { ...fmm(linkId), help: c.help }));
  const section = (linkId: string, title: string, items: QItem[]) => group(linkId, title, items);
  const sec = (prefix: string) => fields.find((x) => x.linkId.startsWith(prefix))?.section ?? prefix;
  const artifactOptions = (f(RO.artifactKind).options || []).map((o: string, n: number) => [["new", "updated", "unchanged"][n] ?? `o${n}`, o] as [string, string]);

  return form(Q_ID.reportOut, "Connectathon track report", "report-out",
    `${template?.title ?? "Connectathon Track Report (FMG template)"}. ${template?.instructions ?? ""}`.trim(),
    [
      section("header", "Track report", [simple(RO.track), simple(RO.event), simple(RO.preparedBy), simple(RO.date, "date"), simple(RO.trackPage, "url")]),
      group(RO.history, f(RO.history).field ?? "Testing History", tableItems(RO.history, RO_HISTORY_ROWS), { repeats: true }),
      section("s1", sec("s1."), [
        simple(RO.artifactKind, "choice", { repeats: true, answerOption: codes(sys, artifactOptions) }),
        group(RO.artifacts, text(RO.artifacts), tableItems(RO.artifacts, RO_ARTIFACT_COLS), { repeats: true, ...fmm(RO.artifacts) }),
        ...yesNoText(RO.changed, RO.changedDetail, "What changed", true),
        simple(RO.ordinal),
      ]),
      section("s3", sec("s3."), [
        group(RO.systems, text(RO.systems), [
          item(RO.sysName, cols(RO.systems)[0]?.field ?? "System / product", "string", fmm(RO.systems)),
          item(RO.sysOrg, cols(RO.systems)[1]?.field ?? "Organization", "string", fmm(RO.systems)),
          item(RO.sysRoles, cols(RO.systems)[2]?.field ?? "Role(s)", "string", fmm(RO.systems)),
          item(RO.sysScenarios, cols(RO.systems)[3]?.field ?? "Scenarios", "string", fmm(RO.systems)),
          item(RO.sysIndependent, cols(RO.systems)[4]?.field ?? "Independently developed?", "boolean", fmm(RO.systems)),
        ], { repeats: true, help: f(RO.systems).help, ...fmm(RO.systems) }),
        simple(RO.count, "integer"),
        ...yesNoText(RO.affiliated, RO.affiliatedDetail, "How they are affiliated, and how they were counted", true),
        simple(RO.observers),
      ]),
      section("s4", sec("s4."), [
        simple(RO.scope, "text"), simple(RO.scenarios, "text"),
        simple(RO.coverage, "string", { help: `${f(RO.coverage).help ?? ""}${f(RO.coverage).fmm2Threshold ? ` FMM 2 expects ${f(RO.coverage).fmm2Threshold}.` : ""}`.trim() }),
        simple(RO.outOfScope, "text"),
        ...yesNoText(RO.realisticData, RO.realisticDetail, "Describe the test data", false),
      ]),
      section("s5", sec("s5."), [
        simple(RO.threeSystems, "boolean"), simple(RO.meaning, "text"), simple(RO.perScenario, "text"),
        simple(RO.partial, "text", { enableWhen: [{ question: RO.threeSystems, operator: "=", answerBoolean: false }] }),
      ]),
      section("s6-section", sec("s6"), [simple(RO.achievements, "text")]),
      section("s7", sec("s7."), [simple(RO.issues, "text"), simple(RO.jira, "text"), simple(RO.carried, "text")]),
      section("s8-section", sec("s8"), [simple(RO.links, "text")]),
      section("s9-section", sec("s9"), [simple(RO.nextSteps, "text")]),
      section("s10", sec("s10."), [
        simple(RO.submit, "boolean"),
        simple(RO.submitLink, "string"),
        group(RO.attestation, text(RO.attestation), [
          item(RO.attestConfirm, (f(RO.attestation).help ?? "I confirm the information above accurately reflects what was tested and observed during this track.").replace(/\s*Name:.*$/, ""), "boolean", fmm(RO.attestation)),
          item(RO.attestName, "Name", "string", fmm(RO.attestation)),
          item(RO.attestDate, "Date", "date", fmm(RO.attestation)),
        ], fmm(RO.attestation)),
      ]),
    ], eventGroups);
}

/** linkIds of the report-out's FMM 2 questions (not groups). */
export function fmm2LinkIds(q: Questionnaire): string[] {
  const out: string[] = [];
  const visit = (items?: QItem[]) => {
    for (const i of items || []) {
      if (i.type !== "group" && i.type !== "display" && i.extension?.some((e: any) => e.url === CAT_EXT.fmm2 && e.valueBoolean)) out.push(i.linkId);
      visit(i.item);
    }
  };
  visit(q.item);
  return out;
}
