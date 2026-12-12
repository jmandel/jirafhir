// Stoke's issue query language, compiled to FHIR Task searches.
//
//   query   := expr [ORDER BY field [ASC|DESC] (, field [ASC|DESC])*]
//   expr    := term (OR term)*
//   term    := factor (AND factor)*
//   factor  := NOT factor | ( expr ) | clause
//   clause  := field op value | field [NOT] IN (v, ...) | field IS [NOT] EMPTY
//   op      := = | != | ~ | >= | <= | > | <
//
// NOT is pushed down onto the clauses (De Morgan), then the query is expanded into an
// OR of AND-only branches. Every AND-only branch is an ordinary search (AND across
// parameters, OR inside a comma list):
//  - one branch: a single search, sorted and paged by the server;
//  - a few branches: one search per branch, run in parallel; the browser unions the
//    ids and one `Task?_id=…&_sort=…` search sorts and pages them, sent as a form POST to
//    `Task/_search` (hundreds of ids are too long for a URL). On HAPI this takes tens of
//    milliseconds where the equivalent `_filter` took 1–10 s, and up to minutes under load;
//  - more than MAX_BRANCHES: one FHIR `_filter` expression. A few clause kinds (chained
//    sprint state, `_has` commenter, IS EMPTY, key, updated, resolved, due) have no
//    `_filter` form on HAPI, so there they must sit at the top level, ANDed with the rest.
import { COLUMNS, ISSUE_TYPES, PRIORITIES, RESOLUTIONS, CS_COLUMN, CS_ISSUE_TYPE, CS_LABEL, CS_RESOLUTION } from "./model";

export interface QueryContext {
  me: string; userByName: (s: string) => string | undefined; sprintByName: (s: string) => string | undefined; issueIdByKey: (k: string) => string | undefined;
  /** In a page's live list (src/blocks): the page's space key, for `in this space`. */
  thisSpace?: string;
}
/**
 * `query` is the search that runs. With `branches`, each branch runs first and `query`
 * shows the merge step (`mergedQuery` fills in the ids); `fallback` is the single
 * `_filter` search to use instead when the union is too large to list by id.
 */
export interface Compiled { query: string; usesFilter: boolean; filter?: string; sort: string; branches?: string[]; fallback?: string }
export const MAX_BRANCHES = 24;
/** The merge is a POST body, so it can name every issue of a Connectathon-sized server (ids are UUIDs: ~37 bytes each). */
export const MAX_MERGED_IDS = 5000;
export const mergedQuery = (c: Compiled, ids: string[]) => `Task?_id=${ids.join(",")}&_sort=${c.sort}`;

type Tok = { t: "word" | "str" | "op" | "lp" | "rp" | "comma"; v: string };
function lex(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, v = "";
      while (j < s.length && s[j] !== c) { if (s[j] === "\\") j++; v += s[j++]; }
      if (j >= s.length) throw new Error("Unclosed quote");
      out.push({ t: "str", v }); i = j + 1; continue;
    }
    if (c === "(") { out.push({ t: "lp", v: c }); i++; continue; }
    if (c === ")") { out.push({ t: "rp", v: c }); i++; continue; }
    if (c === ",") { out.push({ t: "comma", v: c }); i++; continue; }
    const op = s.slice(i).match(/^(!=|>=|<=|=|~|>|<)/);
    if (op) { out.push({ t: "op", v: op[1] }); i += op[1].length; continue; }
    const fn = s.slice(i).match(/^[A-Za-z]\w*\(\)/);
    if (fn) { out.push({ t: "word", v: fn[0] }); i += fn[0].length; continue; }
    const w = s.slice(i).match(/^[^\s(),=!~<>"']+/);
    if (!w) throw new Error(`Unexpected “${c}”`);
    out.push({ t: "word", v: w[0] }); i += w[0].length;
  }
  return out;
}

export interface Clause { kind: "clause"; field: string; op: string; values: string[] }
export type Node = Clause | { kind: "and" | "or"; items: Node[] } | { kind: "not"; item: Node };

