// An event space's landing page (/s/<EVENT KEY>): what the event is, the next key date, and the
// event's tracks as a plain searchable list.
import { AgentMenu, spaceTarget } from "../agent/AgentMenu";
import { PresenceAvatars } from "../views/kit/Presence";
import React, { useMemo, useState } from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { localDay, useStore } from "../store";
import { Markdown, Spinner } from "../ui";
import { useEvent } from "./data";
import { keyDatesOf, trackPageView, type PageKeyDate } from "./pages";
import { InlineLinks, fmtDay, shortDay, trackUrl } from "./ui";
import { stripHints } from "../wiki/model";
import { editHref, pageHref } from "../wiki/api";
import { getState } from "../store";
import { spaceHome } from "../views/common";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Dec 8 – Dec 18, 2026", from a key date's start and end. */
function dateRange(d: PageKeyDate) {
  return d.end && d.end !== d.start ? `${fmtDay(d.start)} – ${fmtDay(d.end)}` : fmtDay(d.start);
}

/** The first dated key date that starts today or later. */
function nextDate(dates: PageKeyDate[], today: string) {
  return dates.filter((d) => d.start && d.start.slice(0, 10) >= today).sort((a, b) => a.start!.localeCompare(b.start!))[0];
}

export function EventOverview({ space }: { space: Space }) {
  const { data, error, reload } = useEvent(space);
  const [text, setText] = useState("");
  const writable = useStore((s) => Boolean(s.me || s.auth.user));
  const today = localDay();
  const tracks = useMemo(() => [...(data?.tracks ?? [])].sort((a, b) => a.space.name.localeCompare(b.space.name)), [data]);
  if (error && !data) return <div className="empty-state"><h2>Could not load {space.name}</h2><p className="muted">{error}</p><button className="btn" onClick={reload}>Try again</button></div>;
  if (!data) return <div className="center-fill"><Spinner /></div>;
  const page = data.page;
  const v = page ? trackPageView(page) : undefined;
  const meta = [v?.summary?.replace(/\s*\n\s*/g, " "), ...(v?.links ?? [])].filter(Boolean) as string[];
  const dates = [...keyDatesOf(page)].sort((a, b) => (a.start ?? "9999").localeCompare(b.start ?? "9999"));
  const next = nextDate(dates, today);
  const q = text.trim().toLowerCase();
  const shown = tracks.filter(({ space: s, data: d }) => !q || `${s.name} ${s.key} ${d.leads.map((l) => l.name).join(" ")}`.toLowerCase().includes(q));
  const users = getState().users;
  return (
    <div className="page cat-page-simple">
      <div className="page-head">
        <div className="crumbs"><Link to="/">Spaces</Link> / <span>{space.name}</span></div>
        <div className="row wrap cat-head-row">
          <h1>{page?.title || space.name}</h1>
          <div className="grow" />
          <PresenceAvatars space={space.key} />
          {page && writable && <Link className="cat-quiet-link" to={editHref(page, spaceHome(space.key))}>Edit event page</Link>}
          <AgentMenu target={spaceTarget({ group: space.raw ?? { id: space.id }, key: space.key, name: space.name, kindLabel: "Connectathon event", goal: "Summarize this Connectathon event's tracks and propose follow-ups" })} />
        </div>
        {meta.length > 0 && <p className="cat-meta">{meta.map((x, i) => <React.Fragment key={i}>{i > 0 && " · "}<InlineLinks text={x} /></React.Fragment>)}</p>}
        {data.draft && <p className="cat-meta cat-draft-note">Unpublished changes by {data.draft.authors.map((id) => users.get(id)?.name ?? id).join(", ")} · <Link to={editHref(page!, spaceHome(space.key))}>Open the draft</Link></p>}
      </div>

      {dates.length > 0 && (
        <section className="cat-prose" aria-label="Key dates">
          {next && (
            <p className="cat-next">
              <b>Next:</b> {next.start!.slice(0, 10) === today ? "Today" : dateRange(next)} — <InlineLinks text={next.text} />
            </p>
          )}
          <details className="cat-disclosure">
            <summary>All key dates</summary>
            <ul className="cat-dates">
              {dates.map((d, i) => (
                <li key={i}>
                  <span className="cat-date">{d.start ? dateRange(d) : "Not dated"}</span>
                  <span><InlineLinks text={d.text} /></span>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      <section className="cat-prose" aria-labelledby="cat-tracks-h">
        <h2 id="cat-tracks-h" className="cat-h2">Tracks <span className="muted cat-count">{q ? `${shown.length} of ${tracks.length}` : tracks.length}</span></h2>
        {tracks.length > 0 && <input className="input cat-search" type="search" placeholder="Search tracks or leads" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search tracks or leads" />}
        {tracks.length === 0 ? <p className="muted">This event has no tracks yet.</p>
          : shown.length === 0 ? <p className="muted">No track matches “{text}”.</p> : (
            <ul className="cat-tracklist">
              {shown.map(({ space: s, data: d }) => {
                const leads = d.leads.map((l) => l.name).filter(Boolean).join(", ");
                const n = d.participants.length;
                // Short facts don't break inside ("Kickoff Dec 9"); the lead list may wrap.
                const facts = [leads, ...[d.kickoff ? `Kickoff ${shortDay(d.kickoff, today)}` : "No kickoff yet", n > 0 ? `${plural(n, "system")} signed up` : ""].map((f) => f.replace(/ /g, "\u00a0"))].filter(Boolean);
                return (
                  <li key={s.id}>
                    <Link to={trackUrl(s.key)} className="cat-track-name">{s.name}</Link>
                    <div className="cat-track-facts">{facts.join(" · ")}</div>
                  </li>
                );
              })}
            </ul>
          )}
      </section>

      {page && (
        <section className="cat-prose" aria-label="More about the event">
          {v?.details && (
            <details className="cat-disclosure cat-details">
              <summary>{v.details.title || "Event details"}</summary>
              <Markdown text={stripHints(v.details.markdown)} space={space.key} />
            </details>
          )}
          <p className="cat-footnote"><Link to={pageHref(page)}>Page history</Link></p>
        </section>
      )}
    </div>
  );
}
