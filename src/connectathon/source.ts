// From the extracted Confluence data (data/connectathon/*.json, gitignored) to the typed views in
// model.ts. Pure: the caller reads the JSON. Used by scripts/import-connectathon.ts and the tests.
//
// Values are kept as written. Where a template field holds a link, a non-link value goes to the
// field's "(as written)" companion (e.g. a recording field that says "will be posted here").
// Credentials never reach here: the extraction already replaced the API keys on PIQI's page with
// "[credential on page, not copied]", and assertNoCredentials() refuses anything that looks like one.

import type { EventPage, KeyDate, KeyDateKind, Lead, Scenario, Track } from "./model";
import { slug } from "../forms/model";

const s = (v: any): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const URL_RE = /https?:\/\/[^\s)]+/i;
const firstUrl = (v?: string) => v?.match(URL_RE)?.[0];

/**
 * What the extraction dropped but the reviewer's notes quote, restored as written on the page so the
 * readiness rules see it: OHIA's empty template rows and the help text CDS Hooks left in its scenario section.
 */
const RESTORE: Record<string, (t: Track, templates: any) => void> = {
  // gaps: "template placeholder 'Role 1 Name:' left with no content"; "'Scenario Step 1 Name', 'Action:', 'Success Criteria:' left empty"
  "498539107": (t) => {
    if (!t.roles.length) t.roles = [{ name: "Role 1 Name:" }];
    if (!t.scenarios.length) t.scenarios = [{ name: "Scenario Step 1 Name", roles: [], steps: [{ action: "Action:", successCriteria: "Success Criteria:" }] }];
  },
  // gaps: "Template help text left in: 'Describe the different scenarios participating systems can engage in ...'"
  "504662051": (t, templates) => {
    t.scenarioNotes ??= templates?.trackTemplate?.fields?.find((f: any) => f.linkId === "scenarios")?.help
      ?? "Describe the different scenarios participating systems can engage in during the connectathon.";
  },
};

/**
 * The extraction kept field text without hrefs; the page's links (label + URL, labels cut at 40
 * characters) carry them. A labelled field with no URL takes the link whose label it starts with.
 */
function linkFor(links: any[] = [], label?: string): string | undefined {
  const norm = (v: string) => v.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  if (!label) return undefined;
  const l = norm(label);
  const hit = links.find((k) => k.url && /^https?:/.test(k.url) && k.label && (norm(k.label) === l || (norm(k.label).length >= 8 && (l.startsWith(norm(k.label)) || norm(k.label).startsWith(l)))));
  return hit?.url;
}

export function trackFromSource(x: any, templates?: any): Track {
  const k = x.kickoffCall || {};
  const rec = s(k.recording);
  const recUrl = firstUrl(rec);
  const report = s(x.trackReport);
  const platform = s(k.platform);
  const t: Track = {
    title: s(x.title) ?? "",
    shortDescription: s(x.shortDescription), longDescription: s(x.longDescription), type: s(x.type),
    ...(report && /^https?:\/\//.test(report) ? { trackReport: report } : { trackReportText: report }),
    workGroup: s(x.associatedWorkGroup), relatedTracks: s(x.relatedTracks), callForParticipants: s(x.callForParticipants), prerequisites: s(x.prerequisites),
    leads: (x.trackLeads || []).map((l: any): Lead => ({ name: s(l.name) ?? "", email: s(l.email), org: s(l.org), note: s(l.note) })),
    leadEmails: s(x.trackLeadEmailsRaw),
    specifications: (x.specifications || []).map((v: any) => ({ label: s(v.label), url: s(v.url) ?? linkFor(x.links, v.label) })),
    expectedParticipants: (x.expectedParticipants || []).map(s).filter(Boolean),
    zulip: (x.zulip || []).map((v: any) => ({ label: s(v.label), url: s(v.url) })),
    kickoff: {
      date: s(k.dateISO), time: s(k.dateTime),
      platform: platform === "other" ? "Other" : platform,
      link: s(k.joinLink), meetingId: s(k.meetingId), passcode: s(k.passcode),
      recording: recUrl, recordingText: rec && rec !== recUrl ? rec : undefined,
      slides: s(k.agendaOrSlides) ?? s(k.slidesLinkAsPosted), asWritten: s(k.raw),
    },
    roles: (x.systemRoles || []).map((r: any) => ({ name: s(r.name) ?? "", description: s(r.description) })),
    scenarios: (x.scenarios || []).map((v: any): Scenario => ({
      name: s(v.name) ?? "", description: s(v.description), roles: [],
      steps: (v.steps || []).map((st: any) => ({ action: s(st.action), precondition: s(st.precondition), successCriteria: s(st.successCriteria), bonus: s(st.bonusPoint), testScripts: s(st.testScripts) }))
        .filter((st: any) => Object.values(st).some(Boolean)), // a step with nothing in it is not stored by the form
    })),
    testScripts: s(x.testScripts), testingTools: (x.testingTools || []).map(s).filter(Boolean), security: s(x.securityConsiderations),
    otherSections: Object.entries(x.otherSections || {}).map(([heading, text]) => ({ heading, text: s(text) })),
    links: (x.links || []).map((l: any) => ({ label: s(l.label), url: s(l.url) })),
  };
  RESTORE[x.confluencePageId]?.(t, templates);
  return strip(t);
}

/** Drop undefined keys (so round trips compare equal). */
function strip<T>(v: T): T {
  if (Array.isArray(v)) return v.map(strip) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, strip(x)])) as T;
  return v;
}