/**
 * Parse a query into its tree and ORDER BY. Besides `field op value`, three page-relative scopes
 * are clauses (used by the live lists on wiki pages, src/blocks):
 *   under this page | under "Title"   -> { field: "under", values: ["this page"] | [Title] }
 *   in this space                     -> { field: "space", values: ["this space"] }
 *   from template "Name"              -> { field: "template", values: [Name] }
 */
export function parseQuery(src: string) { return parse(src); }
function parse(src: string) {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const kw = (k: string) => peek()?.t === "word" && peek().v.toUpperCase() === k;
  const value = () => {
    const t = toks[p++];
    if (!t || (t.t !== "word" && t.t !== "str")) throw new Error("Expected a value");
    // `space = this space`, `under = this page`: the page-relative values are two words.
    if (t.t === "word" && t.v.toLowerCase() === "this" && toks[p]?.t === "word" && /^(space|page)$/i.test(toks[p].v)) return `this ${toks[p++].v.toLowerCase()}`;
    return t.v;
  };
  const list = () => {
    if (peek()?.t === "word" && peek().v.endsWith("()")) return [toks[p++].v]; // e.g. sprint in openSprints()
    if (toks[p++]?.t !== "lp") throw new Error("Expected ( after IN");
    const vs: string[] = [];
    while (peek() && peek().t !== "rp") { vs.push(value()); if (peek()?.t === "comma") p++; }
    if (toks[p++]?.t !== "rp") throw new Error("Expected ) to close the IN list");
    if (!vs.length) throw new Error("IN list is empty");
    return vs;
  };
  const clause = (): Clause => {
    // Page-relative scopes.
    const w = (k: number) => toks[p + k]?.t === "word" ? toks[p + k].v.toLowerCase() : undefined;
    if (w(0) === "under" && toks[p + 1] && toks[p + 1].t !== "op" && !["in", "not", "is"].includes(w(1) ?? "")) {
      p++;
      if (w(0) === "this" && w(1) === "page") { p += 2; return { kind: "clause", field: "under", op: "=", values: ["this page"] }; }
      return { kind: "clause", field: "under", op: "=", values: [value()] };
    }
    if (w(0) === "in" && w(1) === "this" && w(2) === "space") { p += 3; return { kind: "clause", field: "space", op: "=", values: ["this space"] }; }
    if (w(0) === "from" && w(1) === "template" && toks[p + 2] && toks[p + 2].t !== "op") { p += 2; return { kind: "clause", field: "template", op: "=", values: [value()] }; }
    const field = value().toLowerCase();
    if (kw("IN")) { p++; return { kind: "clause", field, op: "in", values: list() }; }
    if (kw("NOT")) { p++; if (!kw("IN")) throw new Error("Expected IN after NOT"); p++; return { kind: "clause", field, op: "not in", values: list() }; }
    if (kw("IS")) {
      p++;
      const not = kw("NOT") ? (p++, true) : false;
      if (!kw("EMPTY") && !kw("NULL")) throw new Error("Expected EMPTY after IS");
      p++;
      return { kind: "clause", field, op: not ? "is not empty" : "is empty", values: [] };
    }
    const t = toks[p++];
    if (!t || t.t !== "op") throw new Error(`Expected an operator after “${field}”`);
    return { kind: "clause", field, op: t.v, values: [value()] };
  };
  const factor = (): Node => {
    if (kw("NOT")) { p++; return { kind: "not", item: factor() }; }
    if (peek()?.t === "lp") {
      p++;
      const e = expr();
      if (toks[p++]?.t !== "rp") throw new Error("Missing )");
      return e;
    }
    if (!peek()) throw new Error("Query ends too early");
    return clause();
  };
  const term = (): Node => {
    const items = [factor()];
    while (kw("AND")) { p++; items.push(factor()); }
    return items.length === 1 ? items[0] : { kind: "and", items };
  };
  const expr = (): Node => {
    const items = [term()];
    while (kw("OR")) { p++; items.push(term()); }
    return items.length === 1 ? items[0] : { kind: "or", items };
  };
  const root = peek() && !kw("ORDER") ? expr() : null;
  const order: { field: string; dir: "asc" | "desc" }[] = [];
  if (kw("ORDER")) {
    p++;
    if (!kw("BY")) throw new Error("Expected BY after ORDER");
    p++;
    do {
      if (peek()?.t === "comma") p++;
      const field = value().toLowerCase();
      let dir: "asc" | "desc" = "asc";
      if (kw("ASC") || kw("DESC")) dir = toks[p++].v.toLowerCase() as any;
      order.push({ field, dir });
    } while (peek()?.t === "comma");
  }
  if (p < toks.length) throw new Error(`Expected AND, OR or ORDER BY near “${peek().v}”`);
  return { root, order };
}

