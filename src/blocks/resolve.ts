// The live-list resolver (docs/page-blocks.md, "Live lists"): one list's query compiled to a FHIR
// search, run, checked row by row and turned into cells. Shared by the page renderer in the
// browser and by the proxy's Composition/<id>/$render, so agents get exactly what readers see. It
// reads only through `io` (the browser's FHIR client, or the proxy's read cache), as the viewer,
// with bounded result sizes (MAX_ROWS), so no page author can make one view cost more than a few
// searches.
//
// One mechanism for every kind. A kind (LIST_KINDS) is data: its resource type, its fields (each
// with how a value resolves: a space key, a person, a page, template or form name; and the search
// parameter it narrows with, if any), its columns, and what any other field or column name means
// (a page property on pages, a question's text on responses). The engine:
//   1. parses the query (src/query.ts, with the page-relative scopes `under this page`,
//      `in this space`, `from template "Name"`) and resolves the names in it;
//   2. narrows the search with the clauses joined by AND at the top level that have a parameter;
//   3. checks the whole query on each row (so OR, NOT and comparisons on properties and answers
//      mean the same thing on every kind), sorts (ORDER BY, else the first column), builds cells.
// Issues are the one exception: the issue query language compiles to Task searches as it always
// has (src/query.ts), sorted by the server; `in this space` works there too.
import { CS_WIKI } from "../wiki/model";
import { EXT, SYS_SPACE_KEY, COLUMNS, ISSUE_TYPES, PRIORITIES, CS_KIND, resolutionName, taskToIssue, type Issue } from "../model";
import { compileQuery, parseQuery, pushNot, runCompiled, type Clause, type Node } from "../query";
import { CAT_EXT_GROUP } from "../connectathon/model";
import { propKey, propSystem, propsOf, propSortKey, propToken, type PropValue } from "./properties";
import { actionsOf, ownerSystem } from "./checklist";
import { MAX_ROWS, storedTarget, type Embed, type EmbedKind, type PageLink } from "./model";

// ---------- context ----------
export interface ResolveSpace { id: string; key: string; name: string; raw?: any }
export interface ResolveUser { id: string; name: string; login?: string }
export interface ResolveCtx {
  /** The page the list is on: its id, its space (Group id) and its stored resolutions. */
  page?: { id: string; space?: string; links?: PageLink[] };
  spaces: ResolveSpace[];
  users: ResolveUser[];
  /** Who is looking (`me`, currentUser()). */
  me?: string;
}
/** Reads as the viewer: GET a FHIR path (relative to the base), returning the JSON. */
export interface IO { get(path: string): Promise<any> }

/** Every result of a search, following next links, up to `max` resources (and whether there were more). */
export async function fetchAll(io: IO, path: string, max = MAX_ROWS): Promise<{ resources: any[]; more: boolean }> {
  const out: any[] = [];
  let b = await io.get(path);
  for (let pages = 0; ; pages++) {
    for (const e of b?.entry || []) if (e.search?.mode !== "include") out.push(e.resource);
    const next = b?.link?.find((l: any) => l.relation === "next")?.url;
    if (!next || out.length >= max || pages > 10) return { resources: out.slice(0, max), more: Boolean(next) || out.length > max };
    b = await io.get(next.replace(/^.*?\/fhir\/?/, ""));
  }
}

