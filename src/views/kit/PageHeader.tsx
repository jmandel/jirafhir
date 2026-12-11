// The one header row every object page shares: the title, then (right-aligned in the content
// column) who else is here, Edit, Agent ▾ and a ⋯ menu with View as FHIR, Copy link, History and
// Delete. Pages pass only what applies; nothing else goes in a header.
import React from "react";
import { navigate } from "../../router";
import { toast } from "../../store";
import { Icon } from "../../ui";
import { AgentMenu, type AgentTarget } from "../../agent/AgentMenu";
import { SHOW_HISTORY } from "./Activity";
import { MenuButton, type MenuItem } from "./Menu";
import { PresenceAvatars } from "./Presence";

export interface HeaderProps {
  /** The page's title (an h1, or an inline editor for it). */
  title: React.ReactNode;
  /** Presence: the object on screen ("Task/x"), or just the space. */
  subject?: string; space?: string; section?: (s: string) => string;
  /** Page-specific buttons (Complete sprint, New form), shown before the shared ones. */
  actions?: React.ReactNode;
  /** Where editing applies outside the page itself (the wiki editor, a form's Build tab). */
  onEdit?: () => void;
  agent?: AgentTarget;
  /** The FHIR request that shows this page's data: "Task/x" or a search. */
  fhir?: string;
  /** The page's own URL for Copy link (default: the current URL). */
  link?: string;
  /** Show this object's History (true: the Activity section on this page; a string: that URL). */
  history?: true | string;
  onDelete?: () => void;
  className?: string;
}

/** The URL of the FHIR page showing a request. */
export const fhirPageUrl = (q: string) => `/fhir?q=${encodeURIComponent(q)}`;

export function PageHeader({ title, subject, space, section, actions, onEdit, agent, fhir, link, history, onDelete, className = "" }: HeaderProps) {
  const more: MenuItem[] = [
    ...(fhir ? [{ label: "View as FHIR", run: () => navigate(fhirPageUrl(fhir)) }] : []),
    { label: "Copy link", run: () => { navigator.clipboard.writeText(`${location.origin}${link ?? location.pathname + location.search}`).then(() => toast("Link copied", "success"), () => toast("Could not copy the link", "error")); } },
    ...(history ? [{ label: "History", run: () => (history === true ? window.dispatchEvent(new Event(SHOW_HISTORY)) : navigate(history)) }] : []),
    ...(onDelete ? [{ label: "Delete", run: onDelete, danger: true }] : []),
  ];
  return (
    <div className={`title-row ${className}`}>
      <div className="title-row-title">{title}</div>
      <div className="title-actions">
        {actions}
        {(subject || space) && <PresenceAvatars subject={subject} space={space} section={section} />}
        {onEdit && <button className="btn btn-sm" onClick={onEdit}>Edit</button>}
        {agent && <AgentMenu target={agent} />}
        <MenuButton label="More actions" items={more} className="icon-btn more-btn" width={200}><Icon name="dots" /></MenuButton>
      </div>
    </div>
  );
}
