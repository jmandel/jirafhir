// Page properties (docs/page-blocks.md, "Page properties"). Pure: shared by the editor, the page
// renderer, the live lists (src/blocks/resolve.ts), the proxy (server.ts stamps page-property
// extensions on every page and draft write) and the scripts.
//
// Any page may have a "## Properties" section of "- Key: value" lines, with any keys. Without a
// declaration a property is plain text. A template may declare the keys it expects, with a type in
// the hint (optional):
//   - Kickoff: <!-- date-time; within 2026-12-08 – 2026-12-18 -->
//   - Status: <!-- status: Proposed | Scheduled | Dropped -->
// and the editor then checks and completes them on pages made from it ("did you mean Kickoff?",
// "not one of …"). Types: text, choice, status, date, date-time, people, link, number. A page may
// also give a key's type in its own hint.
//
// Stored (by the proxy, never typed by hand) as one extension per property on the Composition:
//   page-property: key (code, from the label: "Work group" -> work-group), label, type, text (as
//              written), value (typed: valueString, valueDate, valueDateTime, valueReference ->
//              Practitioner (one per person), valueDecimal, valueUri), index (valueCoding system =
//              <NS>/property/<key>, code = the normalized value: the token the `property`
//              SearchParameter indexes, so Composition?property=<NS>/property/status|scheduled
//              works), problem (why the value did not
//              fit its declared type, or a soft warning such as a date outside its window). A value
//              that does not fit is kept as text and flagged, never dropped.
import { NS } from "../model";

export const EXT_PROP = `${NS}/StructureDefinition/page-property`;
/** The index token's system for a key (an absolute URI, as Coding.system must be): <NS>/property/<key>. */
export const propSystem = (key: string) => `${NS}/property/${key}`;
export const PROP_TYPES = ["text", "choice", "status", "date", "date-time", "people", "link", "number"] as const;
export type PropType = (typeof PROP_TYPES)[number];

export interface PropDef {
  label: string; key: string; type: PropType;
  /** choice and status: the allowed values. */
  options?: string[];
  /** date and date-time: the window the value should fall in (ISO days, inclusive). */
  within?: { start: string; end: string };
  /** The hint as written (for the editor's tooltip). */
  hint?: string;
}

export interface PropValue {
  key: string; label: string; type: PropType;
  /** The value as written (hints removed). */
  text: string;
  /** Parsed: false when the value does not fit its type (kept as text). Empty values are ok. */
  ok: boolean;
  /** Why it did not parse, or a soft warning (outside the window, no time zone). */
  problem?: string;
  /** A soft warning only (the value is still typed). */
  warning?: boolean;
  /** date: YYYY-MM-DD; date-time: a full dateTime with offset, or a day when no time was given. */
  date?: string;
  /** people: Practitioner ids. */
  people?: string[];
  /** choice / status: the option as the template spells it. */
  choice?: string;
  number?: number;
  link?: { label?: string; url: string };
  /** The tokens the `property` SearchParameter indexes (normalized values). */
  index: string[];
}

/** "Work group" -> "work-group", "Kickoff" -> "kickoff". */
export const propKey = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "property";
/** A value as a search token: lower case, words joined by hyphens ("Test an IG" -> "test-an-ig"). */
export const propToken = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);

const HINT = /<!--([\s\S]*?)-->/g;
const stripHints = (s: string) => s.replace(HINT, "").trim();

// ---------- the Properties section ----------
export interface PropLine {
  label: string; value: string;
  /** The first hint on the line, without the comment markers. */
  hint?: string;
  /** 0-based line number inside the section's Markdown. */
  line: number;
  /** Offsets of the label and the value inside the section's Markdown (for the editor). */
  labelFrom: number; labelTo: number; valueFrom: number; valueTo: number;
}