// ---------- people ----------
const squash = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
/** @login, a whole name, an id, `me` or currentUser() -> Practitioner id. */
export function personLookup(users: ResolveUser[], me?: string) {
  const by = new Map<string, string>();
  for (const u of users) {
    by.set(u.id.toLowerCase(), u.id);
    if (u.login) by.set(u.login.toLowerCase(), u.id);
    if (!/\s/.test(u.name)) by.set(u.name.toLowerCase(), u.id);
  }
  return (s: string): string | undefined => {
    const v = s.trim().replace(/^@/, "").replace(/^Practitioner\//, "");
    if (/^(me|currentuser\(\))$/i.test(v)) return me || undefined;
    return by.get(v.toLowerCase()) ?? users.find((u) => u.name.toLowerCase() === v.toLowerCase() || squash(u.name) === squash(v))?.id;
  };
}

// ---------- the list kinds ----------
type Resolver = "space" | "person" | "page" | "template" | "form" | "bool";
export interface FieldDef {
  name: string; hint: string; ops: string[];
  /** How a value in the query resolves before matching (a space key to its Group id, …). */
  resolve?: Resolver;
  /** The search parameter it narrows with at the top level (given the resolved values). */
  param?: (op: string, values: string[]) => string | undefined;
}
export interface ColumnDef { id: string; label: string; hint: string }
export interface KindDef {
  kind: EmbedKind; resourceType: string; noun: string; plural: string;
  fields: FieldDef[]; columns: ColumnDef[]; defaults: string[];
  /** What other field and column names mean: a page property (pages), a question's text (responses). */
  free?: "property" | "answer";
  /** Two fields that narrow together with one parameter when both are given (= or IN) at the top level. */
  pair?: { fields: [string, string]; param: (a: string[], b: string[]) => string };
}
const EQ = ["=", "!=", "in", "not in"], DATE = [">=", "<=", ">", "<", "="];
const enc = (v: string) => encodeURIComponent(v).replace(/%2C/g, ",").replace(/%7C/g, "|").replace(/%2F/g, "/").replace(/%3A/g, ":");
const PREFIX: Record<string, string> = { ">=": "ge", "<=": "le", ">": "gt", "<": "lt", "=": "eq" };
const isEq = (op: string) => op === "=" || op === "in";
const dateParam = (name: string) => (op: string, v: string[]) => (PREFIX[op] ? `${name}=${PREFIX[op]}${relDay(v[0])}` : undefined);
const eqParam = (name: string, map: (v: string) => string = (v) => v) => (op: string, v: string[]) => (isEq(op) ? `${name}=${v.map((x) => enc(map(x))).join(",")}` : undefined);
const titleParam = (name: string) => (op: string, v: string[]) => (op === "~" ? `${name}:contains=${enc(v[0])}` : op === "=" ? `${name}:exact=${enc(v[0])}` : undefined);

/** The page-relative scopes, on every kind that lists pages or what is on them. */
const PAGE_SCOPES: FieldDef[] = [
  { name: "space", hint: "Space key, or `in this space`", ops: EQ, resolve: "space", param: eqParam("subject", (id) => `Group/${id}`) },
  { name: "under", hint: "Child pages of a page (`under this page`, `under \"Title\"`)", ops: ["=", "!="], resolve: "page", param: eqParam("parent-page", (id) => `Composition/${id}`) },
  { name: "template", hint: "Pages made from a template (`from template \"Name\"`)", ops: ["=", "!="], resolve: "template", param: (op, v) => (op === "=" && v.length === 1 ? `from-template:below=${enc(`Composition/${v[0]}/_history/`)}` : undefined) },
];

export const LIST_KINDS: Record<EmbedKind, KindDef> = {
  issues: {
    kind: "issues", resourceType: "Task", noun: "issue", plural: "issues",
    fields: [], // the issue query language's own fields (src/querySuggest.ts FIELDS)
    columns: [
      { id: "key", label: "Key", hint: "Issue key" }, { id: "summary", label: "Summary", hint: "Task.description" },
      { id: "status", label: "Status", hint: "Workflow column" }, { id: "assignee", label: "Assignee", hint: "Task.owner" },
      { id: "reporter", label: "Reporter", hint: "Task.requester" }, { id: "priority", label: "Priority", hint: "Task.priority" },
      { id: "type", label: "Type", hint: "Issue type" }, { id: "due", label: "Due", hint: "Due date" },
      { id: "updated", label: "Updated", hint: "Last change" }, { id: "created", label: "Created", hint: "Task.authoredOn" },
      { id: "labels", label: "Labels", hint: "Labels" }, { id: "resolution", label: "Resolution", hint: "How it ended" },
      { id: "space", label: "Space", hint: "Space key" },
    ],
    defaults: ["key", "summary", "assignee", "status"],
  },
  pages: {
    kind: "pages", resourceType: "Composition", noun: "page", plural: "pages", free: "property",
    fields: [
      ...PAGE_SCOPES,
      { name: "title", hint: "Page title", ops: ["=", "!=", "~"], param: titleParam("title") },
      { name: "text", hint: "Words anywhere in the page (full text)", ops: ["~"], param: (op, v) => (op === "~" ? `_text=${enc(v[0])}` : undefined) },
      { name: "updated", hint: "Last published", ops: DATE, param: dateParam("_lastUpdated") },
    ],
    columns: [
      { id: "title", label: "Title", hint: "Page title" }, { id: "space", label: "Space", hint: "The page's space" },
      { id: "updated", label: "Updated", hint: "Last published" }, { id: "published by", label: "Published by", hint: "Who published this version" },
      { id: "parent", label: "Parent", hint: "The page it sits under" },
    ],
    defaults: ["title", "updated"],
  },
  actions: {
    kind: "actions", resourceType: "Composition", noun: "action item", plural: "action items",
    fields: [
      { name: "owner", hint: "Whose item (@login, or me)", ops: EQ, resolve: "person", param: eqParam("action-owner", (id) => `Practitioner/${id}`) },
      { name: "done", hint: "true or false", ops: ["="], resolve: "bool", param: eqParam("action-done") },
      { name: "due", hint: "Due date (by …)", ops: [...DATE, "is EMPTY", "is not EMPTY"] },
      { name: "text", hint: "Words in the item", ops: ["~"] },
      { name: "page", hint: "The page's title", ops: ["=", "~"] },
      ...PAGE_SCOPES,
    ],
    columns: [
      { id: "item", label: "Item", hint: "The checklist line" }, { id: "owner", label: "Owner", hint: "Who it is for" },
      { id: "due", label: "Due", hint: "by <date>" }, { id: "page", label: "Page", hint: "Where it is written" },
      { id: "done", label: "Done", hint: "Ticked or not" }, { id: "space", label: "Space", hint: "The page's space" },
    ],
    defaults: ["item", "owner", "due", "page"],
    pair: { fields: ["owner", "done"], param: (owners, done) => `action-owner-done=${owners.flatMap((o) => done.map((d) => enc(`${ownerSystem(o)}|${d}`))).join(",")}` },
  },
  responses: {
    kind: "responses", resourceType: "QuestionnaireResponse", noun: "response", plural: "responses", free: "answer",
    fields: [
      { name: "form", hint: "Form, by name", ops: EQ, resolve: "form", param: eqParam("questionnaire") },
      { name: "space", hint: "Space key (the response's subject or its form's space)", ops: EQ, resolve: "space" },
      { name: "author", hint: "Who answered", ops: EQ, resolve: "person", param: eqParam("author", (id) => `Practitioner/${id}`) },
      { name: "status", hint: "in-progress, completed, amended", ops: EQ, param: eqParam("status", (v) => v.toLowerCase()) },
      { name: "submitted", hint: "QuestionnaireResponse.authored", ops: DATE, param: dateParam("authored") },
    ],
    columns: [
      { id: "author", label: "Author", hint: "Who answered" }, { id: "form", label: "Form", hint: "The form" },
      { id: "status", label: "Status", hint: "Response status" }, { id: "submitted", label: "Submitted", hint: "When" },
    ],
    defaults: ["author", "submitted"],
  },
  forms: {
    kind: "forms", resourceType: "Questionnaire", noun: "form", plural: "forms",
    fields: [
      { name: "title", hint: "Form title", ops: ["=", "!=", "~"], param: titleParam("title") },
      { name: "space", hint: "Space key", ops: EQ, resolve: "space" },
      { name: "status", hint: "draft, active, retired", ops: EQ, param: eqParam("status", (v) => v.toLowerCase()) },
      { name: "owner", hint: "Who owns it", ops: EQ, resolve: "person" },
    ],
    columns: [
      { id: "title", label: "Title", hint: "Form title" }, { id: "space", label: "Space", hint: "The form's space" },
      { id: "status", label: "Status", hint: "draft, active, retired" }, { id: "owner", label: "Owner", hint: "Who owns it" },
      { id: "version", label: "Version", hint: "Questionnaire.version" }, { id: "updated", label: "Updated", hint: "Last change" },
    ],
    defaults: ["title", "status", "owner"],
  },
  people: {
    kind: "people", resourceType: "Practitioner", noun: "person", plural: "people",
    fields: [
      { name: "name", hint: "Name", ops: ["=", "~"], param: (op, v) => (op === "~" ? `name:contains=${enc(v[0])}` : undefined) },
      { name: "login", hint: "GitHub login", ops: EQ },
      { name: "space", hint: "Members of a space", ops: EQ, resolve: "space" },
      { name: "role", hint: "A member role in their spaces (lead)", ops: EQ },
    ],
    columns: [
      { id: "name", label: "Name", hint: "Practitioner.name" }, { id: "login", label: "Login", hint: "GitHub login" },
      { id: "email", label: "Email", hint: "Practitioner.telecom" }, { id: "organization", label: "Organization", hint: "As written on its source page" },
    ],
    defaults: ["name", "organization"],
  },
};

// ---------- result ----------
export interface Cell {
  text: string;
  kind?: "title" | "key" | "people" | "date" | "datetime" | "status" | "link" | "number" | "done";
  href?: string; people?: string[]; date?: string; done?: boolean;
  /** A property that does not fit its declared type, or a soft warning (outside its window). */
  problem?: string; warning?: boolean;
  sort: string | number;
}
export interface Row { id: string; ref: string; href: string; cells: Record<string, Cell>; done?: boolean }
export interface Column { id: string; label: string }
export interface Result {
  kind: EmbedKind; columns: Column[]; rows: Row[];
  /** How many matched (when known), and whether the list was cut at MAX_ROWS. */
  total: number; truncated: boolean;
  /** The FHIR searches run, for the header. */
  searches: string[];
  /** Why the list could not be shown (an error in the query), or notes (unknown columns). */
  error?: string; notes: string[];
}

const cell = (text: string, extra: Partial<Cell> = {}): Cell => ({ text, sort: extra.sort ?? text.toLowerCase(), ...extra });
const none = cell("—", { sort: "" });
function relDay(v: string): string {
  const m = v.match(/^([-+]?)(\d+)([dwm])$/i);
  if (m) { const n = Number(m[2]) * ({ d: 1, w: 7, m: 30 } as any)[m[3].toLowerCase()]; return new Date(Date.now() + (m[1] === "-" ? -n : n) * 864e5).toISOString().slice(0, 10); }
  if (/^(now|today|startofday)(\(\))?$/i.test(v)) return new Date().toISOString().slice(0, 10);
  return v;
}
const fmtDay = (iso?: string) => iso?.slice(0, 10) ?? "";
const userName = (ctx: ResolveCtx, id?: string) => (id ? ctx.users.find((u) => u.id === id)?.name ?? id : "");
const peopleCell = (ctx: ResolveCtx, ids: string[]) => (ids.length ? cell(ids.map((id) => userName(ctx, id)).join(", "), { kind: "people", people: ids }) : none);
const dateCell = (iso?: string, kind: "date" | "datetime" = "date") => (iso ? cell(iso.length > 10 && kind === "datetime" ? iso : fmtDay(iso), { kind, date: iso, sort: iso }) : none);

function propCell(ctx: ResolveCtx, v?: PropValue): Cell {
  if (!v || !v.text) return none;
  const flag = v.problem ? { problem: v.problem, warning: v.warning } : {};
  if (!v.ok) return cell(v.text, { ...flag, sort: propSortKey(v) });
  switch (v.type) {
    case "people": return { ...peopleCell(ctx, v.people ?? []), ...flag };
    case "date": case "date-time": return v.date ? cell(v.date.length > 10 ? v.text : v.date, { kind: v.date.length > 10 ? "datetime" : "date", date: v.date, sort: v.date, ...flag }) : none;
    case "status": return cell(v.choice ?? v.text, { kind: "status", ...flag });
    case "link": return cell(v.link?.label ?? v.text, { kind: "link", href: v.link?.url, ...flag });
    case "number": return cell(v.text, { kind: "number", sort: v.number ?? 0, ...flag });
    default: return cell(v.choice ?? v.text, flag);
  }
}

// ---------- the engine ----------
/** What a field means on one row: tokens for = and IN (resolved ids, lower-cased words), texts for ~, dates and numbers for comparisons. */
interface Values { tokens: string[]; texts?: string[]; dates?: string[]; numbers?: number[] }
const V = (tokens: (string | undefined)[], extra: Omit<Values, "tokens"> = {}): Values => ({ tokens: tokens.filter((t): t is string => Boolean(t)).map((t) => t.toLowerCase()), ...extra });
const words = (s?: string): Values => V([propToken(s ?? "")], { texts: [s ?? ""] });

/** One row of a kind, before cells: its link, what each field means on it (undefined: applied by the search), each column's cell. */
interface Source { id: string; ref: string; href: string; done?: boolean; values(field: string): Values | undefined; cell(col: Column): Cell }

function check(n: Node | null, src: Source, resolved: Map<Clause, string[]>): boolean {
  if (!n) return true;
  if (n.kind === "and") return n.items.every((x) => check(x, src, resolved));
  if (n.kind === "or") return n.items.some((x) => check(x, src, resolved));
  if (n.kind === "not") return !check(n.item, src, resolved);
  if (n.kind !== "clause") return true;
  const v = src.values(n.field);
  if (!v) return true;
  const want = (resolved.get(n) ?? n.values).map((x) => x.toLowerCase());
  const hit = () => want.some((w) => v.tokens.includes(w) || v.tokens.includes(propToken(w)) || (v.dates ?? []).some((d) => d.slice(0, 10) === w));
  const empty = !v.tokens.length && !(v.texts ?? []).some(Boolean) && !(v.dates ?? []).some(Boolean);
  switch (n.op) {
    case "=": case "in": return hit();
    case "!=": case "not in": return !hit();
    case "~": return (v.texts ?? []).some((t) => t.toLowerCase().includes(String(n.values[0]).toLowerCase()));
    case "is empty": return empty;
    case "is not empty": return !empty;
    default: {
      const cmp = (a: string | number, b: string | number) => (n.op === ">=" ? a >= b : n.op === "<=" ? a <= b : n.op === ">" ? a > b : a < b);
      if ((v.numbers ?? []).length && !Number.isNaN(Number(n.values[0]))) return v.numbers!.some((x) => cmp(x, Number(n.values[0])));
      const day = relDay(n.values[0]);
      return (v.dates ?? []).some((d) => Boolean(d) && cmp(d.slice(0, 10), day));
    }
  }
}

const topClauses = (n: Node | null): Clause[] => (!n ? [] : n.kind === "clause" ? [n] : n.kind === "and" ? n.items.flatMap((x) => (x.kind === "clause" ? [x] : [])) : []);
const clausesOf = (n: Node | null): Clause[] => (!n ? [] : n.kind === "clause" ? [n] : n.kind === "not" ? clausesOf(n.item) : n.items.flatMap(clausesOf));

async function resolveValue(how: Resolver, v: string, ctx: ResolveCtx, io: IO): Promise<string> {
  switch (how) {
    case "space": {
      const s = v === "this space" ? ctx.spaces.find((x) => x.id === ctx.page?.space) : ctx.spaces.find((x) => x.key.toLowerCase() === v.toLowerCase() || x.id === v || x.name.toLowerCase() === v.toLowerCase());
      if (!s) throw new Error(v === "this space" ? "“in this space” needs a page in a space" : `No space “${v}”`);
      return s.id;
    }
    case "person": { const id = personLookup(ctx.users, ctx.me)(v); if (!id) throw new Error(/^(me|currentuser\(\))$/i.test(v) ? "“me” needs an account" : `No account “${v}”`); return id; }
    case "bool": if (!/^(true|false)$/i.test(v)) throw new Error(`Use true or false (got “${v}”)`); return v.toLowerCase();
    case "page": {
      if (v === "this page") { if (!ctx.page?.id) throw new Error("“under this page” needs a page"); return ctx.page.id; }
      const ps = (await fetchAll(io, `Composition?type=${enc(`${CS_WIKI}|wiki-page`)}&title:exact=${enc(v)}&status=final,amended&_elements=id,subject&_count=20`, 20)).resources;
      if (!ps.length) throw new Error(`No page “${v}”`);
      return (ps.find((p) => p.subject?.reference === `Group/${ctx.page?.space}`) ?? ps[0]).id;
    }
    case "template": {
      const stored = storedTarget(ctx.page?.links ?? [], "names", v);
      if (stored?.startsWith("Composition/")) return stored.slice(12);
      const ts = (await fetchAll(io, `Composition?type=${enc(`${CS_WIKI}|wiki-template`)}&title:exact=${enc(v)}&_elements=id,subject,extension&_count=20`, 20)).resources.filter((c) => !(c.extension || []).some((x: any) => x.url?.endsWith("/draft-of")));
      if (!ts.length) throw new Error(`No template “${v}”`);
      return (ts.find((t) => t.subject?.reference === `Group/${ctx.page?.space}`) ?? ts[0]).id;
    }
    case "form": {
      const stored = storedTarget(ctx.page?.links ?? [], "names", v);
      if (stored?.startsWith("Questionnaire/")) { const q = await io.get(stored); if (q?.url) return q.url; }
      const qs = (await fetchAll(io, `Questionnaire?title:exact=${enc(v)}&_elements=id,url,useContext&_count=50`, 50)).resources;
      if (!qs.length) throw new Error(`No form “${v}”`);
      return (qs.find((q) => (q.useContext || []).some((u: any) => u.valueReference?.reference === `Group/${ctx.page?.space}`)) ?? qs[0]).url;
    }
  }
}

function columnsFor(e: Embed, def: KindDef): { columns: Column[]; notes: string[] } {
  const names = e.show?.length ? e.show : def.defaults;
  const notes: string[] = [];
  const columns: Column[] = [];
  for (const n of names) {
    const known = def.columns.find((c) => c.id === n.toLowerCase() || c.label.toLowerCase() === n.toLowerCase());
    if (known) columns.push({ id: known.id, label: known.label });
    else if (def.free === "property") columns.push({ id: `property:${propKey(n)}`, label: n });
    else if (def.free === "answer") columns.push({ id: `answer:${n.toLowerCase()}`, label: n });
    else notes.push(`Unknown column “${n}”; try ${def.columns.map((c) => c.id).join(", ")}`);
  }
  return { columns, notes };
}

function sortRows(rows: Row[], order: { field: string; dir: "asc" | "desc" }[], columns: Column[], def: KindDef) {
  const keys = order.length ? order : columns.length ? [{ field: columns[0].id, dir: "asc" as const }] : [];
  const colId = (f: string) => columns.find((c) => c.id === f || c.label.toLowerCase() === f.toLowerCase())?.id ?? (def.columns.some((c) => c.id === f) ? f : def.free === "property" ? `property:${propKey(f)}` : f);
  return rows.sort((a, b) => {
    for (const o of keys) {
      const id = colId(o.field);
      const x = a.cells[id]?.sort ?? "", y = b.cells[id]?.sort ?? "";
      if (x === y) continue;
      if (x === "") return 1; // empty last, whichever way
      if (y === "") return -1;
      return (x < y ? -1 : 1) * (o.dir === "desc" ? -1 : 1);
    }
    return 0;
  });
}

// ---------- each kind's rows ----------
const pageExt = (c: any, suffix: string) => (c.extension || []).find((x: any) => x.url?.endsWith(suffix));
const isDraftC = (c: any) => Boolean(pageExt(c, "/draft-of"));
function pageBits(c: any, ctx: ResolveCtx) {
  const sid = c.subject?.reference?.replace(/^Group\//, "");
  const space = ctx.spaces.find((s) => s.id === sid);
  const home = (c.category || []).some((cc: any) => cc.coding?.some((x: any) => x.code === "home"));
  return {
    sid, space, href: home && space ? `/s/${space.key}` : `/pages/${c.id}`, title: home && space ? space.name : c.title ?? "",
    parent: pageExt(c, "/parent-page")?.valueReference?.reference?.replace(/^Composition\//, "") as string | undefined,
    template: /^Composition\/([^/]+)\//.exec(pageExt(c, "/from-template")?.valueUri ?? "")?.[1],
  };
}
function pageScopeValues(field: string, b: ReturnType<typeof pageBits>): Values | undefined {
  if (field === "space") return V([b.sid, b.space?.key]);
  if (field === "under") return V([b.parent]);
  if (field === "template") return V([b.template]);
  return undefined;
}
/** A page's properties, as the proxy stamped them (src/blocks/stamp.ts; scripts/migrate-page-blocks.ts stamps older pages). */
const pageProps = (c: any): PropValue[] => propsOf(c);

function pageSources(c: any, ctx: ResolveCtx): Source[] {
  const b = pageBits(c, ctx);
  const props = pageProps(c);
  const prop = (label: string) => props.find((p) => p.key === propKey(label));
  const publisher = (c.attester || []).find((a: any) => a.mode === "official")?.party?.reference?.replace(/^Practitioner\//, "");
  return [{
    id: c.id, ref: `Composition/${c.id}`, href: b.href,
    values(field) {
      const scope = pageScopeValues(field, b);
      if (scope) return scope;
      if (field === "title") return words(c.title);
      if (field === "updated") return V([], { dates: [c.meta?.lastUpdated ?? ""] });
      if (field === "text") return undefined; // full text: applied by the search
      const p = prop(field);
      if (!p) return V([]);
      // Undeclared (text) values still compare as dates or numbers when they look like one.
      const date = p.date ?? (/^\d{4}-\d{2}-\d{2}/.test(p.text) ? p.text.slice(0, 10) : undefined);
      const num = p.number ?? (/^-?\d+(\.\d+)?$/.test(p.text) ? Number(p.text) : undefined);
      return V(p.people?.length ? p.people : [...p.index, propToken(p.choice ?? p.text)], { texts: [p.text], dates: date ? [date] : [], numbers: num != null ? [num] : [] });
    },
    cell(col) {
      switch (col.id) {
        case "title": return cell(b.title, { kind: "title", href: b.href });
        case "space": return b.space ? cell(b.space.key, { href: `/s/${b.space.key}` }) : none;
        case "updated": return dateCell(c.meta?.lastUpdated);
        case "published by": return peopleCell(ctx, publisher ? [publisher] : []);
        case "parent": return b.parent ? cell(b.parent, { href: `/pages/${b.parent}` }) : none;
        default: return col.id.startsWith("property:") ? propCell(ctx, prop(col.label)) : none;
      }
    },
  }];
}

/** An action item's words without the handles and the "by <date>" (owner and due have their columns). */
export const itemWords = (text: string) => text.replace(/\s+(?:by|due)\s+\S.*$/i, "").replace(/(^|\s)@[A-Za-z0-9][\w-]*/g, "$1").replace(/\s+/g, " ").trim() || text;

function actionSources(c: any, ctx: ResolveCtx): Source[] {
  const b = pageBits(c, ctx);
  return actionsOf(c).map((a) => ({
    id: `${c.id}#${a.id}`, ref: `Composition/${c.id}`, href: b.href, done: a.done,
    values(field) {
      const scope = pageScopeValues(field, b);
      if (scope) return scope;
      if (field === "owner") return V([a.owner]);
      if (field === "done") return V([String(a.done)]);
      if (field === "due") return V([], { dates: a.due ? [a.due] : [] });
      if (field === "text") return V([], { texts: [a.text] });
      if (field === "page") return words(b.title);
      return V([]);
    },
    cell(col) {
      switch (col.id) {
        case "item": return cell(itemWords(a.text), { kind: "title", href: b.href, done: a.done });
        case "owner": return peopleCell(ctx, a.owner ? [a.owner] : []);
        case "due": return dateCell(a.due);
        case "page": return cell(b.title, { href: b.href });
        case "done": return cell(a.done ? "Done" : "Open", { kind: "done", done: a.done, sort: a.done ? 1 : 0 });
        case "space": return b.space ? cell(b.space.key, { href: `/s/${b.space.key}` }) : none;
        default: return none;
      }
    },
  }));
}

function answerTexts(qr: any, question: string): string[] {
  const q = question.trim().toLowerCase();
  const out: string[] = [];
  const walk = (items: any[] = []) => {
    for (const it of items) {
      if ((it.text ?? "").trim().toLowerCase() === q || it.linkId?.toLowerCase() === q) {
        for (const a of it.answer || []) {
          const v = a.valueCoding ? a.valueCoding.display ?? a.valueCoding.code : a.valueString ?? a.valueBoolean ?? a.valueInteger ?? a.valueDecimal ?? a.valueDate ?? a.valueDateTime ?? a.valueUri ?? a.valueReference?.display ?? a.valueReference?.reference;
          if (v != null && v !== "") out.push(String(v));
        }
      }
      walk(it.item);
      for (const a of it.answer || []) walk(a.item);
    }
  };
  walk(qr.item);
  return out;
}

function responseSources(qr: any, ctx: ResolveCtx, forms: any[]): Source[] {
  const url = (qr.questionnaire ?? "").split("|")[0];
  const f = forms.find((q) => q.url === url);
  const author = qr.author?.reference?.replace(/^Practitioner\//, "");
  const spaceIds = [qr.subject?.reference?.replace(/^Group\//, ""), ...(f?.useContext || []).map((u: any) => u.valueReference?.reference?.replace(/^Group\//, ""))];
  return [{
    id: qr.id, ref: `QuestionnaireResponse/${qr.id}`, href: `/responses/${qr.id}`,
    values(field) {
      if (field === "form") return V([url], { texts: [f?.title ?? ""] });
      if (field === "author") return V([author], { texts: [userName(ctx, author)] });
      if (field === "status") return V([qr.status]);
      if (field === "submitted") return V([], { dates: [qr.authored ?? ""] });
      if (field === "space") return V(spaceIds);
      const a = answerTexts(qr, field);
      return V(a.map(propToken), { texts: a, dates: a.filter((x) => /^\d{4}-\d{2}-\d{2}/.test(x)), numbers: a.map(Number).filter((x) => Number.isFinite(x)) });
    },
    cell(col) {
      switch (col.id) {
        case "author": return author ? peopleCell(ctx, [author]) : cell(qr.author?.display ?? "Anonymous");
        case "form": return cell(f?.title ?? url, { href: f ? `/forms/${f.id}` : undefined });
        case "status": return cell(qr.status ?? "", { kind: "status", done: qr.status === "completed" || qr.status === "amended" });
        case "submitted": return dateCell(qr.authored);
        default: { const a = answerTexts(qr, col.label); return a.length ? cell(a.join(", ")) : none; }
      }
    },
  }];
}

function formSources(q: any, ctx: ResolveCtx): Source[] {
  const sid = (q.useContext || []).find((u: any) => u.valueReference?.reference?.startsWith("Group/"))?.valueReference.reference.slice(6);
  const space = ctx.spaces.find((s) => s.id === sid);
  const owner = (q.extension || []).find((x: any) => x.url?.endsWith("/form-owner"))?.valueReference?.reference?.replace(/^Practitioner\//, "");
  return [{
    id: q.id, ref: `Questionnaire/${q.id}`, href: `/forms/${q.id}`,
    values(field) {
      if (field === "title") return words(q.title);
      if (field === "space") return V([sid, space?.key]);
      if (field === "status") return V([q.status]);
      if (field === "owner") return V([owner], { texts: [userName(ctx, owner)] });
      return V([]);
    },
    cell(col) {
      switch (col.id) {
        case "title": return cell(q.title || q.name || q.id, { kind: "title", href: `/forms/${q.id}` });
        case "space": return space ? cell(space.key, { href: `/s/${space.key}` }) : none;
        case "status": return cell(q.status ?? "", { kind: "status", done: q.status === "retired" });
        case "owner": return peopleCell(ctx, owner ? [owner] : []);
        case "version": return cell(q.version ?? "1", { sort: parseInt(q.version ?? "1") || 1 });
        case "updated": return dateCell(q.meta?.lastUpdated);
        default: return none;
      }
    },
  }];
}

function personSources(p: any, ctx: ResolveCtx): Source[] {
  const name = p.name?.[0]?.text ?? ([p.name?.[0]?.given?.join(" "), p.name?.[0]?.family].filter(Boolean).join(" ") || p.id);
  const login = (p.extension || []).find((x: any) => x.url === EXT.githubLogin)?.valueString;
  const memberships = ctx.spaces.flatMap((s) => (s.raw?.member || []).filter((m: any) => m.entity?.reference === `Practitioner/${p.id}`).map((m: any) => ({ s, roles: (m.extension || []).filter((x: any) => x.url === CAT_EXT_GROUP.memberRole).map((x: any) => x.valueCode as string) })));
  return [{
    id: p.id, ref: `Practitioner/${p.id}`, href: `/issues?q=${encodeURIComponent(`assignee = ${login ?? p.id} ORDER BY updated DESC`)}`,
    values(field) {
      if (field === "name") return words(name);
      if (field === "login") return V([login]);
      if (field === "space") return V(memberships.flatMap((m) => [m.s.id, m.s.key]));
      if (field === "role") return V(memberships.flatMap((m) => m.roles));
      return V([]);
    },
    cell(col) {
      switch (col.id) {
        case "name": return cell(name, { kind: "people", people: [p.id] });
        case "login": return login ? cell(`@${login}`) : none;
        case "email": { const m = (p.telecom || []).find((x: any) => x.system === "email")?.value; return m ? cell(m, { kind: "link", href: `mailto:${m}` }) : none; }
        case "organization": { const o = (p.extension || []).find((x: any) => x.url === CAT_EXT_GROUP.organizationName)?.valueString; return o ? cell(o) : none; }
        default: return none;
      }
    },
  }];
}

/** The search for a kind, from the parameters its top-level clauses give. */
function searchFor(kind: EmbedKind, params: string[]): string {
  const q = (base: string, extra: string[]) => `${base}?${[...extra, ...params, `_count=${MAX_ROWS}`].join("&")}`;
  const pages = [`type=${enc(`${CS_WIKI}|wiki-page`)}`, "status=final,amended"];
  switch (kind) {
    // Only what lists show: the properties are stamped extensions, so the page bodies stay on the server.
    case "pages": return q("Composition", [...pages, "_elements=id,title,subject,category,extension,attester"]);
    case "actions": return q("Composition", [...pages, ...(params.some((p) => p.startsWith("action-")) ? [] : ["action-done=true,false"]), "_elements=id,title,subject,category,extension"]);
    case "responses": return q("QuestionnaireResponse", ["_sort=-authored"]);
    case "forms": return q("Questionnaire", ["_elements=id,url,name,title,status,version,useContext,extension,meta"]);
    default: return q("Practitioner", ["_elements=id,name,telecom,extension"]);
  }
}

async function resolveGeneric(e: Embed, ctx: ResolveCtx, io: IO): Promise<Result> {
  const def = LIST_KINDS[e.kind];
  const parsed = parseQuery([e.query, e.order].filter(Boolean).join(" "));
  const root = parsed.root ? pushNot(parsed.root) : null;
  const field = (name: string) => def.fields.find((f) => f.name === name);
  // Resolve every name in the query (spaces, people, pages, templates, forms) once.
  const resolved = new Map<Clause, string[]>();
  const person = personLookup(ctx.users, ctx.me);
  for (const c of clausesOf(root)) {
    const f = field(c.field);
    if (!f && !def.free) throw new Error(`Unknown field “${c.field}” for ${def.plural}; try ${def.fields.map((x) => x.name).join(", ")}`);
    if (f && !f.ops.some((o) => o.toLowerCase() === c.op)) throw new Error(`${c.field} supports ${f.ops.join(", ")}`);
    if (f?.resolve) resolved.set(c, await Promise.all(c.values.map((v) => resolveValue(f.resolve!, v, ctx, io))));
    else if (!f && def.free === "property") resolved.set(c, c.values.map((v) => (v.startsWith("@") || /^me$/i.test(v) ? person(v) ?? v : v)));
  }
  // Narrow the search with the top-level clauses that have a parameter.
  const params: string[] = [];
  const tops = topClauses(root);
  const paired = def.pair && def.pair.fields.map((n) => tops.find((c) => c.field === n && isEq(c.op)));
  if (def.pair && paired?.every(Boolean)) params.push(def.pair.param(resolved.get(paired[0]!) ?? paired[0]!.values, resolved.get(paired[1]!) ?? paired[1]!.values));
  for (const c of tops) {
    if (paired?.every(Boolean) && paired.includes(c)) continue;
    const f = field(c.field);
    const vals = resolved.get(c) ?? c.values;
    const p = f?.param?.(c.op, vals);
    if (p) params.push(p);
    else if (!f && def.free === "property" && isEq(c.op)) {
      const token = (v: string, raw: string) => (v !== raw ? v : /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : propToken(raw));
      params.push(`property=${vals.map((v, k) => `${enc(propSystem(propKey(c.field)))}|${enc(token(v, c.values[k]))}`).join(",")}`);
    }
  }
  if (e.kind === "responses" && !params.some((p) => /^(questionnaire|author)=/.test(p))) {
    // Without a form or an author the search is every response on the server: narrow by space.
    const sp = topClauses(root).find((c) => c.field === "space" && isEq(c.op));
    if (!sp) throw new Error("A responses list needs a form (form = \"Name\"), a space or an author");
    params.push(`subject=${resolved.get(sp)!.map((id) => `Group/${id}`).join(",")}`);
  }
  const search = searchFor(e.kind, params);
  const { resources, more } = await fetchAll(io, search, e.kind === "people" ? 2000 : MAX_ROWS);
  let sources: Source[];
  if (e.kind === "pages") sources = resources.filter((c) => !isDraftC(c)).flatMap((c) => pageSources(c, ctx));
  else if (e.kind === "actions") sources = resources.filter((c) => !isDraftC(c)).flatMap((c) => actionSources(c, ctx));
  else if (e.kind === "responses") {
    const urls = [...new Set(resources.map((r) => (r.questionnaire ?? "").split("|")[0]).filter(Boolean))];
    const forms = urls.length ? (await fetchAll(io, `Questionnaire?url=${urls.map(enc).join(",")}&_elements=id,url,title,version,useContext&_count=200`, 500)).resources : [];
    sources = resources.flatMap((r) => responseSources(r, ctx, forms));
  } else if (e.kind === "forms") {
    const latest = new Map<string, any>();
    for (const q of resources) { const cur = latest.get(q.url ?? q.id); if (!cur || (parseInt(q.version ?? "1") || 1) > (parseInt(cur.version ?? "1") || 1)) latest.set(q.url ?? q.id, q); }
    sources = [...latest.values()].flatMap((q) => formSources(q, ctx));
  } else sources = resources.flatMap((p) => personSources(p, ctx));
  const { columns, notes } = columnsFor(e, def);
  const rows: Row[] = sources.filter((s) => check(root, s, resolved)).map((s) => ({
    id: s.id, ref: s.ref, href: s.href, ...(s.done != null ? { done: s.done } : {}),
    cells: Object.fromEntries(columns.map((c) => [c.id, s.cell(c)])),
  }));
  sortRows(rows, parsed.order, columns, def);
  return { kind: e.kind, columns, rows: rows.slice(0, MAX_ROWS), total: rows.length, truncated: more || rows.length > MAX_ROWS, searches: [search], notes };
}

// ---------- issues ----------
async function resolveIssues(e: Embed, ctx: ResolveCtx, io: IO): Promise<Result> {
  const def = LIST_KINDS.issues;
  const person = personLookup(ctx.users, ctx.me);
  const src = [e.query, e.order].filter(Boolean).join(" ");
  // Sprint names need the sprints; read them only when the query names one.
  let sprints: { id: string; name: string }[] = [];
  if (/\bsprint\b/i.test(e.query)) sprints = (await fetchAll(io, `Basic?code=${enc(`${CS_KIND}|sprint`)}&_elements=id,code&_count=500`, 500)).resources.map((b: any) => ({ id: b.id, name: b.code?.text ?? b.id }));
  const compiled = compileQuery(src, {
    me: ctx.me ?? "", thisSpace: ctx.spaces.find((s) => s.id === ctx.page?.space)?.key, userByName: (s) => person(s),
    sprintByName: (s) => sprints.find((x) => x.name.toLowerCase() === s.toLowerCase())?.id,
    issueIdByKey: () => undefined,
  });
  const run = await runCompiled(compiled, { get: (p) => io.get(p), all: async (p) => (await fetchAll(io, p, 1000)).resources }, MAX_ROWS);
  const issues: Issue[] = (run.bundle?.entry || []).map((x: any) => taskToIssue(x.resource));
  const { columns, notes } = columnsFor(e, def);
  const rows: Row[] = issues.map((i) => {
    const done = i.column === "done";
    const c = (id: string): Cell => {
      switch (id) {
        case "key": return cell(i.key, { kind: "key", href: `/browse/${i.key}`, done, sort: `${i.space}-${String(i.key.split("-").pop()).padStart(8, "0")}` });
        case "summary": return cell(i.summary, { kind: "title", href: `/browse/${i.key}` });
        case "status": return cell(done && i.resolution && i.resolution !== "done" ? resolutionName(i.resolution)! : COLUMNS.find((x) => x.id === i.column)?.name ?? i.column, { kind: "status", done, sort: COLUMNS.findIndex((x) => x.id === i.column) });
        case "assignee": return peopleCell(ctx, i.assignee ? [i.assignee] : []);
        case "reporter": return peopleCell(ctx, i.reporter ? [i.reporter] : []);
        case "priority": return cell(PRIORITIES.find((p) => p.id === i.priority)?.name ?? i.priority, { sort: PRIORITIES.findIndex((p) => p.id === i.priority) });
        case "type": return cell(ISSUE_TYPES.find((x) => x.id === i.type)?.name ?? i.type);
        case "due": return dateCell(i.due);
        case "updated": return dateCell(i.updated);
        case "created": return dateCell(i.created);
        case "labels": return i.labels.length ? cell(i.labels.join(", ")) : none;
        case "resolution": return i.resolution ? cell(resolutionName(i.resolution) ?? i.resolution) : none;
        case "space": return cell(i.space, { href: `/s/${i.space}` });
        default: return none;
      }
    };
    return { id: i.id, ref: `Task/${i.id}`, href: `/browse/${i.key}`, cells: Object.fromEntries(columns.map((col) => [col.id, c(col.id)])) };
  });
  const total = typeof run.bundle?.total === "number" ? run.bundle.total : rows.length;
  return { kind: "issues", columns, rows, total, truncated: total > rows.length, searches: compiled.branches ? [...compiled.branches, compiled.query] : [compiled.query], notes };
}

/** Resolve one live list. Never throws: an error in the query comes back as `error`. */
export async function resolveEmbed(e: Embed, ctx: ResolveCtx, io: IO): Promise<Result> {
  try {
    return e.kind === "issues" ? await resolveIssues(e, ctx, io) : await resolveGeneric(e, ctx, io);
  } catch (err: any) {
    return { kind: e.kind, columns: [], rows: [], total: 0, truncated: false, searches: [], error: String(err?.message ?? err), notes: [] };
  }
}

/** A result as CSV (what the list shows: one line per row, each column's text). */
export function resultCsv(r: Result): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [r.columns.map((c) => q(c.label)).join(","), ...r.rows.map((row) => r.columns.map((c) => q(row.cells[c.id]?.text === "—" ? "" : row.cells[c.id]?.text ?? "")).join(","))].join("\n") + "\n";
}

/** Spaces for a context built from raw Groups (the proxy). */
export const spacesFromGroups = (groups: any[]): ResolveSpace[] => groups.map((g) => ({ id: g.id, key: g.identifier?.find((i: any) => i.system === SYS_SPACE_KEY)?.value ?? g.id, name: g.name ?? g.id, raw: g }));
