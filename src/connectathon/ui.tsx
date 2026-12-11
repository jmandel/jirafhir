// Shared pieces of the connectathon screens: the track header and tabs, outcome marks (text and
// shape, never colour alone), the readiness and FMM 2 panels, and relative dates.
import { AgentMenu, spaceTarget } from "../agent/AgentMenu";
import { Q_ID, Q_URL, participationId, participationUrl, resultId, resultUrl } from "./questionnaires";
import React from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { Icon, fmtDate, parseDate } from "../ui";
import { spaceHome } from "../views/common";
import type { Check } from "./readiness";
import type { Fmm2Check, ResultCode, ScenarioOutcome } from "./fmm";
import type { ReportStatus } from "./data";

// ---------- URLs and tabs ----------
export type TrackPage = "overview" | "participants" | "results" | "report-out" | "decisions";
export const TRACK_PAGES: { id: TrackPage; name: string; icon: string }[] = [
  { id: "overview", name: "Overview", icon: "home" },
  { id: "participants", name: "Participants", icon: "user" },
  { id: "results", name: "Results", icon: "board" },
  { id: "report-out", name: "Report-out", icon: "form" },
  { id: "decisions", name: "Decisions", icon: "dots" },
];
export const trackUrl = (key: string, page: TrackPage = "overview") => (page === "overview" ? spaceHome(key) : `/s/${key}/${page}`);
/** The tabs a track shows; Results, Report-out and Decisions keep their routes but are not linked for now. */
export const TRACK_TABS = TRACK_PAGES.filter((p) => p.id === "overview" || p.id === "participants");
/** Pages under /s/<KEY>/<app> that belong to a track space. */
export const isTrackApp = (app: string) => TRACK_PAGES.some((p) => p.id === app && p.id !== "overview");

export function TrackHead({ space, event, current, title, actions, children }: { space: Space; event?: Space; current: TrackPage; title?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }) {
  const name = TRACK_PAGES.find((p) => p.id === current)!.name;
  return (
    <div className="page-head">
      <div className="crumbs"><Link to="/">Spaces</Link>{event && <> / <Link to={spaceHome(event.key)}>{event.name}</Link></>}{current !== "overview" && <> / <Link to={spaceHome(space.key)}>{space.name}</Link> / <span>{name}</span></>}</div>
      <div className="row wrap cat-head-row">
        <h1>{title ?? (current === "overview" ? space.name : name)}</h1>
        <div className="grow" />
        {actions}
        <AgentMenu target={trackAgentTarget(space, current)} />
      </div>
      {children}
      <nav className="view-tabs" aria-label="Track pages">
        {TRACK_TABS.map((p) => <Link key={p.id} to={trackUrl(space.key, p.id)} className={`view-tab ${current === p.id ? "on" : ""}`}>{p.name}</Link>)}
      </nav>
    </div>
  );
}

// What an agent is asked to do from each track page, with the track's forms.
const TRACK_GOALS: Record<TrackPage, string> = {
  overview: "Review this Connectathon track's page and readiness checks, and suggest or make fixes",
  participants: "Help sign a system up for this track (participation form), or review who has signed up",
  results: "Record test results for this track's scenarios (result form), one response per scenario run",
  "report-out": "Draft this track's report-out, filling the FMM 2 evidence fields from the roster and results",
  decisions: "Triage this track's open decisions: summarize options and evidence, and record outcomes",
};
function trackAgentTarget(space: Space, current: TrackPage) {
  const id = space.id;
  return spaceTarget({
    group: space.raw ?? { id }, key: space.key, name: space.name, kindLabel: "Connectathon track", goal: TRACK_GOALS[current],
    forms: [
      { title: "Track participation", id: participationId(id), url: participationUrl(id), purpose: "sign a system up (subject = this track's Group)" },
      { title: "Test result", id: resultId(id), url: resultUrl(id), purpose: "record one scenario outcome (subject = this track's Group)" },
      { title: "Track report-out", id: Q_ID.reportOut, url: Q_URL.reportOut, purpose: "the track's shared report-out (one per track; amend if it exists)" },
    ],
  });
}

