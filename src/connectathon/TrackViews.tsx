// A track space's pages: Overview (the track page as one readable page, with sign-up) and
// Participants (who signed up).
// docs/connectathon-design.md, "Features and FHIR model".
import React, { useEffect, useState } from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { attempt, loadSpace, requireAccount, toast, useStore } from "../store";
import { Icon, Markdown, Modal, Spinner } from "../ui";
import { FormFill } from "../forms/Fill";
import { deleteResponse } from "../forms/api";
import type { QuestionnaireResponse } from "../forms/model";
import { useTrack, type TrackBundle } from "./data";
import { realRoles, realScenarios, splitFirstSentence, type Scenario } from "./model";
import { ExtLink, TrackHead, fmtDay, trackUrl } from "./ui";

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
        <p className="muted small">One response per system. Everyone in the space can see it, so leave credentials out.</p>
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

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "12:00 PM ET" out of a kickoff time as written ("Wednesday, 12/9, at 12:00 PM ET (part of …)"). */
function kickoffTime(time?: string) {
  if (!time) return "";
  const m = time.match(/\b\d{1,2}(?::\d{2})?\s*(?:[AaPp]\.?[Mm]\.?)(?:\s*(?:[A-Z]{2,4}T?|ET|CT|PT|UTC|GMT))?/);
  return m ? m[0] : time.length <= 24 ? time : "";
}
/** Link label: the page's own label when it is short, otherwise a generic one. */
const label = (l: { label?: string }, fallback: string) => (l.label && l.label.length <= 32 ? l.label : fallback);

/** Imported text as its first sentence, with an inline "More" that shows the whole text. */
function Brief({ text, space }: { text?: string; space: string }) {
  const [open, setOpen] = useState(false);
  const [first, rest] = splitFirstSentence(text);
  if (!first) return null;
  if (open || !rest) return <Markdown text={text!.trim()} space={space} />;
  return (
    <div className="cat-brief">
      <Markdown text={first} space={space} />{" "}
      <button className="link-btn" onClick={() => setOpen(true)} aria-expanded={false}>More</button>
    </div>
  );
}

function ScenarioItem({ s, space }: { s: Scenario; space: string }) {
  const [first, rest] = splitFirstSentence(s.description);
  const steps = s.steps.filter((st) => st.action || st.precondition || st.successCriteria || st.bonus || st.testScripts);
  const field = (name: string, v?: string) => v ? <div className="cat-field"><div className="cat-field-name">{name}</div><Markdown text={v} space={space} /></div> : null;
  return (
    <li>
      <div className="cat-item-name">{s.name || "Unnamed scenario"}</div>
      {first && <Markdown text={first} space={space} />}
      {(rest || steps.length > 0 || s.roles.length > 0) && (
        <details className="cat-disclosure">
          <summary>Details</summary>
          {rest && <Markdown text={rest} space={space} />}
          {s.roles.length > 0 && <p>Roles: {s.roles.join(", ")}</p>}
          {steps.length === 1 ? <div className="cat-step">{field("Action", steps[0].action)}{field("Precondition", steps[0].precondition)}{field("Success criteria", steps[0].successCriteria)}{field("Bonus", steps[0].bonus)}{field("Test scripts", steps[0].testScripts)}</div>
            : steps.length > 1 && <ol className="cat-steps">{steps.map((st, i) => <li key={i} className="cat-step">{field("Action", st.action)}{field("Precondition", st.precondition)}{field("Success criteria", st.successCriteria)}{field("Bonus", st.bonus)}{field("Test scripts", st.testScripts)}</li>)}</ol>}
        </details>
      )}
    </li>
  );
}

