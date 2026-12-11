// A track's Results (scenario x participant matrix, one click to record an outcome, per-scenario
// and overall FMM 2 status) and Report-out (the FMG report prefilled from the roster and results,
// with the FMM 2 evidence panel). docs/connectathon-design.md, "Results matrix" and "Report-out".
import React, { useState } from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { attempt, localDay, requireAccount, toast, useStore } from "../store";
import { Icon, Modal, UserName, timeAgo } from "../ui";
import { FormFill } from "../forms/Fill";
import { ResponseView } from "../forms/ResponseView";
import { deleteResponse, saveResponse } from "../forms/api";
import { findItem, responseFrom, type PrefillValues, type QuestionnaireResponse } from "../forms/model";
import { RP } from "./questionnaires";
import { fmm2Check, missingFmm2Fields, reportOutPrefill, type Participant, type Result, type ResultCode, type ScenarioOutcome } from "./fmm";
import type { TrackBundle } from "./data";
import { WithTrack } from "./TrackViews";
import { Fmm2Panel, OUTCOME, OutcomeMark, ScenarioStatus, TrackHead, trackUrl, REPORT_STATUS } from "./ui";

const ORDER: ResultCode[] = ["pass", "partial", "fail", "not-tested"];

export function TrackResults({ space }: { space: Space }) {
  return <WithTrack space={space}>{(t, reload) => <Results space={space} t={t} reload={reload} />}</WithTrack>;
}