/** Short, letters-only space keys for the Connectathon 44 tracks (issue keys are KEY-n). */
export const CAT44_KEYS: Record<string, [key: string, slug: string]> = {
  "498539107": ["OHIA", "ohia"], "498539120": ["PICSA", "picsa"], "498539127": ["PIQI", "piqi"], "498545176": ["PCT", "pct"],
  "498545196": ["USQC", "us-quality-core"], "498545236": ["SDOH", "gravity-sdoh"], "498545244": ["NDH", "fast-ndh"], "498545261": ["FHIRI", "fhir-infrastructure"],
  "498545271": ["PHYSACT", "physical-activity"], "504660033": ["PDEX", "pdex"], "504660034": ["BURDEN", "burden-reduction"], "504660281": ["FASTSEC", "fast-security"],
  "504661532": ["EBM", "ebm"], "504662051": ["CDSHOOKS", "cds-hooks"], "504662061": ["FHIRCAST", "fhircast"], "504662088": ["QUEST", "questionnaires"],
  "504662379": ["CLINREAS", "clinical-reasoning"], "506658946": ["SAFR", "safr"], "506659111": ["IPS", "ips"], "506659213": ["EYECARE", "eye-care"],
  "506659770": ["IQIES", "iqies"], "506660109": ["PACIO", "pacio"], "506660238": ["ACCESS", "access"], "506660245": ["EOM", "eom"],
  "510232219": ["FHIRTEST", "fhir-testing"], "515408082": ["CONSENT", "fast-consent"],
};
/** Fallback key and slug for a track not in the table. */
export function trackKey(x: any): [string, string] {
  if (CAT44_KEYS[x.confluencePageId]) return CAT44_KEYS[x.confluencePageId];
  const name = String(x.title ?? "").replace(/^\s*\d{4}\s*-\s*\d{2}\s*-?\s*/, "");
  return [name.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 8) || "TRACK", slug(name, 30)];
}
/** "2027 - 01 Da Vinci PCT" -> "Da Vinci PCT" (the space name). */
export const trackName = (title: string) => title.replace(/^\s*\d{4}\s*-\s*\d{2}\s*-?\s*/, "").trim() || title;

