// An event space's landing page (/s/<EVENT KEY>): the event page (key dates as a timeline relative to
// today, quick links, checklists) and a tracks dashboard generated from the track records, so it can't
// drop a track or lose columns the way the Confluence index did (docs/connectathon-research.md).
import { AgentMenu, spaceTarget } from "../agent/AgentMenu";
import React, { useMemo, useState } from "react";
import type { Space } from "../model";
import { Link, navigate } from "../router";
import { localDay, useStore } from "../store";
import { Icon, Picker, Spinner } from "../ui";
import { ListView, type Column } from "../views/kit/ListView";
import { ResponseView } from "../forms/ResponseView";
import { fillUrl } from "../forms/pages";
import { useEvent, type TrackData } from "./data";
import { realRoles, realScenarios, eventChecks, type Check } from "./readiness";
import type { KeyDate } from "./model";
import { CheckLine, ExtLink, FmmVerdict, REPORT_STATUS, fmtDay, relDay, daysUntil, trackUrl } from "./ui";

interface Row {
  space: Space; d: TrackData; leads: string; kickoff?: string; inWindow?: boolean; roles: number; scenarios: number;
  ok: number; total: number; worst?: Check; participants: number; independent: number; orgs: number; covered: number;
}
const failing = (d: TrackData, id: string) => d.checks.some((c) => c.id === id && !c.ok && c.severity !== "info");

function rowOf(space: Space, d: TrackData): Row {
  const counted = d.checks.filter((c) => c.severity !== "info");
  const fails = counted.filter((c) => !c.ok);
  const win = d.checks.find((c) => c.id === "kickoff-in-window");
  return {
    space, d, leads: d.track.leads.map((l) => l.name).filter(Boolean).join(", "),
    kickoff: d.track.kickoff.date, inWindow: win && win.severity !== "info" ? win.ok : undefined,
    roles: realRoles(d.track).length, scenarios: realScenarios(d.track).length,
    ok: counted.length - fails.length, total: counted.length, worst: fails.find((c) => c.severity === "error") ?? fails[0],
    participants: d.roster.participants.length, independent: d.roster.independentCount, orgs: d.roster.organizations.length,
    covered: d.outcomes.filter((o) => o.status !== "not-tested").length,
  };
}

const SORTS: Record<string, (r: Row) => string | number> = {
  track: (r) => r.space.name.toLowerCase(), kickoff: (r) => r.kickoff ?? "9999", roles: (r) => r.roles, scenarios: (r) => r.scenarios,
  readiness: (r) => (r.total ? r.ok / r.total : 1), participants: (r) => r.participants, orgs: (r) => r.independent,
  results: (r) => r.covered, report: (r) => ["none", "draft", "submitted"].indexOf(r.d.reportStatus), fmm: (r) => ["not-met", "interoperated", "met"].indexOf(r.d.fmm.verdict),
};

/** Research-style counts across the event's tracks; each one filters the dashboard to the tracks it counts. */
function summaryOf(rows: Row[]) {
  const n = rows.length;
  const count = (id: string) => rows.filter((r) => failing(r.d, id)).length;
  const items: { id: string; text: string; bad: number }[] = [
    { id: "kickoff-dated", bad: count("kickoff-dated"), text: `${count("kickoff-dated")} of ${n} tracks have no kickoff date` },
    { id: "kickoff-in-window", bad: count("kickoff-in-window"), text: `${count("kickoff-in-window")} kickoff${count("kickoff-in-window") === 1 ? " is" : "s are"} outside the kickoff window` },
    { id: "kickoff-link", bad: count("kickoff-link"), text: `only ${n - count("kickoff-link")} of ${n} give a kickoff join link` },
    { id: "roles", bad: count("roles"), text: `${count("roles")} list no system roles` },
    { id: "scenarios", bad: count("scenarios"), text: `${count("scenarios")} list no scenarios` },
    { id: "success-criteria", bad: count("success-criteria"), text: `only ${n - count("success-criteria")} give success criteria for every scenario` },
    { id: "no-template-text", bad: count("no-template-text"), text: `${count("no-template-text")} still contain template help text` },
    { id: "no-stale-text", bad: count("no-stale-text"), text: `${count("no-stale-text")} carry text from earlier events` },
    { id: "no-tbd", bad: count("no-tbd"), text: `${count("no-tbd")} have a TBD or placeholder` },
    { id: "security", bad: count("security"), text: `${count("security")} have no security and privacy section` },
    { id: "lead-emails", bad: count("lead-emails"), text: `${count("lead-emails")} have a lead without an email` },
  ];
  return items.filter((x) => x.bad > 0);
}

