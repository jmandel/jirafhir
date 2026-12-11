import React, { useEffect, useState } from "react";
import { fhir, searchAll } from "../fhir";
import { commToComment, taskToIssue, type Comment, type Issue } from "../model";
import { Link, setQuery } from "../router";
import { spaceHome } from "./common";
import { requireAccount, useStore } from "../store";
import { Avatar, Spinner, StatusLozenge, TypeIcon, UserName, timeAgo } from "../ui";
import { FormsToFill } from "../forms/pages";
import { ViaAgent } from "../agent/AgentMenu";
import { viaOf } from "../agent/model";
import { kindOfSpace, tracksOfEvent } from "../connectathon/data";

/** Home: every space (one row each), then your work. */
export function Home() {
  // Connectathon tracks are listed on their event's page, not here.
  const all = useStore((s) => s.spaces);
  const spaces = all.filter((p) => kindOfSpace(p) !== "track");
  return (
    <div className="page w-list home-page">
      <div className="page-head"><h1>Home</h1></div>
      <h2 className="section-h">Spaces</h2>
      <ul className="space-list">
        {spaces.map((p) => {
          const n = kindOfSpace(p) === "event" ? tracksOfEvent(all, p).length : 0;
          return (
            <li key={p.id}>
              <Link to={spaceHome(p.key)} className="space-row">
                <span className="proj-avatar sm" style={{ background: p.color }}>{p.key.slice(0, 2)}</span>
                <span className="space-row-name ellipsis">{p.name}</span>
                <span className="muted small nowrap">{n ? `${n} track${n === 1 ? "" : "s"}` : p.key}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <h2 className="section-h">Your work</h2>
      <YourWork />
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
  const [mentions, setMentions] = useState<{ c: Comment; issue?: Issue }[] | null>(null);
  const [tab, setTab] = useState<"assigned" | "forms" | "recent" | "mentions">("recent");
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
    if (me) fhir("GET", mentionQuery).then((b) => {
      const rs = (b.entry || []).map((e: any) => e.resource);
      const tasks = new Map(rs.filter((r: any) => r.resourceType === "Task").map((t: any) => [t.id, taskToIssue(t)]));
      setMentions(rs.filter((r: any) => r.resourceType === "Communication").map((r: any) => { const c = commToComment(r); return { c, issue: tasks.get(c.issue) }; }));
    }).catch(() => setMentions([]));
  }, [me]);
  useEffect(() => { if (mine?.length) setTab("assigned"); }, [mine?.length]);

  const list = tab === "assigned" && me ? mine : recent;
  return (
    <>
      <div className="tabs">
        {me
          ? <button className={`tab ${tab === "assigned" ? "on" : ""}`} onClick={() => setTab("assigned")}>Assigned to me {mine && <span className="count">{mine.length}</span>}</button>
          : <button className="tab" onClick={() => requireAccount()}>Choose an account to see your work</button>}
        {me && forms && <button className={`tab ${tab === "forms" ? "on" : ""}`} onClick={() => setTab("forms")}>Forms to fill {toFill != null && <span className="count">{toFill}</span>}</button>}
        <button className={`tab ${tab === "recent" ? "on" : ""}`} onClick={() => setTab("recent")}>Recently updated</button>
        {me && <button className={`tab ${tab === "mentions" ? "on" : ""}`} onClick={() => setTab("mentions")}>Mentions {mentions && <span className="count">{mentions.length}</span>}</button>}
      </div>
      {tab === "forms" && me ? <FormsToFill me={me} /> : tab === "mentions" ? (
        !mentions ? <Spinner /> : (
          <>
            {!mentions.length ? <div className="empty-state small"><p className="muted">Nobody has @-mentioned you in a comment yet.</p></div> : (
              <div className="work-list">
                {mentions.map(({ c, issue }) => (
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
              <TypeIcon type={i.type} />
              <div className="grow">
                <div className="ellipsis">{i.summary}</div>
                <div className="muted small">{i.key} · {spaces.find((p) => p.key === i.space)?.name}{viaOf(i.raw) && <> · updated by <UserName id={i.modifiedBy} /><ViaAgent via={viaOf(i.raw)} /></>}</div>
              </div>
              <StatusLozenge column={i.column} resolution={i.resolution} />
              <span className="muted small nowrap">{timeAgo(i.raw?.meta?.lastUpdated)}</span>
              <Avatar id={i.assignee} size={24} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
