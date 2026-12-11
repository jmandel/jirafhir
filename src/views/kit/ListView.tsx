// A table of objects of any kind: chosen columns, sortable headers, optional multi-select,
// j/k (and arrow) row navigation and Enter to open. The caller owns the data, the sort and
// what "open" means; the issue navigator (Search.tsx) and a space's issue List use it.
import React, { useEffect, useRef, useState } from "react";
import { Icon, Picker } from "../../ui";

export interface Column<T> {
  id: string;
  /** Header text (short) and its name in the column chooser. */
  label: string;
  name: string;
  /** Sort key passed to onSort when the header is clicked; no sort key, no button. */
  sort?: string;
  /** The whole <td>, so a column can set its own class. */
  cell: (x: T) => React.ReactNode;
}

export type Selection = ReturnType<typeof useSelection>;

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


export function ListView<T>({ rows, columns, rowId, rowLabel, onOpen, sort, onSort, selection, onRowKey, className = "" }: {
  rows: T[];
  columns: Column<T>[];
  rowId: (x: T) => string;
  /** For the select checkbox's label ("Select SIG-23"). */
  rowLabel: (x: T) => string;
  onOpen: (x: T) => void;
  sort?: { field: string; dir: "asc" | "desc" } | null;
  onSort?: (field: string, dir: "asc" | "desc" | null) => void;
  /** Multi-select (shift-click for a range, ⌘-click or x to toggle); leave out for none. */
  selection?: Selection;
  /** Extra per-row keys (return true when handled). */
  onRowKey?: (e: React.KeyboardEvent, x: T) => boolean;
  className?: string;
}) {
  const rowSel = `table.${className.split(" ")[0] || "list-view"} tbody tr`;
  const all = rows.length > 0 && rows.every((x) => selection?.sel.has(rowId(x)));
  return (
    <div className="table-scroll"><table className={`issue-table list-view ${className} ${selection ? "with-sel" : ""}`}>
      <thead><tr>
        {selection && <th className="sel-cell"><SelectBox checked={all} label={`Select all ${rows.length} shown`} onToggle={() => (all ? selection.clear() : selection.set(rows.map(rowId)))} /></th>}
        {columns.map((col) => {
          const dir = col.sort && sort?.field === col.sort ? sort.dir : null;
          return col.sort && onSort
            ? <th key={col.id} className="sortable" aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined}>
                <button className="th-sort" title={`Sort by ${col.sort}`} onClick={() => onSort(col.sort!, dir)}>{col.label}{dir && <span className="sort-arrow">{dir === "asc" ? "▲" : "▼"}</span>}</button>
              </th>
            : <th key={col.id}>{col.label}</th>;
        })}
      </tr></thead>
      <tbody>
        {rows.map((x) => {
          const id = rowId(x);
          return (
            <tr key={id} tabIndex={0} data-issue-id={id} className={selection?.sel.has(id) ? "selected" : ""}
              onClick={(e) => { if (selection && (e.shiftKey || e.metaKey || e.ctrlKey)) { e.preventDefault(); selection.toggle(id, e.shiftKey); } else onOpen(x); }}
              onKeyDown={(e) => {
                if (onRowKey?.(e, x) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
                if (e.key === "Enter") { e.preventDefault(); onOpen(x); }
                else if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); moveFocus(e.currentTarget, rowSel, 1); }
                else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); moveFocus(e.currentTarget, rowSel, -1); }
                else if (e.key === "x" && selection) { e.preventDefault(); selection.toggle(id); }
              }}>
              {selection && <td className="sel-cell"><SelectBox checked={selection.sel.has(id)} label={`Select ${rowLabel(x)}`} onToggle={(range) => selection.toggle(id, range)} /></td>}
              {columns.map((col) => <React.Fragment key={col.id}>{col.cell(x)}</React.Fragment>)}
            </tr>
          );
        })}
      </tbody>
    </table></div>
  );
}

/** Column chooser; the choice is kept in localStorage under `storageKey`. */
export function ColumnChooser<T>({ all, cols, setCols, storageKey }: { all: Column<T>[]; cols: string[]; setCols: (c: string[]) => void; storageKey: string }) {
  const toggle = (id: string) => {
    const next = cols.includes(id) ? cols.filter((c) => c !== id) : all.map((c) => c.id).filter((c) => c === id || cols.includes(c));
    if (!next.length) return;
    setCols(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  };
  return (
    <Picker options={all.map((c) => ({ value: c.id, label: c.name }))} value={cols} multi search={false} onPick={toggle} className="btn btn-sm">
      Columns <Icon name="chevron" size={12} />
    </Picker>
  );
}