/** The "- Label: value" lines of a Properties section (other lines are ignored). */
export function propLines(md: string): PropLine[] {
  const out: PropLine[] = [];
  let at = 0;
  md.split("\n").forEach((line, i) => {
    const m = /^(\s*[-*+]\s+)([^:<\n]{1,60}?)\s*:(.*)$/.exec(line);
    if (m) {
      const hint = /<!--([\s\S]*?)-->/.exec(m[3])?.[1]?.trim();
      const raw = m[3];
      const value = stripHints(raw);
      const labelFrom = at + m[1].length;
      const colon = line.indexOf(":", m[1].length + m[2].length);
      const lead = raw.length - raw.trimStart().length;
      const valueFrom = at + colon + 1 + lead;
      const shown = raw.trimStart().split("<!--")[0].trimEnd();
      out.push({ label: m[2].trim(), value, hint, line: i, labelFrom, labelTo: labelFrom + m[2].length, valueFrom, valueTo: valueFrom + shown.length });
    }
    at += line.length + 1;
  });
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number | string) => String(n).padStart(2, "0");
/** "Dec 8", "December 8, 2026", "2026-12-08" -> parts (year may be missing). */
function dayParts(s: string): { y?: number; m: number; d: number } | undefined {
  let x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (x) return { y: +x[1], m: +x[2], d: +x[3] };
  x = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(s.trim());
  if (x && MONTHS.includes(x[1].toLowerCase())) return { y: x[3] ? +x[3] : undefined, m: MONTHS.indexOf(x[1].toLowerCase()) + 1, d: +x[2] };
  return undefined;
}
/** "2026-12-08 – 2026-12-18", "Dec 8–18, 2026", "Dec 8 – Jan 3, 2027" -> ISO days. */
export function parseWindow(s: string): { start: string; end: string } | undefined {
  const t = s.trim();
  const m = /^(.*?)\s+(?:–|—|-|to)\s+(.*)$/.exec(t) ?? /^(.*?)\s*(?:\.\.|–|—)\s*(.*)$/.exec(t) ?? (/^\d{4}-/.test(t) ? null : /^(.*?)\s*-\s*(.*)$/.exec(t));
  if (!m) return undefined;
  let a = m[1], b = m[2];
  // "Dec 8–18, 2026": the end is a bare day of the same month.
  const bare = /^(\d{1,2})(,?\s+\d{4})?$/.exec(b);
  const sa = dayParts(a.replace(/,\s*$/, ""));
  if (bare && sa) b = `${MONTHS[sa.m - 1]} ${bare[1]}${bare[2] ?? ""}`;
  const pb = dayParts(b);
  const pa = sa;
  if (!pa || !pb) return undefined;
  const yb = pb.y ?? pa.y;
  const ya = pa.y ?? (yb != null && pa.m > pb.m ? yb - 1 : yb);
  if (ya == null || yb == null) return undefined;
  return { start: `${ya}-${pad(pa.m)}-${pad(pa.d)}`, end: `${yb}-${pad(pb.m)}-${pad(pb.d)}` };
}

/** A hint's type declaration: "date-time; within …", "choice: A | B", "people". */
export function parsePropHint(hint?: string): Pick<PropDef, "type" | "options" | "within"> | undefined {
  if (!hint) return undefined;
  const parts = hint.split(";").map((x) => x.trim());
  const m = /^([a-z-]+)\s*(?::\s*(.*))?$/i.exec(parts[0]);
  const type = m?.[1].toLowerCase() as PropType;
  if (!m || !PROP_TYPES.includes(type)) return undefined;
  const options = m[2] ? m[2].split("|").map((o) => o.trim()).filter(Boolean) : undefined;
  let within: PropDef["within"];
  for (const p of parts.slice(1)) { const w = /^within\s+(.*)$/i.exec(p); if (w) within = parseWindow(w[1]); }
  return { type, ...(options?.length ? { options } : {}), ...(within ? { within } : {}) };
}

/** The properties a template declares (its Properties section's Markdown), in order. */
export function propSchema(md?: string): PropDef[] {
  const seen = new Set<string>();
  const out: PropDef[] = [];
  for (const l of propLines(md ?? "")) {
    const key = propKey(l.label);
    if (seen.has(key)) continue;
    seen.add(key);
    const t = parsePropHint(l.hint);
    out.push({ label: l.label, key, type: t?.type ?? "text", ...(t?.options ? { options: t.options } : {}), ...(t?.within ? { within: t.within } : {}), ...(l.hint ? { hint: l.hint } : {}) });
  }
  return out;
}

