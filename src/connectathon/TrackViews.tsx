// A track space's pages: Overview (the track page, leads, kickoff, readiness, decisions, sign-up),
// Participants (the roster) and Decisions. Results and Report-out are in ResultsViews.tsx.
// docs/connectathon-design.md, "Features and FHIR model".
import React, { useEffect, useState } from "react";
import type { Issue, Space } from "../model";
import { Link, setQuery } from "../router";
import { attempt, createIssue, loadSpace, localDay, requireAccount, toast, useStore } from "../store";
import { Icon, Modal, Spinner, StatusLozenge, TypeIcon, UserName } from "../ui";
import { ResponseView } from "../forms/ResponseView";
import { FormFill } from "../forms/Fill";
import { deleteResponse } from "../forms/api";
import { formTitle, type QuestionnaireResponse } from "../forms/model";
import { useTrack, type TrackBundle } from "./data";
import type { Check } from "./readiness";
import { ExtLink, ReadinessPanel, TrackHead, fmtDay, relDay, trackUrl } from "./ui";

/** Loading and error states shared by the track pages. */
export function WithTrack({ space, children }: { space: Space; children: (t: TrackBundle, reload: () => void) => React.ReactNode }) {
  const { data, error, reload } = useTrack(space);
  useEffect(() => { loadSpace(space.key); }, [space.key]);
  if (error && !data) return <div className="empty-state"><h2>Could not load {space.name}</h2><p className="muted">{error}</p><button className="btn" onClick={reload}>Try again</button></div>;
  if (!data) return <div className="center-fill"><Spinner /></div>;
  return <>{children(data, reload)}</>;
}

/** Sign up a system: the track's participation form, subject = the track Group. */
export function SignUpDialog({ t, onClose, onDone, response }: { t: TrackBundle; onClose: () => void; onDone: () => void; response?: QuestionnaireResponse }) {
  const me = useStore((s) => s.me);
  const q = t.forms.participation;
  return (
    <Modal onClose={onClose} label={`Sign up for ${t.group.name}`} width={760}>
      <div className="modal-head"><h2>{response ? "Edit sign-up" : `Sign up for ${t.group.name}`}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <div className="modal-body">
        <p className="muted small">One response per system. The roster, the independence count and the FMM 2 check are computed from these; everyone in the space can see them, so leave credentials out.</p>
        {!q ? <p className="ff-notice error">This track has no participation form yet.</p> : (
          <FormFill questionnaire={q} response={response} author={me} subject={`Group/${t.group.id}`} hideHeader allowDraft={false}
            onSaved={(qr) => { if (qr.status !== "in-progress") { toast(response ? "Sign-up updated" : "Signed up", "success"); onDone(); } }} onCancel={onClose} />
        )}
      </div>
    </Modal>
  );
}

export function TrackOverview({ space }: { space: Space }) {
  return <WithTrack space={space}>{(t, reload) => <Overview space={space} t={t} reload={reload} />}</WithTrack>;
}

