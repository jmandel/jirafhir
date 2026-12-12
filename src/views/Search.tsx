import React, { useEffect, useMemo, useState } from "react";
import { fhir, searchAll } from "../fhir";
import { compileQuery, QUERY_EXAMPLES, runCompiled, type Compiled } from "../query";
/** A search as POST <Type>/_search with a form body (the merge step's id list is too long for a URL). */
const searchPost = (type: string, params: string) => fhir("POST", `${type}/_search`, new URLSearchParams(params));
import { QueryEditor } from "./QueryEditor";
import { BulkBar, commonIssueKeys, useListEntryKeys, useSelection } from "./IssueActions";
import { ColumnChooser, ListView, type Column } from "./kit/ListView";
import { CS_KIND, EXT, PRIORITIES, statusLabel, taskToIssue, typeName, type Issue } from "../model";
import { Link, setQuery, useLocation } from "../router";
import { attempt, canWrite, getState, queryContext, toast, trackerById, useStore } from "../store";
import { Avatar, Icon, Label, Modal, Picker, PriorityIcon, Spinner, StatusLozenge, TypeIcon, UserName, fmtDate, timeAgo } from "../ui";
import { searchTarget } from "../agent/AgentMenu";
import { PageHeader } from "./kit/PageHeader";
import { HIT_KINDS, HitRow, useSiteSearch } from "./SiteSearch";
import { FhirOnly, useShowFhir } from "../settings";

interface SavedFilter { id: string; name: string; query: string; owner?: string; raw?: any }

