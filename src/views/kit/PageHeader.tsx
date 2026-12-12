// The one header row every object page shares: the title, then one action row (right-aligned,
// wrapping under the title when it does not fit): who else is here, the page's own actions, Edit,
// History (when it is on another page), Copy link, Delete, then always last and in this order
// Agent ▾ and FHIR ▾. FHIR ▾ is part of the FHIR overlay (src/settings.ts) and hides with it.
// Pages pass only what applies; nothing else goes in a header, and nothing is behind a "⋯".
import React from "react";
import { Link, navigate } from "../../router";
import { toast } from "../../store";
import { Icon } from "../../ui";
import { AgentMenu, type AgentTarget } from "../../agent/AgentMenu";
import { copyText } from "../../agent/client";
import { useShowFhir } from "../../settings";
import { MenuButton, type MenuItem } from "./Menu";
import { PresenceAvatars } from "./Presence";

export interface HeaderProps {
  /** The page's title (an h1, or an inline editor for it). */
  title: React.ReactNode;
  /** Presence: the object on screen ("Task/x"), or just the space. */
  subject?: string; space?: string; section?: (s: string) => string;
  /** The object's own actions (Ask someone to fill this, Amend, New issue), first in the row. */
  actions?: React.ReactNode;
  /** Where editing applies outside the page itself (the wiki editor, a form's Build tab). */
  onEdit?: () => void;
  agent?: AgentTarget;
  /** The FHIR request that shows this page's data: "Task/x" or a search. */
  fhir?: string;
  /** The page's own URL for Copy link (default: the current URL). */
  link?: string;
  /** The URL of this object's History when it is on another page (pages with an Activity section show it as a tab). */
  history?: string;
  /** Delete, with its own confirmation. */
  onDelete?: () => void;
  className?: string;
}

/** The URL of the FHIR page showing a request (`show`: run Validate, or scroll to the field table). */
export const fhirPageUrl = (q: string, show?: "validate" | "fields") => `/fhir?q=${encodeURIComponent(q)}${show ? `&show=${show}` : ""}`;

export function PageHeader({ title, subject, space, section, actions, onEdit, agent, fhir, link, history, onDelete, className = "" }: HeaderProps) {
  const copyLink = () => copyText(`${location.origin}${link ?? location.pathname + location.search}`).then(() => toast("Link copied", "success"), () => toast("Could not copy the link", "error"));
  return (
    <div className={`title-row ${className}`}>
      <div className="title-row-title">{title}</div>
      <div className="title-actions">
        {(subject || space) && <PresenceAvatars subject={subject} space={space} section={section} />}
        {actions}
        {onEdit && <button className="btn btn-sm" onClick={onEdit}><Icon name="edit" size={14} /> Edit</button>}
        {history && <Link className="btn btn-sm" to={history}><Icon name="clock" size={14} /> History</Link>}
        <button className="btn btn-sm" onClick={copyLink}><Icon name="link" size={14} /> Copy link</button>
        {onDelete && <button className="btn btn-sm" onClick={onDelete}><Icon name="trash" size={14} /> Delete</button>}
        {/* Agent ▾ and FHIR ▾ wrap together, so on a phone they share the last line. */}
        {(agent || fhir) && <span className="mark-btns">{agent && <AgentMenu target={agent} />}{fhir && <FhirMenu request={fhir} />}</span>}
      </div>
    </div>
  );
}

/** "Task/x" (one resource), not a search or a history. */
const isResource = (q: string) => /^[A-Z][A-Za-z]+\/[A-Za-z0-9\-.]{1,64}$/.test(q);

/**
 * FHIR ▾: everything FHIR about the object on screen: the request, the resource as JSON, where each
 * field lives, Validate, its version history as FHIR, and the request as curl. Hidden with FHIR details.
 */
export function FhirMenu({ request }: { request: string }) {
  const show = useShowFhir();
  if (!show) return null;
  const one = isResource(request);
  const type = request.split(/[/?]/)[0];
  const curl = () => copyText(`curl -H 'Accept: application/fhir+json' '${location.origin}/fhir/${request}'`)
    .then(() => toast("Copied the curl command", "success"), () => toast("Could not copy", "error"));
  const items: MenuItem[] = one ? [
    { label: "View as JSON", hint: "The resource on the FHIR page", run: () => navigate(fhirPageUrl(request)) },
    { label: "Where each field lives", hint: "Each field and the FHIR element that stores it", run: () => navigate(fhirPageUrl(request, "fields")) },
    { label: "Validate", hint: `POST ${type}/$validate`, run: () => navigate(fhirPageUrl(request, "validate")) },
    { label: "Version history", hint: `GET ${request}/_history`, run: () => navigate(fhirPageUrl(`${request}/_history`)) },
    { label: "Copy curl", hint: "The same read from a terminal", run: curl },
  ] : [
    { label: "View as JSON", hint: "The search results on the FHIR page", run: () => navigate(fhirPageUrl(request)) },
    { label: "Copy curl", hint: "The same search from a terminal", run: curl },
  ];
  const head = <div className="fhir-menu-head"><span className="muted small">This page reads</span><code className="small">GET /fhir/{decodeURIComponent(request)}</code></div>;
  return (
    <MenuButton label="FHIR" className="btn btn-sm mark-btn fhir-btn" width={320} items={items} head={head}>
      <Icon name="fhir" size={14} /> FHIR <Icon name="chevron" size={12} />
    </MenuButton>
  );
}
