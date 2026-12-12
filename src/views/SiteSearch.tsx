// Full-text search across the site: issues, wiki pages, comments, forms and people, as parallel FHIR
// searches (docs/fhir-design.md, "Full-text search"). Issues, pages and forms carry all their text in
// their narrative (src/narrative.ts), so `_text`; comments are plain strings, so `_content`; people by
// name. Used by the search palette (⌘K) and the Search page.
import React, { useEffect, useState } from "react";
import { fhir } from "../fhir";
import { knownKind } from "../kinds";
import { taskToIssue } from "../model";
import { formTitle, versionNumber } from "../forms/model";
import { getState } from "../store";

export type HitKind = "Issues" | "Pages" | "Comments" | "Forms" | "People";
export const HIT_KINDS: HitKind[] = ["Issues", "Pages", "Comments", "Forms", "People"];
export interface Hit { kind: HitKind; id: string; title: string; context?: string; snippet?: string; href: string; hint?: string; done?: boolean }

const enc = encodeURIComponent;
const get = (path: string) => fhir("GET", path, undefined, {}, true).then((b: any) => (b.entry || []) as any[]).catch(() => []);
const resources = (es: any[], mode = "match") => es.filter((e) => (e.search?.mode ?? "match") === mode).map((e) => e.resource);

