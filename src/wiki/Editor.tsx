// The Markdown source editor (CodeMirror 6) bound to the page's shared Yjs text (src/wiki/coedit.ts)
// with y-codemirror.next: everyone's typing appears live, others' cursors and selections show
// with their names, and undo only undoes your own changes. Line wrapping, Markdown highlighting
// (headings stand out, so the page's sections are easy to see) and the usual keyboard handling.
// Tab is left to move focus (Esc then Tab, or Tab directly), so keyboard users are never trapped.
import React, { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { markdown } from "@codemirror/lang-markdown";
import * as Y from "yjs";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import type { Awareness } from "y-protocols/awareness";

const theme = EditorView.theme({
  "&": { fontSize: "15px", color: "var(--text)", border: "1px solid var(--border-strong)", borderRadius: "4px", background: "var(--bg)", height: "100%" },
  "&.cm-focused": { outline: "2px solid var(--blue)", outlineOffset: "-1px" },
  // Prose in the page font (monospace made lines short and hard to read); code stays monospace.
  ".cm-scroller": { fontFamily: "inherit", fontSize: "15px", lineHeight: "24px", overflow: "auto" },
  ".cm-content": { padding: "10px 0", caretColor: "var(--text)" },
  ".cm-line": { padding: "0 12px" },
  // Others' cursors: always labelled with the name (colour is only a hint).
  ".cm-ySelectionInfo": { opacity: 1, fontFamily: "system-ui, sans-serif", fontSize: "11px", top: "-1.35em", borderRadius: "3px", padding: "0 4px", whiteSpace: "nowrap" },
  ".cm-ySelectionCaret": { borderLeftWidth: "2px" },
  ".cm-placeholder": { color: "var(--text-subtlest)" },
  ".cm-cursor": { borderLeftColor: "var(--text)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { background: "var(--selection)" },
});

/** Markdown marks, in theme colours: headings bold and larger (sections stand out), code monospace. */
const highlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "700", fontSize: "1.2em" },
  { tag: t.heading2, fontWeight: "700", fontSize: "1.12em" },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, color: "var(--blue)" },
  { tag: t.url, color: "var(--text-subtlest)" },
  { tag: t.monospace, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "0.88em" },
  { tag: [t.processingInstruction, t.meta, t.comment], color: "var(--text-subtlest)" },
  { tag: t.quote, color: "var(--text-subtle)" },
  { tag: t.contentSeparator, color: "var(--text-subtlest)" },
]);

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
          syntaxHighlighting(highlight),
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
