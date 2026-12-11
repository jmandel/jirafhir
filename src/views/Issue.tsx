import React, { useEffect, useRef, useState } from "react";
import { fhir, searchAll } from "../fhir";
import { COLUMNS, ISSUE_TYPES, LINK_INVERSE, PRIORITIES, PROFILE_ISSUE, RESOLUTIONS, resolutionName, taskToIssue, type ColumnId, type Comment, type Issue, type IssueLink, type Resolution } from "../model";
import { Link, navigate, setQuery } from "../router";
import {
  addComment, attempt, canWrite, requireAccount, createIssue, deleteComment, deleteIssue, editComment, fetchIssueByKey, findIssueByKey, getState,
  loadComments, loadHistory, loadProject, saveIssue, toast, useStore,
} from "../store";
import {
  Avatar, Icon, InlineText, Label, Markdown, Modal, Picker, PriorityIcon, Spinner, StatusLozenge, TypeIcon, UserName,
  fmtDate, timeAgo, useUserOptions,
} from "../ui";
import { epicColor } from "./common";
import { JsonView, OutcomeView } from "./JsonView";
import { MarkdownEditor } from "./MarkdownEditor";
import { IssueQuickBar, useIsPhone } from "./IssueQuickBar";

function useIssue(issueKey: string) {
  const issue = useStore(() => findIssueByKey(issueKey));
  const [missing, setMissing] = useState(false);
  const seen = useRef(false);
  useEffect(() => {
    setMissing(false);
    seen.current = false;
    if (!findIssueByKey(issueKey)) fetchIssueByKey(issueKey).then((i) => { if (!i) setMissing(true); else loadProject(i.project); }).catch(() => setMissing(true));
  }, [issueKey]);
  // Deleted while open (here or by someone else, via live updates).
  useEffect(() => { if (issue) seen.current = true; else if (seen.current) setMissing(true); }, [issue]);
  return { issue, missing };
}

export function IssueModal({ issueKey }: { issueKey: string }) {
  const { issue, missing } = useIssue(issueKey);
  const close = () => setQuery("selectedIssue", undefined, false);
  return (
    <Modal onClose={close} label={issueKey} width={1100} className="issue-modal">
      {issue ? <IssueDetail issue={issue} onClose={close} /> : missing ? <div className="pad">Issue {issueKey} not found. <button className="link-btn" onClick={close}>Close</button></div> : <div className="center-fill pad"><Spinner /></div>}
    </Modal>
  );
}

export function IssuePage({ issueKey }: { issueKey: string }) {
  const { issue, missing } = useIssue(issueKey);
  if (missing) return <div className="empty-state"><h2>{issueKey} does not exist</h2><p className="muted">It may have been deleted.</p><Link to="/">Go home</Link></div>;
  if (!issue) return <div className="center-fill"><Spinner /></div>;
  return <div className="page issue-page"><IssueDetail issue={issue} /></div>;
}