function Results({ space, t, reload }: { space: Space; t: TrackBundle; reload: () => void }) {
  const me = useStore((s) => s.me);
  const [cell, setCell] = useState<{ o: ScenarioOutcome; p: Participant } | null>(null);
  const ps = t.roster.participants;
  const sysName = (id: string) => ps.find((x) => x.id === id)?.system ?? id;
  const open = async (o: ScenarioOutcome, p: Participant) => { if (await requireAccount()) setCell({ o, p }); };
  const cellOf = (o: ScenarioOutcome, p: Participant) => {
    const rs = o.results.filter((x) => x.participants.includes(p.id));
    const signed = p.scenarios.some((c) => (c.code && o.scenario.code ? c.code === o.scenario.code : c.label === o.scenario.label));
    const counts = ORDER.map((c) => [c, rs.filter((x) => x.result === c).length] as const).filter(([, n]) => n);
    const title = rs.length ? rs.map((x) => `${OUTCOME[x.result].label} with ${x.participants.filter((id) => id !== p.id).map(sysName).join(", ") || "no partner"}${x.notes ? `: ${x.notes}` : ""}`).join("\n") : signed ? "Signed up, not tested yet" : "Not signed up for this scenario";
    const button = (
      <button className="cat-cell-btn" title={title} aria-label={`${o.scenario.label}, ${p.system}: ${rs.length ? counts.map(([c, n]) => `${n} ${OUTCOME[c].label}`).join(", ") : signed ? "not tested, record a result" : "not signed up, record a result"}`} onClick={() => open(o, p)}>
        {counts.length ? counts.map(([c, n]) => <OutcomeMark key={c} code={c} count={n} short={counts.length > 1} />) : <span className="muted small">{signed ? "+ Record" : "·"}</span>}
      </button>
    );
    return { signed, button };
  };
  const recent = [...t.results].sort((a, b) => (b.authored ?? "").localeCompare(a.authored ?? "")).slice(0, 12);
  const remove = async (r: Result) => {
    const qr = t.resultQrs.find((x) => x.id === r.id);
    if (qr && confirm("Remove this result?") && (await attempt("Could not remove the result", () => deleteResponse(qr).then(() => true)))) { toast("Result removed", "success"); reload(); }
  };
  return (
    <div className="page cat-track">
      <TrackHead space={space} event={t.event} current="results">
        <p className="muted">One row per scenario, one column per participating system. Each cell shows the latest outcome of every combination that system was tested in (re-testing a combination replaces its earlier outcome). Select a cell to record a result.</p>
      </TrackHead>
      <div className="cat-results-cols">
        <section className="cat-matrix-wrap" aria-label="Results matrix">
          {ps.length === 0 ? <div className="empty-state small"><p>No systems have signed up yet, so there is nothing to test against.</p><Link to={trackUrl(space.key, "participants")}>Participants</Link></div> : (
            <div className="table-scroll"><table className="issue-table cat-matrix">
              <thead><tr><th className="cat-scen-h">Scenario</th>{ps.map((p) => <th key={p.id} className="cat-sys-h"><span className="cat-sys-name">{p.system}</span><span className="muted small">{p.org}</span>{p.example && <span className="lozenge lozenge-new cat-example">Example</span>}</th>)}</tr></thead>
              <tbody>
                {t.outcomes.map((o) => (
                  <tr key={o.scenario.code ?? o.scenario.label}>
                    <th scope="row" className="cat-scen"><div className="cat-scen-name">{o.scenario.label}</div><ScenarioStatus o={o} /></th>
                    {ps.map((p) => { const c = cellOf(o, p); return <td key={p.id} className={`cat-cell ${c.signed ? "" : "unsigned"}`}>{c.button}</td>; })}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          {ps.length > 0 && (
            <div className="cat-matrix-cards" aria-label="Results by scenario">
              {t.outcomes.map((o) => (
                <section key={o.scenario.code ?? o.scenario.label} className="cat-mcard">
                  <h3 className="cat-scen-name">{o.scenario.label}</h3>
                  <ScenarioStatus o={o} />
                  <ul>{ps.map((p) => { const c = cellOf(o, p); return <li key={p.id} className={c.signed ? "" : "unsigned"}><span className="cat-mcard-sys">{p.system}</span>{c.button}</li>; })}</ul>
                </section>
              ))}
            </div>
          )}
          <p className="muted small cat-legend">{ORDER.map((c) => <span key={c}><OutcomeMark code={c} /></span>)} <span>★ Interoperated: three or more independent systems passed the scenario</span></p>

          <h2 className="section-h">Recent results <span className="muted small">{t.results.length}</span></h2>
          {recent.length === 0 ? <p className="muted small">No results recorded yet.</p> : (
            <ul className="cat-recent">
              {recent.map((r) => (
                <li key={r.id}>
                  <OutcomeMark code={r.result} /> <b>{r.scenario.label}</b> <span className="muted">·</span> {r.participants.map(sysName).concat(r.unresolved).join(" + ")}
                  {r.example && <span className="lozenge lozenge-new cat-example">Example</span>}
                  {r.notes && <div className="muted small">{r.notes}</div>}
                  <div className="muted small"><UserName id={r.author} /> · {timeAgo(r.authored)} · <Link to={`/responses/${r.id}`}>Response</Link>
                    {r.author === me && <> · <button className="link-btn small" onClick={() => remove(r)}>Remove</button></>}
                    {r.unresolved.length > 0 && <> · <span className="oc oc-fail">unknown system: {r.unresolved.join(", ")}</span></>}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <aside className="cat-results-side">
          <Fmm2Panel fmm={t.fmm} />
          <p className="small"><Link to={trackUrl(space.key, "report-out")}>Report-out ({REPORT_STATUS[t.reportStatus].toLowerCase()})</Link> states the rest.</p>
        </aside>
      </div>
      {cell && <RecordDialog t={t} o={cell.o} p={cell.p} onClose={() => setCell(null)} onDone={() => { setCell(null); reload(); }} />}
    </div>
  );
}

function RecordDialog({ t, o, p, onClose, onDone }: { t: TrackBundle; o: ScenarioOutcome; p: Participant; onClose: () => void; onDone: () => void }) {
  const me = useStore((s) => s.me);
  const myName = useStore((s) => s.users.get(s.me)?.name ?? s.me);
  const others = t.roster.participants.filter((x) => x.id !== p.id);
  const [partners, setPartners] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<ResultCode | null>(null);
  const [full, setFull] = useState(false);
  const q = t.forms.result;
  const existing = o.results.filter((x) => x.participants.includes(p.id));
  const sysName = (id: string) => t.roster.participants.find((x) => x.id === id)?.system ?? id;
  const values = (code?: ResultCode): PrefillValues => ({
    [RP.scenario]: o.scenario.code ?? o.scenario.label,
    [RP.systems]: [p.system, ...partners.map(sysName)],
    [RP.result]: code, [RP.notes]: note.trim() || undefined, [RP.recordedBy]: myName, [RP.testedOn]: localDay(),
  });
  const record = async (code: ResultCode) => {
    if (!q) return;
    setBusy(code);
    const qr = responseFrom(q, values(code), { subject: { reference: `Group/${t.group.id}` }, author: { reference: `Practitioner/${me}` } });
    const ok = await attempt("Could not record the result", () => saveResponse(qr).then(() => true));
    setBusy(null);
    if (ok) { toast(`Recorded ${OUTCOME[code].label.toLowerCase()} for ${o.scenario.label}`, "success"); onDone(); }
  };
  return (
    <Modal onClose={onClose} label="Record a result" width={680}>
      <div className="modal-head"><h2>Record a result</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <div className="modal-body cat-record">
        <p><b>{o.scenario.label}</b><br /><span className="muted">{p.system} · {p.org}</span></p>
        {existing.length > 0 && <>
          <h3 className="section-h">Latest outcomes</h3>
          <ul className="cat-recent">{existing.map((r) => <li key={r.id}><OutcomeMark code={r.result} /> with {r.participants.filter((id) => id !== p.id).map(sysName).join(", ") || "no partner"} <span className="muted small">· <UserName id={r.author} /> · {timeAgo(r.authored)}</span>{r.notes && <div className="muted small">{r.notes}</div>}</li>)}</ul>
        </>}
        {!q ? <p className="ff-notice error">This track has no result form.</p> : full ? (
          <FormFill questionnaire={q} author={me} subject={`Group/${t.group.id}`} prefill={values()} hideHeader allowDraft={false}
            onSaved={(qr: QuestionnaireResponse) => { if (qr.status !== "in-progress") { toast("Result recorded", "success"); onDone(); } }} onCancel={() => setFull(false)} />
        ) : (
          <>
            <fieldset className="cat-partners">
              <legend className="field-label">Tested with</legend>
              {others.length === 0 ? <p className="muted small">No other systems have signed up.</p> : others.map((x) => (
                <label key={x.id} className="cat-check"><input type="checkbox" checked={partners.includes(x.id)} onChange={() => setPartners(partners.includes(x.id) ? partners.filter((y) => y !== x.id) : [...partners, x.id])} /> {x.system} <span className="muted small">· {x.org}</span></label>
              ))}
            </fieldset>
            <label className="field-label" htmlFor="rnote">Note (optional)</label>
            <textarea id="rnote" className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened; links to logs or Zulip" />
            <div className="cat-outcomes" role="group" aria-label="Outcome">
              {ORDER.map((c) => <button key={c} className={`btn cat-oc-btn oc-${c}`} disabled={busy !== null} onClick={() => record(c)}><span className="oc-mark" aria-hidden>{OUTCOME[c].mark}</span> {busy === c ? "Saving…" : OUTCOME[c].label}</button>)}
            </div>
            <p className="muted small">One click saves a result (a response to the track's result form, recorded by you). <button className="link-btn small" onClick={() => setFull(true)}>Use the full form</button> for the test date or other details.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------- report-out ----------
export function TrackReportOut({ space }: { space: Space }) {
  return <WithTrack space={space}>{(t, reload) => <ReportOut space={space} t={t} reload={reload} />}</WithTrack>;
}

function ReportOut({ space, t, reload }: { space: Space; t: TrackBundle; reload: () => void }) {
  const me = useStore((s) => s.me);
  const [editing, setEditing] = useState(false);
  const q = t.forms.reportOut;
  if (!q) return <div className="page"><TrackHead space={space} event={t.event} current="report-out" /><p className="muted">The report-out form is not on this server.</p></div>;
  const prefill = reportOutPrefill(t.track, t.roster, t.outcomes, {
    eventName: t.eventPage?.name ?? t.event?.name, trackPageUrl: `${location.origin}${trackUrl(space.key)}`, date: localDay(),
  });
  const shown = t.report ?? responseFrom(q, prefill);
  const missing = missingFmm2Fields(q, shown);
  const labels = new Map(missing.missing.map((id) => [id, findItem(q, id)?.item.text ?? id]));
  const fmm = fmm2Check(t.roster, t.outcomes, shown);
  const start = async () => { if (await requireAccount()) setEditing(true); };
  const form = (
    <FormFill key={t.report?.id ?? "new"} questionnaire={q} response={t.report} prefill={t.report ? undefined : prefill} author={me} subject={`Group/${t.group.id}`} hideHeader allowDraft={!t.report || t.report.status === "in-progress"}
      onSaved={(qr) => { toast(qr.status === "in-progress" ? "Draft saved" : "Report-out saved", "success"); if (qr.status !== "in-progress") setEditing(false); reload(); }} onCancel={() => setEditing(false)} />
  );
  return (
    <div className="page cat-track">
      <TrackHead space={space} event={t.event} current="report-out"
        actions={t.report && !editing ? <button className="btn" onClick={start}><Icon name="edit" /> {t.report.status === "in-progress" ? "Continue draft" : "Amend report-out"}</button> : !t.report && !editing ? <button className="btn btn-primary" onClick={start}><Icon name="plus" /> Start the report-out</button> : undefined}>
        <p className="muted">The FMG Connectathon Track Report, as a shared page: anyone with an account can write or amend it; the first author stays on it and every edit is recorded. Status: <b>{REPORT_STATUS[t.reportStatus]}</b>.</p>
      </TrackHead>
      <div className="cat-results-cols">
        <section className="cat-report-main">
          {editing ? (
            <>
              {!t.report && <p className="ff-notice ok small" role="status">Prefilled from the track page, the roster ({t.roster.participants.length} systems, {t.roster.independentCount} independent) and the results ({t.outcomes.filter((o) => o.status !== "not-tested").length} of {t.outcomes.length} scenarios tested). Check every section before you submit.</p>}
              {form}
            </>
          ) : t.report ? (
            <ResponseView response={t.report} questionnaire={q} headingLevel={2} showHeader={false} className="cat-report" />
          ) : (
            <div className="empty-state small">
              <p>No report-out yet.</p>
              <p className="muted small">Starting one fills sections 3–5 from the roster and the results: the participants table, the count of independent systems, scenarios executed and per-scenario outcomes.</p>
              <button className="btn btn-primary" onClick={start}>Start the report-out</button>
            </div>
          )}
        </section>
        <aside className="cat-results-side">
          <Fmm2Panel fmm={fmm} missing={{ ...missing, labels }} />
          {!t.report && <p className="muted small">Shown for the prefilled answers; it updates when the report-out is saved.</p>}
          {t.report && <p className="small"><Link to={`/responses/${t.report.id}`}>Report-out history and comments</Link></p>}
        </aside>
      </div>
    </div>
  );
}
