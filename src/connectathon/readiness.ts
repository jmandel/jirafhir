// Track readiness: pure checks over a track page (Track) and its event's key dates.
// Each check is one rule from docs/connectathon-research.md ("Implications for tooling", 4):
// kickoff dated, in the window and linked; recording posted after the call; roles >= 1;
// scenarios >= 1, each with success criteria; security stated; no TBD, template help text or
// text from earlier events; work group; expected participants; an email for every lead.
//
// `detail` says what was found (with the offending text where there is some), so a failing check
// can become a Task with enough context. Severity: error = the template requires it and a
// participant can't prepare without it; warning = should be fixed; info = not due yet or not
// applicable (an info check is left out of readinessScore whether or not it is ok).

import type { EventDates, EventPage, Scenario, Track } from "./model";

export type Severity = "error" | "warning" | "info";
export interface Check { id: string; label: string; ok: boolean; detail: string; severity: Severity; field?: string }

// ---------- text helpers ----------
const URL_RE = /\bhttps?:\/\/\S+/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Placeholder text: TBD, "to be confirmed", "coming soon", TODO and the like. */
export const TBD_RE = /\bTBD\b|\bTBA\b|\bTODO\b|to be (?:confirmed|determined|scheduled|added|announced|finali[sz]ed)|will be finali[sz]ed|coming soon|\[add when published\]|pending availability|will be refined|\(PRELIMINARY\)|\betc\.? etc\b/i;
const onlyTbd = (s?: string) => !s || !s.replace(TBD_RE, "").replace(/[\s.:;,?!()\-–]+/g, "");
const has = (s?: string) => Boolean(s && s.trim());
const quote = (s: string, max = 80) => { const t = s.replace(/\s+/g, " ").trim(); return `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”`; };

/** Help text and placeholders from the "Propose a Track" template (templates.json, older copy 79510863). */
export const TEMPLATE_TEXT: RegExp[] = [
  /Describe each type of system that could participate/i,
  /Describe the different scenarios participating systems can engage in/i,
  /Indicate any test scripts that will be used to help verify system behavior/i,
  /Identify any expectations around security/i,
  /Who do you expect to be present\? How many do you expect to attend/i,
  /What's the purpose of hosting this connectathon track/i,
  /Provide link to the most recent Connectathon Track/i,
  /^\s*Role \d+ Name:?\s*$/i,
  /^\s*Scenario Step \d+ Name:?\s*$/i,
  /^\s*(?:Action|Precondition|Success Criteria|Bonus point):?\s*$/i,
];
const isTemplateText = (s?: string) => Boolean(s && TEMPLATE_TEXT.some((re) => re.test(s)));

/** Every text field of a track page, with where it is. */
export function trackTexts(t: Track): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  const add = (field: string, text?: string) => { if (has(text)) out.push({ field, text: text! }); };
  add("title", t.title); add("shortDescription", t.shortDescription); add("longDescription", t.longDescription); add("type", t.type);
  add("trackReport", t.trackReport); add("trackReport", t.trackReportText); add("workGroup", t.workGroup); add("relatedTracks", t.relatedTracks);
  add("callForParticipants", t.callForParticipants); add("prerequisites", t.prerequisites); add("justification", t.justification); add("clinicalInput", t.clinicalInput);
  t.leads.forEach((l) => { add("leads", l.name); add("leads", l.note); });
  add("leadEmails", t.leadEmails);
  t.specifications.forEach((s) => { add("specifications", s.label); add("specifications", s.url); });
  t.expectedParticipants.forEach((p) => add("expectedParticipants", p));
  t.zulip.forEach((z) => { add("zulip", z.label); add("zulip", z.url); });
  const k = t.kickoff || {};
  for (const v of [k.time, k.link, k.recording, k.recordingText, k.slides, k.asWritten]) add("kickoff", v);
  t.roles.forEach((r) => { add("roles", r.name); add("roles", r.description); });
  t.scenarios.forEach((s) => {
    add("scenarios", s.name); add("scenarios", s.description);
    s.steps.forEach((st) => { for (const v of [st.action, st.precondition, st.successCriteria, st.bonus, st.testScripts]) add("scenarios", v); });
  });
  add("scenarioNotes", t.scenarioNotes); add("testScripts", t.testScripts); t.testingTools.forEach((x) => add("testingTools", x)); add("security", t.security);
  t.otherSections.forEach((o) => { add("otherSections", o.heading); add("otherSections", o.text); });
  return out;
}

