// Who else is here (src/live/presenceClient.ts): a small row of avatars in a page header, and a
// quiet "… is editing" marker next to a section someone else has an editor open on.
import React from "react";
import { useStore } from "../../store";
import { Icon } from "../../ui";
import { AgentIcon } from "../../agent/AgentMenu";
import { usePeople, type Person } from "../../live/presenceClient";

const MAX_SHOWN = 4;
const AV_COLORS = ["#0052CC", "#00875A", "#5243AA", "#DE350B", "#FF8B00", "#00A3BF", "#6554C0", "#172B4D"];

/** "Ada" or "Ada via agent (Claude)" (the ViaAgent wording). */
export const personName = (p: Person) => (p.via ? `${p.name} via agent (${p.via.label})` : p.name);
function doing(p: Person, section?: (s: string) => string) {
  if (p.state === "editing") return p.section ? `editing ${section ? section(p.section) : p.section}` : "editing";
  if (p.state === "idle") return "away";
  return "viewing";
}

function Face({ p, size }: { p: Person; size: number }) {
  const user = useStore((s) => s.users.get(p.who));
  const name = user?.name ?? p.name;
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const color = AV_COLORS[[...p.who].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_COLORS.length];
  return (
    <span className="avatar" style={{ width: size, height: size, background: color, fontSize: size * 0.4 }}>
      {user?.avatar ? <img src={user.avatar} alt="" loading="lazy" /> : initials}
    </span>
  );
}

/**
 * Others on this object (`subject`), or anywhere in this space (`space` alone). Nothing when no
 * one else is here. `section` names a section for the tooltip ("the description").
 */
export function PresenceAvatars({ subject, space, section }: { subject?: string; space?: string; section?: (s: string) => string }) {
  const list = usePeople({ subject, space });
  if (!list.length) return null;
  const shown = list.slice(0, MAX_SHOWN);
  const more = list.length - shown.length;
  const lines = list.map((p) => `${personName(p)}: ${subject ? doing(p, section) : p.state === "idle" ? "away" : p.state === "editing" ? "editing" : "here"}`);
  const label = `${subject ? "Also here" : "In this space"}: ${lines.join("; ")}`;
  return (
    <div className="presence" role="group" aria-label={label} title={lines.join("\n")} data-presence={list.map((p) => `${p.who}${p.via ? "+agent" : ""}:${p.state}${p.section ? `:${p.section}` : ""}`).join(" ")}>
      {shown.map((p) => (
        <span key={`${p.who}|${p.via?.device ?? ""}`} className={`presence-face ${p.state}`}>
          <Face p={p} size={24} />
          {p.via && <span className="presence-agent"><AgentIcon size={10} /></span>}
        </span>
      ))}
      {more > 0 && <span className="presence-more">+{more}</span>}
    </div>
  );
}

/** "Ada is editing" next to a section heading, when someone else has an editor open on it (any section when none is named). */
export function EditingMarker({ subject, space, section }: { subject: string; space?: string; section?: string }) {
  const list = usePeople({ subject, space }).filter((p) => p.state === "editing" && (section == null || p.section === section));
  if (!list.length) return null;
  const names = list.map(personName);
  const text = names.length === 1 ? `${names[0]} is editing` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are editing`;
  return <span className="editing-marker" role="status"><Icon name="edit" size={12} /> {text}</span>;
}