/** Search: every issue, by query. A space's own issues are its Issues tab (SpaceIssues). */
export function SearchView() {
  const { query } = useLocation();
  const defaultQuery = "done = false ORDER BY updated DESC";
  const q = query.get("q") ?? defaultQuery;
  const fhirOn = useShowFhir();
  const [draft, setDraft] = useState(q);
  const [mode, setMode] = useState<"basic" | "query">(() => (localStorage.getItem("stoke.searchMode") as any) || "query");
  const [compiled, setCompiled] = useState<Compiled | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Issue[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ran, setRan] = useState<{ ms: number; merged?: number; fellBack?: boolean } | null>(null);
  const [saved, setSaved] = useState<SavedFilter[]>([]);
  const spaces = useStore((s) => s.spaces);
  const spacesLoaded = useStore((s) => s.spacesLoaded);
  const me = useStore((s) => s.me);
  const writable = useStore(canWrite);
  const selection = useSelection(results?.map((i) => i.id) ?? []);
  // Show the newest copy of each result: edits made here (bulk, "a") land in the store.
  const data = useStore((s) => s.data);
  const latest = (i: Issue) => { const l = data[i.space]?.issues.get(i.id); return l && Number(l.versionId) >= Number(i.versionId) ? l : i; };
  useListEntryKeys(".results-table tbody tr");

  useEffect(() => { setDraft(q); }, [q]);
  useEffect(() => { loadSaved().then(setSaved).catch(() => {}); }, []);

  // Compile live as the user types so they can see the FHIR query.
  const preview = useMemo(() => {
    try { return { c: compileQuery(draft, queryContext()), e: null }; } catch (e: any) { return { c: null, e: e.message as string }; }
  }, [draft, spaces, spacesLoaded]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      // Trackers, spaces and sprint names come with the spaces, which a shared link can beat to the page.
      if (!getState().spacesLoaded) return;
      const c = compileQuery(q, queryContext());
      setError(null);
      setCompiled(c);
      const t0 = performance.now();
      const r = await runCompiled(c, { get: (p) => fhir("GET", p), all: (p) => searchAll(p), search: searchPost });
      if (cancelled) return;
      const b = r.bundle;
      setResults((b.entry || []).map((e: any) => taskToIssue(e.resource)));
      setTotal(b.total ?? null);
      setNext(b.link?.find((l: any) => l.relation === "next")?.url ?? null);
      setRan({ ms: Math.round(performance.now() - t0), merged: r.merged, fellBack: r.fellBack });
    })().catch((e) => { if (!cancelled) { setError(e.message); setResults(null); } }).finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [q, spacesLoaded]);

  const run = (q: string) => setQuery("q", q.trim(), false);
  const [cols, setCols] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("stoke.columns") ?? "") ?? DEFAULT_COLS; } catch { return DEFAULT_COLS; } });
  const shown = COLS.filter((c) => cols.includes(c.id));
  const order = currentOrder(q);
  const more = async () => {
    if (!next) return;
    const b = await fhir("GET", next.replace(/^.*?\/fhir\/?/, ""));
    setResults([...(results ?? []), ...(b.entry || []).map((e: any) => taskToIssue(e.resource))]);
    setNext(b.link?.find((l: any) => l.relation === "next")?.url ?? null);
  };
  const [naming, setNaming] = useState(false);
  const saveFilter = async (name: string) => {
    setNaming(false);
    const r = await attempt("Could not save the filter", () => fhir("POST", "Basic", {
      resourceType: "Basic", code: { coding: [{ system: CS_KIND, code: "filter" }], text: name },
      author: { reference: `Practitioner/${me}` },
      extension: [{ url: EXT.query, valueString: q }],
    }));
    if (!r) return;
    setSaved([...saved, toSaved(r)]);
    toast(`Saved filter “${name}”`, "success");
  };

  return (
    <div className="page search-page">
      {naming && <NameFilter q={q} onSave={saveFilter} onClose={() => setNaming(false)} />}
      <div className="page-head">
        <PageHeader title={<h1>Search</h1>}
          actions={writable && <button className="btn" onClick={() => setNaming(true)}>Save filter</button>}
          agent={compiled ? searchTarget({ query: q, compiled, total: total ?? undefined }) : undefined}
          fhir={compiled ? compiled.branches?.[0] ?? compiled.query : undefined} />
      </div>
      <div className="search-layout">
        <aside className="filter-panel">
          <div className="filter-group-h">Example searches</div>
          {QUERY_EXAMPLES.map((f) => (
            <button key={f.name} className={`filter-item ${q === f.query ? "sel" : ""}`} onClick={() => run(f.query)} title={f.query}>{f.name}</button>
          ))}
          {[["My filters", saved.filter((f) => f.owner === me)], ["Shared by others", saved.filter((f) => f.owner !== me)]].map(([title, list]: any) => list.length > 0 && (
            <React.Fragment key={title}>
              <div className="filter-group-h">{title}</div>
              {list.map((f: SavedFilter) => (
                <div key={f.id} className={`filter-item saved-filter ${q === f.query ? "sel" : ""}`} onClick={() => run(f.query)} title={f.query}>
                  <div className="row gap-sm">
                    <span className="grow ellipsis">{f.name}</span>
                    {f.owner === me && <button className="icon-btn tiny" title="Delete filter" onClick={async (e) => { e.stopPropagation(); if (!(await attempt("Could not delete the filter", () => fhir("DELETE", `Basic/${f.id}`).then(() => true)))) return; setSaved(saved.filter((x) => x.id !== f.id)); }}><Icon name="trash" size={12} /></button>}
                  </div>
                  {f.owner !== me && <div className="row gap-sm muted small"><Avatar id={f.owner} size={14} title={false} /> <UserName id={f.owner} /></div>}
                </div>
              ))}
            </React.Fragment>
          ))}
        </aside>
        <div className="search-main">
          <div className="mode-switch">
            <button className={mode === "basic" ? "on" : ""} onClick={() => { setMode("basic"); localStorage.setItem("stoke.searchMode", "basic"); }}>Basic</button>
            <button className={mode === "query" ? "on" : ""} onClick={() => { setMode("query"); localStorage.setItem("stoke.searchMode", "query"); }}>Query</button>
          </div>
          {mode === "basic" ? <BasicBuilder q={q} onRun={run} /> : (
            <form className="query-form" onSubmit={(e) => { e.preventDefault(); if (!preview.e) run(draft); }}>
              <div className="query-box">
                <QueryEditor value={draft} onChange={setDraft} invalid={Boolean(preview.e)} onSubmit={() => { if (!preview.e) run(draft); }} />
                <button className="btn btn-primary" disabled={Boolean(preview.e)}>Search</button>
              </div>
              <div className="query-hint">
                {preview.e ? <span className="err">⚠ {preview.e}</span> : <span className="muted">Type for suggestions (Ctrl+Space to show them) · Tab inserts · Enter searches<FhirOnly> · OR runs as parallel FHIR searches</FhirOnly></span>}
              </div>
            </form>
          )}
          {preview.c && <FhirOnly><CompiledQuery c={preview.c} /></FhirOnly>}
          {error && <div className="banner-error">{error}</div>}
          {textOf(q) && <OtherMatches text={textOf(q)!} />}
          <div className="results-head">
            {loading ? <Spinner /> : results && <span><b>{total ?? results.length}</b> issue{total === 1 ? "" : "s"}{results.length < (total ?? 0) ? `, showing ${results.length}` : ""}</span>}
            {!loading && results && ran && <span className="muted small" title={ran.fellBack ? "Too many matches to merge by id, so the single _filter search ran instead" : undefined}>
              {" "}· {(ran.ms / 1000).toFixed(2)} s{compiled?.branches && fhirOn ? (ran.fellBack ? ` · ran as one _filter search` : ` · ${compiled.branches.length} searches merged in the browser`) : ""}
            </span>}
            <div className="grow" />
            {results && results.length > 0 && compiled && <ExportMenu compiled={compiled} q={q} />}
            {results && results.length > 0 && <ColumnChooser all={COLS} cols={cols} setCols={setCols} storageKey="stoke.columns" />}
          </div>
          {results && results.length > 0 && (
            <ListView className="results-table" rows={results.map(latest)} columns={shown} rowId={(i) => i.id} rowLabel={(i) => i.key}
              onOpen={(i) => setQuery("selectedIssue", i.key, false)} sort={order} onSort={(field, dir) => run(withOrder(q, field, dir))}
              selection={writable ? selection : undefined} onRowKey={(e, i) => commonIssueKeys(e, i, () => setQuery("selectedIssue", i.key, false))} />
          )}
          {results && !results.length && !loading && !error && <div className="empty-state"><h3>No issues match</h3><p className="muted">Try one of the example searches.</p></div>}
          {writable && results && <BulkBar issues={results.map(latest).filter((i) => selection.sel.has(i.id))} onClear={selection.clear}
            onSaved={(saved) => { const by = new Map(saved.map((x) => [x.id, x])); setResults((r) => r && r.map((x) => by.get(x.id) ?? x)); }} />}
          {next && <div className="center pad"><button className="btn" onClick={more}>Load more</button></div>}
        </div>
      </div>
    </div>
  );
}