// ---------- typing a value ----------
export interface PeopleLookup {
  /** @login or a whole name -> Practitioner id. */
  person(handleOrName: string): string | undefined;
}

const ZONES: Record<string, string> = {
  ET: "America/New_York", EST: "America/New_York", EDT: "America/New_York",
  CT: "America/Chicago", CST: "America/Chicago", CDT: "America/Chicago",
  MT: "America/Denver", MST: "America/Denver", MDT: "America/Denver",
  PT: "America/Los_Angeles", PST: "America/Los_Angeles", PDT: "America/Los_Angeles",
  CET: "Europe/Berlin", CEST: "Europe/Berlin", BST: "Europe/London",
  UTC: "UTC", GMT: "UTC", Z: "UTC",
};
/** Minutes east of UTC that `zone` has at the given local time. */
function zoneOffset(zone: string, y: number, mo: number, d: number, h: number, mi: number): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const at = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
  };
  let off = (at(guess) - guess) / 60000;
  off = (at(guess - off * 60000) - (guess - off * 60000)) / 60000; // settle across a DST change
  return off;
}
const offsetText = (min: number) => `${min < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(min) / 60))}:${pad(Math.abs(min) % 60)}`;

/**
 * A date with an optional time: "2027-01-05", "2027-01-05 11:00 ET", "2027-01-05T11:00-05:00",
 * "Jan 5, 2027, 3:00 pm CST", "Dec 9, 2026 12:00 PM ET". Returns the day, and a full dateTime when
 * a time and a zone were given.
 */
export function parseWhen(text: string): { day: string; dateTime?: string; time?: string; noZone?: boolean } | undefined {
  const s = text.trim().replace(/\s+/g, " ");
  let y: number, mo: number, d: number, rest: string;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](.*))?$/.exec(s);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; rest = m[4] ?? ""; }
  else {
    m = /^(?:[A-Za-z]+,? )?([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})(?:,? (?:at )?(.*))?$/.exec(s);
    if (!m || !MONTHS.includes(m[1].toLowerCase())) return undefined;
    y = +m[3]; mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = +m[2]; rest = m[4] ?? "";
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  const day = `${y}-${pad(mo)}-${pad(d)}`;
  rest = rest.trim();
  if (!rest) return { day };
  const t = /^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*([ap]\.?m\.?)?\s*(Z|[+-]\d{2}:?\d{2}|[A-Za-z]{1,5})?\b/i.exec(rest);
  if (!t) return undefined;
  let h = +t[1];
  const mi = t[2] ? +t[2] : 0;
  const ap = t[3]?.toLowerCase().replace(/\./g, "");
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (h > 23 || mi > 59) return undefined;
  const time = `${pad(h)}:${pad(mi)}`;
  const z = t[4];
  let off: number | undefined;
  if (z && /^[+-]\d{2}:?\d{2}$/.test(z)) { const zz = z.replace(":", ""); off = (zz[0] === "-" ? -1 : 1) * (+zz.slice(1, 3) * 60 + +zz.slice(3, 5)); }
  else if (z && ZONES[z.toUpperCase()]) off = zoneOffset(ZONES[z.toUpperCase()], y, mo, d, h, mi);
  else if (z) return { day, time, noZone: true };
  if (off == null) return { day, time, noZone: true };
  return { day, time, dateTime: `${day}T${time}:00${off === 0 ? "Z" : offsetText(off)}` };
}

const LINK = /^\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)$/;
export const fmtWindow = (w: { start: string; end: string }) => `${w.start} – ${w.end}`;

