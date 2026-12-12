import React, { useEffect, useRef, useState } from "react";
import { ISSUE_KIND } from "../kinds";
import { COLUMNS, ISSUE_TYPES, PICKABLE_TYPES, PRIORITIES, RESOLUTIONS, resolutionName, type ColumnId, type Issue, type IssueLink, type Resolution } from "../model";
import { Link, navigate, setQuery } from "../router";
import {
  attempt, canWrite, requireAccount, createIssue, deleteIssue, fetchIssueByKey, findIssueByKey, loadSpace, restoreVersion, saveIssue, setPageSpace, toast, useStore,
} from "../store";
import { BlameLine, blameTitle, useIssueBlame, type BlameField } from "./IssueBlame";
import {
  Avatar, Icon, InlineText, Label, Markdown, Modal, Picker, PriorityIcon, Spinner, StatusLozenge, TypeIcon, UserName,
  fmtDate, timeAgo, useUserOptions,
} from "../ui";
import { epicColor, SpacePath } from "./common";
import { MarkdownEditor } from "./MarkdownEditor";
import { IssueQuickBar, useIsPhone } from "./IssueQuickBar";
import { Activity } from "./kit/Activity";
import { DetailLayout, Field } from "./kit/Detail";
import { LinkedItems } from "./kit/Links";
import { spaceHome, spaceUrl } from "./common";
import { RequestPanel } from "../forms/pages";
import { ViaAgent, issueTargetFor } from "../agent/AgentMenu";
import { useShowFhir } from "../settings";
import { viaOf } from "../agent/model";
import { requestedForm } from "../forms/requests";
import { othersEditing, useEditing } from "../live/presenceClient";
import { EditingMarker, personName } from "./kit/Presence";