// ---------- roles and scenarios ----------
/** A role that is more than a left-over template placeholder. */
export const realRoles = (t: Track) => t.roles.filter((r) => has(r.name) && !(isTemplateText(r.name) && !has(r.description)));
export const realScenarios = (t: Track) => t.scenarios.filter((s) => has(s.name) && !(isTemplateText(s.name) && s.steps.every((st) => [st.action, st.successCriteria].every((v) => !has(v) || isTemplateText(v)))));
/** Success criteria that say something (not empty, TBD or the template's label). */
export const scenarioHasCriteria = (s: Scenario) => s.steps.some((st) => has(st.successCriteria) && !onlyTbd(st.successCriteria) && !isTemplateText(st.successCriteria));

// ---------- stale text ----------
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/**
 * Text that belongs to an earlier event: a page title for another event ("2026 - 01 ..."), a reference
 * to an earlier Connectathon number ("Connectathon 43", the Zulip topic "Connectathon.2043"), a month
 * and year before this event's proposals were due ("anticipated January 2024", "targeted for October 2026"),
 * an ISO date before the kickoff window in the kickoff call ("Kickoff-2026-09-01.pptx"), or a "previous"
 * recording or deck offered as this event's kickoff material.
 */
export function staleFindings(t: Track, ev: EventDates): { field: string; evidence: string }[] {
  const out: { field: string; evidence: string }[] = [];
  const m = /^\s*(\d{4})\s*-\s*(\d{2})\b/.exec(t.title);
  if (m && ev.titlePrefix && `${m[1]}-${m[2]}` !== ev.titlePrefix) out.push({ field: "title", evidence: `title is for ${m[1]}-${m[2]}, not ${ev.titlePrefix}: ${quote(t.title)}` });
  const cutoff = ev.proposalsDue ?? ev.kickoffWindow?.start;
  const texts = [...trackTexts(t), ...t.links.flatMap((l) => (l.url ? [{ field: "pageLinks", text: l.url }] : []))];
  for (const { field, text } of texts) {
    if (ev.number) {
      for (const x of text.matchAll(/\bConnectathon[\s._-]*(?:20)?(\d{2})\b/gi)) {
        const n = Number(x[1]);
        if (n < ev.number && n >= ev.number - 6) out.push({ field, evidence: `mentions Connectathon ${n}: ${quote(around(text, x.index!))}` });
      }
    }
    if (cutoff && field !== "pageLinks") {
      for (const x of text.matchAll(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?(20\d{2})\b/gi)) {
        const ym = `${x[2]}-${String(MONTHS.indexOf(x[1].toLowerCase()) + 1).padStart(2, "0")}`;
        const before = text.slice(Math.max(0, x.index! - 40), x.index!);
        if (ym < cutoff.slice(0, 7) && /\b(?:anticipated|targeted|expected|planned|scheduled|upcoming)(?:\s+(?:for|in|by))?\s*$/i.test(before)) {
          out.push({ field, evidence: `refers to ${x[1]} ${x[2]} as still ahead: ${quote(around(text, x.index!))}` });
        }
      }
    }
  }
  // TestScripts written for another version of the specification than the one listed (e.g. "for PDEX 2.1.0" when the track tests 2.2.0).
  const specVersions = new Set(t.specifications.flatMap((sp) => [...`${sp.label ?? ""} ${sp.url ?? ""}`.matchAll(/\b\d+\.\d+\.\d+\b/g)].map((v) => v[0])));
  if (specVersions.size) {
    for (const text of [t.testScripts, ...t.links.filter((l) => /testscript/i.test(l.label ?? "")).map((l) => l.label)]) {
      const vs = [...(text ?? "").matchAll(/\b\d+\.\d+\.\d+\b/g)].map((v) => v[0]).filter((v) => !specVersions.has(v));
      if (vs.length) out.push({ field: "testScripts", evidence: `TestScripts for version ${vs[0]}, but the specifications listed are ${[...specVersions].join(", ")}: ${quote(text!)}` });
    }
  }
  const k = t.kickoff || {};
  for (const v of [k.slides, k.recording, k.recordingText]) {
    if (!v) continue;
    for (const x of v.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
      if (ev.kickoffWindow && x[0] < ev.kickoffWindow.start && !/startTime=/.test(v)) out.push({ field: "kickoff", evidence: `kickoff material dated ${x[0]}: ${quote(v)}` });
    }
    if (/\bprevious\b/i.test(v)) out.push({ field: "kickoff", evidence: `kickoff material is from a previous event: ${quote(v)}` });
  }
  return dedupe(out);
}
const around = (s: string, i: number, r = 60) => s.slice(Math.max(0, i - r), i + r);
const dedupe = <T extends { field: string; evidence: string }>(xs: T[]) => xs.filter((x, n) => xs.findIndex((y) => y.field === x.field && y.evidence === x.evidence) === n);

