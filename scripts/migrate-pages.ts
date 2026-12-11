// Migrate Connectathon event and track pages from form responses to wiki pages
// (docs/connectathon-design.md, "Next (decided Dec 11)"), straight to HAPI (not through the proxy).
//
//   bun scripts/migrate-pages.ts http://localhost:8090/fhir [--dry-run]
//   bun scripts/migrate-pages.ts https://… --yes [--dry-run]     (anything not on localhost needs --yes)
//
// For every live response to the Event page or Track page form (the latest version, so edits made in
// the app are kept), it writes the space's home page, Composition/page-<Group id>, with the same
// content (src/connectathon/pages.ts), authored by everyone who wrote a version of the response
// (from its Provenance) and attested by the last of them. Track pages are copies of their event's
// "Track page" template (Composition/template-<event>-track, created if missing; hints from
// data/connectathon/templates.json when it is found), with from-template set. Comments on a response
// move to its page; a track's participation form is regenerated from the page's roles and scenarios.
// Then it deletes the responses, the Event page and Track page forms (every version) and the
// Provenance that points only at them. Each step is one transaction with a Provenance by u-importer.
// Safe to run again: a page that exists is left as it is, and a second run finds nothing to delete.
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { NS } from "../src/model";
import { answerText, type Answer, type QRItem, type QuestionnaireResponse } from "../src/forms/model";
import { importSourceOf, type EventPage, type KeyDate, type KeyDateKind, type Status, type Track } from "../src/connectathon/model";
import { eventSections, homePage, homePageId, participationFromPage, trackSections, trackTemplateId, trackTemplateSections } from "../src/connectathon/pages";
import { participationId, FORM_DATE } from "../src/connectathon/questionnaires";
import { trackName } from "../src/connectathon/source";
import { CAT_EXT_GROUP } from "../src/connectathon/model";
import { pageComposition, type Section } from "../src/wiki/model";

const args = process.argv.slice(2);
const BASE = args.find((a) => /^https?:\/\//.test(a))?.replace(/\/$/, "");
const DRY = args.includes("--dry-run");
if (!BASE) { console.error("usage: bun scripts/migrate-pages.ts <fhir base> [--dry-run] [--yes]"); process.exit(2); }
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(`${BASE}/`) && !args.includes("--yes")) {
  console.error(`${BASE} is not on localhost: pass --yes to migrate it (take a backup first).`);
  process.exit(2);
}
const IMPORTER = "u-importer";
const PAGE_FORMS = { event: `${NS}/Questionnaire/connectathon-event-page`, track: `${NS}/Questionnaire/connectathon-track-page` };

// ---------- HTTP ----------
const H = { accept: "application/fhir+json", "content-type": "application/fhir+json", "cache-control": "no-cache" };
async function req(method: string, path: string, body?: any, ok404 = false) {
  const r = await fetch(path.startsWith("http") ? path : `${BASE}/${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  const json = text ? JSON.parse(text) : undefined;
  if (ok404 && (r.status === 404 || r.status === 410)) return undefined;
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(json?.issue || []).map((i: any) => i.diagnostics).join("; ") || text.slice(0, 500)}`);
  return json;
}
async function searchAll(path: string) {
  const out: any[] = [];
  for (let url: string | undefined = path; url;) {
    const b = await req("GET", url);
    out.push(...(b.entry || []).map((e: any) => ({ ...e.resource, _mode: e.search?.mode })));
    url = b.link?.find((l: any) => l.relation === "next")?.url;
  }
  return out.map(({ _mode, ...r }) => (_mode === "include" ? { ...r, _include: true } : r));
}
const ref = (r: any) => `${r.resourceType}/${r.id}`;
const unversioned = (s: string) => s.replace(/\/_history\/[^/]+$/, "");
const AUTO_VERSION = "http://hapifhir.io/fhir/StructureDefinition/auto-version-references-at-path";
const provenance = (target: string, activity: "CREATE" | "UPDATE", source?: string) => ({
  resourceType: "Provenance", meta: { extension: [{ url: AUTO_VERSION, valueString: "target" }] },
  target: [{ reference: target }], recorded: new Date().toISOString(),
  activity: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-DataOperation", code: activity, display: activity === "CREATE" ? "create" : "revise" }] },
  agent: [{ type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "author", display: "Author" }] }, who: { reference: `Practitioner/${IMPORTER}` } }],
  ...(source ? { entity: [{ role: "source", what: { display: source } }] } : {}),
});
const tx = (entry: any[]) => req("POST", "", { resourceType: "Bundle", type: "transaction", entry });