function useIssue(issueKey: string) {
  const issue = useStore(() => findIssueByKey(issueKey));
  const [missing, setMissing] = useState(false);
  const seen = useRef(false);
  useEffect(() => {
    setMissing(false);
    seen.current = false;
    if (!findIssueByKey(issueKey)) fetchIssueByKey(issueKey).then((i) => { if (!i) setMissing(true); else loadSpace(i.space); }).catch(() => setMissing(true));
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
  // The sidebar shows the issue's space (for a track: its event's tracks).
  useEffect(() => { setPageSpace(issue?.space); }, [issue?.space]);
  useEffect(() => () => setPageSpace(undefined), []);
  if (missing) return <div className="empty-state"><h2>{issueKey} does not exist</h2><p className="muted">It may have been deleted.</p><Link to="/">Go home</Link></div>;
  if (!issue) return <div className="center-fill"><Spinner /></div>;
  return <div className="page issue-page"><IssueDetail issue={issue} /></div>;
}

function IssueDetail({ issue: i, onClose }: { issue: Issue; onClose?: () => void }) {
  const space = useStore((s) => s.spaces.find((p) => p.key === i.space));
  const data = useStore((s) => s.data[i.space]);
  const me = useStore((s) => s.me);
  const writable = useStore(canWrite);
  const userOptions = useUserOptions();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fhirOn = useShowFhir();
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
  // Who last changed each field, and what others changed since this person last looked.
  const hb = useIssueBlame(i);
  const users = useStore((s) => s.users);
  const nameOf = (id?: string) => (id ? users.get(id)?.name ?? id : "");
  const fb = (f: BlameField) => ({ note: <BlameLine e={hb.blame.get(f)} changed={hb.changed.has(f)} />, changed: hb.changed.has(f), title: blameTitle(hb.blame.get(f), nameOf) });

  const crumbs = <>
    {space && <><SpacePath space={space} /><Link to={spaceUrl(space.key)} onClick={onClose}>Issues</Link><span className="crumb-sep" aria-hidden>›</span></>}
    {[grandparent, parent].map((p) => p && <React.Fragment key={p.id}><span className="crumb-issue" onClick={() => setQuery("selectedIssue", p.key, false)}><TypeIcon type={p.type} size={14} /> {p.key}</span><span className="crumb-sep" aria-hidden>›</span></React.Fragment>)}
    <span className="crumb-issue"><TypeIcon type={i.type} size={14} /> <Link to={`/browse/${i.key}`} onClick={onClose}>{i.key}</Link></span>
  </>;
  const title = writable ? <InlineText className="issue-title" value={i.summary} onSave={(v) => save({ summary: v })} multiline /> : <h1 className="issue-title">{i.summary}</h1>;
  const main = <>
          {hb.changed.has("summary") && <div className="title-changed"><BlameLine e={hb.blame.get("summary")} changed label="Summary" /></div>}
          {phone && <IssueQuickBar issue={i} save={save} writable={writable} />}
          {i.type === "fill-form" && <RequestPanel issue={i} />}
          <h3 className="section-h">Description <BlameLine e={hb.blame.get("description")} changed={hb.changed.has("description")} /> <EditingMarker subject={`Task/${i.id}`} space={i.space} section="description" /></h3>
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

          <LinkedItems target={`Task/${i.id}`} self={i} writable={writable} />
          <Activity kind={ISSUE_KIND} target={`Task/${i.id}`} version={i.versionId} space={i.space} writable={writable} lastSeen={hb.lastSeen}
            onRestore={(v) => attempt(`Could not restore version ${v}`, async () => { await restoreVersion(`Task/${i.id}`, v, i.versionId); toast(`Restored ${i.key} to version ${v} (saved as a new version)`, "success"); })} />
  </>;
  const side = <>
          <div className="row gap-sm side-status">
            <Picker options={statusOptions} value={statusValue(i)} onPick={(v: string) => { const [column, resolution] = v.split(":") as [ColumnId, Resolution?]; save({ column, ...(column === "done" ? { resolution: resolution ?? "done" } : {}) }); }} search={false} className={`status-btn cat-${COLUMNS.find((c) => c.id === i.column)!.category} ${cancelled ? "cat-cancelled" : ""}`} title="Change status">
              {cancelled ? resolutionName(i.resolution) : COLUMNS.find((c) => c.id === i.column)!.name} <Icon name="chevron" size={12} />
            </Picker>
            {i.column !== "done" && writable && <button className="btn btn-sm" onClick={() => save({ column: "done" })}>✓ Done</button>}
          </div>
          <div className={`status-blame ${hb.changed.has("status") ? "changed" : ""}`}><BlameLine e={hb.blame.get("status")} changed={hb.changed.has("status")} label="Status" /></div>
          <div className={`details ${phone && !detailsOpen ? "collapsed" : ""}`}>
            {phone
              ? <button className="details-head details-toggle" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}><span className={`chev ${detailsOpen ? "open" : ""}`}><Icon name="right" size={14} /></span> Details</button>
              : <div className="details-head">Details</div>}
            {i.column === "done" && (
              <Field label="Resolution" {...fb("status")}>
                <Picker options={RESOLUTIONS.map((r) => ({ value: r.id, label: r.name, hint: fhirOn ? `Task.status ${r.taskStatus}` : undefined }))} value={i.resolution ?? "done"} onPick={(v: Resolution) => save({ resolution: v })} search={false} className="field-btn" width={260}>
                  {resolutionName(i.resolution ?? "done")}
                </Picker>
              </Field>
            )}
            <Field label="Assignee" {...fb("assignee")}>
              <Picker options={userOptions} value={i.assignee} onPick={(v) => save({ assignee: v })} className="field-btn" width={300}>
                <Avatar id={i.assignee} size={24} /> <UserName id={i.assignee} />
              </Picker>
              {writable && i.assignee !== me && <button className="link-btn small" onClick={() => save({ assignee: me })}>Assign to me</button>}
            </Field>
            <Field label="Reporter"><span className="field-static"><Avatar id={i.reporter} size={24} /> <UserName id={i.reporter} /></span></Field>
            <Field label="Labels" {...fb("labels")}>
              <div className="row wrap gap-sm">
                {i.labels.map((l) => <Label key={l} name={l} onRemove={writable ? () => save({ labels: i.labels.filter((x) => x !== l) }) : undefined} />)}
                <Picker options={allLabels.map((l) => ({ value: l, label: l }))} value={i.labels} multi onPick={(l) => save({ labels: i.labels.includes(l) ? i.labels.filter((x) => x !== l) : [...i.labels, l] })} onCreate={(t) => save({ labels: [...i.labels, t.toLowerCase().replace(/\s+/g, "-")] })} className="field-btn subtle">{i.labels.length ? "+" : "Add labels"}</Picker>
              </div>
            </Field>
            {i.type !== "epic" && (
              <Field label="Parent" {...fb("parent")}>
                <Picker options={[{ value: undefined, label: "None" }, ...parentOptions.map((e) => ({ value: e.id as string | undefined, label: e.summary, hint: e.key, icon: <TypeIcon type={e.type} /> }))]} value={i.parent} onPick={(v) => save({ parent: v })} className="field-btn" width={340}>
                  {!parent ? <span className="muted">None</span>
                    : parent.type === "epic" ? <span className="epic-chip" style={epicColor(parent.id)}>{parent.summary}</span>
                    : <span className="parent-ref"><TypeIcon type={parent.type} /> <span className="mono small">{parent.key}</span> <span className="ellipsis">{parent.summary}</span></span>}
                </Picker>
              </Field>
            )}
            {i.type !== "epic" && <>
            <Field label="Sprint" {...fb("sprint")}>
              <Picker options={[{ value: undefined, label: "None (backlog)" }, ...sprints.map((s) => ({ value: s.id as string | undefined, label: s.name, hint: s.state }))]} value={i.sprint} onPick={(v) => save({ sprint: v, ...(v && i.column === "backlog" ? { column: "todo" as ColumnId } : {}) })} className="field-btn">
                {sprints.find((s) => s.id === i.sprint)?.name ?? <span className="muted">None</span>}
              </Picker>
            </Field>
            <Field label="Story points" {...fb("points")}>
              <Picker options={[0, 1, 2, 3, 5, 8, 13, 21].map((n) => ({ value: n as number | undefined, label: String(n) })).concat({ value: undefined, label: "None" })} value={i.points} onPick={(v) => save({ points: v })} search={false} className="field-btn" width={160}>
                {i.points != null ? <span className="points">{i.points}</span> : <span className="muted">None</span>}
              </Picker>
            </Field>
            </>}
            <Field label="Priority" {...fb("priority")}>
              <Picker options={PRIORITIES.map((p) => ({ value: p.id, label: p.name, icon: <PriorityIcon p={p.id} /> }))} value={i.priority} onPick={(v) => save({ priority: v })} search={false} className="field-btn">
                <PriorityIcon p={i.priority} /> {PRIORITIES.find((p) => p.id === i.priority)?.name}
              </Picker>
            </Field>
            <Field label="Type" {...fb("type")}>
              {i.type === "fill-form" ? <span className="field-static"><TypeIcon type={i.type} /> {ISSUE_TYPES.find((t) => t.id === i.type)?.name}</span> : <Picker options={PICKABLE_TYPES.map((t) => ({ value: t.id, label: t.name, icon: <TypeIcon type={t.id} /> }))} value={i.type} onPick={(v) => save({ type: v })} search={false} className="field-btn">
                <TypeIcon type={i.type} /> {ISSUE_TYPES.find((t) => t.id === i.type)?.name}
              </Picker>}
            </Field>
            <Field label="Due date" {...fb("due")}>
              {writable ? <DueDate value={i.due} onSave={(due) => save({ due })} /> : <span>{fmtDate(i.due) || "None"}</span>}
            </Field>
          </div>
          <div className="dates muted small">
            <div>Created {fmtDate(i.created)} <span title={i.created}>({timeAgo(i.created)})</span></div>
            <div>Updated {timeAgo(i.updated)}{i.modifiedBy && <> by <UserName id={i.modifiedBy} /><ViaAgent via={viaOf(i.raw)} /></>}</div>
            {i.resolved && i.column === "done" && <div>Resolved {fmtDate(i.resolved)}</div>}
            {fhirOn ? <div className="mono">Task/{i.id} · version {i.versionId}</div> : <div>Version {i.versionId}</div>}
            {i.source && <a href={i.source} target="_blank" rel="noreferrer" className="source-link"><Icon name="external" size={12} /> {new URL(i.source).hostname === "github.com" ? "View on GitHub" : "Source"}</a>}
          </div>
  </>;

  return (
    <DetailLayout kind={ISSUE_KIND} item={i} crumbs={crumbs} title={title} main={main} side={side} onClose={onClose} onDelete={writable ? () => setConfirmDelete(true) : undefined}
      actions={writable && <>{i.type !== "subtask" && <AddChild issue={i} />}<LinkIssue issue={i} /></>}
      space={i.space} section={(s) => (s === "description" ? "the description" : s)}
      agent={issueTargetFor({ task: i.raw, key: i.key, summary: i.summary, spaceId: space?.id, requestedForm: i.type === "fill-form" ? requestedForm(i.raw) : undefined })}>
      {confirmDelete && (
        <Modal onClose={() => setConfirmDelete(false)} label="Delete issue" width={420}>
          <div className="modal-head"><h2>Delete {i.key}?</h2></div>
          <div className="modal-body">{fhirOn
            ? <>This sends one transaction deleting <code>Task/{i.id}</code> and its comments, and removing links other issues have to it. The FHIR server keeps prior versions in history.</>
            : <>This deletes {i.key} and its comments, and removes links other issues have to it.</>}</div>
          <div className="modal-foot"><div className="grow" />
            <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button className="btn btn-danger" onClick={async () => { if (!(await deleteIssue(i))) return setConfirmDelete(false); toast(`Deleted ${i.key}`); onClose ? onClose() : navigate(spaceUrl(i.space, "backlog")); }}>Delete</button>
          </div>
        </Modal>
      )}
    </DetailLayout>
  );
}

// Status menu: the columns, then Done with each other resolution (Task.status = cancelled).
const statusOptions = [
  ...COLUMNS.map((c) => ({ value: c.id as string, label: c.name, icon: <StatusLozenge column={c.id} /> })),
  ...RESOLUTIONS.filter((r) => r.id !== "done").map((r) => ({ value: `done:${r.id}`, label: r.name, hint: "Done", icon: <StatusLozenge column="done" resolution={r.id} /> })),
];
const statusValue = (i: Issue) => (i.column === "done" && i.resolution && i.resolution !== "done" ? `done:${i.resolution}` : i.column);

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
  // Others see "… is editing" (advisory); saving while someone else edits it asks once.
  const [warn, setWarn] = useState<string | null>(null);
  useEditing(`Task/${issue.id}`, "description", editing);
  useEffect(() => { if (!editing) setV(issue.description); }, [issue.description, editing]);
  useEffect(() => { if (!editing) setWarn(null); }, [editing]);
  if (!editing) {
    return (
      <div className={`description ${writable ? "editable" : ""}`} onClick={(e) => { if (writable && !(e.target as HTMLElement).closest("a")) setEditing(true); }}>
        {issue.description ? <Markdown text={issue.description} space={issue.space} /> : <span className="muted">{writable ? "Add a description…" : "No description"}</span>}
      </div>
    );
  }
  // Keep the editor open if the save fails, so the text isn't lost.
  const submit = async () => {
    const others = v === issue.description ? [] : othersEditing(`Task/${issue.id}`, "description");
    if (others.length && !warn) { setWarn(others.map(personName).join(" and ")); return; }
    if (v === issue.description || (await onSave(v))) setEditing(false);
  };
  return (
    <div className="desc-editor">
      <MarkdownEditor autoFocus value={v} onChange={setV} space={issue.space} minRows={6} imageContext={`Task/${issue.id}`}
        onSubmit={submit} onCancel={() => setEditing(false)} />
      <div className="row gap-sm">
        <button className="btn btn-primary btn-sm" onClick={submit}>{warn ? "Save anyway" : "Save"}</button>
        <button className="btn btn-sm" onClick={() => setEditing(false)}>Cancel</button>
        {warn ? <span className="editing-warn small" role="alert">{warn} {warn.includes(" and ") ? "are" : "is"} also editing the description. Save anyway?</span>
          : <span className="muted small">⌘↵ to save · Esc to cancel</span>}
      </div>
    </div>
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
          const created = await createIssue(issue.space, { summary: v.trim(), ...fields });
          setBusy(false);
          if (created) setV(""); // keep the text if the write failed
        }
      }} />
  );
}

