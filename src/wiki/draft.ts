// Drafts and publishing: the one module that writes a page's content (E4 adds real-time co-editing
// on top of this).
//
//   getDraft(pageId)                  the page's shared draft (Composition/<page id>-draft), if any
//   saveDraft(page, content, base?)   PUT the draft: a new one, or `base` (the version this editor
//                                     last read or wrote) under If-Match. A 409 means someone else
//                                     saved the draft in between. The proxy adds the editor to the
//                                     draft's author[] (its contributors).
//   publishDraft(page, draft)         POST Composition/<page id>/$publish (If-Match: the draft's
//                                     version): the proxy copies the draft into the page as a new
//                                     version, deletes the draft, and records a Provenance naming
//                                     the publisher and every contributor, in one transaction
//   discardDraft(draft)               DELETE the draft
//   useDraft(page)                    the editor's state: Markdown and title, debounced autosave,
//                                     conflicts, publish and discard
import { useCallback, useEffect, useRef, useState } from "react";
import { FhirError, fhir, searchAll } from "../fhir";
import { compositionToPage, contentOf, draftComposition, draftIdOf, markdownToSections, sectionsToMarkdown, type Page, type PageContent } from "./model";

export async function getDraft(pageId: string): Promise<Page | undefined> {
  const [c] = await searchAll(`Composition?_id=${draftIdOf(pageId)}`, true);
  return c ? compositionToPage(c) : undefined;
}

export async function saveDraft(page: Page, content: PageContent, base?: Page): Promise<Page> {
  const body = draftComposition(page.raw, content, base?.raw);
  return compositionToPage(await fhir("PUT", `Composition/${draftIdOf(page.id)}`, body, base?.versionId ? { "if-match": `W/"${base.versionId}"` } : {}));
}

export async function publishDraft(page: Page, draft: Page): Promise<Page> {
  return compositionToPage(await fhir("POST", `Composition/${page.id}/$publish`, undefined, draft.versionId ? { "if-match": `W/"${draft.versionId}"` } : {}));
}

export async function discardDraft(draft: Page) {
  await fhir("DELETE", `Composition/${draft.id}`);
}

/** The page's content as the editor shows it: a title and one Markdown text. */
export const toText = (c: PageContent) => sectionsToMarkdown(c.sections);
export const fromText = (page: Page, title: string, markdown: string): PageContent => ({ ...contentOf(page), title: title.trim() || page.title, sections: markdownToSections(markdown) });
const sameText = (a: { title: string; markdown: string }, b: { title: string; markdown: string }) => a.title.trim() === b.title.trim() && a.markdown.trim() === b.markdown.trim();

export type DraftStatus = "loading" | "clean" | "unsaved" | "saving" | "saved" | "conflict" | "error";
const AUTOSAVE_MS = 800;

/** Editing a page: the draft (or the page, when it has none) as text, saved as the draft as you type. */
export function useDraft(page?: Page) {
  const [status, setStatus] = useState<DraftStatus>("loading");
  const [text, setTextState] = useState({ title: "", markdown: "" });
  const [draft, setDraft] = useState<Page>();
  const [theirs, setTheirs] = useState<Page>();
  const [error, setError] = useState<string>();
  const saved = useRef({ title: "", markdown: "" }); // what the draft (or the page) holds now
  const base = useRef<Page | undefined>(undefined);
  const latest = useRef(text);
  const busy = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!page) return;
    let on = true;
    setStatus("loading");
    getDraft(page.id).then((d) => {
      if (!on) return;
      const t = { title: (d ?? page).title, markdown: toText(d ?? page) };
      base.current = d; saved.current = t; latest.current = t;
      setDraft(d); setTextState(t); setStatus("clean");
    }, (e) => { if (on) { setError(e.message); setStatus("error"); } });
    return () => { on = false; clearTimeout(timer.current); };
  }, [page?.id, page?.versionId]);

  const save = useCallback(async (): Promise<void> => {
    if (!page) return;
    if (busy.current) { await busy.current; return save(); }
    const t = latest.current;
    if (sameText(t, saved.current)) { setStatus((s) => (s === "unsaved" ? "saved" : s)); return; }
    setStatus("saving");
    busy.current = (async () => {
      try {
        const d = await saveDraft(page, fromText(page, t.title, t.markdown), base.current);
        base.current = d; saved.current = t;
        setDraft(d); setError(undefined);
        setStatus(sameText(latest.current, t) ? "saved" : "unsaved");
      } catch (e: any) {
        if (e instanceof FhirError && (e.status === 409 || e.status === 412)) {
          setTheirs(await getDraft(page.id));
          setStatus("conflict");
        } else { setError(e.message); setStatus("error"); }
      }
    })();
    try { await busy.current; } finally { busy.current = null; }
    if (!sameText(latest.current, saved.current) && !timer.current) schedule();
  }, [page?.id, page?.versionId]);

  const schedule = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = undefined; save(); }, AUTOSAVE_MS);
  };

  const setText = (patch: Partial<{ title: string; markdown: string }>) => {
    const t = { ...latest.current, ...patch };
    latest.current = t;
    setTextState(t);
    if (status === "conflict") return; // wait until the person picks a version
    setStatus(sameText(t, saved.current) ? "clean" : "unsaved");
    schedule();
  };

  /** After a conflict: keep this editor's text (save it over theirs) or take theirs. */
  const resolve = async (keep: "mine" | "theirs") => {
    const t = theirs;
    base.current = t; setDraft(t); setTheirs(undefined);
    const theirText = t ? { title: t.title, markdown: toText(t) } : { title: page!.title, markdown: toText(page!) };
    saved.current = theirText;
    if (keep === "theirs") { latest.current = theirText; setTextState(theirText); setStatus("clean"); return; }
    setStatus("unsaved");
    await save();
  };

  /** Save what is typed, then publish the draft. Returns the page's new version. */
  const publish = async (): Promise<Page | undefined> => {
    clearTimeout(timer.current); timer.current = undefined;
    await save();
    if (!base.current) return undefined;
    const p = await publishDraft(page!, base.current);
    base.current = undefined;
    return p;
  };

  const discard = async () => {
    clearTimeout(timer.current); timer.current = undefined;
    if (busy.current) await busy.current;
    if (base.current) await discardDraft(base.current);
    base.current = undefined;
  };

  /** Whether there is anything to publish (a saved draft, or unsaved text). */
  const changed = Boolean(draft) || !sameText(text, { title: page?.title ?? "", markdown: page ? toText(page) : "" });
  return { status, text, setText, draft, theirs, error, resolve, publish, discard, save, changed };
}
