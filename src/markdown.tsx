// GitHub-flavoured Markdown with tracker-aware references:
//   SIA-3          -> link to that issue (opens the issue dialog), struck through when Done
//   #123            -> in GitHub-imported spaces, the same-numbered issue (or GitHub if not imported)
//   @login          -> a known person
//   github.com/<repo>/issues/123 links -> the imported issue when we have it
import React, { useEffect, useMemo, useRef } from "react";
import { Marked } from "marked";
import DOMPurify from "dompurify";
import { navigate, setQuery } from "./router";
import { findIssueByKey, getState, useStore } from "./store";
import { isPlaceholderImage } from "./binary/model";

// External links open in a new tab; internal ones are handled by the click delegate below.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && /^https?:/i.test(node.getAttribute("href") ?? "") && !(node.getAttribute("href") ?? "").startsWith(location.origin)) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

interface RefContext { keys: Set<string>; users: Map<string, string>; space?: string; ghIssues?: string }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function makeMarked(ctx: RefContext) {
  const m = new Marked({ gfm: true, breaks: true });
  m.use({
    renderer: {
      // Images (uploads are /fhir/Binary/<id>): lazy, alt text kept; an upload still running
      // (![Uploading <name>…]()) shows as a status instead of a broken image.
      image({ href, title, text }: { href: string | null; title?: string | null; text: string }) {
        if (isPlaceholderImage(href, text)) return `<span class="md-uploading">${esc(text)}</span>`;
        return `<img src="${esc(href ?? "")}" alt="${esc(text ?? "")}"${title ? ` title="${esc(title)}"` : ""} loading="lazy">`;
      },
    },
    extensions: [
      {
        name: "issueRef",
        level: "inline",
        start(src: string) {
          const re = ctx.ghIssues ? /\b[A-Z][A-Z0-9]+-\d+\b|(?:^|[^\w&/])#\d+\b/ : /\b[A-Z][A-Z0-9]+-\d+\b/;
          const mm = re.exec(src);
          if (!mm) return undefined;
          return mm.index + (mm[0].startsWith("#") || /^[A-Z]/.test(mm[0]) ? 0 : 1);
        },
        tokenizer(src: string) {
          const key = /^([A-Z][A-Z0-9]+)-(\d+)\b/.exec(src);
          if (key && ctx.keys.has(key[1])) return { type: "issueRef", raw: key[0], key: key[0], label: key[0] };
          const num = ctx.ghIssues && ctx.space ? /^#(\d+)\b/.exec(src) : null;
          if (num) return { type: "issueRef", raw: num[0], key: `${ctx.space}-${num[1]}`, label: num[0], gh: `${ctx.ghIssues}/${num[1]}` };
          return undefined;
        },
        renderer(t: any) {
          // Imported GitHub numbers we don't hold fall back to the GitHub issue.
          if (t.gh && !findIssueByKey(t.key)) return `<a href="${esc(t.gh)}">${esc(t.label)}</a>`;
          return `<a class="issue-ref" data-key="${esc(t.key)}" href="/browse/${esc(t.key)}">${esc(t.label)}</a>`;
        },
      },
      {
        name: "mention",
        level: "inline",
        start(src: string) {
          const mm = /(?:^|[^\w`])@[A-Za-z0-9][\w-]*/.exec(src);
          return mm ? mm.index + (mm[0].startsWith("@") ? 0 : 1) : undefined;
        },
        tokenizer(src: string) {
          const mm = /^@([A-Za-z0-9][\w-]{0,38})/.exec(src);
          const id = mm && ctx.users.get(mm[1].toLowerCase());
          return id ? { type: "mention", raw: mm![0], id, login: mm![1] } : undefined;
        },
        renderer(t: any) {
          const q = encodeURIComponent(`assignee = ${t.login} OR reporter = ${t.login} ORDER BY updated DESC`);
          return `<a class="mention" data-user="${esc(t.id)}" href="/issues?q=${q}">@${esc(t.login)}</a>`;
        },
      },
    ],
  } as any);
  return m;
}

/** Everything the renderer needs to resolve references, rebuilt only when users or spaces change. */
function useRefContext(space?: string): RefContext {
  const spaces = useStore((s) => s.spaces);
  const users = useStore((s) => s.users);
  return useMemo(() => {
    const byHandle = new Map<string, string>();
    for (const u of users.values()) {
      if (u.login) byHandle.set(u.login.toLowerCase(), u.id);
      if (!/\s/.test(u.name)) byHandle.set(u.name.toLowerCase(), u.id); // e.g. @lloydbot
    }
    const p = spaces.find((x) => x.key === space);
    const gh = p?.source?.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues/)?.[0];
    return { keys: new Set(spaces.map((x) => x.key)), users: byHandle, space, ghIssues: gh };
  }, [spaces, users, space]);
}

export function Markdown({ text, className = "", space }: { text: string; className?: string; space?: string }) {
  const ctx = useRefContext(space);
  const data = useStore((s) => s.data);
  const ref = useRef<HTMLDivElement>(null);
  const html = useMemo(() => DOMPurify.sanitize(makeMarked(ctx).parse(text || "") as string, { ADD_ATTR: ["target", "loading"] }), [text, ctx]);

  // Decorate references with live issue state (summary tooltip, struck through when done).
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const spaces = getState().spaces;
    for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      // Full GitHub issue URLs for issues we imported become internal references.
      const m = a.href.match(/^(https:\/\/github\.com\/[^/]+\/[^/]+\/issues)\/(\d+)(?:[#?].*)?$/);
      const p = m && spaces.find((x) => x.source === m[1]);
      if (p && !a.classList.contains("issue-ref") && findIssueByKey(`${p.key}-${m![2]}`)) {
        a.classList.add("issue-ref");
        a.dataset.key = `${p.key}-${m![2]}`;
        if (a.textContent === a.href) a.textContent = a.dataset.key;
        a.removeAttribute("target");
        a.setAttribute("href", `/browse/${a.dataset.key}`);
      }
      if (a.classList.contains("issue-ref")) {
        const issue = findIssueByKey(a.dataset.key!);
        a.title = issue ? `${issue.key}: ${issue.summary}` : a.dataset.key!;
        a.classList.toggle("is-done", issue?.column === "done");
      }
    }
  }, [html, data]);

  return (
    <div ref={ref} className={`markdown ${className}`} dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (a.classList.contains("issue-ref")) { e.preventDefault(); e.stopPropagation(); setQuery("selectedIssue", a.dataset.key, false); return; }
        const href = a.getAttribute("href") ?? "";
        if (href.startsWith("/") && !href.startsWith("/fhir")) { e.preventDefault(); e.stopPropagation(); navigate(href); }
      }} />
  );
}
