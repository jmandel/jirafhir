import React, { useEffect, useState } from "react";
import { fhir, searchAll } from "../fhir";
import { commToComment, taskToIssue, type Comment, type Issue } from "../model";
import { Link, setQuery } from "../router";
import { spaceHome } from "./common";
import { requireAccount, useStore } from "../store";
import { Avatar, Markdown, Spinner, StatusLozenge, TypeIcon, UserName, timeAgo } from "../ui";
import { FormsToFill } from "../forms/pages";
import { ViaAgent } from "../agent/AgentMenu";
import { viaOf } from "../agent/model";
import { kindOfSpace, tracksOfEvent } from "../connectathon/data";

/** Home: every space, then your work. */
export function Home() {
  // Connectathon tracks are listed on their event's page, not here.
  const all = useStore((s) => s.spaces);
  const spaces = all.filter((p) => kindOfSpace(p) !== "track");
  const me = useStore((s) => s.me);
  const auth = useStore((s) => s.auth);
  const [counts, setCounts] = useState<Record<string, { open: number; total: number }>>({});
  useEffect(() => {
    spaces.forEach(async (p) => {
      // An event's issues live in its tracks.
      const keys = [p.key, ...(kindOfSpace(p) === "event" ? tracksOfEvent(all, p).map((t) => t.key) : [])].join(",");
      const [total, open] = await Promise.all([
        fhir("GET", `Task?group-identifier=${keys}&_summary=count`),
        fhir("GET", `Task?group-identifier=${keys}&status:not=completed,cancelled&_summary=count`),
      ]);
      setCounts((c) => ({ ...c, [p.key]: { open: open.total, total: total.total } }));
    });
  }, [all.length]);
  return (
    <div className="page w-list home-page">
      <div className="page-head"><h1>Your work</h1>
        <p className="muted">Hi {auth.user ? auth.user.name : me ? <UserName id={me} /> : "there"}. Every space, issue, sprint, comment and user here is a resource on a plain FHIR R4 server. <Link to="/about">How it works</Link></p>
      </div>
      <h2 className="section-h">Spaces</h2>
      <div className="project-cards">
        {spaces.map((p) => (
          <Link key={p.id} to={spaceHome(p.key)} className="project-card">
            <div className="row gap-sm">
              <span className="proj-avatar lg" style={{ background: p.color }}>{p.key.slice(0, 2)}</span>
              <div><div className="pc-name">{p.name}</div><div className="muted small">{p.key}{kindOfSpace(p) === "event" ? ` · connectathon · ${tracksOfEvent(all, p).length} track${tracksOfEvent(all, p).length === 1 ? "" : "s"}` : <> · lead <UserName id={p.lead} /></>}</div></div>
            </div>
            <Markdown className="pc-desc" text={p.description.split("\n\n")[0]} />
            <div className="pc-stats">
              {counts[p.key] ? <><span><b>{counts[p.key].open}</b> open</span><span><b>{counts[p.key].total}</b> total</span></> : <span className="muted small">counting…</span>}
              <span className="grow" />
              {kindOfSpace(p) !== "event" && <span className="pc-links"><span>Board</span> · <span>Backlog</span></span>}
            </div>
          </Link>
        ))}
      </div>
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
      <div className="page-head"><h1>Inbox</h1><p className="muted">Issues assigned to you, forms you were asked to fill in, recent activity, and where you were mentioned, across every space.</p></div>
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
            <p className="muted small mention-q">From <code>GET {mentionQuery}</code></p>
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