export function EventOverview({ space }: { space: Space }) {
  const { data, error, reload } = useEvent(space);
  const [text, setText] = useState("");
  const [check, setCheck] = useState<string | undefined>();
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" } | null>({ field: "track", dir: "asc" });
  const writable = useStore((s) => Boolean(s.me || s.auth.user));
  const today = localDay();
  const rows = useMemo(() => (data?.tracks ?? []).map((t) => rowOf(t.space, t.data)), [data]);
  const summary = useMemo(() => summaryOf(rows), [rows]);
  if (error && !data) return <div className="empty-state"><h2>Could not load {space.name}</h2><p className="muted">{error}</p><button className="btn" onClick={reload}>Try again</button></div>;
  if (!data) return <div className="center-fill"><Spinner /></div>;
  const ev = data.eventPage;
  const checkNames = new Map(rows[0]?.d.checks.map((c) => [c.id, c.label]) ?? []);
  const shown = rows
    .filter((r) => !check || failing(r.d, check))
    .filter((r) => !text || `${r.space.name} ${r.space.key} ${r.leads}`.toLowerCase().includes(text.toLowerCase()));
  if (sort) { const f = SORTS[sort.field]; shown.sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : a.space.name.localeCompare(b.space.name)) * (sort.dir === "asc" ? 1 : -1); }); }
  const signedUp = rows.reduce((n, r) => n + r.participants, 0);
  const submitted = rows.filter((r) => r.d.reportStatus === "submitted").length;
  const cols: Column<Row>[] = [
    { id: "track", label: "Track", name: "Track", sort: "track", cell: (r) => <td className="cat-track-cell"><Link to={trackUrl(r.space.key)}>{r.space.name}</Link><div className="muted small">{r.space.key}{r.leads ? ` · ${r.leads}` : " · no lead named"}</div></td> },
    { id: "kickoff", label: "Kickoff", name: "Kickoff", sort: "kickoff", cell: (r) => <td className="nowrap">{r.kickoff ? <>{fmtDay(r.kickoff)}{r.inWindow === false ? <div className="oc oc-fail small"><span className="oc-mark" aria-hidden>✕</span> outside window</div> : <div className="muted small">in window</div>}</> : <span className="oc oc-fail"><span className="oc-mark" aria-hidden>✕</span> no date</span>}</td> },
    { id: "roles", label: "Roles", name: "System roles", sort: "roles", cell: (r) => <td className="num">{r.roles || <span className="oc oc-fail">0</span>}</td> },
    { id: "scenarios", label: "Scenarios", name: "Scenarios", sort: "scenarios", cell: (r) => <td className="num">{r.scenarios || <span className="oc oc-fail">0</span>}</td> },
    { id: "readiness", label: "Readiness", name: "Readiness", sort: "readiness", cell: (r) => <td className="cat-ready-cell"><b>{r.ok}/{r.total}</b>{r.worst && <div className="muted small" title={r.worst.detail}>✕ {r.worst.label}</div>}</td> },
    { id: "participants", label: "Systems", name: "Participating systems", sort: "participants", cell: (r) => <td className="num">{r.participants}</td> },
    { id: "orgs", label: "Indep. / orgs", name: "Independent systems / organizations", sort: "orgs", cell: (r) => <td className="num">{r.participants ? `${r.independent} / ${r.orgs}` : "—"}</td> },
    { id: "results", label: "Results", name: "Scenarios with results", sort: "results", cell: (r) => <td className="num">{r.covered} / {r.d.outcomes.length}</td> },
    { id: "report", label: "Report-out", name: "Report-out", sort: "report", cell: (r) => <td className="nowrap">{REPORT_STATUS[r.d.reportStatus]}</td> },
    { id: "fmm", label: "FMM 2", name: "FMM 2 projection", sort: "fmm", cell: (r) => <td className="nowrap"><FmmVerdict fmm={r.d.fmm} /></td> },
  ];
  const evChecks = ev ? eventChecks(ev).filter((c) => !c.ok) : [];
  return (
    <div className="page cat-event">
      <div className="page-head">
        <div className="crumbs"><Link to="/">Spaces</Link> / <span>{space.name}</span></div>
        <div className="row wrap gap-sm overview-title">
          <span className="proj-avatar lg" style={{ background: space.color }}>{space.key.slice(0, 2)}</span>
          <h1>{ev?.name || space.name}</h1>
          {ev?.status && <span className={`lozenge ${ev.status === "confirmed" ? "lozenge-done" : "lozenge-new"}`}>{ev.status}</span>}
          <div className="grow" />
          {data.eventPageForm && data.eventPageQr && writable && <Link className="btn btn-sm" to={fillUrl(data.eventPageForm, { response: data.eventPageQr.id })}><Icon name="edit" size={12} /> Edit event page</Link>}
          <AgentMenu target={spaceTarget({ group: space.raw ?? { id: space.id }, key: space.key, name: space.name, kindLabel: "Connectathon event", goal: "Summarize this Connectathon event's readiness across its tracks and propose follow-ups for tracks that are not ready" })} />
        </div>
        <p className="muted">{ev?.datesAsWritten ?? [fmtDay(ev?.start), fmtDay(ev?.end)].filter(Boolean).join(" – ")}{ev?.format ? ` · ${ev.format}` : ""} · {rows.length} track{rows.length === 1 ? "" : "s"}
          {ev?.administrator.name && <> · administrator {ev.administrator.name}</>}
          {ev?.url && <> · <ExtLink href={ev.url}>Confluence page</ExtLink></>}</p>
      </div>

      {summary.length > 0 && (
        <section className="cat-summary" aria-label="Across the tracks">
          {summary.map((s) => (
            <button key={s.id} className={`cat-stat ${check === s.id ? "on" : ""}`} aria-pressed={check === s.id} onClick={() => setCheck(check === s.id ? undefined : s.id)}>{s.text}</button>
          ))}
          <span className="cat-stat static">{signedUp} system{signedUp === 1 ? "" : "s"} signed up in {rows.filter((r) => r.participants).length} track{rows.filter((r) => r.participants).length === 1 ? "" : "s"}</span>
          <span className="cat-stat static">{submitted} of {rows.length} report-outs submitted</span>
        </section>
      )}

      <div className="cat-event-cols">
        {ev && (
          <section className="cat-timeline-wrap" aria-label="Key dates">
            <h2 className="section-h">Key dates <span className="muted small">today is {fmtDay(today)}</span></h2>
            <Timeline dates={ev.keyDates} today={today} />
            {evChecks.length > 0 && <ul className="ck-list">{evChecks.map((c) => <CheckLine key={c.id} ok={false} label={c.label} detail={c.detail} />)}</ul>}
          </section>
        )}
        <section className="cat-tracks" aria-label="Tracks">
          <h2 className="section-h">Tracks <span className="muted small">{shown.length === rows.length ? rows.length : `${shown.length} of ${rows.length}`}</span></h2>
          <div className="row wrap gap-sm cat-filters">
            <input className="input" placeholder="Filter tracks or leads" value={text} onChange={(e) => setText(e.target.value)} aria-label="Filter tracks" />
            <Picker options={[...checkNames].map(([id, label]) => ({ value: id, label: `Failing: ${label}` }))} value={check} search={false} onPick={(v: string) => setCheck(v === check ? undefined : v)} className={`btn btn-toggle ${check ? "on" : ""}`}>
              {check ? `Failing: ${checkNames.get(check)}` : "Failing check"} <Icon name="chevron" size={12} />
            </Picker>
            {(text || check) && <button className="link-btn" onClick={() => { setText(""); setCheck(undefined); }}>Clear filters</button>}
          </div>
          {rows.length === 0 ? <p className="muted">This event has no track spaces yet.</p> : (
            <ListView className="cat-dashboard" rows={shown} columns={cols} rowId={(r) => r.space.id} rowLabel={(r) => r.space.name}
              onOpen={(r) => navigate(trackUrl(r.space.key))} sort={sort} onSort={(field, dir) => setSort(dir === "asc" ? { field, dir: "desc" } : dir === "desc" ? null : { field, dir: "asc" })} />
          )}
        </section>

      </div>

      {ev && ev.links.length > 0 && (
        <section className="cat-page" aria-label="Quick links">
          <h2 className="section-h">Quick links</h2>
          <ul className="cat-links">{ev.links.map((l, i) => <li key={i}>{l.url ? <ExtLink href={l.url}>{l.label || l.url}</ExtLink> : <span>{l.label} <span className="oc oc-fail small"><span className="oc-mark" aria-hidden>✕</span> no link{l.note ? ` (${l.note})` : ""}</span></span>}</li>)}</ul>
        </section>
      )}
      {data.eventPageQr && (
        <details className="cat-page cat-fullpage">
          <summary><h2 className="section-h">Full event page <span className="muted small">every field, as imported</span></h2></summary>
          <ResponseView response={data.eventPageQr} questionnaire={data.eventPageForm} showHeader={false} headingLevel={3} />
        </details>
      )}
    </div>
  );
}