// ---------- event ----------
function keyDateKind(label: string): KeyDateKind {
  if (/proposals? due/i.test(label)) return "proposals-due";
  if (/track lead kick ?off call/i.test(label)) return "lead-kickoff";
  if (/touchpoint/i.test(label)) return "touchpoint";
  if (/drop a track/i.test(label)) return "drop-date";
  if (/host your track kick ?off|track'?s kick ?off/i.test(label)) return "kickoff-window";
  if (/early bird/i.test(label)) return "early-bird";
  if (/information session/i.test(label)) return "info-session";
  if (/testing and exploration|join the fhir community/i.test(label)) return "event";
  return "other";
}
const res = (xs: any[] = []) => xs.map((r) => ({ label: s(r.label), url: s(r.url) }));

export function eventFromSource(e: any): EventPage {
  const leadDates: KeyDate[] = (e.trackLeadKeyDates || []).map((d: any): KeyDate => ({
    kind: keyDateKind(d.event), label: d.event, audience: "track-leads",
    start: d.date ?? d.dateRange?.[0], end: d.dateRange?.[1], asWritten: s(d.asWritten), link: s(d.joinUrl),
    agenda: d.agenda || [], notes: s(d.instructions), resources: res(d.resources),
  }));
  const partDates: KeyDate[] = (e.participantTimeline || []).map((d: any): KeyDate => ({
    kind: keyDateKind(d.event), label: d.event, audience: "participants",
    start: d.date ?? d.dateRange?.[0], end: d.dateRange?.[1], asWritten: [d.time, d.joinLabel].filter(Boolean).join(" · ") || undefined,
    link: s(d.joinUrl), agenda: [], notes: s(d.note), resources: res(d.resources),
  }));
  // The participants' copy of the kickoff window and event dates repeats the leads' rows; keep their own wording as "other".
  for (const d of partDates) if (d.kind === "kickoff-window" || d.kind === "event") d.kind = "other";
  const m = /Connectathon\s+(\d+)/i.exec(e.name ?? "");
  return strip({
    name: e.name, shortName: s(e.shortName), number: m ? Number(m[1]) : undefined, status: "confirmed" as const,
    start: e.dates?.start, end: e.dates?.end, datesAsWritten: s(e.dates?.asWritten), format: s(e.format), url: s(e.url),
    administrator: { name: s(e.administrator?.name), role: s(e.administrator?.role), emails: e.administrator?.emails || [] },
    expectation: s(e.expectation),
    registration: { url: s(e.registration?.url), earlyBird: s(e.registration?.earlyBirdCutoff), earlyBirdAsWritten: s(e.registration?.earlyBirdAsWritten), fees: s(e.registration?.fees) },
    keyDates: [...leadDates, ...partDates].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "")),
    links: (e.links || []).map((l: any) => ({ label: l.label, url: s(l.url), note: s(l.note) })),
    participantChecklist: e.participantChecklist || [], leadChecklist: e.trackLeadChecklist || [],
  });
}

// ---------- SMART Imaging Access (candidate standalone event) ----------
const basisOf = (b?: string): KeyDate["basis"] => (/inferred/i.test(b ?? "") ? "inferred" : /derived/i.test(b ?? "") ? "derived" : "stated");

export function smartImagingEvent(x: any): EventPage {
  const ev = x.event, b = x.ballot;
  const blocks = (ev.schedule?.blocks || []).filter((bl: any) => bl.kind !== "break");
  return strip({
    name: x.name, shortName: "SMART Imaging Jan 2027", status: "candidate" as const, start: ev.date.value, end: ev.date.value,
    datesAsWritten: s(ev.schedule?.asWritten), format: s(ev.format?.value),
    administrator: { name: s(ev.proposedBy?.value), role: "Proposed by", emails: [] },
    registration: {},
    keyDates: [
      ...blocks.map((bl: any): KeyDate => ({ kind: "event", label: `Testing session ${bl.start}–${bl.end} ${bl.tz}`, audience: "everyone", start: ev.date.value, asWritten: s(ev.schedule?.asWritten), agenda: [], basis: basisOf(ev.schedule?.basis), notes: `Source: ${ev.schedule?.source}`, resources: [] })),
      { kind: "other", label: "Check in on the candidate event (Dec 17 call)", audience: "everyone", start: "2026-12-17", asWritten: s(ev.nextCheckIn?.value), agenda: [], basis: basisOf(ev.nextCheckIn?.basis), notes: `Source: ${ev.nextCheckIn?.source}`, resources: [] },
      { kind: "ballot", label: "Requested ballot open (STU)", audience: "everyone", start: b?.requestForm?.requestedOpenDate, agenda: [], basis: "stated", notes: `Out-of-cycle request ${b?.outOfCycleRequest?.decision} ${b?.outOfCycleRequest?.vote} (${b?.outOfCycleRequest?.decisionDate}). Source: ${b?.requestForm?.pageId}, ${b?.outOfCycleRequest?.pageId}`, resources: [] },
      { kind: "other", label: "Ballot scope lock (proposed)", audience: "everyone", asWritten: s(b?.scopeLock?.value), agenda: [], basis: basisOf(b?.scopeLock?.basis), notes: `Source: ${b?.scopeLock?.source}`, resources: [] },
    ],
    links: [], participantChecklist: [], leadChecklist: [],
    notes: [
      `Status: ${x.status}. ${ev.detailsStatus?.value ?? ""} (source ${ev.detailsStatus?.source})`,
      `Chat: ${ev.chat?.value ?? ""} (${ev.chat?.basis}; source ${ev.chat?.source})`,
      `Timing: ${b?.gapBetweenConnectathonAndBallot?.value ?? ""} (${b?.gapBetweenConnectathonAndBallot?.basis})`,
    ].join("\n\n"),
  });
}

