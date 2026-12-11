import React from "react";
import type { Space } from "../model";
import { Link } from "../router";
import { useStore } from "../store";
import { PresenceAvatars } from "./kit/Presence";

export function useSpaceData(key: string) {
  const space = useStore((s) => s.spaces.find((p) => p.key === key));
  const data = useStore((s) => s.data[key]);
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
export const spaceUrl = (key: string, view: SpaceView = "board") => (view === "reports" ? `/s/${key}/reports` : `/s/${key}/issues/${view}`);

/** Board / Backlog / List / Reports switcher, plus a jump to the same data as raw FHIR. */
export function SpaceTabs({ space, current }: { space: Space; current: SpaceView }) {
  return (
    <nav className="view-tabs" aria-label="Issue views">
      {SPACE_VIEWS.map((v) => (
        <Link key={v.id} to={spaceUrl(space.key, v.id)} className={`view-tab ${current === v.id ? "on" : ""}`}>{v.name}</Link>
      ))}
      <Link to={`/fhir-console?q=${encodeURIComponent(`Task?group-identifier=${space.key}&_sort=-_lastUpdated`)}`} className="view-tab fhir-tab" title="See this space's issues as FHIR Tasks">FHIR</Link>
    </nav>
  );
}

export function SpaceHeader({ space, view, title, actions, children }: { space: Space; view: SpaceView; title: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }) {
  const name = SPACE_VIEWS.find((v) => v.id === view)!.name;
  return (
    <div className="page-head">
      <div className="crumbs"><Link to="/">Spaces</Link> / <Link to={spaceHome(space.key)}>{space.name}</Link> / {view !== "reports" && <>Issues / </>}<span>{name}</span></div>
      <div className="row">
        <h1>{title}</h1>
        <div className="grow" />
        <PresenceAvatars space={space.key} />
        {actions}
      </div>
      {children}
      <SpaceTabs space={space} current={view} />
    </div>
  );
}

// Epic chips: hue varies, but lightness/text carry the meaning, not colour alone.
const EPIC_COLORS = [
  { background: "#EAE6FF", color: "#403294" },
  { background: "#DFFCF0", color: "#216E4E" },
  { background: "#FFF7D6", color: "#7F5F01" },
  { background: "#E9F2FF", color: "#0055CC" },
  { background: "#FFECEB", color: "#AE2E24" },
  { background: "#F3F0FF", color: "#5E4DB2" },
];
export function epicColor(id: string) {
  return EPIC_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % EPIC_COLORS.length];
}
