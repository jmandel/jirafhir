// An event space's landing page (/s/<EVENT KEY>): what the event is, the next key date, and the
// event's tracks as a plain searchable list. Readiness, results and FMM 2 come back later
// (readiness.ts, fmm.ts and ResultsViews.tsx are kept, just not shown here).
import { AgentMenu, spaceTarget } from "../agent/AgentMenu";
import React, { useMemo, useState } from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { localDay, useStore } from "../store";
import { Spinner } from "../ui";
import { fillUrl } from "../forms/pages";
import { useEvent } from "./data";
import type { KeyDate } from "./model";
import { ExtLink, firstSentence, fmtDay, shortDay, trackUrl } from "./ui";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Dec 8 – Dec 18, 2026", from a key date's start and end. */
function dateRange(d: KeyDate) {
  return d.end && d.end !== d.start ? `${fmtDay(d.start)} – ${fmtDay(d.end)}` : fmtDay(d.start);
}

/** The first dated key date that starts today or later. */
function nextDate(dates: KeyDate[], today: string) {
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
  const ev = data.eventPage;
  const dates = [...(ev?.keyDates ?? [])].sort((a, b) => (a.start ?? "9999").localeCompare(b.start ?? "9999"));
  const next = nextDate(dates, today);
  const q = text.trim().toLowerCase();
  const shown = tracks.filter(({ space: s, data: d }) => !q || `${s.name} ${s.key} ${d.track.leads.map((l) => l.name).join(" ")}`.toLowerCase().includes(q));
  return (
    <div className="page cat-page-simple">
      <div className="page-head">
        <div className="crumbs"><Link to="/">Spaces</Link> / <span>{space.name}</span></div>
        <div className="row wrap cat-head-row">
          <h1>{ev?.name || space.name}</h1>
          <div className="grow" />
          {data.eventPageForm && data.eventPageQr && writable && <Link className="cat-quiet-link" to={fillUrl(data.eventPageForm, { response: data.eventPageQr.id })}>Edit event page</Link>}
          <AgentMenu target={spaceTarget({ group: space.raw ?? { id: space.id }, key: space.key, name: space.name, kindLabel: "Connectathon event", goal: "Summarize this Connectathon event's tracks and propose follow-ups" })} />
        </div>
        <p className="cat-meta">
          {[ev?.datesAsWritten ?? [fmtDay(ev?.start), fmtDay(ev?.end)].filter(Boolean).join(" – "), ev?.format].filter(Boolean).join(" · ")}
          {ev?.url && <>{ev.datesAsWritten || ev.start || ev.format ? " · " : ""}<ExtLink href={ev.url}>Confluence page</ExtLink></>}
        </p>
      </div>

      {dates.length > 0 && (
        <section className="cat-prose" aria-label="Key dates">
          {next && (
            <p className="cat-next">
              <b>Next:</b> {next.start!.slice(0, 10) === today ? "Today" : dateRange(next)} — {firstSentence(next.label)}
              {next.link && <> · <ExtLink href={next.link}>Join</ExtLink></>}
            </p>
          )}
          <details className="cat-disclosure">
            <summary>All key dates</summary>
            <ul className="cat-dates">
              {dates.map((d, i) => (
                <li key={i}>
                  <span className="cat-date">{d.start ? dateRange(d) : "Not dated"}</span>
                  <span>{firstSentence(d.label)}{d.link && <> · <ExtLink href={d.link}>Join</ExtLink></>}</span>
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
                const leads = d.track.leads.map((l) => l.name).filter(Boolean).join(", ");
                const n = d.roster.participants.length;
                // Short facts don't break inside ("Kickoff Dec 9"); the lead list may wrap.
                const facts = [leads, ...[d.track.kickoff.date ? `Kickoff ${shortDay(d.track.kickoff.date, today)}` : "No kickoff yet", n > 0 ? `${plural(n, "system")} signed up` : ""].map((f) => f.replace(/ /g, "\u00a0"))].filter(Boolean);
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
    </div>
  );
}