// ---------- reading the old page responses (the Track page and Event page forms' linkIds) ----------
const EP = {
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
const TP = {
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


// ---------- the templates.json hints, if the import data is at hand ----------
function templatesJson() {
  for (let d = dirname(new URL(import.meta.url).pathname); d !== "/"; d = dirname(d)) {
    const f = join(d, "data/connectathon/templates.json");
    if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  }
}

// ---------- plan ----------
const live = (qr: any) => qr.status !== "entered-in-error" && qr.status !== "stopped";
const qrs = [
  ...(await searchAll(`QuestionnaireResponse?questionnaire=${encodeURIComponent(PAGE_FORMS.event)}&_count=200`)).map((qr) => ({ qr, kind: "event" as const })),
  ...(await searchAll(`QuestionnaireResponse?questionnaire=${encodeURIComponent(PAGE_FORMS.track)}&_count=200`)).map((qr) => ({ qr, kind: "track" as const })),
];
const forms = [...(await searchAll(`Questionnaire?url=${encodeURIComponent(PAGE_FORMS.event)}`)), ...(await searchAll(`Questionnaire?url=${encodeURIComponent(PAGE_FORMS.track)}`))];
const tplJson = templatesJson();

/** Everyone who wrote a version of the response (its Provenance), oldest first. */
async function writers(qr: any): Promise<string[]> {
  const ps = await searchAll(`Provenance?target=QuestionnaireResponse/${qr.id}&_count=200`);
  ps.sort((a, b) => (a.recorded ?? "").localeCompare(b.recorded ?? ""));
  const ids = ps.flatMap((p) => (p.agent || []).map((a: any) => a.who?.reference)).filter((r: string) => r?.startsWith("Practitioner/")).map((r: string) => r.slice(13));
  const author = qr.author?.reference?.startsWith("Practitioner/") ? qr.author.reference.slice(13) : undefined;
  return [...new Set([...(author ? [author] : []), ...ids])];
}

const pages: { c: any; qr: any; group: any }[] = [];
const templates = new Map<string, any>();
const skipped: string[] = [];
// The newest live response per Group.
const byGroup = new Map<string, { qr: any; kind: "event" | "track" }>();
for (const x of qrs.filter((x) => live(x.qr))) {
  const g = x.qr.subject?.reference?.replace(/^Group\//, "");
  if (!g) continue;
  const prev = byGroup.get(g);
  if (!prev || (x.qr.authored ?? "") > (prev.qr.authored ?? "")) byGroup.set(g, x);
}
for (const [groupId, { qr, kind }] of byGroup) {
  const id = homePageId(groupId);
  if (await req("GET", `Composition/${id}`, undefined, true)) { skipped.push(`Composition/${id}`); continue; }
  const group = await req("GET", `Group/${groupId}`, undefined, true);
  if (!group) { skipped.push(`${ref(qr)} (no Group/${groupId})`); continue; }
  const who = await writers(qr);
  const last = who[who.length - 1] ?? IMPORTER;
  const date = qr.authored ?? new Date().toISOString();
  const src = importSourceOf(qr) ?? importSourceOf(group);
  let title: string, sections: Section[], fromTemplate: string | undefined;
  if (kind === "event") {
    const e = eventFromResponse(qr);
    title = e.name || group.name; sections = eventSections(e);
  } else {
    const t = trackFromResponse(qr);
    title = trackName(t.title) || group.name; sections = trackSections(t, { confluenceUrl: src?.url ?? group.extension?.find((x: any) => x.url.endsWith("/project-source"))?.valueUrl });
    const ev = group.extension?.find((x: any) => x.url === CAT_EXT_GROUP.partOfEvent)?.valueReference?.reference?.replace(/^Group\//, "");
    if (ev) {
      const tid = trackTemplateId(ev);
      if (!templates.has(ev)) {
        const cur = await req("GET", `Composition/${tid}`, undefined, true);
        templates.set(ev, cur ?? { new: pageComposition({ id: tid, title: "Track page", space: ev, type: "wiki-template", sections: trackTemplateSections(tplJson?.trackTemplate), author: IMPORTER, date: FORM_DATE }) });
      }
      const t0 = templates.get(ev);
      // A new template's version is known once it is written (HAPI continues the count of a deleted id).
      fromTemplate = `Composition/${tid}/_history/${t0.new ? "{new}" : t0.meta.versionId}`;
    }
  }
  const c = homePage(groupId, title, sections, { author: last, date, fromTemplate });
  c.author = who.length ? who.map((w) => ({ reference: `Practitioner/${w}` })) : [{ reference: `Practitioner/${IMPORTER}` }];
  const importExt = (qr.extension || []).filter((e: any) => e.url === CAT_EXT_GROUP.importSource);
  if (importExt.length) c.extension = [...(c.extension || []), ...importExt];
  pages.push({ c, qr, group });
}

// What goes: the page responses, the two forms, and the Provenance that points only at them.
const doomed = new Set([...qrs.map((x) => ref(x.qr)), ...forms.map(ref)]);
const referrers = new Map<string, any>();
for (const type of ["Questionnaire", "QuestionnaireResponse"]) {
  const all = [...doomed].filter((r) => r.startsWith(`${type}/`)).map((r) => r.split("/")[1]);
  for (let i = 0; i < all.length; i += 40) {
    for (const r of await searchAll(`${type}?_id=${all.slice(i, i + 40).join(",")}&_revinclude=*&_count=200`)) if (r._include && !doomed.has(ref(r))) referrers.set(ref(r), r);
  }
}
const provDelete: any[] = [], provTrim: any[] = [], comments: any[] = [], blockers: string[] = [];
for (const { _include, ...r } of referrers.values()) {
  if (r.resourceType === "Provenance") {
    const keep = (r.target || []).filter((t: any) => !doomed.has(unversioned(t.reference ?? "")));
    if (keep.length === 0) provDelete.push(r); else provTrim.push({ ...r, target: keep });
  } else if (r.resourceType === "Communication" && doomed.has(r.partOf?.[0]?.reference)) comments.push(r);
  else blockers.push(`${ref(r)} -> ${[...JSON.stringify(r).matchAll(/"reference":"([^"]+)"/g)].map((m) => unversioned(m[1])).filter((x) => doomed.has(x)).join(", ")}`);
}
const pageOfQr = new Map<string, string>();
for (const [groupId, { qr }] of byGroup) pageOfQr.set(ref(qr), `Composition/${homePageId(groupId)}`);
// Participation forms that change with the page's roles and scenarios.
const forms2: any[] = [];
for (const { c, group } of pages) {
  if (!group.code?.coding?.some((x: any) => x.code === "track")) continue;
  const q = await req("GET", `Questionnaire/${participationId(group.id)}`, undefined, true);
  if (!q) continue;
  const gen = participationFromPage(group.id, { title: c.title, sections: (c.section || []).map(function fromFhir(s: any): Section {
    return { title: s.title, code: s.code?.coding?.[0]?.code, markdown: s.extension?.[0]?.valueMarkdown ?? "", sections: (s.section || []).map(fromFhir) };
  }) });
  if (JSON.stringify(q.item) !== JSON.stringify(gen.item) || q.title !== gen.title) forms2.push({ ...q, title: gen.title, name: gen.name, description: gen.description, item: gen.item });
}

const newTemplates = [...templates.values()].filter((t) => t.new).map((t) => t.new);
console.log(`${BASE}${DRY ? " (dry run: nothing is written)" : ""}:
  page responses: ${qrs.length} (${qrs.filter((x) => x.kind === "event").length} event, ${qrs.filter((x) => x.kind === "track").length} track); forms: ${forms.length} versions
  pages to write: ${pages.length} (${pages.filter((p) => p.qr.status === "amended").length} from responses edited in the app)${skipped.length ? `; already there: ${skipped.length}` : ""}
  templates to create: ${newTemplates.length}
  comments to move to their page: ${comments.length}
  participation forms to regenerate: ${forms2.length}
  to delete: ${qrs.length} responses, ${forms.length} forms, ${provDelete.length} Provenance (${provTrim.length} kept with fewer targets)
  other references (left in place, their targets kept): ${blockers.length}${blockers.length ? `\n    ${blockers.join("\n    ")}` : ""}`);
if (DRY) process.exit(0);

// ---------- write ----------
// 1. Templates and pages (each with a Provenance), comments moved, participation forms regenerated.
if (newTemplates.length) {
  const res = await tx(newTemplates.flatMap((t) => [
    { resource: t, request: { method: "PUT", url: ref(t) } },
    { resource: provenance(ref(t), "CREATE", "track page template"), request: { method: "POST", url: "Provenance" } },
  ]));
  newTemplates.forEach((t, i) => {
    const v = /_history\/(\d+)/.exec(res.entry[i * 2].response.location)?.[1];
    for (const { c } of pages) for (const e of c.extension || []) if (e.valueUri === `${ref(t)}/_history/{new}`) e.valueUri = `${ref(t)}/_history/${v}`;
  });
}
const writes: any[] = [
  ...pages.map(({ c, qr }) => ({ r: c, activity: "CREATE" as const, source: `${ref(qr)}/_history/${qr.meta?.versionId}` })),
  ...comments.map((m) => ({ r: { ...m, partOf: [{ reference: pageOfQr.get(m.partOf[0].reference) ?? m.partOf[0].reference }] }, activity: "UPDATE" as const })),
  ...forms2.map((q) => ({ r: q, activity: "UPDATE" as const, source: "regenerated from the track page" })),
];
for (let i = 0; i < writes.length; i += 50) {
  await tx(writes.slice(i, i + 50).flatMap(({ r, activity, source }) => [
    { resource: r, request: { method: "PUT", url: ref(r) } },
    { resource: provenance(ref(r), activity, source), request: { method: "POST", url: "Provenance" } },
  ]));
}
// 2. Delete: Provenance first (trimmed or deleted), then the responses, then the forms; one transaction.
const blocked = new Set(blockers.flatMap((b) => b.split(" -> ")[1].split(", ")));
const del = [...qrs.map((x) => x.qr), ...forms].filter((r) => !blocked.has(ref(r)));
if (provTrim.length + provDelete.length + del.length) {
  await tx([
    ...provTrim.map((p) => ({ resource: p, request: { method: "PUT", url: ref(p) } })),
    ...provDelete.map((p) => ({ request: { method: "DELETE", url: ref(p) } })),
    ...del.map((r) => ({ request: { method: "DELETE", url: ref(r) } })),
  ]);
}
console.log(`Done: ${newTemplates.length} templates and ${pages.length} pages written, ${comments.length} comments moved, ${forms2.length} participation forms regenerated; ${del.length} responses and forms and ${provDelete.length} Provenance deleted (${provTrim.length} trimmed).`);