// ---------- outcome marks ----------
export const OUTCOME: Record<ResultCode, { mark: string; label: string }> = {
  pass: { mark: "✓", label: "Pass" },
  partial: { mark: "½", label: "Partial" },
  fail: { mark: "✕", label: "Fail" },
  "not-tested": { mark: "–", label: "Not tested" },
};
export function OutcomeMark({ code, count, short = false }: { code: ResultCode; count?: number; short?: boolean }) {
  const o = OUTCOME[code];
  return <span className={`oc oc-${code}`}><span className="oc-mark" aria-hidden>{o.mark}</span>{short ? <span className="sr-only">{o.label}</span> : <> {o.label}</>}{count && count > 1 ? <span className="oc-count"> ×{count}</span> : null}</span>;
}
export const SCENARIO_STATUS: Record<ScenarioOutcome["status"], { mark: string; label: string; cls: string }> = {
  interoperated: { mark: "★", label: "Interoperated", cls: "pass" },
  passed: { mark: "✓", label: "Passed", cls: "pass" },
  partial: { mark: "½", label: "Partial", cls: "partial" },
  failed: { mark: "✕", label: "Failed", cls: "fail" },
  "not-tested": { mark: "–", label: "Not tested", cls: "not-tested" },
};
export function ScenarioStatus({ o }: { o: ScenarioOutcome }) {
  const s = SCENARIO_STATUS[o.status];
  return (
    <span className={`oc oc-${s.cls}`} title={o.passingGroups.length ? `${o.passingGroups.length} independent system${o.passingGroups.length === 1 ? "" : "s"} passed` : undefined}>
      <span className="oc-mark" aria-hidden>{s.mark}</span> {s.label}{o.passingGroups.length ? <span className="oc-count"> · {o.passingGroups.length} indep.</span> : null}
    </span>
  );
}

export const FMM_VERDICT: Record<Fmm2Check["verdict"], { mark: string; label: string; cls: string; hint: string }> = {
  met: { mark: "★", label: "FMM 2 met", cls: "pass", hint: "every criterion holds, from the results and the report-out" },
  interoperated: { mark: "✓", label: "Interoperated", cls: "pass", hint: "the results show three or more independent systems passing a scenario; report-out items are pending" },
  "not-met": { mark: "–", label: "Not yet", cls: "not-tested", hint: "the results do not show three independent systems interoperating yet" },
};
export function FmmVerdict({ fmm }: { fmm: Fmm2Check }) {
  const v = FMM_VERDICT[fmm.verdict];
  return <span className={`oc oc-${v.cls}`} title={v.hint}><span className="oc-mark" aria-hidden>{v.mark}</span> {v.label}</span>;
}

export const REPORT_STATUS: Record<ReportStatus, string> = { none: "Not started", draft: "Draft", submitted: "Submitted" };

/** Pass / fail line: a shape and a word, so it reads without colour. */
export function CheckLine({ ok, info, label, detail, children }: { ok: boolean; info?: boolean; label: string; detail?: string; children?: React.ReactNode }) {
  return (
    <li className={`ck ${info ? "ck-info" : ok ? "ck-ok" : "ck-fail"}`}>
      <span className="ck-mark" aria-hidden>{info ? "i" : ok ? "✓" : "✕"}</span>
      <div className="ck-body">
        <div><span className="sr-only">{info ? "Not applicable: " : ok ? "Passes: " : "Fails: "}</span>{label}</div>
        {detail && <div className="muted small ck-detail">{detail}</div>}
        {children}
      </div>
    </li>
  );
}

