import React, { useEffect, useState } from "react";
import { fhir, searchAll } from "../fhir";
import { commToComment, taskToIssue, type Comment, type Issue } from "../model";
import { Link, setQuery } from "../router";
import { spaceHome, spacePathText } from "./common";
import { spacesInOrder } from "./CreateMenu";
import { useStore } from "../store";
import { Avatar, Spinner, StatusLozenge, TypeIcon, UserName, timeAgo } from "../ui";
import { FormsToFill } from "../forms/pages";
import { ViaAgent } from "../agent/AgentMenu";
import { viaOf } from "../agent/model";
import { kindOfSpace, tracksOfEvent } from "../connectathon/data";
import { InboxActions, useMyActionItems } from "../blocks/InboxActions";
import { CS_WIKI } from "../wiki/model";

/** A mention of you: in a comment (with the issue it is on), or on a published page. */
interface Mention { at: string; c?: Comment; issue?: Issue; page?: { id: string; title: string; by?: string } }

/** Home: your work, then every space (each event with its tracks under it). */
export function Home() {
  const all = useStore((s) => s.spaces);
  return (
    <div className="page w-list home-page">
      <div className="page-head"><h1>Home</h1></div>
      <h2 className="section-h">Your work</h2>
      <YourWork />
      <h2 className="section-h">Spaces</h2>
      <ul className="space-list">
        {spacesInOrder(all).map(({ space: p, depth }) => {
          const n = kindOfSpace(p) === "event" ? tracksOfEvent(all, p).length : 0;
          return (
            <li key={p.id}>
              <Link to={spaceHome(p.key)} className={`space-row d${depth}`}>
                {depth === 0 && <span className="proj-avatar sm" style={{ background: p.color }}>{p.key.slice(0, 2)}</span>}
                <span className="space-row-name ellipsis">{p.name}</span>
                {n > 0 && <span className="muted small nowrap">{n} track{n === 1 ? "" : "s"}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The global Inbox: assigned issues, forms to fill (fill-form Tasks owned by you), recent
 * activity and mentions. Meetings join it later.
 */
export function Inbox() {
  return (
    <div className="page w-list home-page">
      <div className="page-head"><h1>Inbox</h1></div>
      <YourWork />
    </div>
  );
}

function YourWork({ forms = true }: { forms?: boolean }) {
  const spaces = useStore((s) => s.spaces);
  const me = useStore((s) => s.me);
  const [mine, setMine] = useState<Issue[] | null>(null);
  const [recent, setRecent] = useState<Issue[] | null>(null);
  const [mentions, setMentions] = useState<Mention[] | null>(null);
  const [tab, setTab] = useState<"assigned" | "forms" | "actions" | "recent" | "mentions">("recent");
  const actions = useMyActionItems(me);
  const nActions = actions.groups?.reduce((n, g) => n + g.items.length, 0);
  const [toFill, setToFill] = useState<number | null>(null);
  // @mentions are stored as Communication.recipient, so "where was I mentioned" is one search.
  const mentionQuery = `Communication?recipient=Practitioner/${me}&_sort=-sent&_count=20&_include=Communication:part-of`;

  useEffect(() => {
    // Anonymous visitors have no "me", so there is nothing assigned to ask for.
    // Form requests have their own tab ("Forms to fill"), so they are left out of "Assigned to me".
    if (me) searchAll(`Task?owner=Practitioner/${me}&status:not=completed,cancelled&_sort=-_lastUpdated&_count=40`).then((r) => {
      const all = r.map(taskToIssue);
      setMine(all.filter((i) => i.type !== "fill-form").slice(0, 20));
      setToFill(all.filter((i) => i.type === "fill-form").length);
    }).catch(() => setMine([]));
    else { setMine(null); setTab("recent"); }
    fhir("GET", "Task?_sort=-_lastUpdated&_count=12").then((b) => setRecent((b.entry || []).map((e: any) => taskToIssue(e.resource))));
    setMentions(null);
    // Mentions in comments (Communication.recipient) and on published pages (the page-mention extensions the proxy derives).
    if (me) Promise.all([
      fhir("GET", mentionQuery),
      fhir("GET", `Composition?mentioned=Practitioner/${me}&type=${encodeURIComponent(`${CS_WIKI}|wiki-page`)}&status=final,amended&_sort=-_lastUpdated&_count=20&_elements=id,title,subject,category,attester,meta`).catch(() => ({})),
    ]).then(([b, pb]: any[]) => {
      const rs = (b.entry || []).map((e: any) => e.resource);
      const tasks = new Map(rs.filter((r: any) => r.resourceType === "Task").map((t: any) => [t.id, taskToIssue(t)]));
      const comments: Mention[] = rs.filter((r: any) => r.resourceType === "Communication").map((r: any) => { const c = commToComment(r); return { at: c.created, c, issue: tasks.get(c.issue) }; });
      const pages: Mention[] = (pb.entry || []).map((e: any) => e.resource).filter((c: any) => !(c.extension || []).some((x: any) => x.url?.endsWith("/draft-of"))).map((c: any) => ({
        at: c.meta?.lastUpdated ?? "", page: { id: c.id, title: c.title, by: (c.attester || []).find((a: any) => a.mode === "official")?.party?.reference?.replace(/^Practitioner\//, "") },
      }));
      setMentions([...comments, ...pages].sort((x, y) => y.at.localeCompare(x.at)));
    }).catch(() => setMentions([]));
  }, [me]);
  useEffect(() => { if (mine?.length) setTab("assigned"); }, [mine?.length]);
  // Nothing assigned but open action items: show those first.
  useEffect(() => { if (mine && !mine.length && nActions) setTab((t) => (t === "recent" ? "actions" : t)); }, [mine?.length, nActions]);

  const list = tab === "assigned" && me ? mine : recent;
  return (
    <>
      <div className="tabs">
        {me && <button className={`tab ${tab === "assigned" ? "on" : ""}`} onClick={() => setTab("assigned")}>Assigned to me {mine && <span className="count">{mine.length}</span>}</button>}
        {me && forms && <button className={`tab ${tab === "forms" ? "on" : ""}`} onClick={() => setTab("forms")}>Forms to fill out {toFill != null && <span className="count">{toFill}</span>}</button>}
        <button className={`tab ${tab === "recent" ? "on" : ""}`} onClick={() => setTab("recent")}>Recently updated</button>
        {me && <button className={`tab ${tab === "actions" ? "on" : ""}`} onClick={() => setTab("actions")}>Action items {nActions != null && <span className="count">{nActions}</span>}</button>}
        {me && <button className={`tab ${tab === "mentions" ? "on" : ""}`} onClick={() => setTab("mentions")}>Mentions {mentions && <span className="count">{mentions.length}</span>}</button>}
      </div>
      {tab === "forms" && me ? <FormsToFill me={me} /> : tab === "actions" && me ? <InboxActions me={me} groups={actions.groups} reload={actions.reload} /> : tab === "mentions" ? (
        !mentions ? <Spinner /> : (
          <>
            {!mentions.length ? <div className="empty-state small"><p className="muted">Nobody has @-mentioned you in a comment or on a page yet.</p></div> : (
              <div className="work-list">
                {mentions.map(({ c, issue, page }) => page ? (
                  <Link key={`p-${page.id}`} to={`/pages/${page.id}`} className="work-row mention-row">
                    <Avatar id={page.by} size={28} />
                    <div className="grow"><div className="ellipsis">You are mentioned on the page <b>{page.title}</b>{page.by && <> · published by <UserName id={page.by} /></>}</div></div>
                  </Link>
                ) : c && (
                  <div key={c.id} className="work-row mention-row" tabIndex={0} role="button" aria-label={`Mention on ${issue?.key ?? "an issue"}`}
                    onClick={() => issue && setQuery("selectedIssue", issue.key, false)} onKeyDown={(e) => e.key === "Enter" && issue && setQuery("selectedIssue", issue.key, false)}>
                    <Avatar id={c.author} size={28} />
                    <div className="grow">
                      <div className="ellipsis"><b><UserName id={c.author} /></b> mentioned you on {issue ? <><span className="mono small">{issue.key}</span> {issue.summary}</> : "an issue"}</div>
                      <div className="muted small mention-snippet">{c.body.replace(/\s+/g, " ").slice(0, 200)}</div>
                    </div>
                    <span className="muted small nowrap">{timeAgo(c.created)}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )
      ) : !list ? <Spinner /> : !list.length ? (
        <div className="empty-state small"><p className="muted">{tab === "assigned" ? "Nothing assigned to you. Pick something from a board, or use “Assign to me” on any issue." : "No activity yet."}</p></div>
      ) : (
        <div className="work-list">
          {list.map((i) => (
            <div key={i.id} className="work-row" onClick={() => setQuery("selectedIssue", i.key, false)}>
              <TypeIcon type={i.type} tracker={i.tracker} />
              <div className="grow">
                <div className="ellipsis">{i.summary}</div>
                <div className="muted small">{i.key} · {spacePathText(spaces, spaces.find((p) => p.id === i.space)?.key)}{viaOf(i.raw) && <> · updated by <UserName id={i.modifiedBy} /><ViaAgent via={viaOf(i.raw)} /></>}</div>
              </div>
              <StatusLozenge issue={i} />
              <span className="muted small nowrap">{timeAgo(i.raw?.meta?.lastUpdated)}</span>
              <Avatar id={i.assignee} size={24} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