/** Type one value against its definition. */
export function typeProp(def: Pick<PropDef, "label" | "type" | "options" | "within"> & { key?: string }, text: string, people?: PeopleLookup): PropValue {
  const v: PropValue = { key: def.key ?? propKey(def.label), label: def.label, type: def.type, text: text.trim(), ok: true, index: [] };
  const t = v.text;
  if (!t) return v;
  const bad = (problem: string) => { v.ok = false; v.problem = problem; v.index = [propToken(t)].filter(Boolean); return v; };
  switch (def.type) {
    case "text": v.index = [propToken(t)].filter(Boolean); return v;
    case "choice": case "status": {
      const opt = def.options?.find((o) => propToken(o) === propToken(t));
      if (def.options?.length && !opt) return bad(`Not one of: ${def.options.join(", ")}`);
      v.choice = opt ?? t; v.index = [propToken(v.choice)]; return v;
    }
    case "number": {
      const n = /^-?\d+(?:\.\d+)?$/.test(t.replace(/,/g, "")) ? Number(t.replace(/,/g, "")) : NaN;
      if (!Number.isFinite(n)) return bad("Not a number");
      v.number = n; v.index = [String(n)]; return v;
    }
    case "link": {
      const m = LINK.exec(t);
      const url = m ? m[2] : t;
      if (!/^https?:\/\/\S+$/i.test(url) && !/^\/\S*$/.test(url)) return bad("Not a link: write a URL or [label](URL)");
      v.link = { ...(m?.[1] ? { label: m[1] } : {}), url }; v.index = [url]; return v;
    }
    case "people": {
      const names = t.split(/\s*(?:,|;|\band\b)\s*/).map((x) => x.trim()).filter(Boolean);
      const ids: string[] = [], unknown: string[] = [];
      for (const n of names) { const id = people?.person(n.replace(/^@/, "")); if (id) ids.push(id); else unknown.push(n); }
      if (unknown.length) { if (!ids.length) return bad(`No account for ${unknown.join(", ")}`); v.problem = `No account for ${unknown.join(", ")}`; v.warning = true; }
      v.people = [...new Set(ids)]; v.index = v.people; return v;
    }
    case "date": case "date-time": {
      const w = parseWhen(t);
      if (!w) return bad(`Not a date: write ${def.type === "date" ? "2027-01-05" : "2027-01-05 11:00 ET"}`);
      v.date = def.type === "date-time" && w.dateTime ? w.dateTime : w.day;
      v.index = [w.day];
      if (def.type === "date-time" && w.time && w.noZone) { v.problem = "No time zone (add ET, UTC or +01:00): only the date is kept"; v.warning = true; }
      if (def.within && (w.day < def.within.start || w.day > def.within.end)) { v.problem = `Outside ${fmtWindow(def.within)}`; v.warning = true; }
      return v;
    }
  }
}

// ---------- a page's properties ----------
/** Levenshtein distance (small strings). */
function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** The closest of `labels` to `label`, when it is close enough to be a typo ("Track Kick off Call" -> "Kickoff"). */
export function didYouMean(label: string, labels: string[]): string | undefined {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const x = n(label);
  let best: string | undefined, score = Infinity;
  for (const l of labels) {
    const y = n(l);
    const s = x.includes(y) || y.includes(x) ? Math.abs(x.length - y.length) / 4 : distance(x, y);
    if (s < score) { score = s; best = l; }
  }
  return best && score <= Math.max(2, Math.ceil(n(best).length / 3)) ? best : undefined;
}

export interface PageProps {
  values: PropValue[];
  /** Labels on the page its template does not declare, with the nearest declared label. */
  unknown: { label: string; line: number; suggestion?: string }[];
}

/** A page's properties typed against its template's schema (no schema: each line's own hint, else text). */
export function readProps(md: string | undefined, schema: PropDef[] | undefined, people?: PeopleLookup): PageProps {
  const values: PropValue[] = [];
  const unknown: PageProps["unknown"] = [];
  const seen = new Set<string>();
  for (const l of propLines(md ?? "")) {
    const key = propKey(l.label);
    if (seen.has(key)) continue;
    seen.add(key);
    const def = schema?.find((d) => d.key === key);
    if (schema?.length && !def) unknown.push({ label: l.label, line: l.line, suggestion: didYouMean(l.label, schema.map((d) => d.label)) });
    const own = parsePropHint(l.hint);
    values.push(typeProp(def ?? { label: l.label, key, type: own?.type ?? "text", options: own?.options, within: own?.within }, l.value, people));
  }
  return { values, unknown };
}

