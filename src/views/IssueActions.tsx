// Keyboard and touch alternatives to drag and drop: a "…" actions menu on cards and rows,
// Jira-style j/k navigation, and the bulk-edit bar for multi-selected issues.
import React, { useEffect, useRef, useState } from "react";
import { COLUMNS, PRIORITIES, type ColumnId, type Issue } from "../model";
import { bulkUpdate, canWrite, getState, requireAccount, saveIssue, toast, useStore } from "../store";
import { Avatar, Icon, Picker, Popover, PriorityIcon, StatusLozenge, useUserOptions } from "../ui";

export interface MenuAction { label: string; group: string; run: () => void; disabled?: boolean; hint?: string }

/** The "…" button and its menu. Opened by click, or by "." on the focused card or row. */
export function ActionMenu({ label, actions }: { label: string; actions: () => MenuAction[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} type="button" className={`icon-btn row-menu-btn ${open ? "open" : ""}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} title="Actions (.)"
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} onKeyDown={(e) => e.stopPropagation()}>
        <Icon name="dots" />
      </button>
      {open && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)} width={250} align="right">
          <Menu label={label} items={actions()} onDone={() => setOpen(false)} />
        </Popover>
      )}
    </>
  );
}

function Menu({ label, items, onDone }: { label: string; items: MenuAction[]; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const enabled = () => [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
  useEffect(() => { enabled()[0]?.focus(); }, []);
  let last = "";
  return (
    <div ref={ref} role="menu" aria-label={label} className="action-menu"
      onKeyDown={(e) => {
        const list = enabled();
        const ix = list.indexOf(document.activeElement as HTMLElement);
        const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus(); };
        if (e.key === "ArrowDown" || e.key === "j") go(ix + 1);
        else if (e.key === "ArrowUp" || e.key === "k") go(ix - 1);
        else if (e.key === "Home") go(0);
        else if (e.key === "End") go(list.length - 1);
        else if (e.key === "Tab") { e.preventDefault(); onDone(); }
      }}>
      {items.map((a) => {
        const head = a.group !== last ? <div className="menu-group" role="presentation">{a.group}</div> : null;
        last = a.group;
        return (
          <React.Fragment key={a.group + a.label}>
            {head}
            <button type="button" role="menuitem" className="menu-item" disabled={a.disabled} onClick={() => { onDone(); a.run(); }}>
              <span className="grow">{a.label}</span>{a.hint && <kbd>{a.hint}</kbd>}
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** Run a write only once an account is chosen. */
export const withAccount = (fn: () => void) => { if (canWrite(getState())) fn(); else requireAccount().then((ok) => ok && fn()); };

/** After a move re-renders the list, put keyboard focus back on the issue that moved. */
export function focusIssueSoon(id: string) {
  requestAnimationFrame(() => setTimeout(() => document.querySelector<HTMLElement>(`[data-issue-id="${CSS.escape(id)}"]`)?.focus(), 0));
}

/** Focus the next/previous element matching `selector` relative to `from`. */
export function moveFocus(from: Element, selector: string, delta: number) {
  const list = [...document.querySelectorAll<HTMLElement>(selector)];
  const ix = list.indexOf(from as HTMLElement);
  const to = list[Math.max(0, Math.min(list.length - 1, ix + delta))];
  to?.focus();
  return to;
}

/** With nothing focused, j or k focuses the first issue so the list can be driven from the keyboard. */
export function useListEntryKeys(selector: string) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.key !== "j" && e.key !== "k") || e.metaKey || e.ctrlKey || e.altKey) return;
      const a = document.activeElement;
      if (a && a !== document.body) return;
      if (document.querySelector(".modal, .popover")) return;
      const first = document.querySelector<HTMLElement>(selector);
      if (first) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [selector]);
}

/** Keys shared by board cards, backlog rows and result rows. Returns true if handled. */
export function commonIssueKeys(e: React.KeyboardEvent, i: Issue, open: () => void) {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (e.key === "Enter" || (e.key === " " && !e.shiftKey)) { e.preventDefault(); open(); return true; }
  if (e.key === "a" && !e.shiftKey) {
    e.preventDefault();
    withAccount(() => {
      if (i.assignee === getState().me) return toast(`${i.key} is already assigned to you`);
      saveIssue(i, { assignee: getState().me }).then((r) => r && toast(`Assigned ${i.key} to you`, "success"));
    });
    return true;
  }
  if (e.key === ".") {
    e.preventDefault();
    (e.currentTarget.parentElement?.querySelector(".row-menu-btn") as HTMLElement | null)?.click();
    return true;
  }
  return false;
}

/** Selection checkbox with shift-click range support (the parent decides what a range is). */
export function SelectBox({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: (range: boolean) => void }) {
  return (
    <input type="checkbox" className="sel-box" checked={checked} aria-label={label}
      onClick={(e) => { e.stopPropagation(); onToggle(e.shiftKey); }} onChange={() => {}} onKeyDown={(e) => e.stopPropagation()} />
  );
}

/** Selection with Gmail/Jira semantics: click toggles, shift extends a range from the last toggled item. */
export function useSelection(order: string[]) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const toggle = (id: string, range = false) => {
    const from = anchor.current; // read now: the updater below runs after the anchor moves
    setSel((cur) => {
      const next = new Set(cur);
      if (range && from && order.includes(from)) {
        const [a, b] = [order.indexOf(from), order.indexOf(id)].sort((x, y) => x - y);
        const on = !cur.has(id) || cur.has(from);
        for (const x of order.slice(a, b + 1)) on ? next.add(x) : next.delete(x);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchor.current = id;
  };
  // Drop ids that are no longer listed (filtered out, deleted).
  const visible = new Set(order);
  const current = new Set([...sel].filter((id) => visible.has(id)));
  return { sel: current, toggle, set: (ids: string[]) => { setSel(new Set(ids)); anchor.current = ids[ids.length - 1] ?? null; }, clear: () => { setSel(new Set()); anchor.current = null; } };
}

/** Bulk-change bar: every change is one FHIR transaction across the selected Tasks. */
export function BulkBar({ issues, onClear, onSaved }: { issues: Issue[]; onClear: () => void; onSaved?: (saved: Issue[]) => void }) {
  const data = useStore((s) => s.data);
  const me = useStore((s) => s.me);
  const userOptions = useUserOptions();
  const [busy, setBusy] = useState<string | null>(null);
  if (!issues.length) return null;
  const projects = [...new Set(issues.map((i) => i.project))];
  const oneProject = projects.length === 1 ? data[projects[0]] : undefined;
  const sprints = (oneProject?.sprints ?? []).filter((s) => s.state !== "closed");
  const labelsInSel = [...new Set(issues.flatMap((i) => i.labels))].sort();
  const allLabels = [...new Set(Object.values(data).flatMap((d) => [...d.issues.values()].flatMap((i) => i.labels)))].sort();
  const n = issues.length;
  const run = (what: string, change: (i: Issue) => Partial<Issue>) => withAccount(async () => {
    setBusy(what);
    try {
      const saved = await bulkUpdate(issues, change);
      if (saved) {
        toast(`Saved ${saved.length} issue${saved.length === 1 ? "" : "s"} in one FHIR transaction (${what})`, "success");
        onSaved?.(saved);
      }
    } finally { setBusy(null); }
  });
  return (
    <div className="bulk-bar" role="region" aria-label="Bulk change">
      <b className="nowrap">{n} selected</b>
      <Picker options={COLUMNS.map((c) => ({ value: c.id, label: c.name, icon: <StatusLozenge column={c.id} /> }))} onPick={(c: ColumnId) => run(`status → ${COLUMNS.find((x) => x.id === c)!.name}`, () => ({ column: c }))} search={false} className="btn btn-sm" title="Change status of the selected issues">Status <Icon name="chevron" size={12} /></Picker>
      <Picker options={userOptions} onPick={(v) => run(`assignee → ${v ? getState().users.get(v)?.name ?? v : "Unassigned"}`, () => ({ assignee: v }))} className="btn btn-sm" width={300} title="Assign the selected issues">Assignee <Icon name="chevron" size={12} /></Picker>
      <Picker options={PRIORITIES.map((p) => ({ value: p.id, label: p.name, icon: <PriorityIcon p={p.id} /> }))} onPick={(p) => run(`priority → ${PRIORITIES.find((x) => x.id === p)!.name}`, () => ({ priority: p }))} search={false} className="btn btn-sm">Priority <Icon name="chevron" size={12} /></Picker>
      {oneProject ? (
        <Picker options={[{ value: undefined as string | undefined, label: "Backlog (no sprint)" }, ...sprints.map((s) => ({ value: s.id as string | undefined, label: s.name, hint: s.state === "active" ? "active" : undefined }))]}
          onPick={(v) => run(`sprint → ${sprints.find((s) => s.id === v)?.name ?? "backlog"}`, (i) => ({ sprint: v, ...(v && i.column === "backlog" ? { column: "todo" as ColumnId } : !v && i.column === "todo" ? { column: "backlog" as ColumnId } : {}) }))}
          className="btn btn-sm">Sprint <Icon name="chevron" size={12} /></Picker>
      ) : <button className="btn btn-sm" disabled title="Sprints belong to one project; select issues from a single project">Sprint</button>}
      <Picker options={allLabels.map((l) => ({ value: l, label: l }))} onPick={(l) => run(`add label ${l}`, (i) => ({ labels: i.labels.includes(l) ? i.labels : [...i.labels, l] }))}
        onCreate={(t) => { const l = t.toLowerCase().replace(/\s+/g, "-"); run(`add label ${l}`, (i) => ({ labels: i.labels.includes(l) ? i.labels : [...i.labels, l] })); }} placeholder="Add a label…" className="btn btn-sm">+ Label</Picker>
      {labelsInSel.length > 0 && <Picker options={labelsInSel.map((l) => ({ value: l, label: l }))} onPick={(l) => run(`remove label ${l}`, (i) => ({ labels: i.labels.filter((x) => x !== l) }))} className="btn btn-sm">− Label</Picker>}
      {issues.some((i) => i.assignee !== me) && me && <button className="btn btn-sm" onClick={() => run("assignee → you", () => ({ assignee: getState().me }))}><Avatar id={me} size={18} title={false} /> Assign to me</button>}
      <div className="grow" />
      {busy ? <span className="muted small" role="status">Saving {n} in one transaction…</span> : <span className="muted small hide-sm">One transaction Bundle, If-Match per Task</span>}
      <button className="btn btn-sm" onClick={onClear}>Clear</button>
    </div>
  );
}
