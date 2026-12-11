// The Markdown source editor (CodeMirror 6) bound to the page's shared Yjs text (src/wiki/coedit.ts)
// with y-codemirror.next: everyone's typing appears live, others' cursors and selections show
// with their names, and undo only undoes your own changes. Line wrapping, Markdown highlighting
// (headings stand out, so the page's sections are easy to see) and the usual keyboard handling.
// Tab is left to move focus (Esc then Tab, or Tab directly), so keyboard users are never trapped.
import React, { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import * as Y from "yjs";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import type { Awareness } from "y-protocols/awareness";

const theme = EditorView.theme({
  "&": { fontSize: "14px", border: "1px solid var(--border-input, #8590a2)", borderRadius: "4px", background: "var(--bg, #fff)", height: "100%" },
  "&.cm-focused": { outline: "2px solid var(--blue, #0c66e4)", outlineOffset: "-1px" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "21px", overflow: "auto" },
  ".cm-content": { padding: "10px 0", caretColor: "var(--text, #172b4d)" },
  ".cm-line": { padding: "0 12px" },
  // Others' cursors: always labelled with the name (colour is only a hint).
  ".cm-ySelectionInfo": { opacity: 1, fontFamily: "system-ui, sans-serif", fontSize: "11px", top: "-1.35em", borderRadius: "3px", padding: "0 4px", whiteSpace: "nowrap" },
  ".cm-ySelectionCaret": { borderLeftWidth: "2px" },
});

export function MarkdownSource({ ytext, awareness, label, onSave }: { ytext: Y.Text; awareness: Awareness; label: string; onSave?: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const save = useRef(onSave);
  save.current = onSave;

  useEffect(() => {
    const undoManager = new Y.UndoManager(ytext);
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { save.current?.(); return true; } }, ...yUndoManagerKeymap, ...defaultKeymap]),
          markdown(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorView.lineWrapping,
          placeholderExt("Write the page in Markdown. ## headings make sections."),
          EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true" }),
          theme,
          yCollab(ytext, awareness, { undoManager }),
        ],
      }),
    });
    return () => { v.destroy(); undoManager.destroy(); };
  }, [ytext, awareness]);

  return <div className="wiki-source" ref={host} />;
}