export const tbdFindings = (t: Track) => trackTexts(t).filter((x) => TBD_RE.test(x.text)).map((x) => ({ field: x.field, evidence: quote(around(x.text, x.text.search(TBD_RE), 40)) }));
export const templateFindings = (t: Track) => trackTexts(t).filter((x) => isTemplateText(x.text)).map((x) => ({ field: x.field, evidence: quote(x.text) }));

/** A real list of expected participants: not empty, not only TBD. */
export const expectedListed = (t: Track) => t.expectedParticipants.some((p) => has(p) && !onlyTbd(p));
export const securityStated = (t: Track) => has(t.security) && !onlyTbd(t.security) && !isTemplateText(t.security);
export const hasRecording = (t: Track) => URL_RE.test(t.kickoff?.recording ?? "") && !/\bprevious\b/i.test(`${t.kickoff?.recording} ${t.kickoff?.recordingText ?? ""}`);

// ---------- the checklist ----------
const summarize = (xs: { field: string; evidence: string }[], max = 3) =>
  xs.slice(0, max).map((x) => `${x.field}: ${x.evidence}`).join("; ") + (xs.length > max ? `; and ${xs.length - max} more` : "");

/**
 * The readiness checklist of one track. `asOf` (YYYY-MM-DD) decides whether the kickoff recording is
 * due yet (it is due once the call's date has passed).
 */