const NEGATED: Record<string, string> = {
  "=": "!=", "!=": "=", in: "not in", "not in": "in", "is empty": "is not empty", "is not empty": "is empty", ">=": "<", "<": ">=", "<=": ">", ">": "<=",
};
/** Push NOT down to the clauses, so the tree holds only AND, OR and clauses. */
export function pushNot(n: Node, neg = false): Node {
  if (n.kind === "not") return pushNot(n.item, !neg);
  if (n.kind === "clause") {
    if (!neg) return n;
    if (!NEGATED[n.op] || n.op === "~") throw new Error(`NOT can't be applied to “${n.field} ${n.op}”`);
    return { ...n, op: NEGATED[n.op] };
  }
  return { kind: neg ? (n.kind === "and" ? "or" : "and") : n.kind, items: n.items.map((x) => pushNot(x, neg)) };
}
/** The query as an OR of AND-only branches (disjunctive normal form). */
function branchesOf(n: Node): Clause[][] {
  if (n.kind === "clause") return [[n]];
  if (n.kind === "not") throw new Error("NOT should have been pushed down");
  if (n.kind === "or") return n.items.flatMap(branchesOf);
  return n.items.reduce<Clause[][]>((acc, x) => { const bs = branchesOf(x); return acc.flatMap((a) => bs.map((b) => [...a, ...b])); }, [[]]);
}

const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
function relDate(v: string): string {
  // -7d is a week ago, 7d a week from now.
  const m = v.match(/^([-+]?)(\d+)([dwmh])$/i);
  if (m) {
    const n = Number(m[2]) * ({ h: 1 / 24, d: 1, w: 7, m: 30 } as any)[m[3].toLowerCase()];
    return new Date(Date.now() + (m[1] === "-" ? -n : n) * 864e5).toISOString().slice(0, 10);
  }
  if (/^(now|startofday)\(\)$/i.test(v)) return new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}(-\d{2})?/.test(v)) throw new Error(`Not a date: ${v} (use 2026-01-31 or -7d)`);
  return v;
}

const enc = (v: string) => encodeURIComponent(v).replace(/%2C/g, ",").replace(/%7C/g, "|").replace(/%2F/g, "/").replace(/%3A/g, ":");
const fq = (v: string) => (/^[\w.|/:-]+$/.test(v) ? v : `"${v.replace(/"/g, '\\"')}"`);

/** One leaf, in both renderings: ordinary params (always possible at top level) and a `_filter` fragment (when HAPI supports it). */
interface Leaf { params: [string, string][]; filter?: string; why?: string }