/** The SMART Imaging track page, drafted from the IG proposal and call notes. Derived roles and scenarios are marked proposed. */
export function smartImagingTrack(x: any): Track {
  const sp = x.specification, fm = x.fmm2Requirement, ei = x.expectedImplementers;
  return strip({
    title: "SMART Imaging Access",
    shortDescription: `Test ${sp.title} (${sp.igProposal?.packageId}) across independent implementations ahead of the requested ${x.ballot?.requestForm?.requestedOpenDate} STU ballot, to document FMM 2 evidence.`,
    longDescription: [
      `${fm.statement} (${fm.basis}; source ${fm.source})`,
      `Coverage areas: ${(fm.coverageAreas || []).join("; ")}.`,
      `Open technical issues: ${x.openTechnicalIssues?.status?.value ?? ""}`,
      `Drafted by the import from ${(x.legend && "smart-imaging.json") || "sources"}; roles and scenarios are derived and marked proposed until the track confirms them.`,
    ].join("\n\n"),
    type: "Test an Implementation Guide",
    workGroup: sp.pss?.sponsor,
    callForParticipants: `Implementers of the ${(x.systemRoles || []).length} proposed roles below. ${ei?.openSource?.value ?? ""}`,
    leads: [],
    specifications: [
      { label: `${sp.title} (current build)`, url: sp.currentDraft?.url },
      { label: `IG canonical ${sp.igProposal?.canonical}`, url: sp.igProposal?.canonical },
      { label: sp.pss?.id, url: sp.pss?.url },
      { label: "Reference implementation (viewer)", url: sp.referenceImplementation?.url },
    ],
    expectedParticipants: (ei?.pss2803?.orgs || []).map((o: string) => `${o} (expected implementer per ${sp.pss?.id})`),
    zulip: [{ label: x.event?.chat?.value }],
    kickoff: {},
    roles: (x.systemRoles || []).map((r: any) => ({ name: r.role, description: `${r.description} (${r.basis}; source ${r.source})`, status: "proposed" as const })),
    scenarios: (x.candidateScenarios?.items || []).map((c: any): Scenario => ({
      name: c.name, description: [c.from, `Derived; source ${c.source}`].filter(Boolean).join(". "), roles: [], status: "proposed", steps: [],
    })),
    scenarioNotes: `Scenarios: ${x.candidateScenarios?.basis}. Success criteria are decision D8.`,
    testingTools: [sp.referenceImplementation?.url && `Reference imaging server and viewer: ${sp.referenceImplementation.url}`].filter(Boolean),
    otherSections: [
      { heading: "Ballot timeline", text: [`Requested ballot open: ${x.ballot?.requestForm?.requestedOpenDate} (${x.ballot?.requestForm?.ballotLevel})`, `Approval: ${x.ballot?.outOfCycleRequest?.decision} ${x.ballot?.outOfCycleRequest?.vote}`, `Scope lock: ${x.ballot?.scopeLock?.value}`].join("\n") },
      { heading: "Call attendee organizations", text: Object.entries(ei?.callAttendeeOrgs?.bySource || {}).map(([k, v]) => `${k}: ${(v as string[]).join(", ")}`).join("\n") + `\n(${ei?.callAttendeeOrgs?.basis})` },
    ],
    links: (x.openTechnicalIssues?.github || []).map((g: any) => ({ label: `#${g.number} ${g.title}`, url: g.url })),
  });
}

/** Refuse obvious credentials (client secrets, API keys) anywhere in a value. */
export function assertNoCredentials(v: unknown, where: string) {
  const text = JSON.stringify(v);
  const hit = /client[_ ]?secret["':= ]+(?!\[)[A-Za-z0-9._~+\/-]{12,}|api[_-]?key\s*[:=]\s*(?!\[)[A-Za-z0-9._~+\/-]{12,}/i.exec(text);
  if (hit) throw new Error(`${where} looks like it contains a credential (${hit[0].slice(0, 24)}…); refusing to import it`);
}