/** The words of the query's `text ~ "…"` clause, if it has one. */
function textOf(q: string): string | undefined {
  const m = q.match(/\btext\s*~\s*(?:"((?:[^"\\]|\\.)*)"|([^\s()]+))/i);
  const t = (m?.[1] ?? m?.[2])?.replace(/\\"/g, '"').trim();
  return t && t.length > 1 ? t : undefined;
}

/** For a text search: the pages, comments, forms and people with those words (issues are the table below). */
function OtherMatches({ text }: { text: string }) {
  const kinds = useMemo(() => HIT_KINDS.filter((k) => k !== "Issues"), []);
  const hits = useSiteSearch(text, 5, kinds);
  if (!hits?.length) return null;
  return (
    <div className="site-hits">
      {kinds.map((k) => {
        const hs = hits.filter((h) => h.kind === k);
        return hs.length > 0 && (
          <React.Fragment key={k}>
            <div className="palette-group">{k}</div>
            {hs.map((h) => <Link key={h.id} to={h.href} className="hit-row"><HitRow hit={h} q={text} /></Link>)}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** Shows what a query compiles to, including the multi-search plan used for OR. */
function CompiledQuery({ c }: { c: Compiled }) {
  if (!c.branches) return (
    <div className="compiled">
      <div className="compiled-h"><Icon name="fhir" size={14} /> {c.usesFilter ? "Compiles to FHIR search with _filter (evaluated by the server)" : "Compiles to FHIR search"}</div>
      <a className="compiled-q mono" href={`/fhir/${c.query}`} target="_blank" rel="noreferrer">GET /fhir/{decodeURIComponent(c.query)}</a>
    </div>
  );
  return (
    <div className="compiled">
      <div className="compiled-h" title="Each OR branch is a plain search (tens of ms on HAPI); the same query as one _filter search takes seconds">
        <Icon name="fhir" size={14} /> Compiles to {c.branches.length} FHIR searches, run in parallel and merged in the browser
      </div>
      {c.branches.map((b, k) => <a key={k} className="compiled-q mono" href={`/fhir/${b}`} target="_blank" rel="noreferrer">{k + 1}. GET /fhir/{decodeURIComponent(b)}</a>)}
      <div className="compiled-q mono">then GET /fhir/Task?_id=<i>ids found above</i>&amp;_sort={c.sort} <span className="muted">(sorts, counts and pages the union)</span></div>
    </div>
  );
}

function SpaceName({ id }: { id: string }) {
  const s = useStore((st) => st.spaces.find((p) => p.id === id));
  return <>{s?.key ?? ""}</>;
}
// Result table columns; `sort` is the query's ORDER BY field a header click writes.
const COLS: Column<Issue>[] = [
  { id: "type", label: "T", name: "Type", sort: "type", cell: (i) => <td><TypeIcon type={i.type} tracker={i.tracker} /></td> },
  { id: "key", label: "Key", name: "Key", sort: "key", cell: (i) => <td className="mono nowrap"><span className={i.done ? "struck" : ""}>{i.key}</span></td> },
  { id: "summary", label: "Summary", name: "Summary", sort: "summary", cell: (i) => <td className="summary-cell">{i.summary}</td> },
  { id: "space", label: "Space", name: "Space", cell: (i) => <td className="nowrap muted small"><SpaceName id={i.space} /></td> },
  { id: "assignee", label: "Assignee", name: "Assignee", cell: (i) => <td className="nowrap"><span className="row gap-sm"><Avatar id={i.assignee} size={20} /> <span className="hide-sm"><UserName id={i.assignee} /></span></span></td> },
  { id: "reporter", label: "Reporter", name: "Reporter", cell: (i) => <td className="nowrap muted"><UserName id={i.reporter} /></td> },
  { id: "priority", label: "P", name: "Priority", sort: "priority", cell: (i) => <td><PriorityIcon p={i.priority} /></td> },
  { id: "status", label: "Status", name: "Status", sort: "status", cell: (i) => <td><StatusLozenge issue={i} /></td> },
  { id: "labels", label: "Labels", name: "Labels", cell: (i) => <td><span className="row wrap gap-sm">{i.labels.slice(0, 3).map((l) => <Label key={l} name={l} />)}</span></td> },
  { id: "due", label: "Due", name: "Due date", sort: "due", cell: (i) => <td className="nowrap muted small">{i.due ? fmtDate(i.due) : ""}</td> },
  { id: "created", label: "Created", name: "Created", sort: "created", cell: (i) => <td className="nowrap muted small">{fmtDate(i.created)}</td> },
  { id: "updated", label: "Updated", name: "Updated", sort: "updated", cell: (i) => <td className="nowrap muted small" title={i.updated}>{timeAgo(i.raw?.meta?.lastUpdated ?? i.updated)}</td> },
];
const DEFAULT_COLS = ["type", "key", "summary", "assignee", "priority", "status", "labels", "updated"];

const ORDER_RE = /\s*\bORDER\s+BY\s+([\s\S]*)$/i;
function currentOrder(q: string): { field: string; dir: "asc" | "desc" } {
  const m = q.match(ORDER_RE)?.[1].trim().match(/^(\w+)(?:\s+(asc|desc))?/i);
  return m ? { field: m[1].toLowerCase(), dir: (m[2]?.toLowerCase() as any) ?? "asc" } : { field: "updated", dir: "desc" };
}
/** Clicking a header: the same field flips direction; a new field starts newest / highest first for dates. */
function withOrder(q: string, field: string, dir: "asc" | "desc" | null) {
  const next = dir ? (dir === "asc" ? "DESC" : "ASC") : ["created", "updated", "due"].includes(field) ? "DESC" : "ASC";
  return `${q.replace(ORDER_RE, "").trim()} ORDER BY ${field} ${next}`.trim();
}

/** Download every result (all pages) as CSV, or as the FHIR Bundle of Tasks. */
function ExportMenu({ compiled, q }: { compiled: Compiled; q: string }) {
  const [busy, setBusy] = useState(false);
  const fhirOn = useShowFhir();
  const users = useStore((s) => s.users);
  const sprintName = (id?: string) => (id ? Object.values(getState().data).flatMap((d) => d.sprints).find((s) => s.id === id)?.name ?? id : "");
  const fetchAll = async () => {
    const r = await runCompiled(compiled, { get: (p) => fhir("GET", p), all: (p) => searchAll(p), search: searchPost }, 500);
    const tasks = (r.bundle.entry || []).map((e: any) => e.resource);
    let next = r.bundle.link?.find((l: any) => l.relation === "next")?.url;
    while (next) {
      const b = await fhir("GET", next.replace(/^.*?\/fhir\//, ""));
      tasks.push(...(b.entry || []).map((e: any) => e.resource));
      next = b.link?.find((l: any) => l.relation === "next")?.url;
    }
    return tasks;
  };
  const download = (name: string, type: string, text: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const go = async (kind: string) => {
    setBusy(true);
    try {
      const tasks = await fetchAll();
      const stamp = new Date().toISOString().slice(0, 10);
      if (kind === "bundle") {
        download(`stoke-${stamp}.json`, "application/fhir+json", JSON.stringify({ resourceType: "Bundle", type: "searchset", total: tasks.length, link: [{ relation: "self", url: `${location.origin}/issues?q=${encodeURIComponent(q)}` }], entry: tasks.map((t: any) => ({ fullUrl: `${location.origin}/fhir/Task/${t.id}`, resource: t })) }, null, 2));
      } else {
        const user = (id?: string) => (id ? users.get(id)?.name ?? id : "");
        const csv = (v: any) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
        const rows = tasks.map(taskToIssue).map((i: Issue) => [
          i.key, i.summary, typeName(trackerById(i.tracker), i.type), statusLabel(trackerById(i.tracker), i), PRIORITIES.find((p) => p.id === i.priority)?.name,
          user(i.assignee), user(i.reporter), i.labels.join(" "), sprintName(i.sprint), i.points, i.created, i.updated, i.resolved, i.due, `${location.origin}/browse/${i.key}`,
        ]);
        const head = ["Key", "Summary", "Type", "Status", "Priority", "Assignee", "Reporter", "Labels", "Sprint", "Story points", "Created", "Updated", "Resolved", "Due", "URL"];
        download(`stoke-${stamp}.csv`, "text/csv", [head, ...rows].map((r) => r.map(csv).join(",")).join("\r\n"));
      }
    } catch (e: any) {
      toast(`Export failed: ${e.message}`, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Picker options={[{ value: "csv", label: "CSV (all results)" }, ...(fhirOn ? [{ value: "bundle", label: "FHIR Bundle (JSON)" }] : [])]} search={false} onPick={go} className="btn btn-sm">
      {busy ? "Exporting…" : "Export"} <Icon name="chevron" size={12} />
    </Picker>
  );
}

function toSaved(b: any): SavedFilter {
  return { id: b.id, name: b.code?.text ?? "Filter", query: b.extension?.find((e: any) => e.url === EXT.query)?.valueString ?? "", owner: b.author?.reference?.replace("Practitioner/", ""), raw: b };
}
async function loadSaved(): Promise<SavedFilter[]> {
  const rs = await searchAll(`Basic?code=${encodeURIComponent(CS_KIND + "|filter")}&_count=100`, true);
  return rs.map(toSaved);
}

// Basic mode: pickers that write a query, so both modes share one query language.
function BasicBuilder({ q, onRun }: { q: string; onRun: (q: string) => void }) {
  const spaces = useStore((s) => s.spaces);
  const trackers = useStore((s) => s.trackers);
  const users = useStore((s) => s.users);
  const parsed = useMemo(() => parseBasic(q), [q]);
  const [text, setText] = useState(parsed.text);
  useEffect(() => setText(parsed.text), [parsed.text]);
  // Types and statuses of the chosen trackers (all of them when none is chosen), by name.
  const scope = parsed.tracker.length ? trackers.filter((t) => parsed.tracker.includes(t.key)) : trackers;
  const typeNames = [...new Map(scope.flatMap((t) => t.types.filter((x) => x.pickable).map((x) => [x.name, { x, t }] as const))).values()];
  const stateNames = [...new Map(scope.flatMap((t) => t.states.map((x) => [x.name, { x, t }] as const))).values()];
  const emit = (p: typeof parsed) => {
    const cl: string[] = [];
    const list = (f: string, vs: string[]) => vs.length && cl.push(vs.length === 1 ? `${f} = ${quote(vs[0])}` : `${f} in (${vs.map(quote).join(", ")})`);
    list("tracker", p.tracker); list("space", p.space); list("type", p.type); list("status", p.status); list("assignee", p.assignee); list("priority", p.priority);
    if (p.text) cl.push(`text ~ ${quote(p.text)}`);
    onRun(`${cl.join(" AND ")} ORDER BY updated DESC`.trim());
  };
  const toggle = (k: keyof typeof parsed, v: string) => {
    const cur = parsed[k] as string[];
    emit({ ...parsed, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
  };
  const btn = (label: string, vals: string[]) => <>{label}{vals.length ? `: ${vals.length > 1 ? vals.length : vals[0]}` : ""} <Icon name="chevron" size={12} /></>;
  return (
    <div className="basic-builder">
      <Picker options={trackers.map((t) => ({ value: t.key, label: t.name, hint: t.key }))} value={parsed.tracker} multi onPick={(v) => toggle("tracker", v)} className={`btn btn-toggle ${parsed.tracker.length ? "on" : ""}`}>{btn("Tracker", parsed.tracker)}</Picker>
      <Picker options={spaces.map((p) => ({ value: p.key, label: p.name, hint: p.key }))} value={parsed.space} multi onPick={(v) => toggle("space", v)} className={`btn btn-toggle ${parsed.space.length ? "on" : ""}`}>{btn("Space", parsed.space)}</Picker>
      <Picker options={typeNames.map(({ x, t }) => ({ value: x.name, label: x.name, icon: <TypeIcon type={x.code} tracker={t.id} /> }))} value={parsed.type} multi search={false} onPick={(v) => toggle("type", v)} className={`btn btn-toggle ${parsed.type.length ? "on" : ""}`}>{btn("Type", parsed.type)}</Picker>
      <Picker options={stateNames.map(({ x, t }) => ({ value: x.name, label: x.name, icon: <StatusLozenge issue={{ tracker: t.id, status: x.code, done: x.category === "done" }} /> }))} value={parsed.status} multi search={stateNames.length > 12} onPick={(v) => toggle("status", v)} className={`btn btn-toggle ${parsed.status.length ? "on" : ""}`}>{btn("Status", parsed.status)}</Picker>
      <Picker options={[{ value: "currentUser()", label: "Current user" }, ...[...users.values()].sort((a, b) => a.name.localeCompare(b.name)).map((u) => ({ value: u.login ?? u.id, label: u.name, icon: <Avatar id={u.id} size={18} title={false} /> }))]} value={parsed.assignee} multi onPick={(v) => toggle("assignee", v)} width={300} className={`btn btn-toggle ${parsed.assignee.length ? "on" : ""}`}>{btn("Assignee", parsed.assignee)}</Picker>
      <Picker options={PRIORITIES.map((p) => ({ value: p.name, label: p.name, icon: <PriorityIcon p={p.id} /> }))} value={parsed.priority} multi search={false} onPick={(v) => toggle("priority", v)} className={`btn btn-toggle ${parsed.priority.length ? "on" : ""}`}>{btn("Priority", parsed.priority)}</Picker>
      <form className="search-box" onSubmit={(e) => { e.preventDefault(); emit({ ...parsed, text }); }}>
        <Icon name="search" /><input placeholder="Contains text" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== parsed.text && emit({ ...parsed, text })} aria-label="Contains text" />
      </form>
      {parsed.unsupported && <span className="muted small">The basic view can't show this query; switch to Query to edit it.</span>}
    </div>
  );
}
const quote = (v: string) => (/^[\w.()@-]+$/.test(v) ? v : `"${v.replace(/"/g, '\\"')}"`);
function parseBasic(q: string) {
  const out = { tracker: [] as string[], space: [] as string[], type: [] as string[], status: [] as string[], assignee: [] as string[], priority: [] as string[], text: "", unsupported: false };
  const body = q.replace(/\s+ORDER BY[\s\S]*$/i, "").trim();
  if (!body) return out;
  if (/\bOR\b/i.test(body)) return { ...out, unsupported: true };
  for (const part of body.split(/\s+AND\s+/i)) {
    const m = part.match(/^(\w+)\s*(=|in|~)\s*(.+)$/i);
    const vals = (s: string) => s.replace(/^\(|\)$/g, "").split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
    if (!m) { out.unsupported = true; continue; }
    const f = m[1].toLowerCase();
    if (f === "text" && m[2] === "~") out.text = vals(m[3])[0] ?? "";
    else if (["tracker", "space", "type", "status", "assignee", "priority"].includes(f) && m[2] !== "~") (out as any)[f] = vals(m[3]);
    else out.unsupported = true;
  }
  return out;
}

function NameFilter({ q, onSave, onClose }: { q: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  return (
    <Modal onClose={onClose} label="Save filter" width={520}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
        <div className="modal-head"><h2>Save filter</h2></div>
        <div className="modal-body form-grid">
          <label htmlFor="f-name">Name</label>
          <input id="f-name" autoFocus className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My open bugs" />
          <label>Query</label>
          <code className="filter-query">{q}</code>
        </div>
        <div className="modal-foot"><FhirOnly><span className="muted small">Stored as a FHIR Basic resource (code = filter)</span></FhirOnly><div className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!name.trim()}>Save</button>
        </div>
      </form>
    </Modal>
  );
}