function IssueDetail({ issue: i, onClose }: { issue: Issue; onClose?: () => void }) {
  const project = useStore((s) => s.projects.find((p) => p.key === i.project));
  const data = useStore((s) => s.data[i.project]);
  const me = useStore((s) => s.me);
  const writable = useStore(canWrite);
  const userOptions = useUserOptions();
  const [tab, setTab] = useState<"all" | "comments" | "history">("comments");
  const [fhirMode, setFhirModeState] = useState(() => localStorage.getItem("jirafhir.issueFhir") === "1");
  const setFhirMode = (v: boolean) => { localStorage.setItem("jirafhir.issueFhir", v ? "1" : "0"); setFhirModeState(v); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "f" || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, select, .popover")) return;
      setFhirModeState((v) => { localStorage.setItem("jirafhir.issueFhir", v ? "0" : "1"); return !v; });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const phone = useIsPhone();
  const [detailsOpen, setDetailsOpen] = useState(false); // phones collapse Details; wider screens always show it
  const all = data ? [...data.issues.values()] : [];
  // Sub-tasks hang off a standard issue; other issues off an epic.
  const parentOptions = all.filter((x) => x.id !== i.id && x.parent !== i.id && (i.type === "subtask" ? x.type !== "epic" && x.type !== "subtask" : x.type === "epic")).sort((a, b) => b.rank - a.rank);
  const parent = i.parent ? data?.issues.get(i.parent) : undefined;
  const grandparent = parent?.parent ? data?.issues.get(parent.parent) : undefined;
  const children = all.filter((x) => x.parent === i.id).sort((a, b) => a.rank - b.rank);
  const allLabels = [...new Set(all.flatMap((x) => x.labels))].sort();
  const sprints = (data?.sprints ?? []).filter((s) => s.state !== "closed" || s.id === i.sprint);
  const cancelled = i.column === "done" && i.resolution !== undefined && i.resolution !== "done";
  const save = (patch: Partial<Issue>) => writable ? saveIssue(i, patch) : requireAccount().then((ok) => (ok ? saveIssue(i, patch) : undefined));
  const copyLink = () => { navigator.clipboard.writeText(`${location.origin}/browse/${i.key}`); toast("Link copied", "success"); };

  return (
    <div className="issue-detail">
      <div className="issue-top">
        <div className="crumbs">
          {project && <Link to={`/p/${project.key}/board`} onClick={onClose}>{project.name}</Link>}
          {[grandparent, parent].map((p) => p && <React.Fragment key={p.id}> / <span className="crumb-issue" onClick={() => setQuery("selectedIssue", p.key, false)}><TypeIcon type={p.type} size={14} /> {p.key}</span></React.Fragment>)}
          {" / "}<span className="crumb-issue"><TypeIcon type={i.type} size={14} /> <Link to={`/browse/${i.key}`} onClick={onClose}>{i.key}</Link></span>
        </div>
        <div className="grow" />
        <div className="seg" role="group" aria-label="View as">
          <button className={!fhirMode ? "on" : ""} onClick={() => setFhirMode(false)} aria-pressed={!fhirMode}>Issue</button>
          <button className={fhirMode ? "on" : ""} onClick={() => setFhirMode(true)} aria-pressed={fhirMode} title="Show how this issue is stored in FHIR (f)"><Icon name="fhir" size={14} /> FHIR</button>
        </div>
        <Link to={`/fhir-console?q=${encodeURIComponent(`Task/${i.id}`)}`} className="icon-btn" title="Open in FHIR console" onClick={onClose}><Icon name="external" /></Link>
        <button className="icon-btn" title="Copy link" onClick={copyLink}><Icon name="link" /></button>
        {writable && <button className="icon-btn" title="Delete issue" onClick={() => setConfirmDelete(true)}><Icon name="trash" /></button>}
        {onClose && <button className="icon-btn" title="Close (Esc)" onClick={onClose}><Icon name="close" /></button>}
      </div>
      <div className="issue-cols">
        <div className="issue-main">
          {fhirMode ? <FhirView issue={i} onClose={onClose} /> : <>
          {writable ? <InlineText className="issue-title" value={i.summary} onSave={(v) => save({ summary: v })} multiline /> : <h1 className="issue-title">{i.summary}</h1>}
          {writable && (
            <div className="row gap-sm issue-actions">
              {i.type !== "subtask" && <AddChild issue={i} />}
              <LinkIssue issue={i} />
            </div>
          )}
          {phone && <IssueQuickBar issue={i} save={save} writable={writable} />}
          <h3 className="section-h">Description</h3>
          <Description issue={i} writable={writable} onSave={(v) => save({ description: v })} />

          {(children.length > 0 || i.type === "epic") && (
            <>
              <h3 className="section-h">{i.type === "epic" ? "Child issues" : "Sub-tasks"} <span className="muted small">{children.filter((c) => c.column === "done").length} of {children.length} done</span></h3>
              {children.length > 0 && <div className="progress big"><div style={{ width: `${(children.filter((c) => c.column === "done").length / children.length) * 100}%` }} /></div>}
              <div className="child-list">
                {children.map((c) => (
                  <div key={c.id} className="child-row" onClick={() => setQuery("selectedIssue", c.key, false)}>
                    <TypeIcon type={c.type} /> <span className={`mono small ${c.column === "done" ? "struck" : ""}`}>{c.key}</span>
                    <span className="ellipsis grow">{c.summary}</span>
                    <PriorityIcon p={c.priority} /><Avatar id={c.assignee} size={20} /><StatusLozenge column={c.column} resolution={c.resolution} />
                  </div>
                ))}
              </div>
            </>
          )}

          <LinkedIssues issue={i} writable={writable} />

          <div className="tabs" role="tablist">
            {(["all", "comments", "history"] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={`tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
                {t === "all" ? "All" : t === "comments" ? "Comments" : "History"}
              </button>
            ))}
          </div>
          {tab !== "history" && <Comments issue={i} writable={writable} withHistory={tab === "all"} />}
          {tab === "history" && <History issue={i} />}
          </>}
        </div>

        <aside className="issue-side">
          <div className="row gap-sm side-status">
            <Picker options={statusOptions} value={statusValue(i)} onPick={(v: string) => { const [column, resolution] = v.split(":") as [ColumnId, Resolution?]; save({ column, ...(column === "done" ? { resolution: resolution ?? "done" } : {}) }); }} search={false} className={`status-btn cat-${COLUMNS.find((c) => c.id === i.column)!.category} ${cancelled ? "cat-cancelled" : ""}`} title="Change status">
              {cancelled ? resolutionName(i.resolution) : COLUMNS.find((c) => c.id === i.column)!.name} <Icon name="chevron" size={12} />
            </Picker>
            {i.column !== "done" && writable && <button className="btn btn-sm" onClick={() => save({ column: "done" })}>✓ Done</button>}
          </div>
          <div className={`details ${phone && !detailsOpen ? "collapsed" : ""}`}>
            {phone
              ? <button className="details-head details-toggle" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}><span className={`chev ${detailsOpen ? "open" : ""}`}><Icon name="right" size={14} /></span> Details</button>
              : <div className="details-head">Details</div>}
            {i.column === "done" && (
              <Field label="Resolution">
                <Picker options={RESOLUTIONS.map((r) => ({ value: r.id, label: r.name, hint: `Task.status ${r.taskStatus}` }))} value={i.resolution ?? "done"} onPick={(v: Resolution) => save({ resolution: v })} search={false} className="field-btn" width={260}>
                  {resolutionName(i.resolution ?? "done")}
                </Picker>
              </Field>
            )}
            <Field label="Assignee">
              <Picker options={userOptions} value={i.assignee} onPick={(v) => save({ assignee: v })} className="field-btn" width={300}>
                <Avatar id={i.assignee} size={24} /> <UserName id={i.assignee} />
              </Picker>
              {writable && i.assignee !== me && <button className="link-btn small" onClick={() => save({ assignee: me })}>Assign to me</button>}
            </Field>
            <Field label="Reporter"><span className="field-static"><Avatar id={i.reporter} size={24} /> <UserName id={i.reporter} /></span></Field>
            <Field label="Labels">
              <div className="row wrap gap-sm">
                {i.labels.map((l) => <Label key={l} name={l} onRemove={writable ? () => save({ labels: i.labels.filter((x) => x !== l) }) : undefined} />)}
                <Picker options={allLabels.map((l) => ({ value: l, label: l }))} value={i.labels} multi onPick={(l) => save({ labels: i.labels.includes(l) ? i.labels.filter((x) => x !== l) : [...i.labels, l] })} onCreate={(t) => save({ labels: [...i.labels, t.toLowerCase().replace(/\s+/g, "-")] })} className="field-btn subtle">{i.labels.length ? "+" : "Add labels"}</Picker>
              </div>
            </Field>
            {i.type !== "epic" && (
              <Field label="Parent">
                <Picker options={[{ value: undefined, label: "None" }, ...parentOptions.map((e) => ({ value: e.id as string | undefined, label: e.summary, hint: e.key, icon: <TypeIcon type={e.type} /> }))]} value={i.parent} onPick={(v) => save({ parent: v })} className="field-btn" width={340}>
                  {!parent ? <span className="muted">None</span>
                    : parent.type === "epic" ? <span className="epic-chip" style={epicColor(parent.id)}>{parent.summary}</span>
                    : <span className="parent-ref"><TypeIcon type={parent.type} /> <span className="mono small">{parent.key}</span> <span className="ellipsis">{parent.summary}</span></span>}
                </Picker>
              </Field>
            )}
            {i.type !== "epic" && <>
            <Field label="Sprint">
              <Picker options={[{ value: undefined, label: "None (backlog)" }, ...sprints.map((s) => ({ value: s.id as string | undefined, label: s.name, hint: s.state }))]} value={i.sprint} onPick={(v) => save({ sprint: v, ...(v && i.column === "backlog" ? { column: "todo" as ColumnId } : {}) })} className="field-btn">
                {sprints.find((s) => s.id === i.sprint)?.name ?? <span className="muted">None</span>}
              </Picker>
            </Field>
            <Field label="Story points">
              <Picker options={[0, 1, 2, 3, 5, 8, 13, 21].map((n) => ({ value: n as number | undefined, label: String(n) })).concat({ value: undefined, label: "None" })} value={i.points} onPick={(v) => save({ points: v })} search={false} className="field-btn" width={160}>
                {i.points != null ? <span className="points">{i.points}</span> : <span className="muted">None</span>}
              </Picker>
            </Field>
            </>}
            <Field label="Priority">
              <Picker options={PRIORITIES.map((p) => ({ value: p.id, label: p.name, icon: <PriorityIcon p={p.id} /> }))} value={i.priority} onPick={(v) => save({ priority: v })} search={false} className="field-btn">
                <PriorityIcon p={i.priority} /> {PRIORITIES.find((p) => p.id === i.priority)?.name}
              </Picker>
            </Field>
            <Field label="Type">
              <Picker options={ISSUE_TYPES.map((t) => ({ value: t.id, label: t.name, icon: <TypeIcon type={t.id} /> }))} value={i.type} onPick={(v) => save({ type: v })} search={false} className="field-btn">
                <TypeIcon type={i.type} /> {ISSUE_TYPES.find((t) => t.id === i.type)?.name}
              </Picker>
            </Field>
            <Field label="Due date">
              {writable ? <DueDate value={i.due} onSave={(due) => save({ due })} /> : <span>{fmtDate(i.due) || "None"}</span>}
            </Field>
          </div>
          <div className="dates muted small">
            <div>Created {fmtDate(i.created)} <span title={i.created}>({timeAgo(i.created)})</span></div>
            <div>Updated {timeAgo(i.updated)}{i.modifiedBy && <> by <UserName id={i.modifiedBy} /></>}</div>
            {i.resolved && i.column === "done" && <div>Resolved {fmtDate(i.resolved)}</div>}
            <div className="mono">Task/{i.id} · version {i.versionId}</div>
            {i.source && <a href={i.source} target="_blank" rel="noreferrer" className="source-link"><Icon name="external" size={12} /> {new URL(i.source).hostname === "github.com" ? "View on GitHub" : "Source"}</a>}
          </div>
        </aside>
      </div>
      {confirmDelete && (
        <Modal onClose={() => setConfirmDelete(false)} label="Delete issue" width={420}>
          <div className="modal-head"><h2>Delete {i.key}?</h2></div>
          <div className="modal-body">This sends one transaction deleting <code>Task/{i.id}</code> and its comments, and removing links other issues have to it. The FHIR server keeps prior versions in history.</div>
          <div className="modal-foot"><div className="grow" />
            <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button className="btn btn-danger" onClick={async () => { if (!(await deleteIssue(i))) return setConfirmDelete(false); toast(`Deleted ${i.key}`); onClose ? onClose() : navigate(`/p/${i.project}/backlog`); }}>Delete</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// Status menu: the columns, then Done with each other resolution (Task.status = cancelled).
const statusOptions = [
  ...COLUMNS.map((c) => ({ value: c.id as string, label: c.name, icon: <StatusLozenge column={c.id} /> })),
  ...RESOLUTIONS.filter((r) => r.id !== "done").map((r) => ({ value: `done:${r.id}`, label: r.name, hint: "Done", icon: <StatusLozenge column="done" resolution={r.id} /> })),
];
const statusValue = (i: Issue) => (i.column === "done" && i.resolution && i.resolution !== "done" ? `done:${i.resolution}` : i.column);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="field"><div className="field-label">{label}</div><div className="field-value">{children}</div></div>;
}

/**
 * A date input fires change events while the year is still being typed (0002, 0020, 0202…),
 * so save only on blur or Enter, and only a complete, plausible date.
 */
function DueDate({ value, onSave }: { value?: string; onSave: (v: string | undefined) => void }) {
  const [v, setV] = useState(value?.slice(0, 10) ?? "");
  useEffect(() => setV(value?.slice(0, 10) ?? ""), [value]);
  const commit = () => {
    if (v === (value?.slice(0, 10) ?? "")) return;
    if (!v) return onSave(undefined);
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && Number(v.slice(0, 4)) >= 1900) return onSave(v);
    setV(value?.slice(0, 10) ?? "");
  };
  return <input type="date" className="input date-input" aria-label="Due date" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { e.stopPropagation(); setV(value?.slice(0, 10) ?? ""); } }} />;
}

function Description({ issue, writable, onSave }: { issue: Issue; writable: boolean; onSave: (v: string) => Promise<unknown> }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(issue.description);
  useEffect(() => { if (!editing) setV(issue.description); }, [issue.description, editing]);
  if (!editing) {
    return (
      <div className={`description ${writable ? "editable" : ""}`} onClick={(e) => { if (writable && !(e.target as HTMLElement).closest("a")) setEditing(true); }}>
        {issue.description ? <Markdown text={issue.description} project={issue.project} /> : <span className="muted">{writable ? "Add a description…" : "No description"}</span>}
      </div>
    );
  }
  // Keep the editor open if the save fails, so the text isn't lost.
  const submit = async () => { if (v === issue.description || (await onSave(v))) setEditing(false); };
  return (
    <div className="desc-editor">
      <MarkdownEditor autoFocus value={v} onChange={setV} project={issue.project} minRows={6}
        onSubmit={submit} onCancel={() => setEditing(false)} />
      <div className="row gap-sm">
        <button className="btn btn-primary btn-sm" onClick={submit}>Save</button>
        <button className="btn btn-sm" onClick={() => setEditing(false)}>Cancel</button>
        <span className="muted small">⌘↵ to save · Esc to cancel</span>
      </div>
    </div>
  );
}

function Comments({ issue, writable, withHistory = false }: { issue: Issue; writable: boolean; withHistory?: boolean }) {
  const [list, setList] = useState<Comment[] | null>(null);
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const me = useStore((s) => s.me);
  const [busy, setBusy] = useState(false);
  const live = useStore((s) => s.live);
  useEffect(() => { setList(null); loadComments(issue.id).then(setList).catch(() => setList([])); }, [issue.id]);
  // Live: re-read the thread every few seconds (cheap, and it catches edits and deletes too).
  useEffect(() => {
    if (!live) return;
    const sig = (cs: Comment[]) => cs.map((c) => `${c.id}@${c.raw?.meta?.versionId}`).join();
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      loadComments(issue.id, true).then((fresh) => setList((cur) => (cur && sig(cur) === sig(fresh) ? cur : fresh))).catch(() => {});
    }, 7000);
    return () => clearInterval(t);
  }, [issue.id, live]);
  const post = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    const c = await attempt("Could not post the comment", () => addComment(issue.id, draft.trim()));
    setBusy(false);
    if (!c) return; // keep the draft
    setList((cur) => [...(cur ?? []), c]);
    setDraft("");
    setFocused(false);
  };
  const saveEdit = async (c: Comment, text: string) => {
    const n = await attempt("Could not save the comment", () => editComment(c, text));
    if (!n) return;
    setList((cur) => (cur ?? []).map((x) => (x.id === c.id ? n : x)));
    setEdit(null);
  };
  const remove = async (c: Comment) => {
    if (!(await attempt("Could not delete the comment", () => deleteComment(c).then(() => true)))) return;
    setList((cur) => (cur ?? []).filter((x) => x.id !== c.id));
  };
  // The "All" tab interleaves Task versions with the comments, newest first.
  const hist = useHistory(issue, withHistory);
  const time = (iso?: string) => (iso ? Date.parse(iso) : 0);
  const rows: { at: number; c?: Comment; h?: HistItem }[] = [
    ...(list ?? []).map((c) => ({ at: time(c.created), c })),
    ...(withHistory && hist ? hist.items.map((h) => ({ at: time(h.at), h })) : []),
  ].sort((a, b) => b.at - a.at);
  return (
    <div className="comments">
      {!writable && <button className="btn" onClick={() => requireAccount()}><Icon name="comment" /> Choose an account to comment</button>}
      {writable && (
        <div className="comment-new">
          <Avatar id={me} size={32} />
          <div className="grow">
            {focused
              ? <MarkdownEditor autoFocus value={draft} onChange={setDraft} project={issue.project} minRows={3} placeholder="Add a comment… (# to reference an issue, @ to mention)" onSubmit={post} onCancel={() => { setFocused(false); setDraft(""); }} />
              : <textarea className="input" rows={1} placeholder="Add a comment…" value={draft} onFocus={() => setFocused(true)} readOnly />}
            {focused && <div className="row gap-sm"><button className="btn btn-primary btn-sm" onClick={post} disabled={!draft.trim() || busy}>{busy ? "Saving…" : "Save"}</button><button className="btn btn-sm" onClick={() => { setFocused(false); setDraft(""); }}>Cancel</button><span className="muted small">⌘↵ to save · saved as a FHIR Communication</span></div>}
          </div>
        </div>
      )}
      {!list || (withHistory && !hist) ? <Spinner /> : !rows.length ? <div className="muted pad-v">No comments yet.</div> : rows.map(({ c, h }) => h ? <HistEntry key={`v${h.v.versionId}`} item={h} /> : c && (
        <div key={c.id} className="comment">
          <Avatar id={c.author} size={32} />
          <div className="grow comment-body">
            <div className="comment-head"><b><UserName id={c.author} /></b> <span className="muted small" title={c.created}>{timeAgo(c.created)}</span>
              {Number(c.raw?.meta?.versionId) > 1 && <> <Link className="muted small comment-edited" to={`/fhir-console?q=${encodeURIComponent(`Communication/${c.id}/_history`)}`} title={`Edited ${timeAgo(c.raw.meta.lastUpdated)}; see every version`}>(edited)</Link></>}
            </div>
            {edit?.id === c.id ? (
              <div>
                <MarkdownEditor autoFocus value={edit.text} onChange={(text) => setEdit({ ...edit, text })} project={issue.project} minRows={3} onCancel={() => setEdit(null)} />
                <div className="row gap-sm">
                  <button className="btn btn-primary btn-sm" onClick={() => saveEdit(c, edit.text)}>Save</button>
                  <button className="btn btn-sm" onClick={() => setEdit(null)}>Cancel</button>
                </div>
              </div>
            ) : <Markdown text={c.body} project={issue.project} />}
            {writable && c.author === me && edit?.id !== c.id && (
              <div className="comment-actions">
                <button className="link-btn small" onClick={() => setEdit({ id: c.id, text: c.body })}>Edit</button> ·{" "}
                <button className="link-btn small" onClick={() => remove(c)}>Delete</button>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

// Changes between consecutive Task versions, in Jira's "X changed the Status" style.
// Scalars show from → to; lists (labels, links) show what was added and removed;
// the description gets a line-count summary and an expandable diff.
interface Change { field: string; from?: string; to?: string; added?: string[]; removed?: string[]; text?: [string, string] }
interface Names { user: (id?: string) => string | undefined; sprint: (id?: string) => string | undefined; issue: (id?: string) => string | undefined }
const statusName = (i: Issue) => (i.column === "done" && i.resolution && i.resolution !== "done" ? resolutionName(i.resolution) : COLUMNS.find((c) => c.id === i.column)?.name);

function diff(a: Issue, b: Issue, n: Names): Change[] {
  const out: Change[] = [];
  const none = (x: any) => (x == null || x === "" ? "None" : String(x));
  const add = (field: string, x: any, y: any) => { if (none(x) !== none(y)) out.push({ field, from: none(x), to: none(y) }); };
  const list = (field: string, xs: string[], ys: string[]) => {
    const added = ys.filter((y) => !xs.includes(y)), removed = xs.filter((x) => !ys.includes(x));
    if (added.length || removed.length) out.push({ field, added, removed });
  };
  add(a.column === "done" && b.column === "done" ? "Resolution" : "Status", statusName(a), statusName(b));
  add("Summary", a.summary, b.summary);
  add("Assignee", n.user(a.assignee), n.user(b.assignee));
  add("Priority", PRIORITIES.find((p) => p.id === a.priority)?.name, PRIORITIES.find((p) => p.id === b.priority)?.name);
  add("Type", ISSUE_TYPES.find((t) => t.id === a.type)?.name, ISSUE_TYPES.find((t) => t.id === b.type)?.name);
  add("Sprint", n.sprint(a.sprint), n.sprint(b.sprint));
  add("Story points", a.points, b.points);
  list("Labels", a.labels, b.labels);
  add("Parent", n.issue(a.parent), n.issue(b.parent));
  add("Due date", fmtDate(a.due), fmtDate(b.due));
  const link = (l: IssueLink) => `${l.type} ${n.issue(l.target)}`;
  list("Links", a.links.map(link), b.links.map(link));
  if (a.description !== b.description) out.push({ field: "Description", text: [a.description, b.description] });
  if (a.rank !== b.rank && !out.length) out.push({ field: "Rank" });
  return out;
}

/** Task version → the Provenance the proxy wrote for it (versions from before Provenance have none). */
function useProvenance(issue: Issue) {
  const [prov, setProv] = useState(new Map<string, string>());
  useEffect(() => {
    searchAll(`Provenance?target=Task/${issue.id}&_count=500`, true)
      .then((ps) => setProv(new Map(ps.map((p) => [p.target?.[0]?.reference?.split("/_history/")[1], p.id]))))
      .catch(() => {});
  }, [issue.id, issue.versionId]);
  return prov;
}
const ProvLink = ({ id }: { id?: string }) => (id ? <> · <Link to={`/fhir-console?q=Provenance/${id}`} title="The Provenance resource recorded for this version">Provenance</Link></> : null);

type DiffLine = { op: " " | "+" | "-" | "…"; text: string };
/** Line diff (LCS over the lines between the common prefix and suffix), with one line of context each side. */
function lineDiff(a: string, b: string): DiffLine[] {
  const x = a ? a.split("\n") : [], y = b ? b.split("\n") : [];
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let s = 0;
  while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
  const xm = x.slice(p, x.length - s), ym = y.slice(p, y.length - s);
  const L = Array.from({ length: xm.length + 1 }, () => new Array<number>(ym.length + 1).fill(0));
  for (let i = xm.length - 1; i >= 0; i--) for (let j = ym.length - 1; j >= 0; j--) L[i][j] = xm[i] === ym[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  if (p > 1) out.push({ op: "…", text: "" });
  if (p > 0) out.push({ op: " ", text: x[p - 1] });
  let i = 0, j = 0;
  while (i < xm.length || j < ym.length) {
    if (i < xm.length && j < ym.length && xm[i] === ym[j]) { out.push({ op: " ", text: xm[i] }); i++; j++; }
    else if (j >= ym.length || (i < xm.length && L[i + 1][j] >= L[i][j + 1])) out.push({ op: "-", text: xm[i++] });
    else out.push({ op: "+", text: ym[j++] });
  }
  if (s > 0) out.push({ op: " ", text: x[x.length - s] });
  if (s > 1) out.push({ op: "…", text: "" });
  return out;
}

function DescriptionChange({ before, after }: { before: string; after: string }) {
  const [open, setOpen] = useState(false);
  const lines = lineDiff(before, after);
  const plus = lines.filter((l) => l.op === "+").length, minus = lines.filter((l) => l.op === "-").length;
  const pl = (k: number) => `${k} line${k === 1 ? "" : "s"}`;
  const summary = !before ? `added (${pl(plus)})` : !after ? `removed (${pl(minus)})` : [plus && `+${pl(plus)}`, minus && `−${pl(minus)}`].filter(Boolean).join(", ");
  const cls = { "+": "add", "-": "del", " ": "ctx", "…": "gap" };
  return (
    <div className="hist-change">
      <span className="muted">Description:</span> {summary}{" "}
      <button className="link-btn small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide diff" : "Show diff"}</button>
      {open && (
        <pre className="desc-diff">
          {lines.map((l, k) => <div key={k} className={`dl dl-${cls[l.op]}`}><span className="dl-op" aria-hidden>{l.op === "…" ? "" : l.op}</span>{l.op === "…" ? "⋯" : l.text || " "}</div>)}
        </pre>
      )}
    </div>
  );
}

interface HistItem { v: Issue; at: string; changes?: Change[] } // no changes: the creating version

/** Task versions from `_history`, diffed pairwise: newest first, the creation last. */
function useHistory(issue: Issue, enabled = true) {
  const [versions, setVersions] = useState<Issue[] | null>(null);
  const users = useStore((s) => s.users);
  const data = useStore((s) => s.data[issue.project]);
  useEffect(() => { if (enabled) loadHistory(issue.id).then(setVersions).catch(() => setVersions([])); }, [issue.id, issue.versionId, enabled]);
  if (!versions) return null;
  const names: Names = {
    user: (id) => (id ? users.get(id)?.name ?? id : undefined),
    sprint: (id) => (id ? data?.sprints.find((s) => s.id === id)?.name ?? id : undefined),
    issue: (id) => (id ? data?.issues.get(id)?.key ?? id : undefined),
  };
  const items: HistItem[] = versions.slice(1).map((v, k) => ({ v, at: v.raw?.meta?.lastUpdated, changes: diff(versions[k], v, names) })).reverse();
  if (versions[0]) items.push({ v: versions[0], at: versions[0].created });
  return { versions, items };
}

function HistEntry({ item: { v, changes }, prov }: { item: HistItem; prov?: string }) {
  const who = changes ? v.modifiedBy : v.reporter;
  // Versions written by the import scripts carry no editor.
  const name = who ? <UserName id={who} /> : "System (import)";
  return (
    <div className="hist-entry">
      <Avatar id={who} size={28} />
      <div className="grow">
        {!changes ? (
          <div><b>{name}</b> created the issue <span className="muted small">{timeAgo(v.created)} · v{v.versionId}<ProvLink id={prov} /></span></div>
        ) : <>
          <div><b>{name}</b> {changes.length ? <>changed {changes.map((c) => c.field).join(", ")}</> : "saved without visible changes"} <span className="muted small">{timeAgo(v.raw?.meta?.lastUpdated)} · v{v.versionId}<ProvLink id={prov} /></span></div>
          {changes.map((c) =>
            c.text ? <DescriptionChange key={c.field} before={c.text[0]} after={c.text[1]} />
            : c.added ? (
              <div key={c.field} className="hist-change"><span className="muted">{c.field}:</span>{" "}
                {c.added.map((x) => <span key={"+" + x} className="hist-add">+ {x}</span>)}
                {c.removed!.map((x) => <span key={"-" + x} className="hist-remove">− {x}</span>)}
              </div>
            )
            : c.from != null && <div key={c.field} className="hist-change"><span className="muted">{c.field}:</span> <span className="hist-from">{c.from}</span> → <span className="hist-to">{c.to}</span></div>)}
        </>}
      </div>
    </div>
  );
}

function History({ issue }: { issue: Issue }) {
  const h = useHistory(issue);
  const prov = useProvenance(issue);
  if (!h) return <Spinner />;
  return (
    <div className="history">
      <p className="muted small">Read from <code>GET Task/{issue.id}/_history</code>: {h.versions.length} version{h.versions.length === 1 ? "" : "s"}, diffed client-side.</p>
      {h.items.map((it) => <HistEntry key={it.v.versionId} item={it} prov={prov.get(it.v.versionId!)} />)}
    </div>
  );
}

// How each Jira field is stored on the Task, with the value it has right now.
function fhirRows(i: Issue, t: any): [string, string, string][] {
  const ext = (url: string) => (t.extension || []).filter((e: any) => e.url.endsWith(url));
  const show = (v: any) => (v == null || v === "" || (Array.isArray(v) && !v.length) ? "—" : typeof v === "string" ? v : JSON.stringify(v));
  return [
    ["Key", "Task.identifier (issue-key)", show(t.identifier?.find((x: any) => x.system?.endsWith("issue-key"))?.value)],
    ["Project", "Task.groupIdentifier", show(t.groupIdentifier?.value)],
    ["Summary", "Task.description", show(t.description)],
    ["Description", "Task.note[0].text", t.note?.[0]?.text ? `${t.note[0].text.length} characters of Markdown` : "—"],
    ["Status", "Task.businessStatus + Task.status", `${show(t.businessStatus?.coding?.[0]?.code)} / ${show(t.status)}`],
    ["Resolution", "Task.statusReason (status completed or cancelled)", show(t.statusReason?.coding?.[0]?.code)],
    ["Type", "Task.code", show(t.code?.coding?.[0]?.code)],
    ["Priority", "Task.priority", show(t.priority)],
    ["Assignee", "Task.owner", show(t.owner?.reference)],
    ["Reporter", "Task.requester", show(t.requester?.reference)],
    ["Parent / epic", "Task.partOf", show(t.partOf?.map((x: any) => x.reference))],
    ["Sprint", "extension: sprint", show(ext("/sprint")[0]?.valueReference?.reference)],
    ["Labels", "extension: label (×n)", show(ext("/label").map((e: any) => e.valueCoding?.code))],
    ["Story points", "extension: story-points", show(ext("/story-points")[0]?.valueDecimal)],
    ["Links", "extension: issue-link (×n) · inward: Task?link-target", `${ext("/issue-link").length} stored here; links from other issues: Task?link-target=Task/${t.id}`],
    ["Rank", "extension: rank", show(ext("/rank")[0]?.valueDecimal)],
    ["Created", "Task.authoredOn", show(t.authoredOn)],
    ["Updated", "Task.lastModified · meta.lastUpdated", `${show(t.lastModified)} · ${show(t.meta?.lastUpdated)}`],
    ["Last edited by", "extension: modified-by", show(ext("/modified-by")[0]?.valueReference?.reference)],
    ["Resolved", "Task.executionPeriod.end", show(t.executionPeriod?.end)],
    ["Due", "Task.restriction.period.end", show(t.restriction?.period?.end)],
    ["Source", "Task.identifier (source-url)", show(i.source)],
  ];
}

/** "extension: sprint" links to the extension's StructureDefinition, which this server publishes. */
function extLink(path: string, onClose?: () => void) {
  const m = /^extension: ([\w-]+)(.*)$/.exec(path);
  if (!m) return path;
  return <>extension: <Link to={`/fhir-console?q=StructureDefinition/${m[1]}`} onClick={onClose} title={`StructureDefinition/${m[1]}`}>{m[1]}</Link>{m[2]}</>;
}

function FhirView({ issue, onClose }: { issue: Issue; onClose?: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const t = issue.raw;
  const json = JSON.stringify(t, null, 2);
  const base = `${location.origin}/fhir`;
  const curl = `curl -H 'Accept: application/fhir+json' ${base}/Task/${issue.id}`;
  const copy = (what: string, text: string) => { navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1500); };
  const [validation, setValidation] = useState<{ profile: boolean; outcome?: any; busy?: boolean } | null>(null);
  const validate = async (profile: boolean) => {
    setValidation({ profile, busy: true });
    // $validate answers with an OperationOutcome (with an error status if HAPI finds errors).
    const outcome = await fhir("POST", `Task/$validate${profile ? `?profile=${encodeURIComponent(PROFILE_ISSUE)}` : ""}`, t)
      .catch((e) => e.outcome ?? { issue: [{ severity: "error", diagnostics: e.message }] });
    setValidation({ profile, outcome });
  };
  useEffect(() => setValidation(null), [issue.versionId]);
  return (
    <div className="fhir-view">
      <h1 className="issue-title fhir-title"><span className="mono">Task/{issue.id}</span> <span className="muted small">version {issue.versionId} · lastUpdated {t.meta?.lastUpdated}</span></h1>
      <div className="row wrap gap-sm">
        <Link to={`/fhir-console?q=${encodeURIComponent(`Task/${issue.id}`)}`} className="btn btn-sm btn-primary" onClick={onClose}><Icon name="fhir" size={12} /> Open in FHIR console</Link>
        <a className="btn btn-sm" href={`/fhir/Task/${issue.id}`} target="_blank" rel="noreferrer"><Icon name="external" size={12} /> Raw JSON</a>
        <Link to={`/fhir-console?q=${encodeURIComponent(`Task/${issue.id}/_history`)}`} className="btn btn-sm" onClick={onClose}>_history</Link>
        <Link to={`/fhir-console?q=${encodeURIComponent(`Communication?part-of=Task/${issue.id}&_include=Communication:sender`)}`} className="btn btn-sm" onClick={onClose}>Comments as Communication</Link>
        {issue.parent && <Link to={`/fhir-console?q=${encodeURIComponent(`Task?_id=${issue.parent}&_revinclude=Task:part-of`)}`} className="btn btn-sm" onClick={onClose}>Epic + siblings</Link>}
        <Link to={`/fhir-console?q=${encodeURIComponent(`Task?link-target=Task/${issue.id}`)}`} className="btn btn-sm" onClick={onClose}>Inward links</Link>
        <button className="btn btn-sm" onClick={() => copy("curl", curl)}><Icon name="copy" size={12} /> {copied === "curl" ? "Copied" : "Copy curl"}</button>
        <button className="btn btn-sm" onClick={() => copy("json", json)}><Icon name="copy" size={12} /> {copied === "json" ? "Copied" : "Copy JSON"}</button>
        <Link to={`/fhir-console?q=${encodeURIComponent(`Provenance?target=Task/${issue.id}&_include=Provenance:agent&_sort=-recorded`)}`} className="btn btn-sm" onClick={onClose}>Provenance</Link>
      </div>
      <h3 className="section-h">Validate</h3>
      <div className="row wrap gap-sm">
        <button className="btn btn-sm" onClick={() => validate(true)} disabled={validation?.busy}>Validate against the issue profile</button>
        <button className="btn btn-sm" onClick={() => validate(false)} disabled={validation?.busy}>Validate as a base R4 Task</button>
        <Link to="/fhir-console?q=StructureDefinition/issue" className="btn btn-sm" onClick={onClose}>View the profile</Link>
      </div>
      {validation && (
        <div className="fhir-validate">
          <p className="muted small">
            <code>POST Task/$validate{validation.profile ? "?profile=…/StructureDefinition/issue" : ""}</code> with the resource below.
            {" "}Labels are free text, so a label missing from the label code system is only a warning.
          </p>
          {validation.busy ? <Spinner /> : <OutcomeView outcome={validation.outcome} />}
        </div>
      )}
      <h3 className="section-h">Where each field lives</h3>
      <div className="table-scroll"><table className="issue-table mapping fhir-map">
        <thead><tr><th>Field</th><th>FHIR element</th><th>Value</th></tr></thead>
        <tbody>{fhirRows(issue, t).map(([f, path, v]) => <tr key={f}><td>{f}</td><td className="mono">{extLink(path, onClose)}</td><td className="mono ellipsis-cell" title={v}>{v}</td></tr>)}</tbody>
      </table></div>
      <h3 className="section-h">Resource <span className="muted small">GET {base}/Task/{issue.id}</span></h3>
      <JsonView value={t} className="tall" />
      <p className="muted small">Edits in the Issue view are sent as <code>PUT Task/{issue.id}</code> with <code>If-Match: W/"{issue.versionId}"</code>; HAPI answers a stale version with 409 Conflict.</p>
    </div>
  );
}

/**
 * A link is stored once, as an extension on the issue it was made from. This issue's own
 * links come from that extension; links made from other issues come from
 * `Task?link-target=Task/{id}` and show the inverse type ("is blocked by").
 * Removing either kind edits the Task that stores it.
 */
function LinkedIssues({ issue: i, writable }: { issue: Issue; writable: boolean }) {
  const [found, setFound] = useState<Issue[]>([]);
  const data = useStore((s) => s.data);
  useEffect(() => {
    let cancelled = false;
    searchAll(`Task?link-target=Task/${i.id}&_count=200`).then((ts) => !cancelled && setFound(ts.map(taskToIssue))).catch(() => {});
    return () => { cancelled = true; };
  }, [i.id]);
  const loaded = Object.values(data).flatMap((d) => [...d.issues.values()]);
  const byId = (id: string) => loaded.find((x) => x.id === id) ?? found.find((x) => x.id === id);
  // Prefer loaded copies (they reflect edits made here) and include loaded issues that now link here.
  const sources = new Map(found.map((x) => [x.id, byId(x.id)!]));
  for (const x of loaded) if (x.links.some((l) => l.target === i.id)) sources.set(x.id, x);
  const rows = [
    ...i.links.map((l) => ({ type: l.type, other: l.target, owner: i, link: l })),
    ...[...sources.values()].flatMap((src) => src.links.filter((l) => l.target === i.id).map((l) => ({ type: LINK_INVERSE[l.type] ?? l.type, other: src.id, owner: src, link: l }))),
  ].filter((r, k, xs) => xs.findIndex((y) => y.type === r.type && y.other === r.other) === k); // older data stored both directions
  if (!rows.length) return null;
  const remove = (r: (typeof rows)[number]) => {
    const go = () => saveIssue(r.owner, { links: r.owner.links.filter((l) => l !== r.link) });
    return writable ? go() : requireAccount().then((ok) => (ok ? go() : undefined));
  };
  return (
    <>
      <h3 className="section-h">Linked issues</h3>
      <div className="child-list">
        {rows.map((r) => {
          const t = byId(r.other);
          return (
            <div key={`${r.owner.id}-${r.type}-${r.other}`} className="child-row" onClick={() => t && setQuery("selectedIssue", t.key, false)}>
              <span className="muted small link-type" title={r.owner === i ? `Stored on ${i.key}` : `Stored on ${r.owner.key} as “${r.link.type} ${i.key}”`}>{r.type}</span>
              {t ? <><TypeIcon type={t.type} /> <span className={`mono small ${t.column === "done" ? "struck" : ""}`}>{t.key}</span><span className="ellipsis grow">{t.summary}</span><StatusLozenge column={t.column} /></> : <span className="muted grow">{r.other}</span>}
              {writable && <button className="icon-btn" title={r.owner === i ? "Remove link" : `Remove link (edits ${r.owner.key})`} onClick={(e) => { e.stopPropagation(); remove(r); }}><Icon name="close" size={12} /></button>}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** Epics get child issues; standard issues get sub-tasks, which follow the parent's sprint. */
function AddChild({ issue }: { issue: Issue }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const epic = issue.type === "epic";
  if (!open) return <button className="btn btn-sm" onClick={() => setOpen(true)}><Icon name="plus" size={12} /> {epic ? "Add child issue" : "Create sub-task"}</button>;
  const fields: Partial<Issue> = epic ? { parent: issue.id, column: "backlog" }
    : { parent: issue.id, type: "subtask", sprint: issue.sprint, column: issue.sprint || issue.column !== "backlog" ? "todo" : "backlog" };
  return (
    <input autoFocus className="input" placeholder={`${epic ? "Child issue" : "Sub-task"} summary, ↵ to create`} value={v} readOnly={busy} onChange={(e) => setV(e.target.value)} onBlur={() => !v && setOpen(false)}
      onKeyDown={async (e) => {
        if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
        if (e.key === "Enter" && v.trim() && !busy) {
          setBusy(true);
          const created = await createIssue(issue.project, { summary: v.trim(), ...fields });
          setBusy(false);
          if (created) setV(""); // keep the text if the write failed
        }
      }} />
  );
}

function LinkIssue({ issue }: { issue: Issue }) {
  const data = useStore((s) => s.data[issue.project]);
  const [type, setType] = useState<IssueLink["type"]>("relates to");
  const options = data ? [...data.issues.values()].filter((x) => x.id !== issue.id).sort((a, b) => b.rank - a.rank).map((x) => ({ value: x.id, label: x.summary, hint: x.key, icon: <TypeIcon type={x.type} /> })) : [];
  return (
    <div className="row gap-sm">
      <select className="select select-sm" value={type} onChange={(e) => setType(e.target.value as any)} aria-label="Link type">
        <option>relates to</option><option>blocks</option><option>is blocked by</option><option>duplicates</option><option>is duplicated by</option>
      </select>
      <Picker options={options} onPick={(target) => saveIssue(issue, { links: [...issue.links, { type, target }] })} className="btn btn-sm" width={380} placeholder="Find an issue by key or summary">
        <Icon name="link" size={12} /> Link issue
      </Picker>
    </div>
  );
}

void getState;