function Overview({ space, t, reload }: { space: Space; t: TrackBundle; reload: () => void }) {
  const me = useStore((s) => s.me);
  const issues = useStore((s) => s.data[space.key]?.issues);
  const [editing, setEditing] = useState(false);
  const [signup, setSignup] = useState(false);
  const tr = t.track, k = tr.kickoff;
  const openDecisions = [...(issues?.values() ?? [])].filter((i) => i.type === "decision" && i.column !== "done").length;
  const signedUp = t.participants.length;
  const edit = async () => { if (await requireAccount()) setEditing(true); };
  const signUp = async () => { if (await requireAccount()) setSignup(true); };
  const roles = realRoles(tr), scenarios = realScenarios(tr);
  const links: React.ReactNode[] = [
    ...tr.specifications.filter((x) => x.url).map((x, i) => <ExtLink key={`s${i}`} href={x.url}>{label(x, i ? `Spec ${i + 1}` : "Spec")}</ExtLink>),
    ...tr.zulip.filter((x) => x.url).map((x, i) => <ExtLink key={`z${i}`} href={x.url}>{i ? `Zulip ${i + 1}` : "Zulip"}</ExtLink>),
    ...(k.date ? [<span key="k">Kickoff {fmtDay(k.date)}{kickoffTime(k.time) ? `, ${kickoffTime(k.time)}` : ""}{k.link && <> (<ExtLink href={k.link}>Join</ExtLink>)</>}</span>] : []),
    ...(t.source?.url ? [<ExtLink key="c" href={t.source.url}>Confluence page</ExtLink>] : []),
  ];
  const leads = tr.leads.filter((l) => l.name || l.email);
  return (
    <div className="page cat-page-simple">
      <TrackHead space={space} event={t.event} current="overview" title={space.name}
        actions={t.forms.page && !editing ? <button className="link-btn cat-quiet-link" onClick={edit}>Edit track page</button> : undefined}>
        {tr.shortDescription && <p className="cat-lede">{tr.shortDescription}</p>}
        {leads.length > 0 && (
          <p className="cat-meta">Led by {leads.map((l, i) => (
            <React.Fragment key={i}>{i > 0 && (i === leads.length - 1 ? " and " : ", ")}{l.email ? <a href={`mailto:${l.email}`}>{l.name || l.email}</a> : l.name}</React.Fragment>
          ))}</p>
        )}
        {links.length > 0 && <p className="cat-meta cat-links-row">{links.map((x, i) => <React.Fragment key={i}>{i > 0 && <span className="cat-sep" aria-hidden> · </span>}{x}</React.Fragment>)}</p>}
      </TrackHead>

      {editing && t.forms.page ? (
        <section className="cat-edit" aria-label="Edit track page">
          <h2 className="cat-h2">Edit track page</h2>
          <p className="muted">The track page is shared: anyone with an account can amend it. Every edit is recorded with who made it.</p>
          <FormFill questionnaire={t.forms.page} response={t.page} author={me} subject={`Group/${t.group.id}`} hideHeader allowDraft={!t.page}
            onSaved={(qr) => { if (qr.status !== "in-progress") { toast("Track page saved", "success"); setEditing(false); reload(); } }} onCancel={() => setEditing(false)} />
        </section>
      ) : (
        <div className="cat-prose">
          <div className="cat-signup">
            <button className="btn btn-primary" onClick={signUp}>Sign up</button>
            <Link to={trackUrl(space.key, "participants")}>{signedUp ? `${plural(signedUp, "system")} signed up` : "No systems signed up yet"}</Link>
          </div>
          {openDecisions > 0 && <p><Link to={`/issues?jql=${encodeURIComponent(`project = ${space.key} AND type = Decision AND status != Done ORDER BY rank`)}`}>Open decisions ({openDecisions})</Link></p>}

          {!t.page && <p className="muted">This track has no track page yet.{t.forms.page && <> <button className="link-btn" onClick={edit}>Write the track page</button></>}</p>}
          {tr.longDescription && <Markdown text={tr.longDescription} space={space.key} className="cat-body" />}

          {roles.length > 0 && <>
            <h2 className="cat-h2">Roles</h2>
            <ul className="cat-items">{roles.map((r, i) => <li key={i}><div className="cat-item-name">{r.name}</div><Brief text={r.description} space={space.key} /></li>)}</ul>
          </>}

          {scenarios.length > 0 && <>
            <h2 className="cat-h2">Scenarios</h2>
            <ul className="cat-items">{scenarios.map((s, i) => <ScenarioItem key={i} s={s} space={space.key} />)}</ul>
          </>}

          {tr.prerequisites && <><h2 className="cat-h2">Prerequisites</h2><Markdown text={tr.prerequisites} space={space.key} /></>}
          {tr.callForParticipants && <><h2 className="cat-h2">Call for participants</h2><Markdown text={tr.callForParticipants} space={space.key} /></>}

          {t.source && (
            <p className="cat-footnote">
              {t.source.url ? <ExtLink href={t.source.url}>Imported from Confluence</ExtLink> : "Imported from Confluence"}{t.source.imported ? ` on ${fmtDay(t.source.imported)}` : ""}.
            </p>
          )}
        </div>
      )}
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
  const list = t.participants;
  const withdraw = async (id: string) => {
    if (!confirm("Withdraw this sign-up?")) return;
    const qr = t.participationQrs.find((x) => x.id === id);
    if (qr && (await attempt("Could not withdraw the sign-up", () => deleteResponse(qr).then(() => true)))) { toast("Sign-up withdrawn", "success"); reload(); }
  };
  const signUp = async () => { if (await requireAccount()) setDialog({}); };
  return (
    <div className="page cat-page-simple">
      <TrackHead space={space} event={t.event} current="participants" title={space.name} />
      <div className="cat-prose">
        <div className="cat-signup">
          <button className="btn btn-primary" onClick={signUp}>Sign up</button>
          <span>{list.length ? `${plural(list.length, "system")} signed up` : "No systems signed up yet"}</span>
        </div>
        {list.length > 0 && (
          <ul className="cat-items cat-participants">
            {list.map((p) => (
              <li key={p.id}>
                <div className="cat-item-name">
                  <Link to={`/responses/${p.id}`}>{p.system}</Link>{p.version ? <span className="muted"> {p.version}</span> : null}
                  {p.example && <span className="lozenge lozenge-new cat-example" title="Example data, not a real sign-up">Example</span>}
                </div>
                <div className="cat-item-line">{[p.org, p.roles.map((r) => r.label).join(", ")].filter(Boolean).join(" · ")}</div>
                {p.author === me && (
                  <div className="cat-item-line">
                    <button className="link-btn" onClick={() => setDialog({ response: t.participationQrs.find((x) => x.id === p.id) })}>Edit</button>
                    <span aria-hidden> · </span>
                    <button className="link-btn" onClick={() => withdraw(p.id)}>Withdraw</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {dialog && <SignUpDialog t={t} response={dialog.response} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
    </div>
  );
}