function LinkIssue({ issue }: { issue: Issue }) {
  const data = useStore((s) => s.data[issue.space]);
  const [type, setType] = useState<IssueLink["type"]>("relates to");
  const [open, setOpen] = useState(false);
  const options = data ? [...data.issues.values()].filter((x) => x.id !== issue.id).sort((a, b) => b.rank - a.rank).map((x) => ({ value: x.id, label: x.summary, hint: x.key, icon: <TypeIcon type={x.type} /> })) : [];
  // The link type only shows once you start linking: "This issue [blocks ▾] [Choose an issue]".
  if (!open) return <button className="btn btn-sm" onClick={() => setOpen(true)}><Icon name="link" size={12} /> Link issue</button>;
  return (
    <div className="row gap-sm">
      <span className="small muted">This issue</span>
      <select className="select select-sm" value={type} onChange={(e) => setType(e.target.value as any)} aria-label="Link type">
        <option>relates to</option><option>blocks</option><option>is blocked by</option><option>duplicates</option><option>is duplicated by</option>
      </select>
      <Picker options={options} onPick={(target) => { setOpen(false); saveIssue(issue, { links: [...issue.links, { type, target }] }); }} className="btn btn-sm" width={380} placeholder="Find an issue by key or summary">
        Choose an issue
      </Picker>
      <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Cancel linking"><Icon name="close" size={14} /></button>
    </div>
  );
}

