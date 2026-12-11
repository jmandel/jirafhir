// A space's Issues tab (/s/<KEY>/issues): its issues as dense rows, open ones first (in board
// order), done ones behind one toggle. Decisions and form requests are issue types here too.
import React, { useEffect, useState } from "react";
import { setQuery } from "../router";
import { loadSpace, useStore } from "../store";
import { Avatar, Icon, Spinner, StatusLozenge, TypeIcon } from "../ui";
import { SpaceHeader, useSpaceData } from "./common";
import { openCreate } from "./CreateMenu";

export function SpaceIssues({ spaceKey }: { spaceKey: string }) {
  const { space, data } = useSpaceData(spaceKey);
  const [showDone, setShowDone] = useState(false);
  const users = useStore((s) => s.users);
  useEffect(() => { loadSpace(spaceKey); }, [spaceKey]);
  if (!space) return null;
  const all = data ? [...data.issues.values()].sort((a, b) => b.rank - a.rank) : [];
  const open = all.filter((i) => i.column !== "done");
  const done = all.filter((i) => i.column === "done");
  const row = (i: (typeof all)[number]) => (
    <li key={i.id}>
      <button className="issue-row" onClick={() => setQuery("selectedIssue", i.key, false)}>
        <TypeIcon type={i.type} />
        <span className="mono small issue-row-key">{i.key}</span>
        <span className="ellipsis grow">{i.summary}</span>
        <StatusLozenge column={i.column} resolution={i.resolution} />
        <Avatar id={i.assignee} size={20} title={false} />
        <span className="sr-only">{i.assignee ? users.get(i.assignee)?.name : "Unassigned"}</span>
      </button>
    </li>
  );
  return (
    <div className="page w-list">
      <SpaceHeader space={space} view="list" actions={<button className="btn btn-primary" onClick={() => openCreate("issue", space.key)}><Icon name="plus" /> New issue</button>} />
      {!data?.loaded ? <Spinner /> : !all.length ? <p className="muted">No issues yet.</p> : <>
        {open.length > 0 ? <ul className="issue-rows">{open.map(row)}</ul> : <p className="muted">No open issues.</p>}
        {done.length > 0 && <p><button className="link-btn" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"} {done.length} done</button></p>}
        {showDone && <ul className="issue-rows">{done.map(row)}</ul>}
      </>}
    </div>
  );
}