export function readiness(t: Track, ev: EventDates, asOf: string): Check[] {
  const checks: Check[] = [];
  const add = (id: string, label: string, ok: boolean, detail: string, severity: Severity, field?: string) => checks.push({ id, label, ok, detail, severity, ...(field ? { field } : {}) });
  const k = t.kickoff || {};
  const w = ev.kickoffWindow;

  add("kickoff-dated", "Kickoff call has a date", has(k.date), has(k.date) ? `${k.date}${k.time ? ` ${k.time}` : ""}` : k.asWritten ? `no date; as written ${quote(k.asWritten)}` : "no kickoff call given", "error", "kickoff");
  if (has(k.date)) {
    const inWindow = !w || (k.date! >= w.start && k.date! <= w.end);
    add("kickoff-in-window", "Kickoff call is in the event's kickoff window", inWindow, w ? `${k.date} ${inWindow ? "is" : "is not"} within ${w.start} – ${w.end}` : "the event gives no kickoff window", "error", "kickoff");
  } else {
    // Not applicable without a date (kickoff-dated already fails); info, so it doesn't count twice in the score.
    add("kickoff-in-window", "Kickoff call is in the event's kickoff window", false, "no kickoff date to check", "info", "kickoff");
  }
  add("kickoff-link", "Kickoff call has a join link", has(k.link), has(k.link) ? k.link! : "no join link or joining instructions", "error", "kickoff");
  if (has(k.date) && k.date! < asOf) {
    const rec = hasRecording(t);
    add("kickoff-recording", "Kickoff recording is posted", rec, rec ? k.recording! : `the call was on ${k.date}; ${k.recordingText ? `recording field says ${quote(k.recordingText)}` : "no recording link"}`, "warning", "kickoff");
  } else {
    add("kickoff-recording", "Kickoff recording is posted", true, has(k.date) ? `not due until after ${k.date}` : "not due: no kickoff date", "info", "kickoff");
  }

  const leads = t.leads.filter((l) => has(l.name));
  add("leads", "At least one track lead", leads.length > 0, leads.length ? leads.map((l) => l.name).join(", ") : "no lead named", "error", "leads");
  const noEmail = leads.filter((l) => !l.email || !EMAIL_RE.test(l.email));
  add("lead-emails", "Every lead has an email address", leads.length > 0 && noEmail.length === 0,
    !leads.length ? "no leads" : noEmail.length ? `no valid email for ${noEmail.map((l) => l.name).join(", ")}` : `${leads.length} of ${leads.length} leads`, "error", "leads");

  const roles = realRoles(t);
  add("roles", "At least one system role", roles.length > 0, roles.length ? `${roles.length} role${roles.length > 1 ? "s" : ""}${roles.some((r) => r.status === "proposed") ? " (some proposed)" : ""}` : "no system roles", "error", "roles");
  const scen = realScenarios(t);
  add("scenarios", "At least one scenario", scen.length > 0, scen.length ? `${scen.length} scenario${scen.length > 1 ? "s" : ""}` : "no scenarios", "error", "scenarios");
  const withCrit = scen.filter(scenarioHasCriteria);
  const missing = scen.filter((s) => !scenarioHasCriteria(s));
  add("success-criteria", "Every scenario has success criteria", scen.length > 0 && missing.length === 0,
    !scen.length ? "no scenarios" : missing.length ? `${withCrit.length} of ${scen.length} scenarios have success criteria; missing: ${missing.slice(0, 4).map((s) => quote(s.name, 50)).join(", ")}${missing.length > 4 ? ` and ${missing.length - 4} more` : ""}` : `${scen.length} of ${scen.length}`,
    "error", "scenarios");

  add("security", "Security and privacy considerations stated", securityStated(t), securityStated(t) ? quote(t.security!, 60) : has(t.security) ? `only ${quote(t.security!)}` : "section empty", "warning", "security");
  add("work-group", "Associated work group named", has(t.workGroup), t.workGroup ?? "no work group", "warning", "workGroup");
  add("expected-participants", "Expected participants listed", expectedListed(t), expectedListed(t) ? `${t.expectedParticipants.length} listed` : t.expectedParticipants.length ? `only ${t.expectedParticipants.map((p) => quote(p)).join(", ")}` : "none listed", "warning", "expectedParticipants");
  const specLinked = t.specifications.some((s) => has(s.url));
  add("spec-links", "Specification linked", specLinked, specLinked ? `${t.specifications.filter((s) => has(s.url)).length} link(s)` : t.specifications.length ? `named without a link: ${t.specifications.map((s) => quote(s.label ?? "", 50)).join(", ")}` : "no specification", "warning", "specifications");
  const zulip = t.zulip.some((z) => has(z.url) || has(z.label));
  add("zulip", "Zulip stream given", zulip, zulip ? (t.zulip[0].url ?? t.zulip[0].label)! : "no Zulip stream", "warning", "zulip");

  const tbd = tbdFindings(t);
  add("no-tbd", "No TBD or placeholder text", tbd.length === 0, tbd.length ? summarize(tbd) : "none", "warning");
  const tpl = templateFindings(t);
  add("no-template-text", "No template help text left in", tpl.length === 0, tpl.length ? summarize(tpl) : "none", "error");
  const stale = staleFindings(t, ev);
  add("no-stale-text", "No text from earlier events", stale.length === 0, stale.length ? summarize(stale) : "none", "warning");

  if (ev.end && asOf > ev.end) {
    const rep = has(t.trackReport);
    add("track-report", "Track report linked", rep, rep ? t.trackReport! : "the event is over and no report is linked", "warning", "trackReport");
  }
  return checks;
}

/** Share of applicable checks passing (info checks are not counted), 0..1. */
export function readinessScore(checks: Check[]) {
  const counted = checks.filter((c) => c.severity !== "info");
  return counted.length ? counted.filter((c) => c.ok).length / counted.length : 1;
}

// ---------- event page ----------
/** Event page checks: quick links without a target ("link TBA"), calls without a join link. */
export function eventChecks(e: EventPage): Check[] {
  const noTarget = e.links.filter((l) => !has(l.url));
  const calls = e.keyDates.filter((d) => (d.kind === "lead-kickoff" || d.kind === "touchpoint" || d.kind === "info-session") && !has(d.link));
  return [
    { id: "quick-links", label: "Every quick link has a target", ok: noTarget.length === 0, detail: noTarget.length ? `no link: ${noTarget.map((l) => l.label).join(", ")}` : `${e.links.length} links`, severity: "warning" },
    { id: "call-links", label: "Every call has a join link", ok: calls.length === 0, detail: calls.length ? `no join link: ${calls.map((d) => `${d.label} (${d.start ?? "no date"})`).join(", ")}` : "all calls linked", severity: "warning" },
    { id: "kickoff-window", label: "Track kickoff window given", ok: e.keyDates.some((d) => d.kind === "kickoff-window" && has(d.start)), detail: e.keyDates.find((d) => d.kind === "kickoff-window")?.asWritten ?? "no kickoff window", severity: "warning" },
  ];
}
