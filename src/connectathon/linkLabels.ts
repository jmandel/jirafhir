// Link labels by what the link is (from its URL), not "Spec 2". Pure; used by pages.ts.
import type { LinkRef } from "./model";

const MAX = 40;
const GENERIC = /^(here|link|click here|this|url|spec|specification|zulip|website|page)$/i;
const URLISH = /^(https?:\/\/|www\.)|^[\w-]+(\.[\w-]+)+(\/|$)/i;

/** A scheme-less "build.fhir.org/ig/…" gets https://; anything else is returned as is. */
export function fullUrl(url: string) {
  return /^[a-z][a-z0-9+.-]*:/i.test(url) || !/^[\w-]+(\.[\w-]+)+(\/|$)/.test(url) ? url : `https://${url}`;
}

/** The page's own text, if it says something (not a URL, not "here"). */
export function ownText(text?: string) {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t && !URLISH.test(t) && !GENERIC.test(t) ? t : undefined;
}
/** The page's own text, if it says something and is short enough for a label. */
export const meaningful = (text?: string) => { const t = ownText(text); return t && t.length <= MAX ? t : undefined; };

/** Same link: ignoring http/https, www., a trailing slash or index.html, and the fragment (except Zulip's #narrow). */
export function normalizeUrl(url: string) {
  try {
    const u = new URL(fullUrl(url));
    const keepHash = /^#narrow\//.test(u.hash);
    const path = u.pathname.replace(/\/index\.html?$/i, "/").replace(/^\/login\/?$/, "/").replace(/\/+$/, "");
    return `${u.hostname.replace(/^www\./, "").toLowerCase()}${path}${u.search}${keepHash ? u.hash.replace(/\/+$/, "") : ""}`;
  } catch {
    return url.trim();
  }
}

const host = (u: URL) => u.hostname.replace(/^www\./, "").toLowerCase();
const parse = (url: string) => { try { return new URL(fullUrl(url)); } catch { return undefined; } };

/** What a link is, from its URL; else the page's text if meaningful; else the host name. */
export function linkLabel(url: string, text?: string): string {
  const u = parse(url);
  if (!u) return meaningful(text) ?? url;
  const h = host(u), p = u.pathname;
  if (h === "build.fhir.org" && /^\/ig\/[^/]+\/[^/]+/.test(p)) return "IG (CI build)";
  if (h === "hl7.org" && /^\/fhir\/[a-z]{2}\/[^/]+/i.test(p)) return "IG (published)";
  const pss = h === "jira.hl7.org" && /\/browse\/(PSS-\d+)/i.exec(p);
  if (pss) return `Project proposal ${pss[1].toUpperCase()}`;
  if (h === "chat.fhir.org") return "Zulip";
  if (h === "confluence.hl7.org") return /^\/download\/attachments\//.test(p) ? "Confluence attachment" : "Confluence page";
  if (h === "github.com") return "GitHub";
  return meaningful(text) ?? h;
}

const shorten = (s: string) => (s.length <= MAX ? s : `${s.slice(0, MAX).replace(/\s+\S*$/, "")}…`);
/** Zulip's "#narrow/channel/123-name/topic/A.20B" encoding: ".20" is a space. */
const zulipText = (s: string) => { try { return decodeURIComponent(s.replace(/\.([0-9A-F]{2})/g, "%$1")); } catch { return s; } };

/** Something in the URL that tells two links with the same label apart. */
function urlHint(url: string): string | undefined {
  const u = parse(url);
  if (!u) return undefined;
  const h = host(u), seg = u.pathname.split("/").filter(Boolean);
  if (h === "chat.fhir.org") {
    const m = /(?:stream|channel)\/\d+-([^/]+)(?:\/topic\/([^/]+))?/.exec(u.hash);
    return m ? zulipText(m[2] ?? m[1]) : undefined;
  }
  if (h === "build.fhir.org" && seg[0] === "ig") return seg[2];
  if (h === "hl7.org" && seg[0] === "fhir") return seg[2];
  if (h === "confluence.hl7.org") { const i = seg.indexOf("pages"); return seg[i + 2] ? decodeURIComponent(seg[i + 2].replace(/\+/g, " ")) : undefined; }
  if (h === "github.com") return seg.slice(0, 2).join("/") || undefined;
  const last = seg.filter((s) => !/^(index\.html?|en|v?\d[\w.-]*|STU[\d.]*)$/i.test(s)).pop();
  return last && decodeURIComponent(last);
}

export interface LabelledLink { label: string; url: string; title?: string }

/**
 * The links row: one entry per URL (first wins), each labelled by what it is. Links that would share a
 * label get a hint after a colon: the page's own text (shortened), else something from the URL, else a number.
 * A link marked `fixed` (the track's own Confluence page) keeps its label; the others make way.
 */
export function labelLinks(xs: (LinkRef & { fixed?: string })[]): LabelledLink[] {
  const seen = new Set<string>();
  const items = xs.filter((x) => x.url && !seen.has(normalizeUrl(x.url)) && seen.add(normalizeUrl(x.url))).map((x) => {
    const url = fullUrl(x.url!);
    return { url, title: x.label, fixed: x.fixed, base: x.fixed ?? linkLabel(url, x.label), label: "" };
  });
  const groups = new Map<string, typeof items>();
  for (const it of items) groups.set(it.base, [...(groups.get(it.base) || []), it]);
  for (const [base, group] of groups) {
    if (group.length === 1) { group[0].label = base; continue; }
    const used = new Set(group.filter((it) => it.fixed).map((it) => (it.label = base)));
    for (const it of group.filter((it) => !it.fixed)) {
      const own = ownText(it.title);
      const hints = [own && own.toLowerCase() !== base.toLowerCase() ? own : undefined, urlHint(it.url)].filter(Boolean).map((h) => `${base}: ${shorten(h!)}`);
      let label = hints.find((l) => !used.has(l));
      for (let n = 1; !label; n++) { const l = n === 1 ? base : `${base} ${n}`; if (!used.has(l)) label = l; }
      used.add((it.label = label));
    }
  }
  return items.map(({ label, url, title }) => ({ label, url, ...(title && title !== label ? { title } : {}) }));
}
