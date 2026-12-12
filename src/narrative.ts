// Generated narratives that carry a resource's searchable text (docs/fhir-design.md, "Full-text
// search"). HAPI's `_content` indexes only `string` values; Markdown (an issue's description, a page's
// sections, a form's description) is not indexed, and `_text` reads only Resource.text. So every
// Task, Composition and Questionnaire written through the proxy or the scripts carries a narrative
// holding all its text: `_text=<word>` then finds a word anywhere in it.
//
// The narrative is plain escaped text in <p> and heading elements: no Markdown is rendered and no
// HTML from the Markdown passes through, so it is always valid, safe XHTML. Pure: shared by the
// browser, the proxy and the scripts.

const XHTML = "http://www.w3.org/1999/xhtml";
export const xmlEscape = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Markdown comments (template hints): kept in the source, never shown. */
export const stripHints = (md: string) => md.replace(/<!--[\s\S]*?-->[ \t]*\n?/g, "").replace(/\n{3,}/g, "\n\n").trim();

/** One block of a narrative: a heading level (1-6) or a paragraph (0) of plain text. */
export type Block = [level: number, text: string];

/** Markdown source as paragraph blocks (split on blank lines, hints dropped). */
export const paragraphs = (md: string | undefined): Block[] =>
  stripHints(md ?? "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => [0, p]);

/** A generated narrative of the blocks; `fallback` when there are none (a narrative's div can't be empty). */
export function narrativeOf(blocks: Block[], fallback = "(empty)") {
  const bs = blocks.filter(([, t]) => t.trim());
  const body = (bs.length ? bs : [[0, fallback] as Block]).map(([h, t]) => (h ? `<h${h}>${xmlEscape(t.trim())}</h${h}>` : `<p>${xmlEscape(t)}</p>`)).join("");
  return { status: "generated", div: `<div xmlns="${XHTML}">${body}</div>` };
}

/** An issue's narrative: summary, then the Markdown description. */
export function taskNarrative(t: any) {
  return narrativeOf([[0, t.description ?? ""], ...paragraphs(t.note?.[0]?.text)], t.identifier?.[0]?.value ?? "Task");
}

/** A form's narrative: title, then the Markdown description (item texts are strings, which `_content` already covers). */
export function questionnaireNarrative(q: any) {
  return narrativeOf([[1, q.title ?? q.name ?? ""], ...paragraphs(q.description)], "Form");
}

/**
 * Stamp the narrative of a Task or Questionnaire (in place) from its own text; any other resource is
 * left as it is. Compositions get theirs from withNarrative (src/wiki/model.ts).
 */
export function stampNarrative<T>(r: T): T {
  const x = r as any;
  if (x?.resourceType === "Task") x.text = taskNarrative(x);
  else if (x?.resourceType === "Questionnaire") x.text = questionnaireNarrative(x);
  return r;
}
