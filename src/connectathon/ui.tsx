// Shared pieces of the connectathon screens: the track header and tabs, text trimming and dates.
import { spaceTarget } from "../agent/AgentMenu";
import { participationId, participationUrl } from "./questionnaires";
import React from "react";
import type { Space } from "../model";
import { participantCount } from "./model";
import { Link, navigate } from "../router";
import { requireAccount } from "../store";
import { editHref, pageHref } from "../wiki/api";
import type { TrackData } from "./data";
import { Icon, fmtDate, parseDate } from "../ui";
import { SpaceHead, spaceHome } from "../views/common";

// ---------- URLs and tabs ----------
export type TrackPage = "overview" | "participants";
export const TRACK_PAGES: { id: TrackPage; name: string }[] = [
  { id: "overview", name: "Overview" },
  { id: "participants", name: "Participants" },
];
export const trackUrl = (key: string, page: TrackPage = "overview") => (page === "overview" ? spaceHome(key) : `/s/${key}/${page}`);
/** Pages under /s/<KEY>/<app> that belong to a track space. */
export const isTrackApp = (app: string) => TRACK_PAGES.some((p) => p.id === app && p.id !== "overview");

/** The track pages' header: the space header (Edit opens the track page's editor) with the track's own agent prompt. */
export function TrackHead({ space, current, t, children }: { space: Space; event?: Space; current: TrackPage; t: TrackData; title?: React.ReactNode; children?: React.ReactNode }) {
  const page = t.page;
  const edit = async () => { if (page && (await requireAccount())) navigate(editHref(page, spaceHome(space.key))); };
  return (
    <SpaceHead space={space} current={current} onEdit={page ? edit : undefined} agent={trackAgentTarget(space, current, t)}
      fhir={page ? `Composition/${page.id}` : `Group/${space.id}`} history={page ? `${pageHref(page)}?activity=history` : undefined}>
      {children}
    </SpaceHead>
  );
}

// What an agent is asked to do from each track page, with the track's forms, page and state.
const TRACK_GOALS: Record<TrackPage, string> = {
  overview: "Review this Connectathon track's page and suggest or make fixes",
  participants: "Help sign up for this track (participation form), or review who has signed up",
};
function trackAgentTarget(space: Space, current: TrackPage, t: TrackData) {
  const id = space.id;
  const n = participantCount(t.participants);
  return spaceTarget({
    group: space.raw ?? { id }, key: space.key, name: space.name, kindLabel: "Connectathon track", goal: TRACK_GOALS[current],
    page: t.page,
    state: [
      t.leads.length ? `Led by ${t.leads.map((l) => l.name).join(", ")}` : "No leads listed",
      `${n} participant${n === 1 ? "" : "s"} signed up${n ? `, bringing ${t.participants.map((p) => p.system).join(", ")}` : ""}`,
      t.kickoff ? `Kickoff ${t.kickoff}` : "No kickoff date yet",
      ...(t.draft ? ["The track page has unpublished changes in its draft"] : []),
    ],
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

/**
 * One line of page text with its Markdown links ([label](url "title")) as links, the rest as plain
 * text: the links row, a key date, the lede.
 */
export function InlineLinks({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  const re = /\[((?:\\.|[^\]])+)\]\((\S+?)(?:\s+"([^"]*)")?\)/g;
  let at = 0, m: RegExpExecArray | null;
  const plain = (s: string) => s.replace(/\\([\[\]])/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1");
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(plain(text.slice(at, m.index)));
    const label = plain(m[1]), href = m[2];
    out.push(href.startsWith("/") ? <Link key={m.index} to={href}>{label}</Link>
      : m[3] ? <span key={m.index} title={m[3]}><ExtLink href={href}>{label}</ExtLink></span> : <ExtLink key={m.index} href={href}>{label}</ExtLink>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(plain(text.slice(at)));
  return <>{out}</>;
}

