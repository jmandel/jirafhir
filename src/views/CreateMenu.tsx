// One way to make things: "+ Create" in the top bar (and the c key) opens New issue / New page /
// New form; each dialog starts in the space you are in and has a space picker. The New … buttons
// on the Issues, Pages and Forms tabs open the same dialogs with the kind chosen.
import React from "react";
import { useStore } from "../store";
import { eventSpaceOf, kindOfSpace, tracksOfEvent } from "../connectathon/data";
import type { Space } from "../model";

export type CreateKind = "issue" | "page" | "form";
export const CREATE_KINDS: { id: CreateKind; label: string; hint: string }[] = [
  { id: "issue", label: "New issue", hint: "A task, bug or decision" },
  { id: "page", label: "New page", hint: "A wiki page" },
  { id: "form", label: "New form", hint: "Questions people fill out" },
];

/** Open the New issue / page / form dialog (the app shell listens), optionally in a given space. */
export function openCreate(kind: CreateKind, space?: string) {
  window.dispatchEvent(new CustomEvent("stoke:create", { detail: { kind, space } }));
}

/** Spaces in the order people think of them: each event, then its tracks; then the rest. */
export function spacesInOrder(spaces: Space[]): { space: Space; depth: number }[] {
  const out: { space: Space; depth: number }[] = [];
  for (const s of [...spaces].sort((a, b) => a.name.localeCompare(b.name))) {
    const kind = kindOfSpace(s);
    if (kind === "track" && eventSpaceOf(spaces, s)) continue;
    out.push({ space: s, depth: 0 });
    if (kind === "event") for (const t of tracksOfEvent(spaces, s)) out.push({ space: t, depth: 1 });
  }
  return out;
}

/** The space a new thing goes in: events and their tracks, tracks indented under their event. */
export function SpaceSelect({ id, value, onChange }: { id?: string; value?: string; onChange: (key: string) => void }) {
  const spaces = useStore((s) => s.spaces);
  return (
    <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {spacesInOrder(spaces).map(({ space, depth }) => <option key={space.key} value={space.key}>{depth ? "    " : ""}{space.name}</option>)}
    </select>
  );
}
