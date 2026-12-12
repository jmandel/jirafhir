// Search-result snippets: a short piece of Markdown, as plain text, around the first query word.

/** Markdown as one line of plain text: link and image text kept, markup, comments and code blocks dropped. */
export const plain = (md: string) => md
  .replace(/<!--[\s\S]*?-->/g, " ").replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/```[\s\S]*?```/g, " ").replace(/^\s*(#{1,6}|>|[-+*]|\d+\.)\s+/gm, "").replace(/[`*~|]+|(^|\s)_+|_+(?=\s|$)/g, " ")
  .replace(/\s+/g, " ").trim();

/** The words of a query, for finding and marking them (punctuation dropped, one-letter words ignored). */
export const queryWords = (q: string) => q.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter((w) => w.length > 1);

/** About `width` characters of `text` around the first query word it contains (or its start). */
export function snippet(text: string, q: string, width = 140): string {
  const t = plain(text);
  const lower = t.toLowerCase();
  const at = Math.min(...queryWords(q).map((w) => lower.indexOf(w.toLowerCase())).filter((i) => i >= 0), Infinity);
  if (!isFinite(at) || at < width / 3) return t.length > width ? t.slice(0, width).replace(/\s\S*$/, "") + "…" : t;
  const from = t.lastIndexOf(" ", at - 30) + 1;
  const s = t.slice(from, from + width).replace(/\s\S*$/, "");
  return `…${s}${from + width < t.length ? "…" : ""}`;
}
