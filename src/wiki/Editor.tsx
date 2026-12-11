// The Markdown source editor (CodeMirror 6) bound to the page's shared Yjs text (src/wiki/coedit.ts)
// with y-codemirror.next: everyone's typing appears live, others' cursors and selections show
// with their names, and undo only undoes your own changes. Line wrapping, Markdown highlighting
// (headings stand out, so the page's sections are easy to see) and the usual keyboard handling.
// Tab is left to move focus (Esc then Tab, or Tab directly), so keyboard users are never trapped.
// Pasting or dropping images uploads them (src/binary/upload.ts): the placeholder and then the
// image go into the shared text, so every co-editor sees both.
import React, { useEffect, useRef, useState } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import * as Y from "yjs";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import type { Awareness } from "y-protocols/awareness";
import { imageFiles, pasteImages, type ImageTarget } from "../binary/upload";
import { placeholderInsert } from "../binary/model";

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

/** `imageContext`: what pasted images belong to (the page, "Composition/<page id>"). */
export function MarkdownSource({ ytext, awareness, label, onSave, imageContext }: { ytext: Y.Text; awareness: Awareness; label: string; onSave?: () => void; imageContext?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const save = useRef(onSave);
  save.current = onSave;
  const context = useRef(imageContext);
  context.current = imageContext;
  const [uploading, setUploading] = useState<string | null>(null);

  useEffect(() => {
    const undoManager = new Y.UndoManager(ytext);
    // The placeholder goes in at the cursor through the editor; the replacement goes straight into
    // the shared text, found by the placeholder's (unique) text, since positions move as people type.
    const images = (view: EditorView): ImageTarget => ({
      text: () => ytext.toString(),
      insert: (ph) => {
        const sel = view.state.selection.main;
        const ins = placeholderInsert(view.state.doc.toString(), sel.from, ph);
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: ins }, selection: { anchor: sel.from + ins.length }, userEvent: "input.paste" });
      },
      replace: (ph, md) => {
        const at = ytext.toString().indexOf(ph);
        if (at < 0) return false;
        ytext.doc!.transact(() => { ytext.delete(at, ph.length); if (md) ytext.insert(at, md); });
        return true;
      },
      status: setUploading,
    });
    const take = (view: EditorView, dt: DataTransfer | null, fromClipboard: boolean) => {
      const files = context.current ? imageFiles(dt) : [];
      if (!files.length) return false;
      pasteImages(files, fromClipboard, context.current!, images(view));
      return true;
    };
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
          EditorView.domEventHandlers({
            paste: (e, view) => { if (!take(view, e.clipboardData, true)) return false; e.preventDefault(); return true; },
            dragover: (e) => { if (context.current && e.dataTransfer?.types.includes("Files")) { e.preventDefault(); return true; } return false; },
            drop: (e, view) => {
              if (!context.current || !imageFiles(e.dataTransfer).length) return false;
              e.preventDefault();
              const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
              if (pos != null) view.dispatch({ selection: { anchor: pos } });
              return take(view, e.dataTransfer, false);
            },
          }),
          yCollab(ytext, awareness, { undoManager }),
        ],
      }),
    });
    return () => { v.destroy(); undoManager.destroy(); };
  }, [ytext, awareness]);

  return (
    <>
      <div className="wiki-source" ref={host} />
      {uploading && <div className="wiki-upload small" role="status">{uploading}</div>}
    </>
  );
}