function compileClause(c: Clause, ctx: QueryContext): Leaf {
  const neg = c.op === "!=" || c.op === "not in";
  const eqLike = ["=", "!=", "in", "not in"].includes(c.op);
  const missing = c.op === "is empty" ? "true" : c.op === "is not empty" ? "false" : null;
  const or = (xs: string[]) => (xs.length === 1 ? xs[0] : `(${xs.join(" or ")})`);
  const and = (xs: string[]) => (xs.length === 1 ? xs[0] : `(${xs.join(" and ")})`);
  const leafFor = (param: string, codes: string[], sys = ""): Leaf => {
    if (missing) return { params: [[`${param}:missing`, missing]], why: "IS EMPTY" };
    if (!eqLike) throw new Error(`${c.field} supports =, !=, IN, NOT IN, IS EMPTY`);
    const params: [string, string][] = neg ? codes.map((v) => [`${param}:not`, `${sys}${v}`] as [string, string]) : [[param, codes.map((v) => `${sys}${v}`).join(",")]];
    return { params, filter: neg ? and(codes.map((v) => `${param} ne ${fq(v)}`)) : or(codes.map((v) => `${param} eq ${fq(v)}`)) };
  };
  const user = (v: string) => {
    if (/^currentuser\(\)$/i.test(v)) return `Practitioner/${ctx.me}`;
    const id = ctx.userByName(v);
    if (!id) throw new Error(`No user matches “${v}”`);
    return `Practitioner/${id}`;
  };
  const look = <T extends { id: string; name: string }>(xs: T[], label: string) => (v: string) => {
    const x = xs.find((o) => norm(o.name) === norm(v) || o.id === norm(v));
    if (!x) throw new Error(`Unknown ${label} “${v}”; use ${xs.map((o) => (o.name.includes(" ") ? `"${o.name}"` : o.name)).join(", ")}`);
    return x.id;
  };
  switch (c.field) {
    case "project": // another name for a space
    case "space":
      if (missing) throw new Error("Every issue is in a space");
      return leafFor("group-identifier", c.values.map((v) => {
        if (v !== "this space") return v.toUpperCase();
        if (!ctx.thisSpace) throw new Error("“in this space” works on a page in a space");
        return ctx.thisSpace.toUpperCase();
      }));
    case "under": case "template":
      throw new Error(`“${c.field === "under" ? "under this page" : "from template"}” selects pages; use it in a pages list`);
    case "status":
      return leafFor("business-status", c.values.map(look(COLUMNS, "status")), `${CS_COLUMN}|`);
    case "resolution": {
      // Done is Task.status = completed (older Tasks have no statusReason); the others are
      // cancelled Tasks told apart by statusReason (the custom `resolution` parameter).
      if (missing === "true") return { params: [["status:not", "completed,cancelled"]], filter: "(status ne completed and status ne cancelled)" };
      if (missing === "false") return { params: [["status", "completed,cancelled"]], filter: "(status eq completed or status eq cancelled)" };
      if (!eqLike) throw new Error("resolution supports =, !=, IN, NOT IN, IS EMPTY");
      const ids = c.values.map(look(RESOLUTIONS, "resolution"));
      const leaf = (id: string, not: boolean): Leaf => id === "done"
        ? { params: [[not ? "status:not" : "status", "completed"]], filter: `status ${not ? "ne" : "eq"} completed` }
        : { params: [[not ? "resolution:not" : "resolution", `${CS_RESOLUTION}|${id}`]], filter: `resolution ${not ? "ne" : "eq"} ${id}` };
      if (neg) { const ls = ids.map((id) => leaf(id, true)); return { params: ls.flatMap((l) => l.params), filter: and(ls.map((l) => l.filter!)) }; }
      if (ids.length === 1) return leaf(ids[0], false);
      if (ids.includes("done")) throw new Error(`Done and the other resolutions are different FHIR parameters; write resolution = Done OR resolution in (…)`);
      return { params: [["resolution", ids.map((id) => `${CS_RESOLUTION}|${id}`).join(",")]], filter: or(ids.map((id) => `resolution eq ${id}`)) };
    }
    case "type": case "issuetype":
      return leafFor("code", c.values.map(look(ISSUE_TYPES, "issue type")), `${CS_ISSUE_TYPE}|`);
    case "priority":
      return leafFor("priority", c.values.map(look(PRIORITIES, "priority")));
    case "labels": case "label":
      return leafFor("label", c.values.map((v) => v.toLowerCase()), `${CS_LABEL}|`);
    case "assignee": return leafFor("owner", c.values.map(user));
    case "reporter": return leafFor("requester", c.values.map(user));
    case "parent": case "epic": {
      // Chained search on the parent's key: the server resolves it, so the query works
      // before (or without) the browser loading the parent. `_filter` needs the Task id.
      if (missing) return leafFor("part-of", []);
      if (!eqLike) throw new Error(`${c.field} supports =, !=, IN, NOT IN, IS EMPTY`);
      const keys = c.values.map((v) => v.toUpperCase());
      const ids = keys.map((k) => ctx.issueIdByKey(k));
      const filter = ids.every(Boolean) ? leafFor("part-of", ids.map((id) => `Task/${id}`)).filter : undefined;
      return { params: neg ? keys.map((k) => ["part-of:Task.identifier:not", k] as [string, string]) : [["part-of:Task.identifier", keys.join(",")]], filter, why: `${c.field} (chained search on the parent's key)` };
    }
    case "sprint": {
      const fnv = c.values.length === 1 ? c.values[0].toLowerCase() : "";
      if (!neg && (fnv === "opensprints()" || fnv === "closedsprints()"))
        return { params: [["sprint:Basic.sprint-state", fnv === "opensprints()" ? "active,future" : "closed"]], why: `sprint in ${c.values[0]} (chained search)` };
      return leafFor("sprint", c.values.map((v) => { const id = ctx.sprintByName(v); if (!id) throw new Error(`No sprint named “${v}”`); return `Basic/${id}`; }));
    }
    case "commenter":
      if (!eqLike || neg) throw new Error("commenter supports = and IN");
      return { params: [["_has:Communication:part-of:sender", c.values.map(user).join(",")]], why: "commenter (_has reverse chain)" };
    case "mentioned":
      if (!eqLike || neg) throw new Error("mentioned supports = and IN");
      return { params: [["_has:Communication:part-of:recipient", c.values.map(user).join(",")]], why: "mentioned (_has reverse chain)" };
    case "key": case "issuekey":
      if (!eqLike || neg) throw new Error("key supports = and IN");
      return { params: [["identifier", c.values.map((v) => v.toUpperCase()).join(",")]], why: "key" };
    case "text":
      // Full text: the issue's narrative holds its summary and whole description (src/narrative.ts).
      // `_content` would miss the description (Markdown) and match status and type names, so `_text`.
      if (c.op !== "~") throw new Error(`Use text ~ "words"`);
      return { params: [["_text", c.values[0]]], why: "text (full-text search)" };
    case "summary":
      if (c.op !== "~") throw new Error(`Use summary ~ "words"`);
      return { params: [["summary:contains", c.values[0]]], filter: `summary co ${fq(c.values[0])}` };
    case "created": case "updated": case "resolved": case "due": {
      const param = { created: "authored-on", updated: "_lastUpdated", resolved: "period", due: "due" }[c.field]!;
      if (missing) return { params: [[`${param}:missing`, missing]], why: "IS EMPTY" };
      const pre = ({ ">=": "ge", "<=": "le", ">": "gt", "<": "lt", "=": "eq" } as any)[c.op];
      if (!pre) throw new Error(`${c.field} supports >=, <=, >, <, =`);
      const d = relDate(c.values[0]);
      return c.field === "created" ? { params: [[param, pre + d]], filter: `${param} ${pre} ${d}` } : { params: [[param, pre + d]], why: c.field };
    }
    default:
      throw new Error(`Unknown field “${c.field}”. Try project (or space), status, resolution, type, priority, assignee, reporter, commenter, labels, sprint, parent, key, text, summary, created, updated, resolved, due.`);
  }
}

