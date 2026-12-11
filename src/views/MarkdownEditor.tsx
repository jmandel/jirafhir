import React, { useEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "../markdown";
import { useStore } from "../store";
import { Avatar, TypeIcon } from "../ui";

/** Markdown textarea with Write / Preview, a small toolbar, and @person / #issue autocomplete. */
export function MarkdownEditor({ value, onChange, onSubmit, onCancel, project, placeholder = "Markdown supported", minRows = 4, autoFocus, id }: {
  value: string; onChange: (v: string) => void; onSubmit?: () => void; onCancel?: () => void; project?: string;
  placeholder?: string; minRows?: number; autoFocus?: boolean; id?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [caret, setCaret] = useState(0);
  const [hi, setHi] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const users = useStore((s) => s.users);
  const data = useStore((s) => s.data);

  // The trigger being typed just before the caret: "@jos" or "#sig-2" / "#render".
  const trigger = useMemo(() => {
    const m = value.slice(0, caret).match(/(?:^|[\s(])([@#])([\w.-]*)$/);
    return m ? { kind: m[1] as "@" | "#", q: m[2].toLowerCase(), from: caret - m[2].length - 1 } : null;
  }, [value, caret]);

  const items = useMemo(() => {
    if (!trigger || dismissed === trigger.from) return [];
    if (trigger.kind === "@") {
      return [...users.values()]
        .map((u) => ({ u, handle: u.login ?? (/\s/.test(u.name) ? null : u.name) }))
        .filter((x) => x.handle && (x.handle.toLowerCase().includes(trigger.q) || x.u.name.toLowerCase().includes(trigger.q)))
        .sort((a, b) => Number(!a.handle!.toLowerCase().startsWith(trigger.q)) - Number(!b.handle!.toLowerCase().startsWith(trigger.q)) || a.u.name.localeCompare(b.u.name))
        .slice(0, 8)
        .map((x) => ({ insert: `@${x.handle} `, node: <><Avatar id={x.u.id} size={20} title={false} /> <b>@{x.handle}</b> <span className="muted ellipsis">{x.u.name !== x.handle ? x.u.name : ""}</span></> }));
    }
    const issues = Object.values(data).flatMap((d) => [...d.issues.values()]);
    return issues
      .filter((i) => !trigger.q || i.key.toLowerCase().includes(trigger.q) || i.summary.toLowerCase().includes(trigger.q))
      .sort((a, b) => Number(a.project !== project) - Number(b.project !== project) || Number(!a.key.toLowerCase().startsWith(trigger.q)) - Number(!b.key.toLowerCase().startsWith(trigger.q)) || b.rank - a.rank)
      .slice(0, 8)
      .map((i) => ({ insert: `${i.key} `, node: <><TypeIcon type={i.type} /> <b className="mono">{i.key}</b> <span className="ellipsis">{i.summary}</span></> }));
  }, [trigger, dismissed, users, data, project]);
  useEffect(() => setHi(0), [trigger?.from, trigger?.q]);

  const apply = (next: string, selStart: number, selEnd = selStart) => {
    onChange(next);
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(selStart, selEnd); setCaret(selEnd); });
  };
  const accept = (ix: number) => {
    if (!trigger || !items[ix]) return;
    const ins = items[ix].insert;
    apply(value.slice(0, trigger.from) + ins + value.slice(caret), trigger.from + ins.length);
  };
  // Toolbar: wrap the selection, or prefix the selected lines.
  const wrap = (before: string, after = before, placeholderText = "text") => {
    const ta = ref.current!;
    const [s, e] = [ta.selectionStart, ta.selectionEnd];
    const sel = value.slice(s, e) || placeholderText;
    apply(value.slice(0, s) + before + sel + after + value.slice(e), s + before.length, s + before.length + sel.length);
  };
  const prefix = (p: string | ((n: number) => string)) => {
    const ta = ref.current!;
    const s = value.lastIndexOf("\n", ta.selectionStart - 1) + 1;
    const e = ta.selectionEnd;
    const lines = value.slice(s, e).split("\n").map((l, n) => (typeof p === "function" ? p(n) : p) + l).join("\n");
    apply(value.slice(0, s) + lines + value.slice(e), s + lines.length);
  };
  const TOOLS: [string, string, () => void][] = [
    ["B", "Bold (⌘B)", () => wrap("**")],
    ["I", "Italic (⌘I)", () => wrap("_")],
    ["</>", "Code", () => (value.slice(ref.current!.selectionStart, ref.current!.selectionEnd).includes("\n") ? wrap("```\n", "\n```", "code") : wrap("`"))],
    ["🔗", "Link", () => wrap("[", "](https://)", "link text")],
    ["•", "Bulleted list", () => prefix("- ")],
    ["1.", "Numbered list", () => prefix((n) => `${n + 1}. `)],
    ["☐", "Task list", () => prefix("- [ ] ")],
    ["❝", "Quote", () => prefix("> ")],
    ["#", "Reference an issue", () => wrap("#", "", "")],
    ["@", "Mention someone", () => wrap("@", "", "")],
  ];

  return (
    <div className="md-editor">
      <div className="md-bar">
        <div className="md-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "write"} className={tab === "write" ? "on" : ""} onClick={() => setTab("write")}>Write</button>
          <button type="button" role="tab" aria-selected={tab === "preview"} className={tab === "preview" ? "on" : ""} onClick={() => setTab("preview")}>Preview</button>
        </div>
        {tab === "write" && (
          <div className="md-tools">
            {TOOLS.map(([label, title, run]) => <button key={title} type="button" title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={run}>{label}</button>)}
          </div>
        )}
      </div>
      {tab === "write" ? (
        <div className="md-write">
          <textarea ref={ref} id={id} className="input" autoFocus={autoFocus} placeholder={placeholder} value={value}
            rows={Math.min(22, Math.max(minRows, value.split("\n").length + 1))}
            onChange={(e) => { onChange(e.target.value); setCaret(e.target.selectionStart); setDismissed(null); }}
            onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
            onKeyDown={(e) => {
              if (items.length) {
                if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % items.length); return; }
                if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + items.length) % items.length); return; }
                if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); accept(hi); return; }
                if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDismissed(trigger!.from); return; }
              }
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); onSubmit?.(); }
              else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") { e.preventDefault(); wrap("**"); }
              else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") { e.preventDefault(); wrap("_"); }
              else if (e.key === "Escape" && onCancel) { e.stopPropagation(); onCancel(); }
            }} />
          {items.length > 0 && (
            <div className="md-suggest" role="listbox">
              <div className="jql-suggest-h">{trigger!.kind === "@" ? "Mention" : "Reference an issue"}<span>↵ or Tab to insert · Esc to dismiss</span></div>
              {items.map((it, ix) => (
                <div key={ix} role="option" aria-selected={ix === hi} className={`md-opt ${ix === hi ? "hi" : ""}`} onMouseEnter={() => setHi(ix)} onMouseDown={(e) => { e.preventDefault(); accept(ix); }}>{it.node}</div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="md-preview">{value.trim() ? <Markdown text={value} project={project} /> : <span className="muted">Nothing to preview</span>}</div>
      )}
      <div className="md-help muted small">Markdown: **bold**, _italic_, `code`, lists, tables, task lists · <b>#</b> references an issue · <b>@</b> mentions someone</div>
    </div>
  );
}