export function ReadinessPanel({ checks, onCreateTask, creating }: { checks: Check[]; onCreateTask?: (c: Check) => void; creating?: string }) {
  const counted = checks.filter((c) => c.severity !== "info");
  const ok = counted.filter((c) => c.ok).length;
  const failing = counted.filter((c) => !c.ok).sort((a, b) => (a.severity === "error" ? 0 : 1) - (b.severity === "error" ? 0 : 1));
  const passing = checks.filter((c) => c.ok || c.severity === "info");
  return (
    <section className="cat-panel readiness" aria-label="Readiness">
      <h3 className="section-h">Readiness <span className="muted small">{ok} of {counted.length} checks pass</span></h3>
      <div className="meter" role="img" aria-label={`${ok} of ${counted.length}`}><span style={{ width: `${counted.length ? (100 * ok) / counted.length : 100}%` }} /></div>
      {failing.length > 0 && <ul className="ck-list">
        {failing.map((c) => (
          <CheckLine key={c.id} ok={false} label={c.label + (c.severity === "error" ? "" : " (should fix)")} detail={c.detail}>
            {onCreateTask && <button className="link-btn small" disabled={creating === c.id} onClick={() => onCreateTask(c)}>{creating === c.id ? "Creating…" : "Create task"}</button>}
          </CheckLine>
        ))}
      </ul>}
      <details className="ck-passing">
        <summary className="muted small">{passing.length} passing or not due yet</summary>
        <ul className="ck-list">{passing.map((c) => <CheckLine key={c.id} ok={c.ok} info={c.severity === "info"} label={c.label} detail={c.detail} />)}</ul>
      </details>
    </section>
  );
}

export function Fmm2Panel({ fmm, missing }: { fmm: Fmm2Check; missing?: { required: boolean; missing: string[]; labels?: Map<string, string> } }) {
  return (
    <section className="cat-panel fmm2" aria-label="FMM 2 check">
      <h3 className="section-h">FMM 2 check <FmmVerdict fmm={fmm} /></h3>
      <p className="muted small">FMG credits FMM 2 when at least three independently developed systems interoperated, using about 80% of the core elements with semi-realistic data, and the results were reported to FMG.</p>
      <ul className="ck-list">
        {fmm.criteria.map((c) => <CheckLine key={c.id} ok={c.ok} label={c.label} detail={`${c.detail} · from the ${c.source === "results" ? "results" : "report-out"}`} />)}
      </ul>
      {missing && (
        <div className="fmm2-missing">
          <h4>Report-out FMM 2 fields {missing.missing.length ? <span className="muted small">{missing.missing.length} empty</span> : <span className="muted small">all answered</span>}</h4>
          <p className="muted small">{missing.required ? "Required: a target FMM is 2 or higher." : "Required only when an artifact's target FMM is 2 or higher (section 1)."}</p>
          {missing.missing.length > 0 && <ul className="small fmm2-list">{missing.missing.map((id) => <li key={id}>{missing.labels?.get(id) ?? id}</li>)}</ul>}
        </div>
      )}
    </section>
  );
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

/** "Dec 9" (and the year only when it is not this year's). */
export function shortDay(iso: string, today: string) {
  const d = parseDate(iso.slice(0, 10));
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(iso.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
}

// ---------- dates ----------
const DAY = 86400000;
/** Whole days from `today` to `iso` (negative = past). */
export const daysUntil = (iso: string, today: string) => Math.round((parseDate(iso.slice(0, 10)).getTime() - parseDate(today).getTime()) / DAY);
export function relDay(iso: string, today: string) {
  const d = daysUntil(iso, today);
  return d === 0 ? "today" : d === 1 ? "tomorrow" : d === -1 ? "yesterday" : d > 0 ? `in ${d} days` : `${-d} days ago`;
}
export const fmtDay = (iso?: string) => (iso ? fmtDate(iso.slice(0, 10)) : "");
export function ExtLink({ href, children }: { href?: string; children: React.ReactNode }) {
  if (!href || !/^https?:\/\//.test(href)) return <>{children}</>;
  return <a href={href} target="_blank" rel="noreferrer">{children} <Icon name="external" size={12} /></a>;
}