export function compileQuery(src: string, ctx: QueryContext): Compiled {
  const { root, order } = parse(src);
  const SORTS: Record<string, string> = { updated: "_lastUpdated", created: "authored-on", priority: "priority-order", status: "status-order", key: "identifier", summary: "summary", type: "code", due: "due", rank: "rank" };
  const sort = (order.length ? order : [{ field: "updated", dir: "desc" as const }]).map((o) => {
    const f = SORTS[o.field];
    if (!f) throw new Error(`Can't ORDER BY ${o.field}; try ${Object.keys(SORTS).join(", ")}`);
    return (o.dir === "desc" ? "-" : "") + f;
  }).join(",");

  const qs = (params: [string, string][], filter?: string) =>
    `Task?${[...params.map(([k, v]) => `${k}=${enc(v)}`), ...(filter ? [`_filter=${encodeURIComponent(filter)}`] : []), `_sort=${sort}`].join("&")}`;
  if (!root) return { query: qs([]), usesFilter: false, sort };
  const tree = pushNot(root);
  const branches = branchesOf(tree);
  const plain = (b: Clause[]) => b.flatMap((c) => compileClause(c, ctx).params);
  if (branches.length === 1) return { query: qs(plain(branches[0])), usesFilter: false, sort };

  // Top-level conjuncts can always be plain params; the rest becomes one _filter expression.
  const filterQuery = (): Compiled => {
    const params: [string, string][] = [];
    const complex: Node[] = [];
    for (const n of tree.kind === "and" ? tree.items : [tree]) {
      if (n.kind === "clause") params.push(...compileClause(n, ctx).params);
      else complex.push(n);
    }
    const render = (n: Node, top: boolean): string => {
      if (n.kind === "clause") {
        const leaf = compileClause(n, ctx);
        if (!leaf.filter) throw new Error(`${leaf.why} can't be used inside OR or parentheses (HAPI's _filter has no form for it); move it to the top level, joined with AND`);
        return leaf.filter;
      }
      if (n.kind === "not") throw new Error("NOT should have been pushed down");
      const inner = n.items.map((x) => render(x, false)).join(` ${n.kind} `);
      return top ? inner : `(${inner})`;
    };
    const filter = complex.map((n) => render(n, complex.length === 1)).join(" and ");
    return { query: qs(params, filter), usesFilter: true, filter, sort };
  };
  if (branches.length > MAX_BRANCHES) return filterQuery();
  const queries = [...new Set(branches.map((b) => `Task?${plain(b).map(([k, v]) => `${k}=${enc(v)}`).join("&")}`))];
  let fallback: string | undefined;
  try { fallback = filterQuery().query; } catch { /* no _filter form; the merge has to fit */ }
  return { query: `Task?_id=…&_sort=${sort}`, usesFilter: false, sort, branches: queries, fallback };
}

