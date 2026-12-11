// Links between objects. A link is an issue-link extension on the issue it was made from; its
// target is a Reference to any resource (another issue, a form, a response...). An object
// finds the links made to it with `Task?link-target=<Type>/<id>` and shows the inverse type.
import React, { useEffect, useState } from "react";
import { fhir, searchAll } from "../../fhir";
import { kindFor } from "../../kinds";
import { LINK_INVERSE, linkRef, taskToIssue, type Issue, type IssueLink } from "../../model";
import { Link, setQuery } from "../../router";
import { requireAccount, saveIssue, useStore } from "../../store";
import { Icon, StatusLozenge, TypeIcon } from "../../ui";

/**
 * Everything linked to `target` ("Task/x", "Questionnaire/y"). `self` is the issue being shown,
 * when it is one: its own links come from its extension. Links made from other issues come
 * from `Task?link-target=`. Removing either kind edits the Task that stores it.
 */
export function LinkedItems({ target, self, writable, title = "Linked issues" }: { target: string; self?: Issue; writable: boolean; title?: string }) {
  const [found, setFound] = useState<Issue[]>([]);
  const data = useStore((s) => s.data);
  useEffect(() => {
    let cancelled = false;
    searchAll(`Task?link-target=${target}&_count=200`).then((ts) => !cancelled && setFound(ts.map(taskToIssue))).catch(() => {});
    return () => { cancelled = true; };
  }, [target]);
  const loaded = Object.values(data).flatMap((d) => [...d.issues.values()]);
  const byId = (id: string) => loaded.find((x) => x.id === id) ?? found.find((x) => x.id === id);
  const points = (l: IssueLink) => linkRef(l.target) === target;
  // Prefer loaded copies (they reflect edits made here) and include loaded issues that now link here.
  const sources = new Map(found.map((x) => [x.id, byId(x.id)!]));
  for (const x of loaded) if (x.links.some(points)) sources.set(x.id, x);
  const rows = [
    ...(self ? self.links.map((l) => ({ type: l.type, other: l.target, owner: self, link: l })) : []),
    ...[...sources.values()].flatMap((src) => src.links.filter(points).map((l) => ({ type: LINK_INVERSE[l.type] ?? l.type, other: src.id, owner: src, link: l }))),
  ].filter((r, k, xs) => xs.findIndex((y) => y.type === r.type && y.other === r.other) === k); // older data stored both directions
  if (!rows.length) return null;
  const label = self?.key ?? target;
  const remove = (r: (typeof rows)[number]) => {
    const go = () => saveIssue(r.owner, { links: r.owner.links.filter((l) => l !== r.link) });
    return writable ? go() : requireAccount().then((ok) => (ok ? go() : undefined));
  };
  return (
    <>
      <h3 className="section-h">{title}</h3>
      <div className="child-list">
        {rows.map((r) => {
          const own = r.owner === self;
          const t = r.other.includes("/") ? undefined : byId(r.other);
          return (
            <div key={`${r.owner.id}-${r.type}-${r.other}`} className="child-row" onClick={() => t && setQuery("selectedIssue", t.key, false)}>
              <span className="muted small link-type" title={own ? `Stored on ${label}` : `Stored on ${r.owner.key} as “${r.link.type} ${label}”`}>{r.type}</span>
              {t ? <><TypeIcon type={t.type} /> <span className={`mono small ${t.column === "done" ? "struck" : ""}`}>{t.key}</span><span className="ellipsis grow">{t.summary}</span><StatusLozenge column={t.column} /></>
                : r.other.includes("/") ? <OtherResource reference={r.other} />
                : <span className="muted grow">{r.other}</span>}
              {writable && <button className="icon-btn" title={own ? "Remove link" : `Remove link (edits ${r.owner.key})`} onClick={(e) => { e.stopPropagation(); remove(r); }}><Icon name="close" size={12} /></button>}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** A linked resource that is not an issue, shown through its kind (or the plain fallback). */
function OtherResource({ reference }: { reference: string }) {
  const [r, setR] = useState<any>(null);
  useEffect(() => { fhir("GET", reference, undefined, {}, true).then(setR).catch(() => setR(false)); }, [reference]);
  if (!r) return <span className="muted grow mono small">{reference}{r === false ? " (not found)" : ""}</span>;
  const kind = kindFor(r);
  const x = kind.parse(r);
  return (
    <Link to={kind.href(x)} className="row gap-sm grow min0">
      {kind.icon?.(x) ?? <span className="muted small">{kind.name}</span>}
      <span className={`mono small ${kind.status?.done(x) ? "struck" : ""}`}>{kind.key(x)}</span>
      <span className="ellipsis grow">{kind.title(x)}</span>
      {kind.status?.badge(x)}
    </Link>
  );
}