function Timeline({ dates, today }: { dates: KeyDate[]; today: string }) {
  const sorted = [...dates].filter((d) => d.start).sort((a, b) => a.start!.localeCompare(b.start!));
  const undated = dates.filter((d) => !d.start);
  const items: React.ReactNode[] = [];
  let marked = false;
  for (const d of sorted) {
    const end = d.end ?? d.start!;
    const past = daysUntil(end, today) < 0;
    const now = daysUntil(d.start!, today) <= 0 && daysUntil(end, today) >= 0;
    if (!marked && !past) { marked = true; if (!now) items.push(<li key="today" className="tl-today"><span>Today · {fmtDay(today)}</span></li>); }
    items.push(
      <li key={`${d.label}-${d.start}`} className={`tl-item ${past ? "past" : ""} ${now ? "now" : ""}`}>
        <div className="tl-date">{fmtDay(d.start)}{d.end && d.end !== d.start ? ` – ${fmtDay(d.end)}` : ""}<div className="muted small">{now ? (d.end && d.end !== d.start ? "now" : "today") : relDay(past ? end : d.start!, today)}</div></div>
        <div className="tl-body">
          <b>{d.label}</b>{d.audience && d.audience !== "everyone" ? <span className="muted small"> · {d.audience === "track-leads" ? "track leads" : "participants"}</span> : null}
          {d.basis && d.basis !== "stated" && <span className="lozenge lozenge-new tl-basis">{d.basis}</span>}
          {d.link && <div className="small"><ExtLink href={d.link}>Join link</ExtLink></div>}
          {d.notes && <div className="muted small">{d.notes}</div>}
        </div>
      </li>,
    );
  }
  if (!marked) items.push(<li key="today" className="tl-today"><span>Today · {fmtDay(today)}</span></li>);
  return (
    <>
      <ol className="cat-timeline">{items}</ol>
      {undated.length > 0 && <p className="muted small">Not dated: {undated.map((d) => d.label).join(", ")}</p>}
    </>
  );
}
