// The Markdown source editor (CodeMirror 6): line wrapping, undo history, Markdown highlighting
// (headings stand out, so the page's sections are easy to see) and the usual keyboard handling.
// Tab is left to move focus (Esc then Tab, or Tab directly), so keyboard users are never trapped.
import React, { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";

const theme = EditorView.theme({
  "&": { fontSize: "14px", border: "1px solid var(--border-input, #8590a2)", borderRadius: "4px", background: "var(--bg, #fff)", height: "100%" },
  "&.cm-focused": { outline: "2px solid var(--blue, #0c66e4)", outlineOffset: "-1px" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "21px", overflow: "auto" },
  ".cm-content": { padding: "10px 0", caretColor: "var(--text, #172b4d)" },
  ".cm-line": { padding: "0 12px" },
});

export function MarkdownSource({ value, onChange, label, onSave }: { value: string; onChange: (v: string) => void; label: string; onSave?: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const save = useRef(onSave);
  save.current = onSave;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { save.current?.(); return true; } }, ...defaultKeymap, ...historyKeymap]),
          markdown(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorView.lineWrapping,
          placeholderExt("Write the page in Markdown. ## headings make sections."),
          EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true" }),
          theme,
          EditorView.updateListener.of((u) => { if (u.docChanged) change.current(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, []);

  // Text replaced from outside (another person's draft was taken): load it, keeping the cursor in range.
  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === value) return;
    const head = Math.min(v.state.selection.main.head, value.length);
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, selection: { anchor: head } });
  }, [value]);

  return <div className="wiki-source" ref={host} />;
}
