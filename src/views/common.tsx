import React from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { useStore } from "../store";
import { spaceTarget } from "../agent/targets";
import type { AgentTarget } from "../agent/AgentMenu";
import { eventSpaceOf, kindOfSpace } from "../connectathon/data";
import { PageHeader } from "./kit/PageHeader";

export function useSpaceData(key: string) {
  const space = useStore((s) => s.spaces.find((p) => p.key === key));
  const data = useStore((s) => (space ? s.data[space.id] : undefined));
  return { space, data };
}

/** A space's Issues views and Reports, and the URL of each (`/s/<KEY>/issues/board`, `/s/<KEY>/reports`). */
export type SpaceView = "board" | "backlog" | "list" | "reports";
export const SPACE_VIEWS: { id: SpaceView; name: string; icon: string }[] = [
  { id: "board", name: "Board", icon: "board" },
  { id: "backlog", name: "Backlog", icon: "backlog" },
  { id: "list", name: "List", icon: "list" },
  { id: "reports", name: "Reports", icon: "chart" },
];
/** A space's landing page (its Overview). */
export const spaceHome = (key: string) => `/s/${key}`;
export const spaceUrl = (key: string, view: SpaceView = "list") => (view === "reports" ? `/s/${key}/reports` : view === "list" ? `/s/${key}/issues` : `/s/${key}/issues/${view}`);

/** A space's tabs, the same on every space page: Overview · Participants (tracks) · Issues · Forms · Pages. */
export type SpaceTab = "overview" | "participants" | "issues" | "forms" | "pages";
export const spaceTabUrl = (key: string, tab: SpaceTab) => (tab === "overview" ? spaceHome(key) : `/s/${key}/${tab}`);
export function spaceTabs(space: Space): { id: SpaceTab; name: string }[] {
  return [
    { id: "overview", name: "Overview" },
    ...(kindOfSpace(space) === "track" ? [{ id: "participants" as const, name: "Participants" }] : []),
    { id: "issues", name: "Issues" }, { id: "forms", name: "Forms" }, { id: "pages", name: "Pages" },
  ];
}

/** "HL7 FHIR Connectathon 44 › SMART Imaging Access ›": a space's place, for crumbs (each part a link). */
export function SpacePath({ space, self = true }: { space: Space; self?: boolean }) {
  const spaces = useStore((s) => s.spaces);
  const event = kindOfSpace(space) === "track" ? eventSpaceOf(spaces, space) : undefined;
  return <>
    {event && <><Link to={spaceHome(event.key)}>{event.name}</Link><span className="crumb-sep" aria-hidden>›</span></>}
    {self && <><Link to={spaceHome(space.key)}>{space.name}</Link><span className="crumb-sep" aria-hidden>›</span></>}
  </>;
}
/** The space's name with its event: "HL7 FHIR Connectathon 44 › SMART Imaging Access" (plain text). */
export function spacePathText(spaces: Space[], key?: string) {
  const space = spaces.find((s) => s.key === key);
  if (!space) return key ?? "";
  const event = kindOfSpace(space) === "track" ? eventSpaceOf(spaces, space) : undefined;
  return event ? `${event.name} › ${space.name}` : space.name;
}

/**
 * Every space page's header: the event (for a track), the space's name with the shared action row
 * (src/views/kit/PageHeader.tsx), any extra lines, then the space's tabs. `sub` sits under the tabs
 * (the Issues views).
 */
export function SpaceHead({ space, current, actions, onEdit, agent, fhir, link, history, children, sub }: {
  space: Space; current: SpaceTab; actions?: React.ReactNode; onEdit?: () => void; agent?: AgentTarget; fhir?: string; link?: string;
  history?: string; children?: React.ReactNode; sub?: React.ReactNode;
}) {
  return (
    <div className="page-head space-head">
      <div className="crumbs"><SpacePath space={space} self={false} /></div>
      <PageHeader title={<h1>{space.name}</h1>} space={space.key} actions={actions} onEdit={onEdit}
        agent={agent ?? spaceTarget({ group: space.raw ?? { id: space.id }, key: space.key, name: space.name })}
        fhir={fhir ?? `Group/${space.id}`} link={link ?? spaceTabUrl(space.key, current)} history={history} />
      {children}
      <nav className="view-tabs" aria-label={`${space.name} pages`}>
        {spaceTabs(space).map((t) => <Link key={t.id} to={spaceTabUrl(space.key, t.id)} className={`view-tab ${current === t.id ? "on" : ""}`} aria-current={current === t.id ? "page" : undefined}>{t.name}</Link>)}
      </nav>
      {sub}
    </div>
  );
}

/** The Issues tab's views: List (the default), Board, Backlog and Reports. */
export const ISSUE_VIEWS: { id: SpaceView; name: string }[] = [
  { id: "list", name: "List" }, { id: "board", name: "Board" }, { id: "backlog", name: "Backlog" }, { id: "reports", name: "Reports" },
];
export function SpaceHeader({ space, view, actions, children }: { space: Space; view: SpaceView; actions?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <SpaceHead space={space} current="issues" actions={actions} fhir={`Task?space=Group/${space.id}&_sort=-_lastUpdated`}
      sub={<>
        <nav className="seg issue-views" aria-label="Issue views">
          {ISSUE_VIEWS.map((v) => <Link key={v.id} to={spaceUrl(space.key, v.id)} className={`seg-link ${view === v.id ? "on" : ""}`} aria-current={view === v.id ? "page" : undefined}>{v.name}</Link>)}
        </nav>
        {children}
      </>} />
  );
}

// Epic chips: hue varies, but lightness/text carry the meaning, not colour alone.
const EPIC_COLORS = ["purple", "green", "yellow", "blue", "red", "orange"].map((h) => ({ background: `var(--${h}-subtle)`, color: `var(--${h}-strong)` }));
export function epicColor(id: string) {
  return EPIC_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % EPIC_COLORS.length];
}