// ---------- FHIR ----------
export function propExtension(v: PropValue): any {
  const value: any[] = [];
  if (v.ok && v.text) {
    if (v.type === "people") for (const id of v.people ?? []) value.push({ url: "value", valueReference: { reference: `Practitioner/${id}` } });
    else if (v.type === "date" || v.type === "date-time") value.push({ url: "value", ...(v.date && v.date.length > 10 ? { valueDateTime: v.date } : { valueDate: v.date }) });
    else if (v.type === "number") value.push({ url: "value", valueDecimal: v.number });
    else if (v.type === "link") value.push({ url: "value", valueUri: v.link!.url });
    else value.push({ url: "value", valueString: v.choice ?? v.text });
  }
  return {
    url: EXT_PROP,
    extension: [
      { url: "key", valueCode: v.key },
      { url: "label", valueString: v.label },
      { url: "type", valueCode: v.type },
      ...(v.text ? [{ url: "text", valueString: v.text }] : []),
      ...value,
      ...v.index.map((code) => ({ url: "index", valueCoding: { system: propSystem(v.key), code } })),
      ...(v.problem ? [{ url: "problem", valueString: v.problem }] : []),
    ],
  };
}

/** The properties stamped on a Composition (what the proxy wrote), as PropValues. */
export function propsOf(c: any): PropValue[] {
  return (c?.extension || []).filter((e: any) => e.url === EXT_PROP).map((e: any) => {
    const parts = e.extension || [];
    const one = (u: string) => parts.find((p: any) => p.url === u);
    const all = (u: string) => parts.filter((p: any) => p.url === u);
    const type = (one("type")?.valueCode ?? "text") as PropType;
    const values = all("value");
    const problem = one("problem")?.valueString as string | undefined;
    const v: PropValue = {
      key: one("key")?.valueCode ?? "", label: one("label")?.valueString ?? "", type, text: one("text")?.valueString ?? "",
      ok: values.length > 0 || !one("text"), index: all("index").map((p: any) => p.valueCoding?.code).filter(Boolean),
      ...(problem ? { problem } : {}),
    };
    if (problem && v.ok) v.warning = true;
    if (type === "people") v.people = values.map((p: any) => p.valueReference?.reference?.replace(/^Practitioner\//, "")).filter(Boolean);
    else if (type === "date" || type === "date-time") v.date = values[0]?.valueDateTime ?? values[0]?.valueDate;
    else if (type === "number") v.number = values[0]?.valueDecimal;
    else if (type === "link" && values[0]) v.link = { url: values[0].valueUri };
    else if ((type === "choice" || type === "status") && values[0]) v.choice = values[0].valueString;
    return v;
  });
}

/** Replace the page-property extensions of a Composition (without touching anything else). */
export function withProps(c: any, values: PropValue[]): any {
  const extension = [...(c.extension || []).filter((e: any) => e.url !== EXT_PROP), ...values.map(propExtension)];
  const { extension: _e, ...rest } = c;
  return extension.length ? { ...rest, extension } : rest;
}

/** A property value as a sortable key (dates and numbers compare as such). */
export function propSortKey(v?: PropValue): string | number {
  if (!v || !v.text) return "";
  if (v.type === "number" && v.number != null) return v.number;
  if ((v.type === "date" || v.type === "date-time") && v.date) return v.date;
  return (v.choice ?? v.text).toLowerCase();
}

/** Rename a property's label in a Properties section's Markdown (the template-wide rename), keeping each value. */
export function renamePropLabel(sectionMarkdown: string, from: string, to: string): string {
  const key = propKey(from);
  return sectionMarkdown.split("\n").map((line) => {
    const m = /^(\s*[-*+]\s+)([^:<\n]{1,60}?)(\s*:.*)$/.exec(line);
    return m && propKey(m[2]) === key ? `${m[1]}${to}${m[3]}` : line;
  }).join("\n");
}
