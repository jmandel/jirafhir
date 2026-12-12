// Confluence storage format (XHTML with ac:/ri:/at: elements) -> Stoke page Markdown
// (docs/confluence-port.md). Pure: the importer (scripts/port-confluence.ts) gives it a context that
// resolves pages, people and attachments; it returns the Markdown, the page properties found in
// `details` macros, and a note for everything it approximated or dropped.
//
// Parsing: htmlparser2 in XML mode (storage is XHTML: namespaced tags, self-closing elements,
// CDATA bodies), with HTML entities (&nbsp;, &rsquo;, …) decoded by `entities` afterwards, since
// XML mode decodes only the five XML ones.
import { parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import { decodeHTML } from "entities";

export type Grade = "exact" | "approximate" | "lossy" | "dropped";
export const GRADES: Grade[] = ["exact", "approximate", "lossy", "dropped"];
/** One thing in the source and how it was carried over. `what` is a stable code (macro:jira, table:merged-cells, …). */
export interface PortNote { what: string; grade: Grade; detail?: string }

export interface PageRef { title: string; spaceKey?: string }
export interface ConvertContext {
  /** The Confluence page being converted (for relative references). */
  pageId?: string; spaceKey?: string; title?: string;
  /** The Stoke title of an imported page, or undefined if the page is not imported. */
  page?: (ref: PageRef) => string | undefined;
  /** The Stoke title of an imported page by Confluence page id. */
  pageById?: (id: string) => string | undefined;
  /** A Confluence user (by user key or username): the @handle to write, and the display name. */
  user?: (ref: { userKey?: string; username?: string }) => { handle?: string; name: string } | undefined;
  /** An attachment by file name (on this page unless `page` is given): where it can be read now. */
  attachment?: (ref: { filename: string; page?: PageRef }) => { url: string; image?: boolean; size?: number } | undefined;
  /** This page's attachments, for the `attachments` macro. */
  attachments?: () => { filename: string; url: string; size?: number }[];
  /** A Confluence space key -> the Stoke space key, if the space is imported. */
  space?: (key: string) => string | undefined;
  /** A vote macro's results, by title (from the rendered page: the plugin keeps them outside the storage format). */
  vote?: (title: string) => VoteResult | undefined;
  /** Jira issue snapshot captured at export time (summary, status), if any. */
  jira?: (key: string) => { summary?: string; status?: string } | undefined;
  /** Is this Jira key an issue Stoke has (its project is a mirrored tracker)? Then it is written as a bare key: a live reference. */
  issueKey?: (key: string) => boolean;
  /** A JQL table -> an `issues` list: the query, ORDER BY and columns in Stoke's language, or why not. */
  jql?: (jql: string, columns?: string) => { query: string; order?: string; show: string[]; dropped: string[] } | { error: string };
  confluenceBase?: string; jiraBase?: string;
  /** Converting a template: placeholders and template variables become hints. */
  template?: boolean;
}
export interface Converted {
  markdown: string;
  /** From `details` macros: "Key: value" pairs, in order (keys cleaned, duplicates suffixed). */
  properties: { key: string; value: string }[];
  notes: PortNote[];
}

const CONFLUENCE = "https://confluence.hl7.org", JIRA = "https://jira.hl7.org";
const EMBED_FENCE = /^```(issues|pages|actions|responses|forms|people)\b/;

// ---------- DOM helpers ----------
const isEl = (n: ChildNode | undefined): n is Element => !!n && (n as any).type !== "text" && (n as any).type !== "comment" && (n as any).type !== "cdata" && "name" in (n as any);
const kids = (n: Element): ChildNode[] => (n.children || []) as ChildNode[];
const kidEls = (n: Element, name?: string) => kids(n).filter((c): c is Element => isEl(c) && (!name || c.name === name));
const child = (n: Element, name: string) => kidEls(n, name)[0];
const attr = (n: Element | undefined, a: string) => (n?.attribs?.[a] !== undefined ? decodeHTML(n.attribs[a]) : undefined);
/** All text under a node (CDATA included), entities decoded. */
function textOf(n: ChildNode): string {
  const t = (n as any).type;
  if (t === "text") return decodeHTML((n as any).data);
  if (t === "cdata") return kidsText(n as any);
  if (t === "comment") return "";
  return kidsText(n as Element);
}
const kidsText = (n: Element): string => kids(n).map(textOf).join("");
/** A macro's parameters: name -> element (for rich values like ri:page) and text. */
function params(m: Element): Map<string, Element> {
  const out = new Map<string, Element>();
  for (const p of kidEls(m, "ac:parameter")) out.set(attr(p, "ac:name") ?? "", p);
  return out;
}
const param = (m: Element, name: string) => { const p = params(m).get(name); return p ? kidsText(p).trim() : undefined; };
const descendants = (n: Element, name: string): Element[] => kidEls(n).flatMap((c) => (c.name === name ? [c, ...descendants(c, name)] : descendants(c, name)));

// ---------- Markdown helpers ----------
/** Escape text so Markdown shows it as written (inline; line-start rules are handled per block). */
export function escapeText(s: string, inCell = false): string {
  let out = s.replace(/\\/g, "\\\\").replace(/([*`[\]])/g, "\\$1")
    .replace(/(^|[^\w])_|_(?=[^\w]|$)/g, (m) => m.replace("_", "\\_"))
    .replace(/&(?=#?\w+;)/g, "&amp;")
    .replace(/<(?=[A-Za-z/!?])/g, "&lt;");
  if (/~[^~]*~/.test(out)) out = out.replace(/~/g, "\\~");
  if (inCell) out = out.replace(/\|/g, "\\|");
  return out;
}
/** Escape what would start a block at the beginning of a line (heading, quote, list, setext rule). */
function escapeLineStarts(md: string): string {
  return md.split("\n").map((l) => {
    const t = l.replace(/^[ \t]+/, "");
    if (/^(#{1,6}(\s|$)|>|[-+*]\s|\d{1,9}[.)]\s)/.test(t)) return t.replace(/^(\d{1,9})([.)])/, "$1\\$2").replace(/^([#>+*-])/, "\\$1");
    if (/^(=+|-{3,})\s*$/.test(t)) return "\\" + t;
    return t;
  }).join("\n");
}
const fence = (body: string, lang = "") => {
  const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${body.replace(/\n+$/, "")}\n${f}`;
};
/** Code on one line (inside a table cell or a property value). */
const inlineCode = (s: string) => {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t) return "";
  const ticks = "`".repeat(Math.max(1, ...[...t.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${ticks}${/^`|`$/.test(t) ? ` ${t} ` : t}${ticks}`.replace(/\|/g, "\\|");
};
const indent = (s: string, pad: string) => s.split("\n").map((l) => (l ? pad + l : l)).join("\n");
const quote = (s: string) => s.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
/** Wrap inline Markdown in a marker, keeping surrounding whitespace outside (`** x**` is not bold). */
function wrap(inner: string, mark: string, close = mark) {
  const m = /^((?:\s|<br>)*)([\s\S]*?)((?:\s|<br>)*)$/.exec(inner)!;
  if (!m[2]) return inner;
  if (m[2].startsWith(mark) && m[2].endsWith(close) && m[2].length > mark.length + close.length && !m[2].slice(mark.length, -close.length).includes(mark)) return inner; // <b><b>x</b></b>
  return `${m[1]}${mark}${m[2]}${close}${m[3]}`;
}

// ---------- the converter ----------
const BLOCK_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "pre", "blockquote", "hr", "div", "ac:task-list", "ac:layout", "ac:layout-section", "ac:layout-cell", "section", "center", "dl", "ac:adf-extension"]);
/** Macros that sit inside a line of text. */
const INLINE_MACROS = new Set(["jira", "status", "status-handy", "anchor", "view-file", "viewpdf", "viewdoc", "viewppt", "viewxls", "profile", "profile-picture", "auibutton", "button-handy", "multimedia", "lozenge", "mention", "date"]);
const isBlock = (n: ChildNode) => isEl(n) && (BLOCK_TAGS.has(n.name) || (n.name === "ac:structured-macro" && !isInlineMacro(n)) || n.name === "ac:macro");
function isInlineMacro(m: Element) {
  const name = attr(m, "ac:name") ?? "";
  if (name === "jira") return !!param(m, "key") && !param(m, "jqlQuery");
  return INLINE_MACROS.has(name);
}

export function convertStorage(xhtml: string, ctx: ConvertContext = {}): Converted {
  const doc = parseDocument(xhtml, { xmlMode: true, recognizeCDATA: true, recognizeSelfClosing: true, decodeEntities: false });
  const notes: PortNote[] = [];
  const note = (what: string, grade: Grade, detail?: string) => notes.push({ what, grade, ...(detail ? { detail } : {}) });
  const properties: { key: string; value: string }[] = [];
  const cBase = ctx.confluenceBase ?? CONFLUENCE, jBase = ctx.jiraBase ?? JIRA;
  const root = doc as unknown as Element;

  // Heading levels: the shallowest heading used becomes ## (Stoke's section level).
  // A shallowest level used only once or twice above many headings of the next level (minutes
  // templates end with one "h1 Action Items" after eight h2s) is treated as that level's peer.
  const inTable = (e: Element): boolean => { for (let p = e.parent as Element | null; p; p = p.parent as Element | null) if (p.name === "td" || p.name === "th") return true; return false; };
  const counts = ["h1", "h2", "h3", "h4", "h5", "h6"].map((h) => descendants(root, h).filter((e) => !inTable(e)).length);
  let top = counts.findIndex((n) => n > 0) + 1 || 2;
  if (top < 6 && counts[top - 1] <= 2 && counts[top] >= 2 * counts[top - 1] + 1) top++;
  const level = (n: number) => Math.min(6, Math.max(2, n - top + 2));

  let inCell = 0, inHeading = 0, inTask = 0;
  /** Live lists found inside a list item, written after the list (see list()). */
  const hoisted: string[] = [];
  let styleNoted = false;

  const confluencePageUrl = (ref: PageRef) => `${cBase}/display/${encodeURIComponent(ref.spaceKey ?? ctx.spaceKey ?? "")}/${encodeURIComponent(ref.title).replace(/%20/g, "+")}`;
  const pageRefOf = (el: Element | undefined): PageRef | undefined => {
    const t = attr(el, "ri:content-title");
    return t ? { title: t, spaceKey: attr(el, "ri:space-key") ?? ctx.spaceKey } : undefined;
  };
  /** `[[Title]]` for an imported page, else a Markdown link to Confluence. */
  function pageLink(ref: PageRef, label?: string, anchor?: string): string {
    const t = ctx.page?.(ref);
    const shown = (label ?? "").trim();
    if (t) {
      if (/[[\]|\n]/.test(t)) { note("link:page-title-brackets", "approximate", t); return escapeText(shown || t, inCell > 0); }
      const target = anchor ? `${t}#${anchor}` : t;
      if (shown && shown !== t && shown !== target) note("link:label", "approximate", `"${shown}" -> [[${t}]]`);
      if (anchor) note("link:anchor", "approximate", anchor);
      return `[[${target}]]`;
    }
    note("link:page-not-imported", "approximate", ref.title);
    return `[${escapeText(shown || ref.title, inCell > 0)}](${confluencePageUrl(ref)}${anchor ? `#${encodeURIComponent(anchor)}` : ""})`;
  }
  function mention(u: Element): string {
    const key = attr(u, "ri:userkey"), username = attr(u, "ri:username");
    const p = ctx.user?.({ userKey: key, username });
    if (p?.handle) { note("mention", "exact"); return `@${p.handle}`; }
    if (p?.name) { note("mention:unresolved", "approximate", p.name); return escapeText(p.name, inCell > 0); }
    note("mention:unknown-user", "lossy", key ?? username);
    return "(unknown user)";
  }
  function attachmentLink(a: Element, label?: string): string {
    const filename = attr(a, "ri:filename") ?? "attachment";
    const pg = pageRefOf(child(a, "ri:page"));
    const hit = ctx.attachment?.({ filename, page: pg });
    const shown = escapeText((label ?? "").trim() || filename, inCell > 0);
    if (hit) { note("attachment:link", hit.url.includes("/fhir/Binary/") ? "exact" : "approximate", filename); return `[${shown}](${hit.url})`; }
    note("attachment:missing", "lossy", filename);
    return shown;
  }
  function confluenceUrlToLink(href: string, label: string): string | undefined {
    let m = /^(?:https?:\/\/confluence\.hl7\.org)?\/(?:spaces\/[^/]+\/pages|pages\/viewpage\.action\?pageId=)\/?(\d+)/.exec(href)
      ?? /^(?:https?:\/\/confluence\.hl7\.org)?\/pages\/viewpage\.action\?(?:.*&)?pageId=(\d+)/.exec(href)
      ?? /^(?:https?:\/\/confluence\.hl7\.org)?\/x\/([A-Za-z0-9_-]+)$/.exec(href);
    if (m && /^\d+$/.test(m[1])) {
      const t = ctx.pageById?.(m[1]);
      if (t && !/[[\]|\n]/.test(t)) { const anchor = /#(.+)$/.exec(href)?.[1]; if (label && label !== t && label !== href) note("link:label", "approximate", `"${label}" -> [[${t}]]`); note("link:confluence-url", "exact"); return `[[${t}${anchor ? `#${decodeURIComponent(anchor).replace(/^[^-]+-/, "")}` : ""}]]`; }
      return undefined;
    }
    m = /^(?:https?:\/\/confluence\.hl7\.org)?\/display\/([^/?#]+)\/([^?#]+)/.exec(href);
    if (m) {
      const title = decodeURIComponent(m[2].replace(/\+/g, " "));
      const t = ctx.page?.({ title, spaceKey: decodeURIComponent(m[1]) });
      if (t && !/[[\]|\n]/.test(t)) { note("link:confluence-url", "exact"); return `[[${t}]]`; }
    }
    return undefined;
  }

  // ----- inline -----
  function inline(nodes: ChildNode[]): string {
    return nodes.map(inlineNode).join("");
  }
  function inlineNode(n: ChildNode): string {
    const t = (n as any).type;
    if (t === "text") return escapeText(decodeHTML((n as any).data).replace(/[\s ]+/g, " "), inCell > 0);
    if (t === "cdata") return escapeText(kidsText(n as any), inCell > 0);
    if (t === "comment") return "";
    const el = n as Element;
    switch (el.name) {
      case "strong": case "b": return wrap(inline(kids(el)), "**");
      case "em": case "i": case "cite": return wrap(inline(kids(el)), "*");
      case "s": case "del": case "strike": return wrap(inline(kids(el)), "~~");
      case "u": case "ins": note("style:underline", "approximate"); return inline(kids(el));
      case "sup": case "sub": return wrap(inline(kids(el)), `<${el.name}>`, `</${el.name}>`);
      case "code": case "tt": case "kbd": {
        const s = kidsText(el).replace(/\s+/g, " ");
        if (!s.trim()) return s;
        const ticks = "`".repeat(Math.max(1, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
        return `${ticks}${s.startsWith("`") || s.endsWith("`") ? ` ${s} ` : s}${ticks}`.replace(/\|/g, inCell ? "\\|" : "|");
      }
      case "br": return inCell || inHeading ? (inHeading ? " " : "<br>") : "\n";
      case "span": case "font": case "small": case "big": case "q": case "abbr": case "label": {
        const style = attr(el, "style") ?? "";
        if (!styleNoted && /(?:^|;)\s*(?:color|background)/.test(style) && !/var\(--ds-text,\s*#(?:333333|172b4d)\)/i.test(style)) { styleNoted = true; note("style:color", "approximate"); }
        return inline(kids(el));
      }
      case "a": {
        const href = attr(el, "href") ?? "";
        const label = inline(kids(el)).trim();
        if (!href || href.startsWith("#")) { if (attr(el, "name") && !label) return ""; return label; }
        const conf = confluenceUrlToLink(href, kidsText(el).trim());
        if (conf) return conf;
        const plain = kidsText(el).trim();
        if (!label || plain === href) return href.replace(/[()]/g, (c) => encodeURIComponent(c));
        return `[${label}](${href.replace(/[() ]/g, (c) => encodeURIComponent(c))})`;
      }
      case "img": { const src = attr(el, "src") ?? ""; note("image:url", "approximate"); return src ? `![${escapeText(attr(el, "alt") ?? "")}](${src})` : ""; }
      case "time": {
        const d = attr(el, "datetime") ?? kidsText(el);
        note("date-chip", "approximate");
        return inTask ? `by ${d}` : d;
      }
      case "ac:link": return acLink(el);
      case "ac:image": return acImage(el);
      case "ac:emoticon": {
        note("emoticon", "exact");
        const fb = attr(el, "ac:emoji-fallback");
        if (fb && !/^:/.test(fb)) return fb;
        return EMOTICONS[attr(el, "ac:name") ?? ""] ?? "";
      }
      case "ac:placeholder": {
        if (ctx.template) { note("placeholder:hint", "exact"); return `<!-- ${kidsText(el).replace(/--/g, "–").trim()} -->`; }
        return ""; // not shown in a page's view either
      }
      case "at:var": note("template-variable", "approximate"); return `<!-- ${attr(el, "at:name") ?? "variable"} -->`;
      case "ac:inline-comment-marker": note("inline-comment-marker", "approximate"); return inline(kids(el));
      case "ac:structured-macro": case "ac:macro": return inlineMacro(el);
      case "ri:user": return mention(el);
      case "ac:task-list": case "ul": case "ol": case "table": case "p": case "div": default:
        if (isBlock(el)) return flattenBlocks(blockNode(el));
        return inline(kids(el));
    }
  }
  /** Blocks forced into one line (inside a table cell or a property value). */
  function flattenBlocks(bs: string[]): string {
    return bs.map((b) => b.split("\n").map((l) => l.replace(/^>\s?/, "").replace(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/, "").replace(/^(\s*)[-*+] \[( |x)\] /, (_m, s, x) => `${s}${x === "x" ? "☑" : "☐"} `).replace(/^(\s*)[-*+] /, "$1• ").replace(/^#{2,6} (.*)$/, "**$1**").replace(/^`{3,}.*$/, "")).filter((l) => l.trim()).join(inCell ? "<br>" : "; ")).filter(Boolean).join(inCell ? "<br>" : "; ");
  }
  function acLink(el: Element): string {
    const body = child(el, "ac:link-body"), plain = child(el, "ac:plain-text-link-body");
    const label = body ? inline(kids(body)) : plain ? escapeText(kidsText(plain), inCell > 0) : "";
    const anchor = attr(el, "ac:anchor");
    const page = child(el, "ri:page"), att = child(el, "ri:attachment"), user = child(el, "ri:user"), space = child(el, "ri:space");
    const url = child(el, "ri:url"), blog = child(el, "ri:blog-post"), entity = child(el, "ri:content-entity");
    if (user) return label.trim() && !/^@/.test(label.trim()) ? `${label} (${mention(user)})` : mention(user);
    if (page) return pageLink(pageRefOf(page)!, body || plain ? kidsText(body ?? plain).trim() : undefined, anchor);
    if (att) return attachmentLink(att, body || plain ? kidsText(body ?? plain) : undefined);
    if (url) { const href = attr(url, "ri:value") ?? ""; return `[${label || escapeText(href)}](${href})`; }
    if (space) {
      const k = attr(space, "ri:space-key") ?? "";
      const mapped = ctx.space?.(k);
      note("link:space", mapped ? "exact" : "approximate", k);
      return `[${label || escapeText(k)}](${mapped ? `/s/${mapped}` : `${cBase}/display/${k}`})`;
    }
    if (blog) { note("link:blog-post", "approximate"); return `[${label || escapeText(attr(blog, "ri:content-title") ?? "blog post")}](${cBase}/display/${attr(blog, "ri:space-key") ?? ctx.spaceKey}/${attr(blog, "ri:posting-day")}/${encodeURIComponent(attr(blog, "ri:content-title") ?? "")})`; }
    if (entity) {
      const id = attr(entity, "ri:content-id") ?? "";
      const t = ctx.pageById?.(id);
      if (t) return `[[${t}]]`;
      note("link:content-entity", "approximate", id);
      return `[${label || id}](${cBase}/pages/viewpage.action?pageId=${id})`;
    }
    if (anchor) { note("link:same-page-anchor", "approximate", anchor); return label || escapeText(anchor); }
    return label;
  }
  function acImage(el: Element): string {
    const alt = (attr(el, "ac:alt") ?? attr(el, "ac:title") ?? "").replace(/[[\]\\\r\n]+/g, " ").trim();
    if (attr(el, "ac:width") || attr(el, "ac:height")) note("image:size", "approximate");
    const url = child(el, "ri:url"), att = child(el, "ri:attachment");
    if (url) { note("image:external", "approximate"); return `![${alt}](${attr(url, "ri:value")})`; }
    if (att) {
      const filename = attr(att, "ri:filename") ?? "image";
      const hit = ctx.attachment?.({ filename, page: pageRefOf(child(att, "ri:page")) });
      if (hit?.image) { note("image", "exact"); return `![${alt || filename.replace(/\.[a-z0-9]+$/i, "")}](${hit.url})`; }
      if (hit) { note("image:link-only", "lossy", filename); return `[${escapeText(alt || filename)}](${hit.url})`; }
      note("image:missing", "lossy", filename);
      return escapeText(alt || filename);
    }
    note("image:unknown-source", "dropped");
    return "";
  }
  function inlineMacro(m: Element): string {
    const name = attr(m, "ac:name") ?? "";
    switch (name) {
      case "jira": {
        const key = param(m, "key");
        if (key && !param(m, "jqlQuery")) {
          // A mirrored issue: the bare key, which Stoke shows as a live reference (summary and status).
          if (ctx.issueKey?.(key)) { note("macro:jira", "exact", "mirrored issue"); return key; }
          const snap = ctx.jira?.(key);
          note("macro:jira", "approximate");
          return `[${key}](${jBase}/browse/${key})${snap?.summary ? ` ${escapeText(snap.summary, inCell > 0)}` : ""}${snap?.status ? ` (${escapeText(snap.status, inCell > 0)})` : ""}`;
        }
        return flattenBlocks(blockMacro(m));
      }
      case "status": case "lozenge": { note(`macro:${name}`, "approximate"); const t = param(m, "title") ?? ""; return t ? wrap(escapeText(t, inCell > 0), "**") : ""; }
      case "status-handy": { note("macro:status-handy", "approximate"); const t = param(m, "Status") ?? param(m, "status") ?? ""; return t ? wrap(escapeText(t, inCell > 0), "**") : ""; }
      case "anchor": note("macro:anchor", "dropped"); return "";
      case "view-file": case "viewpdf": case "viewdoc": case "viewppt": case "viewxls": case "multimedia": {
        const p = params(m);
        const a = [...p.values()].map((x) => child(x, "ri:attachment")).find(Boolean);
        note(`macro:${name}`, "approximate");
        if (!a) { const f = param(m, "name") ?? "file"; return escapeText(f); }
        return `Attachment: ${attachmentLink(a)}`;
      }
      case "profile": case "profile-picture": case "mention": {
        const u = [...params(m).values()].map((x) => child(x, "ri:user")).find(Boolean);
        note(`macro:${name}`, "approximate");
        return u ? mention(u) : "";
      }
      case "auibutton": case "button-handy": {
        const url = param(m, "url") ?? param(m, "link") ?? "", title = param(m, "title") ?? param(m, "name") ?? url;
        const pg = [...params(m).values()].map((x) => child(x, "ri:page") ?? descendants(x, "ri:page")[0]).find(Boolean);
        note(`macro:${name}`, "approximate");
        // Buttons sit side by side with nothing between them: keep them apart.
        if (pg) return ` ${pageLink(pageRefOf(pg)!, title)} `;
        return ` ${url ? `[${escapeText(title, inCell > 0)}](${url})` : escapeText(title, inCell > 0)} `;
      }
      case "date": note("macro:date", "approximate"); return escapeText(param(m, "date") ?? "");
      default: return flattenBlocks(blockMacro(m));
    }
  }

  // ----- blocks -----
  /** Children as blocks: runs of inline content become paragraphs. */
  function flow(nodes: ChildNode[]): string[] {
    const out: string[] = [];
    let buf: ChildNode[] = [];
    const flush = () => {
      if (!buf.length) return;
      const s = escapeLineStarts(inline(buf).replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/[ \t]{2,}/g, " ").trim());
      if (s && s !== "\\") out.push(s.replace(/\n{2,}/g, "\n"));
      buf = [];
    };
    for (const n of nodes) {
      if (isBlock(n)) { flush(); out.push(...blockNode(n as Element)); }
      else buf.push(n);
    }
    flush();
    return out.filter((b) => b.trim());
  }
  function blockNode(el: Element): string[] {
    switch (el.name) {
      case "p": case "div": case "center": case "section": case "ac:layout-cell": return flow(kids(el));
      case "ac:layout": {
        const sections = kidEls(el, "ac:layout-section");
        const multi = sections.filter((s) => kidEls(s, "ac:layout-cell").length > 1).length;
        if (multi) note("layout:columns", "approximate", `${multi} multi-column sections linearised`);
        return sections.flatMap((s) => kidEls(s, "ac:layout-cell").flatMap((c) => flow(kids(c))));
      }
      case "ac:layout-section": return kidEls(el, "ac:layout-cell").flatMap((c) => flow(kids(c)));
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
        inHeading++;
        let text = inline(kids(el)).replace(/\s+/g, " ").trim();
        inHeading--;
        if (!text) return [];
        // A section title is plain text in Stoke (the outline, links to #Section): links keep their label.
        if (/(?<!!)\[[^\]]*\]\(|(?<!!)\[\[/.test(text)) { note("heading:link", "approximate"); text = text.replace(/(?<![!\\])\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(?<!!)\[\[([^\]]*)\]\]/g, "$1"); }
        if (/^\*\*[^*]+\*\*$/.test(text)) text = text.slice(2, -2);
        if (inCell) return [`**${text}**`];
        const n = level(Number(el.name[1]));
        if (n === 2 && /^(properties)$/i.test(text.replace(/\\/g, ""))) { note("heading:reserved-name", "approximate", text); return [`## ${text} (page section)`]; }
        return [`${"#".repeat(n)} ${text.replace(/#+$/, "")}`];
      }
      case "ul": case "ol": return [list(el)];
      case "ac:task-list": return [taskList(el)];
      case "table": return table(el);
      case "pre": note("code", inCell ? "approximate" : "exact"); return [inCell ? inlineCode(kidsText(el)) : fence(kidsText(el))];
      case "blockquote": { const b = flow(kids(el)); return b.length ? [quote(b.join("\n\n"))] : []; }
      case "hr": return ["---"];
      case "dl": return kidEls(el).map((d) => (d.name === "dt" ? `**${inline(kids(d)).trim()}**` : flow(kids(d)).join("\n\n")));
      case "ac:structured-macro": case "ac:macro": return isInlineMacro(el) ? [inlineMacro(el)] : blockMacro(el);
      case "ac:adf-extension": return adf(el);
      default: return flow(kids(el));
    }
  }
  function list(el: Element, depth = 0): string {
    const ordered = el.name === "ol";
    const items = kidEls(el, "li");
    return items.map((li, i) => {
      const marker = ordered ? `${i + 1}. ` : "- ";
      const parts: string[] = [];
      let buf: ChildNode[] = [];
      const flush = () => { if (buf.length) { const s = flow([{ type: "tag", name: "p", attribs: {}, children: buf } as any]); parts.push(...s); buf = []; } };
      for (const c of kids(li)) {
        if (isEl(c) && (c.name === "ul" || c.name === "ol")) { flush(); parts.push(list(c, depth + 1)); }
        else if (isEl(c) && c.name === "ac:task-list") { flush(); parts.push(taskList(c)); }
        else if (isBlock(c)) { flush(); parts.push(...blockNode(c as Element)); }
        else buf.push(c);
      }
      flush();
      // A live list (```issues, ```pages…) works only as a top-level block: it goes right after the whole list.
      hoisted.push(...parts.filter((x) => EMBED_FENCE.test(x)));
      parts.splice(0, parts.length, ...parts.filter((x) => !EMBED_FENCE.test(x)));
      if (!parts.length) parts.push("");
      const pad = " ".repeat(marker.length);
      const [first, ...rest] = parts;
      let s = marker + indent(first, pad).slice(pad.length);
      for (const r of rest) s += (/^(\s*)([-*+]|\d+\.) /.test(r) ? "\n" : "\n\n") + indent(r, pad);
      return s;
    }).join("\n") + (depth === 0 && hoisted.length ? `\n\n${hoisted.splice(0).join("\n\n")}` : "");
  }
  function taskList(el: Element): string {
    return kidEls(el, "ac:task").map((t) => {
      const done = kidsText(child(t, "ac:task-status") ?? t).trim() === "complete";
      const body = child(t, "ac:task-body");
      inTask++;
      const parts = body ? flow(kids(body)) : [];
      inTask--;
      const [first = "", ...rest] = parts;
      const owner = /@[A-Za-z0-9]/.test(first);
      note(owner ? "task:action-item" : "task:checkbox", "exact");
      if (inCell) note("task:in-table-cell", "lossy");
      return `- [${done ? "x" : " "}] ${first.replace(/\n/g, " ")}${rest.length ? "\n" + indent(rest.join("\n\n"), "  ") : ""}`;
    }).join("\n");
  }

  // ----- tables -----
  function table(el: Element): string[] {
    const rows: Element[] = [];
    const collect = (n: Element) => { for (const c of kidEls(n)) { if (c.name === "tr") rows.push(c); else if (["thead", "tbody", "tfoot"].includes(c.name)) collect(c); } };
    collect(el);
    if (!rows.length) return [];
    if (inCell) { note("table:nested", "lossy"); }
    const grid: { text: string; th: boolean }[][] = [];
    const pending: Map<number, { left: number; th: boolean }> = new Map();
    let merged = false, blocky = false;
    rows.forEach((tr, r) => {
      const row: { text: string; th: boolean }[] = [];
      let c = 0;
      const fillSpans = () => { while (pending.get(c)?.left) { const p = pending.get(c)!; row[c] = { text: "", th: p.th }; p.left--; c++; } };
      for (const cell of kidEls(tr).filter((x) => x.name === "td" || x.name === "th")) {
        fillSpans();
        const th = cell.name === "th";
        inCell++;
        const bs = flow(kids(cell));
        if (bs.length > 1 || bs.some((b) => /^(\s*[-*+] |\s*\d+\. |>|```|\|)/m.test(b))) blocky = true;
        const text = flattenBlocks(bs).replace(/^(\s*<br>\s*)+|(\s*<br>\s*)+$/g, "").replace(/(\*\*|\*|~~)((?:<br>)+)$/, "$2$1").replace(/<br>(\*\*|\*|~~)$/, "$1").trim();
        inCell--;
        const cs = Math.max(1, Number(attr(cell, "colspan") ?? 1) || 1), rs = Math.max(1, Number(attr(cell, "rowspan") ?? 1) || 1);
        if (cs > 1 || rs > 1) merged = true;
        row[c] = { text, th };
        if (rs > 1) pending.set(c, { left: rs - 1, th });
        for (let k = 1; k < cs; k++) { row[c + k] = { text: "", th }; if (rs > 1) pending.set(c + k, { left: rs - 1, th }); }
        c += cs;
      }
      fillSpans();
      grid[r] = row;
    });
    const width = Math.max(...grid.map((r) => r.length));
    for (const r of grid) for (let c = 0; c < width; c++) r[c] ??= { text: "", th: false };
    // Trailing empty rows (left for people to fill in) carry nothing.
    while (grid.length > 1 && grid[grid.length - 1].every((x) => !x.text)) grid.pop();
    if (merged) note("table:merged-cells", "approximate");
    if (blocky) note("table:block-content-in-cell", "approximate");
    if (inCell) return [grid.map((r) => r.map((x) => x.text).filter(Boolean).join(" · ")).filter(Boolean).join(" / ")];
    // Two columns with the keys as header cells down the side: a key/value table, kept as a table.
    const headerRow = grid[0].every((x) => x.th || !x.text);
    if (!headerRow) note("table:no-header-row", "approximate");
    else note("table", "exact");
    const line = (r: { text: string }[]) => `| ${r.map((x) => x.text.replace(/\n/g, "<br>") || " ").join(" | ")} |`;
    const out = [line(grid[0]), `|${" --- |".repeat(width)}`, ...grid.slice(1).map(line)];
    return [out.join("\n")];
  }

  // ----- block macros -----
  function rich(m: Element) { const b = child(m, "ac:rich-text-body"); return b ? flow(kids(b)) : []; }
  function plainBody(m: Element) { const b = child(m, "ac:plain-text-body"); return b ? kidsText(b) : ""; }
  function blockMacro(m: Element): string[] {
    const name = attr(m, "ac:name") ?? "";
    const title = param(m, "title");
    switch (name) {
      case "code": case "noformat": {
        note(`macro:${name}`, "exact");
        const lang = (param(m, "language") ?? "").toLowerCase().replace(/[^a-z0-9+#-]/g, "");
        const body = plainBody(m);
        if (inCell) return [inlineCode(body)];
        return [...(title ? [`**${escapeText(title)}**`] : []), fence(body, lang === "none" ? "" : lang)];
      }
      case "info": case "tip": case "note": case "warning": case "panel": {
        const kind = { info: "NOTE", tip: "TIP", note: "WARNING", warning: "CAUTION", panel: "" }[name]!;
        note(`macro:${name}`, name === "panel" ? "approximate" : "exact");
        const body = rich(m);
        const head = kind ? [`[!${kind}]`] : [];
        if (title) head.push(`**${escapeText(title)}**`);
        const all = [head.join("\n"), ...body].filter(Boolean).join("\n\n");
        if (inCell) return body;
        return all ? [quote(all)] : [];
      }
      case "expand": case "cloak": case "toggle-cloak": case "expand-ui": case "ui-expand": {
        note(`macro:${name}`, "approximate", "shown open");
        return [...(title ? [`**${escapeText(title)}**`] : []), ...rich(m)];
      }
      case "toc": case "toc-zone": note(`macro:${name}`, "approximate", "automatic outline"); return name === "toc-zone" ? rich(m) : [];
      case "excerpt": {
        const hidden = param(m, "hidden") === "true";
        note("macro:excerpt", hidden ? "approximate" : "exact", hidden ? "hidden excerpt now shown" : undefined);
        return rich(m);
      }
      case "details": return details(m);
      case "detailssummary": return detailsSummary(m);
      case "children": return children(m);
      case "pagetree": {
        const root = [...params(m).values()].map((x) => descendants(x, "ri:page")[0]).find(Boolean);
        const r = param(m, "root") ?? "";
        note("macro:pagetree", "approximate", "direct children only; the sidebar tree shows the rest");
        const scope = root ? pageScope(pageRefOf(root)!) : /@parent/.test(r) ? undefined : "under this page";
        return scope ? [fence(`${scope}\nshow title`, "pages")] : [];
      }
      case "pagetreesearch": case "livesearch": case "search": note(`macro:${name}`, "dropped", "site search"); return [];
      case "contentbylabel": return contentByLabel(m);
      case "recently-updated": {
        note("macro:recently-updated", "approximate");
        return [fence("in this space\nORDER BY updated DESC\nshow title, updated, published by", "pages")];
      }
      case "include": case "excerpt-include": case "include-page": {
        const pg = [...params(m).values()].map((x) => descendants(x, "ri:page")[0]).find(Boolean);
        if (!pg) { note(`macro:${name}`, "dropped", "no target"); return []; }
        const ref = pageRefOf(pg)!;
        const t = ctx.page?.(ref);
        if (t && !/[[\]|\n]/.test(t)) { note(`macro:${name}`, name === "include" ? "exact" : "approximate", name === "include" ? undefined : "whole page, not just its excerpt"); return [`![[${t}]]`]; }
        note(`macro:${name}`, "lossy", `target not imported: ${ref.title}`);
        return [`Included from ${pageLink(ref)}`];
      }
      case "jira": {
        const jql = (param(m, "jqlQuery") ?? "").trim();
        const link = `[Jira issues: ${escapeText(jql || "query")}](${jBase}/issues/?jql=${encodeURIComponent(jql)})`;
        // Translated against the mirrored trackers: a live issues list. What has no Stoke form (a Jira-only
        // sort, a column) makes it approximate; a query that can't translate stays a link with the reason.
        const t = jql ? ctx.jql?.(jql, param(m, "columns")) : undefined;
        if (t && "query" in t) {
          note("macro:jira-query", t.dropped.length ? "approximate" : "exact", t.dropped.length ? `not carried over: ${t.dropped.join(", ")}` : undefined);
          return [["```issues", t.query, ...(t.order ? [t.order] : []), `show ${t.show.join(", ")}`, "```"].join("\n")];
        }
        note("macro:jira-query", "lossy", t && "error" in t ? `${jql} (${t.error})` : jql);
        return [`${link}${t && "error" in t ? ` *(not translated: ${escapeText(t.error)})*` : ""}`];
      }
      case "jirachart": case "jiraroadmap": { const jql = param(m, "jql") ?? param(m, "jqlQuery") ?? ""; note(`macro:${name}`, "lossy"); return [`[Jira chart: ${escapeText(decodeURIComponent(jql))}](${jBase}/issues/?jql=${encodeURIComponent(decodeURIComponent(jql))})`]; }
      case "attachments": {
        const list = ctx.attachments?.() ?? [];
        note("macro:attachments", "approximate", `${list.length} files`);
        return list.length ? [list.map((a) => `- [${escapeText(a.filename)}](${a.url})${a.size ? ` (${fmtSize(a.size)})` : ""}`).join("\n")] : ["(No attachments.)"];
      }
      case "gallery": {
        const list = (ctx.attachments?.() ?? []).filter((a) => /\.(png|jpe?g|gif|webp)$/i.test(a.filename));
        note("macro:gallery", "approximate");
        return list.length ? [list.map((a) => `![${escapeText(a.filename)}](${a.url})`).join("\n")] : [];
      }
      case "drawio": case "gliffy": case "inc-drawio": {
        const dn = param(m, "diagramName") ?? param(m, "name") ?? "diagram";
        const hit = ctx.attachment?.({ filename: `${dn}.png` });
        if (hit?.image) { note(`macro:${name}`, "approximate", "preview image only (not editable)"); return [`![${dn}](${hit.url})`]; }
        note(`macro:${name}`, "lossy", "no preview image");
        return [`Diagram "${escapeText(dn)}": see ${pageLink({ title: ctx.title ?? "", spaceKey: ctx.spaceKey })} on Confluence`];
      }
      case "vote": {
        const opts = plainBody(m).split("\n").map((s) => s.trim()).filter(Boolean);
        const result = title ? ctx.vote?.(title) : undefined;
        if (result) {
          note("macro:vote", "approximate", "results as of the export, as a table (no longer open for voting)");
          const who = (u: string) => escapeText(ctx.user?.({ username: u })?.name ?? u, true);
          // e-vote pages put each vote in a table cell: one line per choice there.
          if (inCell) return [`**Vote: ${escapeText(title!, true)}** (${result.total} votes when ported)`, ...result.choices.map((c) => `${escapeText(c.choice, true)}: ${c.votes}${c.voters.length ? ` (${c.voters.map(who).join(", ")})` : ""}`), ...result.comments.map((c) => `Comment: ${escapeText(c, true)}`)];
          const rows = result.choices.map((c) => `| ${escapeText(c.choice, true)} | ${c.votes} | ${c.voters.map(who).join(", ") || " "} |`);
          const comments = result.comments.map((c) => `- ${escapeText(c, false)}`);
          return [`**Vote: ${escapeText(title!)}** (${result.total} votes, results when ported)`, ["| Choice | Votes | Voters |", "| --- | --- | --- |", ...rows].join("\n"), ...(comments.length ? [comments.join("\n")] : [])];
        }
        note("macro:vote", "lossy", "options kept; votes and voters are stored by the plugin");
        return [`**Vote${title ? `: ${escapeText(title)}` : ""}**${opts.length ? ` (options: ${opts.map((o) => escapeText(o)).join(" · ")})` : ""}`];
      }
      case "create-from-template": case "create-page": case "createpage": note(`macro:${name}`, "dropped", "New page offers the space's templates"); return [];
      case "html": case "html-bobswift": case "html-include": case "iframe": case "widget": case "widget-connector": case "gadget": case "style": case "css": {
        const url = param(m, "url") ?? param(m, "src");
        if (!url && /^\s*(<style[\s\S]*?<\/style>\s*)+$/i.test(plainBody(m))) { note(`macro:${name}`, "approximate", "CSS only (styling dropped)"); return []; }
        note(`macro:${name}`, url ? "lossy" : "dropped", url ? "link kept" : "embedded HTML");
        return url ? [`Embedded content: ${url}`] : [];
      }
      case "section": case "column": case "div": case "roundrect": case "content-slider": case "content-block": case "navitabs": case "aui-tabs": case "localtabgroup": case "localtab": case "table-filter": case "table-plus": case "table-chart": case "table-excerpt": case "table-transformer": case "pivot-table": case "center": case "align": case "span": case "show-if": case "hide-if": case "cloak-zone": {
        note(`macro:${name}`, name === "section" || name === "column" ? "approximate" : "approximate", "contents kept, control or styling dropped");
        return [...(title && !["section", "column"].includes(name) ? [`**${escapeText(title)}**`] : []), ...rich(m)];
      }
      case "contributors": case "contributors-summary": case "page-info": case "listlabels": case "popular-labels": case "related-labels": case "blog-posts": case "userlister": case "calendar": case "team-calendar": case "chart": case "spaces": case "space-details": case "favpages": case "sql": case "sql-query": case "csv": case "json-table": case "network": case "lucidchart": case "tasks-report-macro": case "decisionreport": case "profile-picture": case "global-reports": case "index": case "space-attachments": case "recently-used-labels": case "change-history": {
        if (name === "tasks-report-macro") return tasksReport(m);
        note(`macro:${name}`, "dropped", DROPPED_WHY[name]);
        return [];
      }
      case "unmigrated-wiki-markup": note("macro:unmigrated-wiki-markup", "lossy"); return [fence(plainBody(m))];
      default: {
        // Form plugins (ConfiForms, HL7's request forms): their bodies are field definitions, rules
        // and email templates, never shown to readers. The form itself needs a Stoke form.
        if (FORM_MACRO.test(name)) { note(`macro:${name}`, "dropped", "form plugin: rebuild as a Stoke form"); return name === "confiform" || !name.startsWith("confiform") ? [`*(Form "${escapeText(param(m, "formName") ?? name)}" was not ported: it needs a Stoke form.)*`] : []; }
        if (INLINE_MACROS.has(name)) return [inlineMacro(m)];
        const body = rich(m);
        note(`macro:${name}`, body.length ? "lossy" : "dropped", body.length ? "unknown macro: contents kept" : "unknown macro");
        return body;
      }
    }
  }
  const pageScope = (ref: PageRef) => {
    if (ref.title === ctx.title) return "under this page";
    const t = ctx.page?.(ref);
    return t ? `under "${t.replace(/"/g, "'")}"` : undefined;
  };
  function children(m: Element): string[] {
    const pg = [...params(m).values()].map((x) => descendants(x, "ri:page")[0]).find(Boolean);
    const scope = pg ? pageScope(pageRefOf(pg)!) : "under this page";
    const deep = param(m, "all") === "true" || Number(param(m, "depth") ?? 1) > 1;
    note("macro:children", deep ? "approximate" : "exact", deep ? "direct children only" : undefined);
    if (!scope) { note("macro:children-target-not-imported", "lossy"); return []; }
    const sort = param(m, "sort");
    const order = sort === "title" ? "ORDER BY title" : sort === "modified" ? "ORDER BY updated DESC" : "";
    return [fence([scope, order, "show title"].filter(Boolean).join("\n"), "pages")];
  }
  function cqlToQuery(cql: string): { lines: string[]; lost: string[] } {
    const lines: string[] = [], lost: string[] = [];
    for (const raw of cql.split(/\s+and\s+/i)) {
      const c = raw.trim().replace(/^\((.*)\)$/, "$1");
      let x: RegExpExecArray | null;
      if (/^parent\s*=\s*currentContent\(\)$/i.test(c)) lines.push("under this page");
      else if (/^ancestor\s*=\s*currentContent\(\)$/i.test(c)) { lines.push("under this page"); lost.push(`${c} (direct children only)`); }
      else if (/^space\s*=\s*currentSpace\(\)$/i.test(c)) lines.push("in this space");
      else if ((x = /^space\s*=\s*"?([A-Za-z0-9]+)"?$/i.exec(c))) { const k = ctx.space?.(x[1]); if (k) lines.push(`space = ${k}`); else lost.push(c); }
      else if ((x = /^label\s*=\s*"([^"]+)"$/i.exec(c) ?? /^label\s*=\s*(\S+)$/i.exec(c))) lines.push(`Labels ~ "${x[1]}"`);
      else if ((x = /^label\s+in\s*\(([^)]*)\)$/i.exec(c))) { const ls = x[1].split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean); lines.push(ls.length > 1 ? `(${ls.map((l) => `Labels ~ "${l}"`).join(" OR ")})` : `Labels ~ "${ls[0]}"`); }
      else if (/^type\s*(=|in)/i.test(c)) { /* pages only */ }
      else if ((x = /^title\s*~\s*"([^"]+)"$/i.exec(c))) lines.push(`title ~ "${x[1]}"`);
      else lost.push(c);
    }
    return { lines, lost };
  }
  function detailsSummary(m: Element): string[] {
    const cql = param(m, "cql") ?? "";
    const label = param(m, "label");
    const { lines, lost } = cql ? cqlToQuery(cql) : { lines: label ? [`Labels ~ "${label}"`] : [], lost: [] as string[] };
    if (!cql && param(m, "spaces") !== "@all") lines.unshift("in this space");
    const headings = (param(m, "headings") ?? "").split(",").map((h) => h.trim()).filter(Boolean).map(cleanKey);
    const first = param(m, "firstcolumn");
    const sort = param(m, "sortBy");
    note("macro:detailssummary", lost.length || !headings.length ? "approximate" : "exact", [lost.length ? `not carried over: ${lost.join("; ")}` : "", !headings.length ? "no headings: showing title only" : "", first ? `first column "${first}" is "Title"` : ""].filter(Boolean).join("; ") || undefined);
    const show = ["title", ...headings].join(", ");
    const order = sort ? `ORDER BY ${/[^\w]/.test(sort) ? `"${sort}"` : sort}` : "";
    return [fence([...(lines.length ? lines : ["in this space"]), order, `show ${show}`].filter(Boolean).join("\n"), "pages")];
  }
  function contentByLabel(m: Element): string[] {
    const cql = param(m, "cql");
    let lines: string[] = [], lost: string[] = [];
    if (cql) ({ lines, lost } = cqlToQuery(cql));
    else {
      const labels = (param(m, "labels") ?? param(m, "label") ?? "").split(/[,\s]+/).filter(Boolean);
      const all = param(m, "operator") === "AND";
      if (labels.length) lines.push(labels.length > 1 ? `(${labels.map((l) => `Labels ~ "${l.replace(/^[+-]/, "")}"`).join(all ? " AND " : " OR ")})` : `Labels ~ "${labels[0]}"`);
      const sp = param(m, "spaces") ?? param(m, "space");
      if (!sp || sp === "@self" || sp === ctx.spaceKey) lines.unshift("in this space");
      else if (sp !== "@all") { const k = ctx.space?.(sp); if (k) lines.unshift(`space = ${k}`); else lost.push(`spaces = ${sp}`); }
    }
    note("macro:contentbylabel", lost.length ? "approximate" : "exact", lost.length ? `not carried over: ${lost.join("; ")}` : undefined);
    return [fence([...(lines.length ? lines : ["in this space"]), "ORDER BY updated DESC", "show title, updated"].join("\n"), "pages")];
  }
  function tasksReport(m: Element): string[] {
    const status = param(m, "status");
    const lines = ["in this space"];
    if (status === "incomplete") lines.push("done = false");
    else if (status === "complete") lines.push("done = true");
    const lost = [param(m, "labels") ? `labels ${param(m, "labels")}` : "", param(m, "assignees") ? "assignees" : "", param(m, "pages") ? "pages" : ""].filter(Boolean);
    note("macro:tasks-report-macro", lost.length ? "approximate" : "exact", lost.length ? `not carried over: ${lost.join(", ")}` : undefined);
    return [fence([...lines, "ORDER BY due"].join("\n"), "actions")];
  }
  function details(m: Element): string[] {
    const body = child(m, "ac:rich-text-body");
    if (!body) return [];
    if (param(m, "hidden") === "true") note("macro:details-hidden", "approximate", "hidden properties are shown in the header");
    const firstTable = descendants(body, "table")[0];
    let kept = 0, left = 0;
    const leftover: Element[] = [];
    if (firstTable) {
      const rows: Element[] = [];
      const collect = (n: Element) => { for (const c of kidEls(n)) { if (c.name === "tr") rows.push(c); else if (["thead", "tbody", "tfoot"].includes(c.name)) collect(c); } };
      collect(firstTable);
      for (const tr of rows) {
        const cells = kidEls(tr).filter((x) => x.name === "td" || x.name === "th");
        if (cells.length < 2) { leftover.push(tr); left++; continue; }
        const key = cleanKey(kidsText(cells[0]));
        inCell++;
        const bs = flow(kids(cells[1]));
        const complex = bs.length > 3 || bs.some((b) => /^\|/m.test(b)) || descendants(cells[1], "table").length > 0;
        inCell--;
        if (!key || complex || cells.length > 2) { leftover.push(tr); left++; continue; }
        const segs = bs.flatMap((b) => b.split(/\n|<br>/)).map((l) => l.replace(/^\s*([-*+]|\d+\.) /, "").replace(/^[•☐☑] /, "").trim()).filter((l) => l && !/^[,;.\s]*$/.test(l));
        const value = segs.reduce((acc, s) => (!acc ? s : /[:;,]$/.test(acc) ? `${acc} ${s}` : `${acc}; ${s}`), "").replace(/\s+/g, " ").trim();
        if (ctx.template && !value.replace(/<!--[\s\S]*?-->/g, "").trim()) {
          const hint = bs.join(" ").match(/<!--([\s\S]*?)-->/)?.[1]?.trim();
          addProp(key, hint ? `<!-- ${hint} -->` : "");
        } else addProp(key, value);
        kept++;
      }
    }
    note("macro:details", left ? "approximate" : "exact", left ? `${kept} properties; ${left} rows too complex for a property line, kept in the page` : `${kept} properties`);
    // Everything in the body except the rows that became properties stays in the page.
    const rest: string[] = [];
    for (const c of kids(body)) {
      if (isEl(c) && (c === firstTable || descendants(c, "table")[0] === firstTable)) {
        // A row too rich for one line: its key in bold, then its value as ordinary blocks (lists
        // and tables stay what they are); rows of three or more cells stay a table.
        const wide = leftover.filter((tr) => kidEls(tr).filter((x) => x.name === "td" || x.name === "th").length > 2);
        for (const tr of leftover.filter((x) => !wide.includes(x))) {
          const cells = kidEls(tr).filter((x) => x.name === "td" || x.name === "th");
          if (cells.length === 2) { const key = cleanKey(kidsText(cells[0])); if (key) rest.push(`**${escapeText(key)}**`); rest.push(...flow(kids(cells[1]))); }
          else if (cells.length === 1) rest.push(...flow(kids(cells[0])));
        }
        if (wide.length) rest.push(...table({ ...firstTable, children: [{ type: "tag", name: "tbody", attribs: {}, children: wide } as any] } as Element));
        if (c !== firstTable) rest.push(...flow(kids(c).filter((x) => x !== firstTable && !(isEl(x) && descendants(x, "table")[0] === firstTable))));
      } else rest.push(...(isBlock(c) ? blockNode(c as Element) : flow([c])));
    }
    return rest;
  }
  function addProp(key0: string, value: string) {
    let key = key0, n = 2;
    const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    while (properties.some((p) => k(p.key) === k(key))) key = `${key0} (${n++})`;
    properties.push({ key, value });
  }
  function adf(el: Element): string[] {
    const node = child(el, "ac:adf-node");
    const type = attr(node, "type") ?? "";
    if (node && type === "panel") {
      const pt = kidEls(node, "ac:adf-attribute").find((a) => attr(a, "key") === "panel-type");
      const kind = { info: "NOTE", note: "IMPORTANT", tip: "TIP", warning: "WARNING", error: "CAUTION", success: "TIP" }[(pt ? kidsText(pt).trim() : "info")] ?? "NOTE";
      const content = child(node, "ac:adf-content");
      note("adf:panel", "exact");
      const body = content ? flow(kids(content)) : [];
      return inCell ? body : [quote([`[!${kind}]`, ...body].join("\n\n"))];
    }
    if (node && type === "decision-list") {
      note("adf:decision-list", "approximate");
      return [kidEls(node, "ac:adf-node").map((d) => `- **Decision:** ${inline(kids(child(d, "ac:adf-content") ?? d)).trim()}`).join("\n")];
    }
    const fb = child(el, "ac:adf-fallback");
    note(`adf:${type || "unknown"}`, fb ? "approximate" : "dropped");
    return fb ? flow(kids(fb)) : [];
  }

  let blocks = flow(kids(root));
  let markdown = blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  markdown = markdown ? markdown + "\n" : "";
  return { markdown, properties, notes };
}

/** A property key as Stoke can read it: one line, no colon or "<", at most 60 characters. */
export function cleanKey(s: string): string {
  return s.replace(/[\s ]+/g, " ").replace(/[:<]/g, " ").replace(/\s+/g, " ").trim().replace(/\s*\*$/, "").slice(0, 60).trim();
}
const fmtSize = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

const EMOTICONS: Record<string, string> = {
  tick: "✅", cross: "❌", warning: "⚠️", information: "ℹ️", plus: "➕", minus: "➖", question: "❓", smile: "🙂", sad: "🙁",
  cheeky: "😛", laugh: "😃", wink: "😉", "thumbs-up": "👍", "thumbs-down": "👎", "light-on": "💡", "light-off": "💡", "yellow-star": "⭐",
  "red-star": "⭐", "green-star": "⭐", "blue-star": "⭐", heart: "❤️", "broken-heart": "💔",
};
/** Form plugins: ConfiForms and HL7's own request forms (publication, ballot, errata, STU requests). */
const FORM_MACRO = /^(confiform.*|stu-publication-request|out-of-cycle-ballot-request|stu-extension-request|errata-request|unballoted-stu-update-request|initiate-unballoted-stu-request|publication-requests|.*-request)$/;
const DROPPED_WHY: Record<string, string> = {
  contributors: "history shows who wrote a page", "contributors-summary": "history shows who wrote a page", "page-info": "page header", listlabels: "no labels in Stoke",
  "popular-labels": "no labels in Stoke", "related-labels": "no labels in Stoke", "blog-posts": "no blog posts in Stoke", userlister: "space members",
  calendar: "no calendar yet", "team-calendar": "no calendar yet", chart: "charts belong in reports", spaces: "the space list", "space-details": "the space page",
  favpages: "per user", sql: "no SQL", "sql-query": "no SQL", csv: "no CSV tables", "json-table": "no JSON tables", network: "per user", lucidchart: "external diagram",
  decisionreport: "no decision report", index: "site search", "space-attachments": "no attachment list", "recently-used-labels": "no labels", "change-history": "page history",
};

// ---------- page-level helpers for the importer ----------
/** Labels that carry state, mapped to a property (key, value); everything else stays a label. */
export const STATE_LABELS: { re: RegExp; key: string; value: (m: RegExpExecArray) => string }[] = [
  { re: /^fhir-ig-proposal-(pending|approved|retracted|withdrawn|rejected)$/, key: "Status", value: (m) => m[1][0].toUpperCase() + m[1].slice(1) },
  { re: /^(approved|pending|draft|final|retired|superseded|withdrawn|in-progress|complete|completed)$/, key: "Status", value: (m) => m[1][0].toUpperCase() + m[1].slice(1).replace(/-/g, " ") },
];
/** Split labels into state properties and the rest. Two state labels for one key are both kept, joined, and flagged. */
export function labelsToProperties(labels: string[]): { properties: { key: string; value: string }[]; rest: string[]; conflicts: string[] } {
  const props = new Map<string, string[]>();
  const rest: string[] = [];
  for (const l of labels) {
    const hit = STATE_LABELS.map((s) => ({ s, m: s.re.exec(l) })).find((x) => x.m);
    if (hit) props.set(hit.s.key, [...(props.get(hit.s.key) ?? []), hit.s.value(hit.m!)]);
    else rest.push(l);
  }
  const conflicts = [...props].filter(([, v]) => v.length > 1).map(([k, v]) => `${k}: ${v.join(" + ")}`);
  return { properties: [...props].map(([key, v]) => ({ key, value: v.join(", ") })), rest, conflicts };
}

/** Grade of a page: the worst grade among its notes ("exact" with no notes). */
export function pageGrade(notes: PortNote[]): Grade {
  let g = 0;
  for (const n of notes) g = Math.max(g, GRADES.indexOf(n.grade));
  return GRADES[g];
}

// ---------- vote results (the survey plugin's rendered table) ----------
export interface VoteResult { total: number; choices: { choice: string; votes: number; voters: string[] }[]; comments: string[] }
/**
 * Vote results from a page's rendered view (body.view): each `table.voteTable` has one row per
 * choice (choice, your vote, "N Votes, P%", voters' usernames in <i>, comments). The title is the
 * `alt` of the row's vote button. Email addresses (mailto links) are not read.
 */
export function votesFromView(html: string): Map<string, VoteResult> {
  const doc = parseDocument(html, { decodeEntities: true }) as unknown as Element;
  const out = new Map<string, VoteResult>();
  const all = (n: Element, pred: (e: Element) => boolean): Element[] => kidEls(n).flatMap((c) => (pred(c) ? [c, ...all(c, pred)] : all(c, pred)));
  const cls = (e: Element, c: string) => (e.attribs?.class ?? "").split(/\s+/).includes(c);
  const text = (n: ChildNode): string => ((n as any).type === "text" ? (n as any).data : isEl(n) ? kids(n).map(text).join("") : "");
  for (const t of all(doc, (e) => e.name === "table" && cls(e, "voteTable"))) {
    const tbody = kidEls(t, "tbody")[0] ?? t;
    let title = "";
    const choices: VoteResult["choices"] = [], comments: string[] = [];
    for (const tr of kidEls(tbody, "tr")) {
      const tds = kidEls(tr, "td");
      if (tds.length < 3) continue;
      const btn = all(tr, (e) => cls(e, "castvote"))[0];
      title ||= btn?.attribs?.alt ?? "";
      const result = all(tr, (e) => cls(e, "resultsbar-text"))[0];
      const votes = Number(/(\d+)/.exec(result ? text(result) : "")?.[1] ?? 0);
      const voterCell = tds[3];
      const voters = voterCell ? all(voterCell, (e) => e.name === "i").flatMap((i) => text(i).split(",")).map((s) => s.trim()).filter(Boolean) : [];
      const comment = tds[4] ? text(tds[4]).replace(/\s+/g, " ").trim() : "";
      if (comment) comments.push(comment);
      choices.push({ choice: text(tds[0]).replace(/\s+/g, " ").trim(), votes, voters });
    }
    if (title) out.set(title, { total: choices.reduce((a, c) => a + c.votes, 0), choices, comments });
  }
  return out;
}
