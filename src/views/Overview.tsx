// A space's landing page, /s/<KEY>: who and what the space is, and a way into each app.
// An ordinary space shows its description (Markdown, from the Group's description extension);
// a connectathon event or track space (Group.code space-kind) shows its form-backed page
// (src/connectathon/EventView.tsx, TrackViews.tsx).
import React, { useEffect, useState } from "react";
import { fhir } from "../fhir";
import { Link } from "../router";
import { Avatar, Icon, Markdown, UserName } from "../ui";
import { SPACE_VIEWS, spaceUrl, useSpaceData } from "./common";
import { AgentMenu, spaceTarget } from "../agent/AgentMenu";
import { PresenceAvatars } from "./kit/Presence";
import { kindOfSpace } from "../connectathon/data";
import { EventOverview } from "../connectathon/EventView";
import { TrackOverview } from "../connectathon/TrackViews";

export function SpaceOverview({ spaceKey }: { spaceKey: string }) {
  const { space } = useSpaceData(spaceKey);
  const kind = kindOfSpace(space);
  if (space && kind === "event") return <EventOverview space={space} />;
  if (space && kind === "track") return <TrackOverview space={space} />;
  return <PlainOverview spaceKey={spaceKey} />;
}

function PlainOverview({ spaceKey }: { spaceKey: string }) {
  const { space } = useSpaceData(spaceKey);
  const [counts, setCounts] = useState<{ open: number; total: number } | null>(null);
  useEffect(() => {
    setCounts(null);
    Promise.all([
      fhir("GET", `Task?group-identifier=${encodeURIComponent(spaceKey)}&_summary=count`),
      fhir("GET", `Task?group-identifier=${encodeURIComponent(spaceKey)}&status:not=completed,cancelled&_summary=count`),
    ]).then(([all, open]) => setCounts({ open: open.total, total: all.total })).catch(() => {});
  }, [spaceKey]);
  if (!space) return null;
  return (
    <div className="page overview-page">
      <div className="page-head">
        <div className="crumbs"><Link to="/">Spaces</Link> / <span>{space.name}</span></div>
        <div className="row gap-sm overview-title">
          <span className="proj-avatar lg" style={{ background: space.color }}>{space.key.slice(0, 2)}</span>
          <h1 className="grow">{space.name}</h1>
          <PresenceAvatars space={space.key} />
          <AgentMenu target={spaceTarget({ group: space.raw ?? { id: space.id }, key: space.key, name: space.name })} />
        </div>
        <p className="muted">Space {space.key} · <Link to={`/fhir-console?q=${encodeURIComponent(`Group/${space.id}`)}`}>Group/{space.id}</Link>
          {space.source && <> · <a href={space.source} target="_blank" rel="noreferrer">Source <Icon name="external" size={12} /></a></>}</p>
      </div>
      <div className="overview-cols">
        <div className="overview-main">
          {space.description ? <Markdown text={space.description} space={space.key} className="overview-desc" /> : <p className="muted">This space has no description.</p>}
        </div>
        <aside className="overview-side">
          <h3 className="section-h">Issues</h3>
          <p className="muted small">{counts ? `${counts.open} open of ${counts.total}` : "…"}</p>
          <div className="row wrap gap-sm">
            {SPACE_VIEWS.map((v) => <Link key={v.id} to={spaceUrl(space.key, v.id)} className="btn btn-sm"><Icon name={v.icon} size={12} /> {v.name}</Link>)}
          </div>
          <h3 className="section-h">Lead</h3>
          <div className="row gap-sm"><Avatar id={space.lead} size={24} /> <UserName id={space.lead} /></div>
          <h3 className="section-h">Members <span className="muted small">{space.members.length}</span></h3>
          <p className="muted small">Group.member: everyone who reported, was assigned or commented here.</p>
          <div className="overview-members">
            {space.members.map((m) => <span key={m} className="overview-member" title={m}><Avatar id={m} size={20} /> <UserName id={m} /></span>)}
          </div>
        </aside>
      </div>
    </div>
  );
}