/** Markdown as one line of plain text, for snippets. */
export const plain = (md: string) => md
  .replace(/<!--[\s\S]*?-->/g, " ").replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/```[\s\S]*?```/g, " ").replace(/[`*_~>#|]+/g, " ").replace(/^\s*[-+]\s+/gm, "").replace(/\s+/g, " ").trim();

/** A short piece of `text` around the first query word it contains (or its start). */
export function snippet(text: string, q: string, width = 140): string {
  const t = plain(text);
  const words = q.toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter((w) => w.length > 1);
  const lower = t.toLowerCase();
  const at = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0), Infinity);
  if (!isFinite(at) || at < width / 3) return t.length > width ? t.slice(0, width).replace(/\s\S*$/, "") + "…" : t;
  const from = t.lastIndexOf(" ", at - 30) + 1;
  const s = t.slice(from, from + width).replace(/\s\S*$/, "");
  return `…${s}${from + width < t.length ? "…" : ""}`;
}

/** The query words in `text` set in bold (no colour: the match must read without hue). */
export function Marked({ text, q }: { text: string; q: string }) {
  const words = q.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter((w) => w.length > 1);
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p))}</>;
}

const pageText = (c: any): string => [c.title, ...(c.section || []).flatMap(function walk(s: any): string[] {
  return [s.title ?? "", ...(s.extension || []).map((e: any) => e.valueMarkdown ?? ""), ...(s.section || []).flatMap(walk)];
})].join("\n\n");

/** Run every search for `q` (at least 2 characters) in parallel; `per` results per kind. */
export async function searchSite(q: string, per = 6, kinds: HitKind[] = HIT_KINDS): Promise<Hit[]> {
  const v = enc(q.trim());
  const want = (k: HitKind) => kinds.includes(k);
  const spaceName = (key?: string) => getState().spaces.find((s) => s.key === key)?.name;
  const spaceOfGroup = (ref?: string) => getState().spaces.find((s) => `Group/${s.id}` === ref);
  const [tasks, pages, comments, formsText, formsContent, people] = await Promise.all([
    want("Issues") ? get(`Task?_text=${v}&_count=${per}&_sort=-_lastUpdated`) : [],
    want("Pages") ? get(`Composition?_text=${v}&status=final,amended&_count=${per}&_sort=-_lastUpdated`) : [],
    want("Comments") ? get(`Communication?_content=${v}&_count=${per}&_sort=-sent&_include=Communication:part-of`) : [],
    want("Forms") ? get(`Questionnaire?_text=${v}&_count=${per * 2}&_sort=-_lastUpdated`) : [],
    want("Forms") ? get(`Questionnaire?_content=${v}&_count=${per * 2}&_sort=-_lastUpdated`) : [],
    want("People") ? get(`Practitioner?name:contains=${v}&_count=${per}`) : [],
  ]);
  const out: Hit[] = [];
  for (const t of resources(tasks)) {
    const i = taskToIssue(t);
    out.push({ kind: "Issues", id: `t-${i.id}`, title: i.summary, hint: i.key, context: spaceName(i.space), snippet: i.description ? snippet(i.description, q) : undefined, href: `/browse/${i.key}`, done: i.column === "done" });
  }
  for (const c of resources(pages)) {
    const k = knownKind(c);
    out.push({ kind: "Pages", id: `p-${c.id}`, title: c.title ?? "Untitled page", context: spaceOfGroup(c.subject?.reference)?.name, snippet: snippet(pageText(c).replace(c.title ?? "", ""), q), href: k ? k.href(k.parse(c)) : `/pages/${c.id}` });
  }
  const included = new Map(resources(comments, "include").map((r) => [`${r.resourceType}/${r.id}`, r]));
  for (const m of resources(comments)) {
    const parentRef = m.partOf?.[0]?.reference as string | undefined;
    const parent = parentRef ? included.get(parentRef) : undefined;
    const k = parent && knownKind(parent);
    const x = k && k.parse(parent);
    const author = getState().users.get(m.sender?.reference?.replace("Practitioner/", ""))?.name;
    out.push({
      kind: "Comments", id: `c-${m.id}`,
      title: x ? `${k!.id === "issue" ? `${k!.key(x)} ` : ""}${k!.title(x)}` : parentRef ?? "Comment",
      context: author ? `${author} on this ${k ? k.name.toLowerCase() : "item"}` : undefined,
      snippet: snippet(m.payload?.[0]?.contentString ?? "", q),
      href: x ? k!.href(x) : `/fhir?q=${enc(`Communication/${m.id}`)}`,
    });
  }
  const forms = new Map<string, any>();
  for (const f of [...resources(formsText), ...resources(formsContent)]) {
    const key = f.url ?? f.id;
    if (!forms.has(key) || versionNumber(f) > versionNumber(forms.get(key))) forms.set(key, f);
  }
  for (const f of [...forms.values()].slice(0, per)) {
    out.push({ kind: "Forms", id: `f-${f.id}`, title: formTitle(f), hint: f.status === "active" ? undefined : f.status, snippet: f.description ? snippet(f.description, q) : undefined, href: `/forms/${f.id}` });
  }
  for (const p of resources(people)) {
    const name = p.name?.[0]?.text ?? [p.name?.[0]?.given?.join(" "), p.name?.[0]?.family].filter(Boolean).join(" ") ?? p.id;
    const login = getState().users.get(p.id)?.login;
    out.push({ kind: "People", id: `u-${p.id}`, title: name, hint: login ? `@${login}` : undefined, context: "their issues", href: `/issues?q=${enc(`assignee = ${p.id} OR reporter = ${p.id} ORDER BY updated DESC`)}` });
  }
  return out;
}

/** searchSite for `q`, debounced; `null` while the first answer is pending. */
export function useSiteSearch(q: string, per = 6, kinds: HitKind[] = HIT_KINDS): Hit[] | null {
  const [hits, setHits] = useState<Hit[] | null>([]);
  const key = kinds.join(",");
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setHits([]); return; }
    let live = true;
    const timer = setTimeout(() => { setHits((h) => (h?.length ? h : null)); searchSite(t, per, kinds).then((x) => live && setHits(x)); }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [q, per, key]);
  return hits;
}

/** One hit: title (with key or status hint) and where it is, then a one-line snippet. */
export function HitRow({ hit, q }: { hit: Hit; q: string }) {
  return (
    <div className="hit">
      <div className="hit-line">
        <span className="ellipsis hit-title">{hit.hint && hit.kind === "Issues" ? <span className={`mono hit-key ${hit.done ? "struck" : ""}`}>{hit.hint}</span> : null}<Marked text={hit.title} q={q} /></span>
        {hit.context && <span className="muted small nowrap hit-ctx">{hit.context}</span>}
        {hit.hint && hit.kind !== "Issues" && <span className="muted small mono nowrap">{hit.hint}</span>}
      </div>
      <div className="hit-snippet muted small ellipsis">{hit.snippet ? <Marked text={hit.snippet} q={q} /> : " "}</div>
    </div>
  );
}