function Overview({ space, t, reload }: { space: Space; t: TrackBundle; reload: () => void }) {
  const me = useStore((s) => s.me);
  const issues = useStore((s) => s.data[space.key]?.issues);
  const [editing, setEditing] = useState(false);
  const [signup, setSignup] = useState(false);
  const [creating, setCreating] = useState<string>();
  const today = localDay();
  const tr = t.track, k = tr.kickoff;
  const win = t.checks.find((c) => c.id === "kickoff-in-window");
  const decisions = [...(issues?.values() ?? [])].filter((i) => i.type === "decision" && i.column !== "done").sort((a, b) => a.rank - b.rank);
  const mine = t.participants.filter((p) => p.author === me);
  const createTask = async (c: Check) => {
    if (!(await requireAccount())) return;
    setCreating(c.id);
    const issue = await createIssue(space.key, {
      type: "task", summary: `Track page: ${c.label.toLowerCase()}`, labels: ["readiness"],
      description: [`The readiness check **${c.label}** fails on the track page.`, `**Found:** ${c.detail}`, c.field ? `**Field:** ${c.field}` : "", `Checked ${today}. Fix it with "Edit track page" on the [track overview](${location.origin}${trackUrl(space.key)}); the check passes as soon as the page does.`].filter(Boolean).join("\n\n"),
    });
    setCreating(undefined);
    if (issue) toast(`Created ${issue.key}`, "success", { label: "Open", run: () => setQuery("selectedIssue", issue.key, false) });
  };
  const edit = async () => { if (await requireAccount()) setEditing(true); };
  const signUp = async () => { if (await requireAccount()) setSignup(true); };
  return (
    <div className="page cat-track">
      <TrackHead space={space} event={t.event} current="overview" title={tr.title || space.name}
        actions={<>
          <button className="btn btn-primary" onClick={signUp}><Icon name="plus" /> Sign up to participate</button>
          {t.forms.page && <button className="btn" onClick={edit} aria-pressed={editing}><Icon name="edit" /> Edit track page</button>}
        </>}>
        {tr.shortDescription && <p className="cat-lede">{tr.shortDescription}</p>}
      </TrackHead>

      <section className="cat-keyfacts" aria-label="Kickoff and links">
        <div className="cat-fact">
          <div className="cat-fact-h">Kickoff call</div>
          {k.date ? <div className="cat-fact-v">{fmtDay(k.date)}{k.time ? `, ${k.time}` : ""} <span className="muted small">({relDay(k.date, today)})</span></div> : <div className="cat-fact-v"><span className="oc oc-fail"><span className="oc-mark" aria-hidden>✕</span> No date</span></div>}
          {win && win.severity !== "info" && <div className={`small ${win.ok ? "muted" : "oc oc-fail"}`}>{win.ok ? "In the kickoff window" : <><span className="oc-mark" aria-hidden>✕</span> {win.detail}</>}</div>}
          {!k.date && k.asWritten && <div className="muted small">As written: “{k.asWritten}”</div>}
          <div className="row wrap gap-sm cat-fact-links">
            {k.link ? <a className="btn btn-sm btn-primary-subtle" href={k.link} target="_blank" rel="noreferrer">Join kickoff <Icon name="external" size={12} /></a> : <span className="muted small">No join link</span>}
            {k.recording && <a className="btn btn-sm" href={k.recording} target="_blank" rel="noreferrer">Recording <Icon name="external" size={12} /></a>}
            {k.slides && /^https?:/.test(k.slides) && <a className="btn btn-sm" href={k.slides} target="_blank" rel="noreferrer">Slides <Icon name="external" size={12} /></a>}
          </div>
        </div>
        <div className="cat-fact">
          <div className="cat-fact-h">Zulip</div>
          {tr.zulip.length ? tr.zulip.map((z, i) => <div key={i} className="cat-fact-v small"><ExtLink href={z.url}>{z.label || z.url}</ExtLink></div>) : <div className="muted small">No Zulip stream given</div>}
        </div>
        <div className="cat-fact">
          <div className="cat-fact-h">Specification</div>
          {tr.specifications.length ? tr.specifications.slice(0, 3).map((s, i) => <div key={i} className="cat-fact-v small"><ExtLink href={s.url}>{s.label || s.url}</ExtLink></div>) : <div className="muted small">None given</div>}
          {tr.specifications.length > 3 && <div className="muted small">and {tr.specifications.length - 3} more below</div>}
        </div>
        <div className="cat-fact">
          <div className="cat-fact-h">Participation</div>
          <div className="cat-fact-v"><Link to={trackUrl(space.key, "participants")}>{t.roster.participants.length} system{t.roster.participants.length === 1 ? "" : "s"}</Link> <span className="muted small">· {t.roster.independentCount} independent · {t.roster.organizations.length} org{t.roster.organizations.length === 1 ? "" : "s"}</span></div>
          {mine.length > 0 && <div className="small">You signed up {mine.map((p) => p.system).join(", ")}</div>}
        </div>
      </section>

      {editing && t.forms.page && (
        <section className="cat-edit" aria-label="Edit track page">
          <h2 className="section-h">Edit track page</h2>
          <p className="muted small">The track page is shared: anyone with an account can amend it. The original author stays on the page; every edit is recorded with who made it (History).</p>
          <FormFill questionnaire={t.forms.page} response={t.page} author={me} subject={`Group/${t.group.id}`} hideHeader allowDraft={!t.page}
            onSaved={(qr) => { if (qr.status !== "in-progress") { toast("Track page saved", "success"); setEditing(false); reload(); } }} onCancel={() => setEditing(false)} />
        </section>
      )}

      <div className="overview-cols cat-cols">
        <div className="overview-main">
          {!editing && (t.page
            ? <ResponseView response={t.page} questionnaire={t.forms.page} showHeader={false} headingLevel={2} className="cat-trackpage" />
            : <div className="empty-state small"><p>This track has no track page yet.</p>{t.forms.page && <button className="btn" onClick={edit}>Write the track page</button>}</div>)}
        </div>
        <aside className="overview-side">
          <h3 className="section-h">Leads</h3>
          {tr.leads.length ? <div className="cat-leads">
            {tr.leads.map((l, i) => (
              <div key={i} className="cat-lead">
                <div className="cat-lead-name">{l.name || "Unnamed lead"}</div>
                {l.org && <div className="muted small">{l.org}</div>}
                {l.email ? <a className="small" href={`mailto:${l.email}`}>{l.email}</a> : <div className="small oc oc-fail"><span className="oc-mark" aria-hidden>✕</span> no email</div>}
              </div>
            ))}
          </div> : <p className="muted small">No lead named.</p>}

          <ReadinessPanel checks={t.checks} onCreateTask={createTask} creating={creating} />

          <h3 className="section-h">Open decisions <span className="muted small">{decisions.length}</span></h3>
          {decisions.length ? <ul className="cat-decisions">
            {decisions.slice(0, 8).map((d) => <li key={d.id}><button className="link-btn" onClick={() => setQuery("selectedIssue", d.key, false)}><TypeIcon type="decision" /> <span className="muted small">{d.key}</span> {d.summary}</button></li>)}
          </ul> : <p className="muted small">None open.</p>}
          <Link className="small" to={trackUrl(space.key, "decisions")}>All decisions</Link>

          {t.source && (
            <>
              <h3 className="section-h">Imported</h3>
              <p className="muted small cat-source">
                Copied {t.source.imported ? `on ${fmtDay(t.source.imported)}` : ""} from {t.source.url ? <ExtLink href={t.source.url}>{t.source.title || "the Confluence page"}</ExtLink> : t.source.title || "a source page"}
                {t.source.pageId ? ` (page ${t.source.pageId})` : ""}{t.source.lastEditedBy ? `, last edited by ${t.source.lastEditedBy}` : ""}{t.source.lastEdited ? ` on ${fmtDay(t.source.lastEdited)}` : ""}.
                {t.source.note ? ` ${t.source.note}` : ""} Edits here are not written back to Confluence.
              </p>
            </>
          )}
          {t.page && t.forms.page && <p className="small"><Link to={`/responses/${t.page.id}`}>Track page history and comments</Link></p>}
        </aside>
      </div>
      {signup && <SignUpDialog t={t} onClose={() => setSignup(false)} onDone={() => { setSignup(false); reload(); }} />}
    </div>
  );
}

