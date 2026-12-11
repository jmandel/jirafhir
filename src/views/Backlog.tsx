import React, { useRef, useState } from "react";
import { type Issue, type Sprint } from "../model";
import { setQuery } from "../router";
import { attempt, canWrite, createIssue, localDay, rankBetween, saveIssue, saveSprint, useStore } from "../store";
import { Avatar, Icon, Label, Modal, PriorityIcon, Spinner, StatusLozenge, TypeIcon, fmtDate } from "../ui";
import { CompleteSprint } from "./Board";
import { ProjectHeader, epicColor, useProjectData } from "./common";

export function Backlog({ projectKey }: { projectKey: string }) {
  const { project, data } = useProjectData(projectKey);
  const writable = useStore(canWrite);
  const [text, setText] = useState("");
  const [epicFilter, setEpicFilter] = useState<string | null>(null);
  const [showEpics, setShowEpics] = useState(true);
  const [drag, setDrag] = useState<{ id: string; over?: { section: string; index: number } } | null>(null);
  // Set synchronously in dragstart; React state lags a frame and early dragover events would be rejected.
  const dragId = useRef<string | null>(null);
  const [editing, setEditing] = useState<Sprint | "new" | null>(null);
  const [completing, setCompleting] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  if (!project || !data?.loaded) return <div className="center-fill"><Spinner /></div>;

  const all = [...data.issues.values()];
  const epics = all.filter((i) => i.type === "epic").sort((a, b) => a.rank - b.rank);
  const epicMap = new Map(epics.map((e) => [e.id, e]));
  const match = (i: Issue) => i.type !== "epic" &&
    (!text || i.summary.toLowerCase().includes(text.toLowerCase()) || i.key.toLowerCase().includes(text.toLowerCase())) &&
    (!epicFilter || (epicFilter === "none" ? !i.parent : i.parent === epicFilter));
  const sprints = data.sprints.filter((s) => s.state !== "closed");
  const hasActive = sprints.some((s) => s.state === "active");
  const sections: { id: string; sprint?: Sprint; issues: Issue[] }[] = [
    ...sprints.map((s) => ({ id: s.id, sprint: s, issues: all.filter((i) => i.sprint === s.id && match(i)) })),
    { id: "backlog", issues: all.filter((i) => !i.sprint && i.column !== "done" && match(i)) },
  ].map((s) => ({ ...s, issues: s.issues.sort((a, b) => a.rank - b.rank) }));

  const drop = (sectionId: string, list: Issue[]) => {
    const id = drag?.id ?? dragId.current;
    if (!id) return;
    const issue = data.issues.get(id);
    const index = drag?.over?.index ?? list.length;
    dragId.current = null;
    setDrag(null);
    if (!issue) return;
    const rest = list.filter((i) => i.id !== issue.id);
    const sprint = sectionId === "backlog" ? undefined : sectionId;
    const patch: Partial<Issue> = { rank: rankBetween(rest[index - 1], rest[index]), sprint };
    if (!sprint && issue.column === "todo") patch.column = "backlog";
    if (sprint && issue.column === "backlog") patch.column = "todo";
    if (issue.sprint === sprint && issue.rank === patch.rank) return;
    saveIssue(issue, patch);
  };

  return (
    <div className="page backlog-page">
      <ProjectHeader project={project} crumb="Backlog" title="Backlog"
        actions={writable && <button className="btn" onClick={() => setEditing("new")}><Icon name="plus" /> Create sprint</button>} />
      <div className="toolbar">
        <div className="search-box"><Icon name="search" /><input placeholder="Search backlog" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search backlog" /></div>
        <button className={`btn btn-toggle ${showEpics ? "on" : ""}`} onClick={() => setShowEpics(!showEpics)} aria-pressed={showEpics}>Epics</button>
        {epicFilter && <button className="link-btn" onClick={() => setEpicFilter(null)}>Clear epic filter</button>}
      </div>
      <div className="backlog-layout">
        {showEpics && (
          <aside className="epic-panel">
            <div className="epic-panel-head">Epics</div>
            <button className={`epic-item ${epicFilter === null ? "sel" : ""}`} onClick={() => setEpicFilter(null)}>All issues</button>
            {epics.map((e) => {
              const kids = all.filter((i) => i.parent === e.id);
              const done = kids.filter((k) => k.column === "done").length;
              return (
                <button key={e.id} className={`epic-item ${epicFilter === e.id ? "sel" : ""}`} onClick={() => setEpicFilter(epicFilter === e.id ? null : e.id)}>
                  <span className="epic-dot" style={{ background: epicColor(e.id).color }} />
                  <div className="epic-item-body">
                    <div className="ellipsis">{e.summary}</div>
                    <div className="progress" title={`${done} of ${kids.length} done`}><div style={{ width: `${kids.length ? (done / kids.length) * 100 : 0}%` }} /></div>
                    <div className="muted small">{done}/{kids.length} done · <span className="link-like" onClick={(ev) => { ev.stopPropagation(); setQuery("selectedIssue", e.key, false); }}>{e.key}</span></div>
                  </div>
                </button>
              );
            })}
            <button className={`epic-item ${epicFilter === "none" ? "sel" : ""}`} onClick={() => setEpicFilter("none")}>Issues without epic</button>
          </aside>
        )}
        <div className="backlog-sections">
          {sections.map((sec) => {
            const pts = sec.issues.reduce((a, i) => a + (i.points ?? 0), 0);
            const byCat = (c: string) => sec.issues.filter((i) => (c === "done" ? i.column === "done" : c === "ip" ? ["inprogress", "review"].includes(i.column) : ["todo", "backlog"].includes(i.column))).length;
            const over = drag?.over?.section === sec.id;
            const isCollapsed = collapsed[sec.id];
            return (
              <section key={sec.id} className={`bl-section ${over ? "drop-over" : ""}`}
                onDragOver={(e) => {
                  const id = drag?.id ?? dragId.current;
                  if (!id) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".bl-row:not(.dragging)")];
                  const index = rows.filter((el) => { const r = el.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; }).length;
                  if (drag?.over?.section !== sec.id || drag.over.index !== index) setDrag({ id, over: { section: sec.id, index } });
                }}
                onDrop={(e) => { e.preventDefault(); drop(sec.id, sec.issues); }}>
                <div className="bl-head">
                  <button className="icon-btn" onClick={() => setCollapsed({ ...collapsed, [sec.id]: !isCollapsed })} aria-label={isCollapsed ? "Expand" : "Collapse"}><span className={`chev ${isCollapsed ? "" : "open"}`}><Icon name="right" size={14} /></span></button>
                  <b>{sec.sprint ? sec.sprint.name : "Backlog"}</b>
                  {sec.sprint?.state === "active" && <span className="lozenge lozenge-indeterminate">Active</span>}
                  {sec.sprint && (sec.sprint.start || sec.sprint.end) && <span className="muted small">{fmtDate(sec.sprint.start)} – {fmtDate(sec.sprint.end)}</span>}
                  <span className="muted small">({sec.issues.length} issue{sec.issues.length === 1 ? "" : "s"})</span>
                  <div className="grow" />
                  <span className="cat-counts" title="To do / in progress / done">
                    <span className="cnt cnt-new">{byCat("new")}</span><span className="cnt cnt-ip">{byCat("ip")}</span><span className="cnt cnt-done">{byCat("done")}</span>
                  </span>
                  {pts > 0 && <span className="points" title="Story points">{pts}</span>}
                  {writable && sec.sprint?.state === "future" && !hasActive && <button className="btn btn-primary btn-sm" onClick={() => setEditing({ ...sec.sprint!, state: "active" })} disabled={!sec.issues.length}>Start sprint</button>}
                  {writable && sec.sprint?.state === "active" && <button className="btn btn-sm" onClick={() => setCompleting(sec.sprint!.id)}>Complete sprint</button>}
                  {writable && sec.sprint && <button className="icon-btn" title="Edit sprint" onClick={() => setEditing(sec.sprint!)}><Icon name="edit" size={14} /></button>}
                </div>
                {sec.sprint?.goal && !isCollapsed && <div className="bl-goal muted small">Goal: {sec.sprint.goal}</div>}
                {!isCollapsed && (
                  <div className="bl-rows">
                    {(() => {
                      let k = 0;
                      const out: React.ReactNode[] = [];
                      for (const i of sec.issues) {
                        const isDragged = i.id === drag?.id;
                        if (!isDragged) { if (over && drag!.over!.index === k) out.push(<div key="slot" className="drop-slot thin" />); k++; }
                        out.push(<Row key={i.id} issue={i} epic={i.parent ? epicMap.get(i.parent) : undefined} dragging={isDragged} draggable={writable} onDragStart={() => { dragId.current = i.id; setDrag({ id: i.id }); }} onDragEnd={() => { dragId.current = null; setDrag(null); }} />);
                      }
                      if (over && drag!.over!.index >= k) out.push(<div key="slot" className="drop-slot thin" />);
                      return out;
                    })()}
                    {!sec.issues.length && <div className="bl-empty muted">{sec.sprint ? "Plan a sprint by dragging issues here." : "Your backlog is empty."}</div>}
                    {writable && <InlineCreate projectKey={projectKey} sprint={sec.sprint?.id} />}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
      {editing && <SprintEditor projectId={project.id} sprint={editing === "new" ? undefined : editing} count={data.sprints.length} onClose={() => setEditing(null)} />}
      {completing && <CompleteSprint projectKey={projectKey} sprintId={completing} onClose={() => setCompleting(null)} />}
    </div>
  );
}

function Row({ issue: i, epic, dragging, draggable, onDragStart, onDragEnd }: { issue: Issue; epic?: Issue; dragging: boolean; draggable: boolean; onDragStart: () => void; onDragEnd: () => void }) {
  return (
    <div className={`bl-row ${dragging ? "dragging" : ""}`} draggable={draggable} tabIndex={0}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", i.key); onDragStart(); }}
      onDragEnd={onDragEnd}
      onClick={() => setQuery("selectedIssue", i.key, false)}
      onKeyDown={(e) => e.key === "Enter" && setQuery("selectedIssue", i.key, false)}>
      <TypeIcon type={i.type} />
      <span className={`bl-key ${i.column === "done" ? "struck" : ""}`}>{i.key}</span>
      <span className="bl-summary ellipsis">{i.summary}</span>
      <span className="bl-tags">
        {i.labels.slice(0, 2).map((l) => <Label key={l} name={l} />)}
        {epic && <span className="epic-chip" style={epicColor(epic.id)}>{epic.summary}</span>}
      </span>
      <StatusLozenge column={i.column} resolution={i.resolution} />
      <span className="points-cell">{i.points != null ? <span className="points">{i.points}</span> : null}</span>
      <PriorityIcon p={i.priority} />
      <Avatar id={i.assignee} size={24} />
    </div>
  );
}

function InlineCreate({ projectKey, sprint }: { projectKey: string; sprint?: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open) return <button className="bl-create" onClick={() => setOpen(true)}><Icon name="plus" /> Create issue</button>;
  return (
    <div className="bl-create-box">
      <TypeIcon type="task" />
      <input autoFocus placeholder="What needs to be done?" value={v} onChange={(e) => setV(e.target.value)} readOnly={busy}
        onKeyDown={async (e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && v.trim() && !busy) {
            // Clear only once the issue exists, so a failed write keeps the text.
            setBusy(true);
            const created = await createIssue(projectKey, { summary: v.trim(), sprint, column: sprint ? "todo" : "backlog" });
            setBusy(false);
            if (created) setV("");
          }
        }}
        onBlur={() => !v.trim() && setOpen(false)} />
    </div>
  );
}

function SprintEditor({ projectId, sprint, count, onClose }: { projectId: string; sprint?: Sprint; count: number; onClose: () => void }) {
  const starting = sprint?.state === "active" && !sprint.start;
  const today = localDay();
  const twoWeeks = localDay(new Date(Date.now() + 14 * 864e5));
  const [name, setName] = useState(sprint?.name ?? `Sprint ${count + 1}`);
  const [goal, setGoal] = useState(sprint?.goal ?? "");
  const [start, setStart] = useState(sprint?.start?.slice(0, 10) ?? (sprint?.state === "active" ? today : ""));
  const [end, setEnd] = useState(sprint?.end?.slice(0, 10) ?? (sprint?.state === "active" ? twoWeeks : ""));
  const [busy, setBusy] = useState(false);
  const title = !sprint ? "Create sprint" : sprint.state === "active" && sprint.raw && !sprint.raw.extension?.some((e: any) => e.valueCode === "active") ? "Start sprint" : "Edit sprint";
  void starting;
  return (
    <Modal onClose={onClose} label={title} width={480}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const saved = await attempt("Could not save the sprint", () => saveSprint({ ...(sprint ?? { id: "", project: projectId, state: "future" }), name, goal: goal || undefined, start: start || undefined, end: end || undefined } as Sprint));
        setBusy(false);
        if (saved) onClose();
      }}>
        <div className="modal-head"><h2>{title}</h2></div>
        <div className="modal-body form-grid">
          <label htmlFor="s-name">Sprint name</label><input id="s-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
          <label htmlFor="s-start">Start date</label><input id="s-start" className="input narrow" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          <label htmlFor="s-end">End date</label><input id="s-end" className="input narrow" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          <label htmlFor="s-goal">Sprint goal</label><textarea id="s-goal" className="input" rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} />
        </div>
        <div className="modal-foot"><span className="muted small">Saved as a FHIR Basic resource</span><div className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{title === "Start sprint" ? "Start" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}
