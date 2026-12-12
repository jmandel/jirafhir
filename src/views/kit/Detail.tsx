// The detail layout every kind shares: crumbs (and Close in a dialog), the shared title row
// (presence, the object's actions, Edit, Copy link, Delete, Agent ▾, FHIR ▾), the kind's main
// area and its Details panel. History is the Activity section's tab on the page itself.
import React from "react";
import type { Kind } from "../../kinds";
import { Icon } from "../../ui";
import type { AgentTarget } from "../../agent/AgentMenu";
import { useHere } from "../../live/presenceClient";
import { PageHeader } from "./PageHeader";

export function DetailLayout<T>({ kind, item, crumbs, title, actions, main, side, onClose, onEdit, onDelete, agent, space, section, children }: {
  kind: Kind<T>; item: T; crumbs: React.ReactNode;
  /** The title (an h1, or an inline editor for it); the header actions sit beside it. */
  title: React.ReactNode;
  /** The object's own actions (Ask someone to fill this, Amend), first in the header's action row. */
  actions?: React.ReactNode;
  main: React.ReactNode;
  /** The Details panel; without one the main column is a single readable column. */
  side?: React.ReactNode;
  onClose?: () => void; onEdit?: () => void; onDelete?: () => void;
  /** The space key the object is in: presence (who else is here) is shared within it. */
  space?: string;
  /** Presence tooltips: a section id (e.g. a form linkId) as words ("the description"). */
  section?: (s: string) => string;
  /** The Agent menu's object (src/agent/targets.ts). */
  agent?: AgentTarget; children?: React.ReactNode;
}) {
  const raw = (item as any).raw ?? item;
  const ref = `${kind.resourceType}/${raw.id}`;
  useHere(ref, space);
  return (
    <div className="issue-detail">
      <div className="issue-top">
        <div className="crumbs">{crumbs}</div>
        <div className="grow" />
        {onClose && <button className="icon-btn" title="Close (Esc)" aria-label="Close" onClick={onClose}><Icon name="close" /></button>}
      </div>
      <div className={`issue-cols ${side ? "" : "single"}`}>
        <div className="issue-main">
          <PageHeader title={title} subject={ref} space={space} section={section} actions={actions} onEdit={onEdit} agent={agent} fhir={ref} link={kind.href(item)} onDelete={onDelete} />
          {main}
        </div>
        {side && <aside className="issue-side">{side}</aside>}
      </div>
      {children}
    </div>
  );
}

/** A Details row. `note` sits under the value (e.g. who last changed it); `changed` highlights it (changed since you last looked). */
export function Field({ label, children, note, changed, title }: { label: string; children: React.ReactNode; note?: React.ReactNode; changed?: boolean; title?: string }) {
  return <div className={`field ${changed ? "changed" : ""}`}><div className="field-label" title={title}>{label}</div><div className="field-value">{children}{note}</div></div>;
}

