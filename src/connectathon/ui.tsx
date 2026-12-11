// Shared pieces of the connectathon screens: the track header and tabs, text trimming and dates.
import { AgentMenu, spaceTarget } from "../agent/AgentMenu";
import { PresenceAvatars } from "../views/kit/Presence";
import { participationId, participationUrl } from "./questionnaires";
import React from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { Icon, fmtDate, parseDate } from "../ui";
import { spaceHome } from "../views/common";

// ---------- URLs and tabs ----------
export type TrackPage = "overview" | "participants";
export const TRACK_PAGES: { id: TrackPage; name: string }[] = [
  { id: "overview", name: "Overview" },
  { id: "participants", name: "Participants" },
];
export const trackUrl = (key: string, page: TrackPage = "overview") => (page === "overview" ? spaceHome(key) : `/s/${key}/${page}`);
/** Pages under /s/<KEY>/<app> that belong to a track space. */
export const isTrackApp = (app: string) => TRACK_PAGES.some((p) => p.id === app && p.id !== "overview");

export function TrackHead({ space, event, current, title, actions, children }: { space: Space; event?: Space; current: TrackPage; title?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }) {
  const name = TRACK_PAGES.find((p) => p.id === current)!.name;
  return (
    <div className="page-head">
      <div className="crumbs"><Link to="/">Spaces</Link>{event && <> / <Link to={spaceHome(event.key)}>{event.name}</Link></>}{current !== "overview" && <> / <Link to={spaceHome(space.key)}>{space.name}</Link> / <span>{name}</span></>}</div>
      <div className="row wrap cat-head-row">
        <h1>{title ?? (current === "overview" ? space.name : name)}</h1>
        <div className="grow" />
        {actions}
        <PresenceAvatars space={space.key} />
        <AgentMenu target={trackAgentTarget(space, current)} />
      </div>
      {children}
      <nav className="view-tabs" aria-label="Track pages">
        {TRACK_PAGES.map((p) => <Link key={p.id} to={trackUrl(space.key, p.id)} className={`view-tab ${current === p.id ? "on" : ""}`}>{p.name}</Link>)}
      </nav>
    </div>
  );
}

// What an agent is asked to do from each track page, with the track's forms.
const TRACK_GOALS: Record<TrackPage, string> = {
  overview: "Review this Connectathon track's page and suggest or make fixes",
  participants: "Help sign a system up for this track (participation form), or review who has signed up",
};
function trackAgentTarget(space: Space, current: TrackPage) {
  const id = space.id;
  return spaceTarget({
    group: space.raw ?? { id }, key: space.key, name: space.name, kindLabel: "Connectathon track", goal: TRACK_GOALS[current],
    forms: [
      { title: "Track participation", id: participationId(id), url: participationUrl(id), purpose: "sign a system up (subject = this track's Group)" },
    ],
  });
}

// ---------- dates ----------
/** "Dec 9" (and the year only when it is not this year's). */
export function shortDay(iso: string, today: string) {
  const d = parseDate(iso.slice(0, 10));
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(iso.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
}
export const fmtDay = (iso?: string) => (iso ? fmtDate(iso.slice(0, 10)) : "");
export function ExtLink({ href, children }: { href?: string; children: React.ReactNode }) {
  if (!href || !/^https?:\/\//.test(href)) return <>{children}</>;
  return <a href={href} target="_blank" rel="noreferrer">{children} <Icon name="external" size={12} /></a>;
}