// ---------- participants ----------
export function TrackParticipants({ space }: { space: Space }) {
  return <WithTrack space={space}>{(t, reload) => <Participants space={space} t={t} reload={reload} />}</WithTrack>;
}

function Participants({ space, t, reload }: { space: Space; t: TrackBundle; reload: () => void }) {
  const me = useStore((s) => s.me);
  const [dialog, setDialog] = useState<{ response?: QuestionnaireResponse } | null>(null);
  const r = t.roster;
  const groupLabel = (id: string) => r.groups.find((g) => g.id === r.groupOf[id]);
  const withdraw = async (id: string) => {
    if (!confirm("Withdraw this sign-up? Its results stay, but no longer count for this system.")) return;
    const qr = t.participationQrs.find((x) => x.id === id);
    if (qr && (await attempt("Could not withdraw the sign-up", () => deleteResponse(qr).then(() => true)))) { toast("Sign-up withdrawn", "success"); reload(); }
  };
  const signUp = async () => { if (await requireAccount()) setDialog({}); };
  const examples = r.participants.filter((p) => p.example).length;
  return (
    <div className="page cat-track">
      <TrackHead space={space} event={t.event} current="participants" actions={<button className="btn btn-primary" onClick={signUp}><Icon name="plus" /> Sign up a system</button>}>
        <p className="muted">{r.participants.length} system{r.participants.length === 1 ? "" : "s"} · {r.organizations.length} organization{r.organizations.length === 1 ? "" : "s"} · <b>{r.independentCount} independent</b> (counted toward FMM 2){examples ? ` · ${examples} example${examples === 1 ? "" : "s"}` : ""}</p>
      </TrackHead>
      {r.participants.length === 0 ? <div className="empty-state"><h3>No one has signed up yet</h3><p className="muted">Each participating system fills in the track's participation form once.</p><button className="btn btn-primary" onClick={signUp}>Sign up a system</button></div> : (
        <>
          <h2 className="section-h">Systems × roles</h2>
          <div className="table-scroll"><table className="issue-table cat-roster">
            <thead><tr><th>System</th><th>Organization</th>{r.roles.map((role) => <th key={role} className="cat-role-h">{role}</th>)}<th>Scenarios</th><th>Independence</th><th>Signed up by</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {r.participants.map((p) => {
                const g = groupLabel(p.id);
                return (
                  <tr key={p.id}>
                    <td><Link to={`/responses/${p.id}`}><b>{p.system}</b></Link>{p.version ? <span className="muted small"> {p.version}</span> : null}{p.example && <span className="lozenge lozenge-new cat-example" title="Example data, not a real sign-up">Example</span>}</td>
                    <td>{p.org}</td>
                    {r.roles.map((role) => <td key={role} className="center">{r.plays[p.id]?.includes(role) ? <span className="oc oc-pass"><span className="oc-mark" aria-hidden>✓</span><span className="sr-only">plays {role}</span></span> : <span className="muted" aria-label="does not play">·</span>}</td>)}
                    <td className="small">{p.scenarios.map((s) => s.label).join(", ") || <span className="muted">none chosen</span>}</td>
                    <td className="small">{g ? (g.counts ? (g.members.length > 1 ? <>Counted once with {g.members.filter((m) => m !== p.id).map((m) => r.participants.find((x) => x.id === m)?.system).join(", ")}</> : "Independent") : <span className="oc oc-fail">Not counted</span>) : "—"}</td>
                    <td className="small"><UserName id={p.author} /></td>
                    <td className="nowrap">{p.author === me && <>
                      <button className="link-btn small" onClick={() => setDialog({ response: t.participationQrs.find((x) => x.id === p.id) })}>Edit</button>{" · "}
                      <button className="link-btn small" onClick={() => withdraw(p.id)}>Withdraw</button>
                    </>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>

          <div className="cat-two">
            <section>
              <h2 className="section-h">Independence groups <span className="muted small">{r.independentCount} counted</span></h2>
              <ul className="ck-list">
                {r.groups.map((g) => (
                  <li key={g.id} className={`ck ${g.counts ? "ck-ok" : "ck-fail"}`}>
                    <span className="ck-mark" aria-hidden>{g.counts ? "✓" : "✕"}</span>
                    <div className="ck-body"><div>{g.label} <span className="muted small">· {g.members.length} system{g.members.length === 1 ? "" : "s"} · {g.counts ? "counts once" : "not counted"}</span></div>
                      <div className="muted small">{g.members.map((m) => r.participants.find((x) => x.id === m)?.system).join(", ")}{g.note ? ` · ${g.note}` : ""}</div></div>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h2 className="section-h">Organizations <span className="muted small">{r.organizations.length} distinct</span></h2>
              <ul className="cat-orgs">{r.organizations.map((o) => <li key={o.key}>{o.names[0]}{o.names.length > 1 ? <span className="muted small"> (also written {o.names.slice(1).join(", ")})</span> : null} <span className="muted small">· {o.participants.length} system{o.participants.length === 1 ? "" : "s"}</span></li>)}</ul>
              {r.flags.length > 0 && <>
                <h3 className="section-h">To check</h3>
                <ul className="small">{r.flags.map((f, i) => <li key={i}>{r.participants.find((p) => p.id === f.participant)?.system}: {f.message}</li>)}</ul>
              </>}
            </section>
          </div>
        </>
      )}
      {t.forms.participation && <p className="muted small">Sign-ups are responses to <Link to={`/forms/${t.forms.participation.id}`}>{formTitle(t.forms.participation)}</Link> (QuestionnaireResponse, subject Group/{t.group.id}).</p>}
      {dialog && <SignUpDialog t={t} response={dialog.response} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
    </div>
  );
}

// ---------- decisions ----------
const DECISION_TEMPLATE = (options: string, context: string) => [
  `**Options:**\n\n${options.trim() || "(to be listed)"}`, `**Context and evidence:**\n\n${context.trim() || "(none yet)"}`, "**Decision:** (open)", "**Rationale:** (open)",
].join("\n\n");

export function TrackDecisions({ space }: { space: Space }) {
  return <WithTrack space={space}>{(t) => <Decisions space={space} t={t} />}</WithTrack>;
}

function Decisions({ space, t }: { space: Space; t: TrackBundle }) {
  const issues = useStore((s) => s.data[space.key]?.issues);
  const loaded = useStore((s) => s.data[space.key]?.loaded);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState(""), [opts, setOpts] = useState(""), [ctx, setCtx] = useState("");
  const [busy, setBusy] = useState(false);
  const list = [...(issues?.values() ?? [])].filter((i) => i.type === "decision")
    .sort((a, b) => (a.column === "done" ? 1 : 0) - (b.column === "done" ? 1 : 0) || a.rank - b.rank);
  const open = list.filter((i) => i.column !== "done").length;
  const add = async () => {
    if (!q.trim()) return;
    setBusy(true);
    const i = await createIssue(space.key, { type: "decision", summary: q.trim(), description: DECISION_TEMPLATE(opts, ctx), labels: ["decision"] });
    setBusy(false);
    if (i) { toast(`Created ${i.key}`, "success", { label: "Open", run: () => setQuery("selectedIssue", i.key, false) }); setQ(""); setOpts(""); setCtx(""); setAdding(false); }
  };
  const jql = `project = ${space.key} AND type = Decision ORDER BY rank`;
  return (
    <div className="page cat-track">
      <TrackHead space={space} event={t.event} current="decisions" actions={<button className="btn btn-primary" onClick={async () => { if (await requireAccount()) setAdding(true); }}><Icon name="plus" /> New decision</button>}>
        <p className="muted">Open questions to settle, as issues of type Decision: the question is the summary; options, decision, rationale and evidence go in the description. Done means decided. {open} open of {list.length}. <Link to={`/issues?jql=${encodeURIComponent(jql)}`}>Search: <code>type = Decision</code></Link></p>
      </TrackHead>
      {adding && (
        <form className="cat-panel cat-newdecision" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <label className="field-label" htmlFor="dq">Question</label>
          <input id="dq" className="input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Which test servers will the event use?" />
          <label className="field-label" htmlFor="do">Options</label>
          <textarea id="do" className="input" rows={3} value={opts} onChange={(e) => setOpts(e.target.value)} placeholder="One per line" />
          <label className="field-label" htmlFor="dc">Context and evidence</label>
          <textarea id="dc" className="input" rows={3} value={ctx} onChange={(e) => setCtx(e.target.value)} />
          <div className="row gap-sm"><button className="btn btn-primary" disabled={busy || !q.trim()}>{busy ? "Creating…" : "Create decision"}</button><button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button></div>
        </form>
      )}
      {!loaded ? <Spinner /> : list.length === 0 ? <div className="empty-state small"><p>No decisions in this track yet.</p></div> : (
        <div className="table-scroll"><table className="issue-table cat-decision-table">
          <thead><tr><th>Key</th><th>Question</th><th>Status</th><th>Basis</th><th>Assignee</th></tr></thead>
          <tbody>
            {list.map((d: Issue) => (
              <tr key={d.id} tabIndex={0} onClick={() => setQuery("selectedIssue", d.key, false)} onKeyDown={(e) => e.key === "Enter" && setQuery("selectedIssue", d.key, false)}>
                <td className="nowrap"><TypeIcon type="decision" /> {d.key}</td>
                <td>{d.summary}</td>
                <td className="nowrap"><StatusLozenge column={d.column} resolution={d.resolution} /></td>
                <td className="small">{d.labels.filter((l) => l !== "decision").join(", ") || "—"}</td>
                <td className="small">{d.assignee ? <UserName id={d.assignee} /> : <span className="muted">Unassigned</span>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}