/**
 * Run a compiled query and return its first page. `all` must follow `next` links; `search` (when
 * given) runs a search as POST <Type>/_search with the parameters as a form body, for the merge.
 */
export async function runCompiled(c: Compiled, io: { get: (path: string) => Promise<any>; all: (path: string) => Promise<any[]>; search?: (type: string, params: string) => Promise<any> }, page = 50): Promise<{ bundle: any; merged?: number; fellBack?: boolean }> {
  const tail = `&_count=${page}&_total=accurate`;
  if (!c.branches) return { bundle: await io.get(c.query + tail) };
  const found = await Promise.all(c.branches.map((b) => io.all(`${b}&_elements=id&_count=1000`)));
  const ids = [...new Set(found.flat().map((r) => r.id as string))];
  if (!ids.length) return { bundle: { resourceType: "Bundle", type: "searchset", total: 0 }, merged: 0 };
  if (ids.length <= MAX_MERGED_IDS) {
    const q = mergedQuery(c, ids) + tail;
    return { bundle: await (io.search ? io.search("Task", q.slice("Task?".length)) : io.get(q)), merged: ids.length };
  }
  if (c.fallback) return { bundle: await io.get(c.fallback + tail), fellBack: true };
  throw new Error(`${ids.length} issues match, too many to merge by id; narrow the query`);
}

export const QUERY_EXAMPLES: { name: string; query: string }[] = [
  { name: "My open issues", query: `assignee = currentUser() AND status != Done ORDER BY priority` },
  { name: "Open bugs, highest first", query: `type = Bug AND status != Done ORDER BY priority, updated DESC` },
  { name: "In flight", query: `status in ("In Progress", "In Review") ORDER BY updated DESC` },
  { name: "Unassigned in open sprints", query: `sprint in openSprints() AND assignee is EMPTY AND status != Done` },
  { name: "Open SMART Imaging decisions", query: `project = SIA AND type = Decision AND status != Done ORDER BY key` },
  { name: "SMART Imaging GitHub issues", query: `project = SIA AND labels = github` },
  { name: "Proposals in review, or anything mentioning DICOMweb", query: `(project = SIA AND status = "In Review") OR text ~ "DICOMweb"` },
  { name: "Mentions “accession”", query: `text ~ "accession" ORDER BY created DESC` },
  { name: "Issues lloydbot commented on", query: `commenter = lloydbot ORDER BY updated DESC` },
  { name: "Where I'm @-mentioned", query: `mentioned = currentUser() ORDER BY updated DESC` },
  { name: "Created in the last 30 days", query: `created >= -30d ORDER BY created DESC` },
];
