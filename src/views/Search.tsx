import React, { useEffect, useMemo, useState } from "react";
import { fhir, searchAll } from "../fhir";
import { compileJql, JQL_EXAMPLES, runCompiled, type Compiled } from "../jql";
import { JqlEditor } from "./JqlEditor";
import { BulkBar, SelectBox, commonIssueKeys, moveFocus, useListEntryKeys, useSelection } from "./IssueActions";
import { ProjectTabs } from "./common";
import { COLUMNS, CS_KIND, EXT, ISSUE_TYPES, PRIORITIES, taskToIssue, type Issue } from "../model";
import { Link, setQuery, useLocation } from "../router";
import { attempt, canWrite, getState, loadProject, toast, useStore } from "../store";
import { Avatar, Icon, Label, Modal, Picker, PriorityIcon, Spinner, StatusLozenge, TypeIcon, UserName, fmtDate, timeAgo } from "../ui";

function jqlContext() {
  const s = getState();
  const users = [...s.users.values()];
  return {
    me: s.me,
    userByName: (v: string) => {
      const n = v.toLowerCase().replace(/^@/, "");
      return (users.find((u) => u.id.toLowerCase() === n || u.login?.toLowerCase() === n || u.name.toLowerCase() === n) ?? users.find((u) => u.name.toLowerCase().includes(n)))?.id;
    },
    sprintByName: (v: string) => Object.values(s.data).flatMap((d) => d.sprints).find((sp) => sp.name.toLowerCase() === v.toLowerCase() || sp.id === v)?.id,
    issueIdByKey: (k: string) => Object.values(s.data).flatMap((d) => [...d.issues.values()]).find((i) => i.key === k)?.id,
  };
}

interface SavedFilter { id: string; name: string; jql: string; owner?: string; raw?: any }

export function SearchView({ projectKey }: { projectKey?: string }) {
  const { query } = useLocation();
  const defaultJql = projectKey ? `project = ${projectKey} ORDER BY updated DESC` : "status != Done ORDER BY updated DESC";
  const jql = query.get("jql") ?? defaultJql;
  const [draft, setDraft] = useState(jql);
  const [mode, setMode] = useState<"basic" | "jql">(() => (localStorage.getItem("jirafhir.searchMode") as any) || "jql");
  const [compiled, setCompiled] = useState<Compiled | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Issue[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ran, setRan] = useState<{ ms: number; merged?: number; fellBack?: boolean } | null>(null);
  const [saved, setSaved] = useState<SavedFilter[]>([]);
  const projects = useStore((s) => s.projects);
  const loadedProjects = useStore((s) => Object.values(s.data).filter((d) => d.loaded).length);
  const me = useStore((s) => s.me);
  const writable = useStore(canWrite);
  const selection = useSelection(results?.map((i) => i.id) ?? []);
  // Show the newest copy of each result: edits made here (bulk, "a") land in the store.
  const data = useStore((s) => s.data);
  const latest = (i: Issue) => { const l = data[i.project]?.issues.get(i.id); return l && Number(l.versionId) >= Number(i.versionId) ? l : i; };
  useListEntryKeys(".results-table tbody tr");

  useEffect(() => { setDraft(jql); }, [jql]);
  // Sprints and epic keys resolve against loaded projects.
  useEffect(() => { projects.forEach((p) => loadProject(p.key)); }, [projects]);
  useEffect(() => { loadSaved().then(setSaved).catch(() => {}); }, []);

  // Compile live as the user types so they can see the FHIR query.
  const preview = useMemo(() => {
    try { return { c: compileJql(draft, jqlContext()), e: null }; } catch (e: any) { return { c: null, e: e.message as string }; }
  }, [draft, projects, loadedProjects]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      let c: Compiled;
      try { c = compileJql(jql, jqlContext()); } catch (e) {
        // Sprint names resolve against project data, which a shared link can beat to the page.
        if (!getState().projectsLoaded) return;
        await Promise.all(getState().projects.map((p) => loadProject(p.key)));
        if (cancelled) return;
        c = compileJql(jql, jqlContext());
      }
      setError(null);
      setCompiled(c);
      const t0 = performance.now();
      const r = await runCompiled(c, { get: (p) => fhir("GET", p), all: (p) => searchAll(p) });
      if (cancelled) return;
      const b = r.bundle;
      setResults((b.entry || []).map((e: any) => taskToIssue(e.resource)));
      setTotal(b.total ?? null);
      setNext(b.link?.find((l: any) => l.relation === "next")?.url ?? null);
      setRan({ ms: Math.round(performance.now() - t0), merged: r.merged, fellBack: r.fellBack });
    })().catch((e) => { if (!cancelled) { setError(e.message); setResults(null); } }).finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [jql, projects.length]);

  const run = (q: string) => setQuery("jql", q.trim(), false);
  const [cols, setCols] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("jirafhir.columns") ?? "") ?? DEFAULT_COLS; } catch { return DEFAULT_COLS; } });
  const shown = COLS.filter((c) => cols.includes(c.id));
  const order = currentOrder(jql);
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
      extension: [{ url: EXT.jql, valueString: jql }],
    }));
    if (!r) return;
    setSaved([...saved, toSaved(r)]);
    toast(`Saved filter “${name}”`, "success");
  };

  return (
    <div className="page search-page">
      {naming && <NameFilter jql={jql} onSave={saveFilter} onClose={() => setNaming(false)} />}
      <div className="page-head">
        <div className="crumbs">{projectKey ? <><Link to={`/p/${projectKey}/board`}>{projects.find((p) => p.key === projectKey)?.name}</Link> / Issues</> : "Filters"}</div>
        <div className="row"><h1>{projectKey ? "Issues" : "Search issues"}</h1><div className="grow" />
          {writable && <button className="btn" onClick={() => setNaming(true)}>Save filter</button>}
        </div>
        {projectKey && projects.find((p) => p.key === projectKey) && <ProjectTabs project={projects.find((p) => p.key === projectKey)!} current="issues" />}
      </div>
      <div className="search-layout">
        <aside className="filter-panel">
          <div className="filter-group-h">Example searches</div>
          {JQL_EXAMPLES.map((f) => (
            <button key={f.name} className={`filter-item ${jql === f.jql ? "sel" : ""}`} onClick={() => run(f.jql)} title={f.jql}>{f.name}</button>
          ))}
          {[["My filters", saved.filter((f) => f.owner === me)], ["Shared by others", saved.filter((f) => f.owner !== me)]].map(([title, list]: any) => list.length > 0 && (
            <React.Fragment key={title}>
              <div className="filter-group-h">{title}</div>
              {list.map((f: SavedFilter) => (
                <div key={f.id} className={`filter-item saved-filter ${jql === f.jql ? "sel" : ""}`} onClick={() => run(f.jql)} title={f.jql}>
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
            <button className={mode === "basic" ? "on" : ""} onClick={() => { setMode("basic"); localStorage.setItem("jirafhir.searchMode", "basic"); }}>Basic</button>
            <button className={mode === "jql" ? "on" : ""} onClick={() => { setMode("jql"); localStorage.setItem("jirafhir.searchMode", "jql"); }}>JQL</button>
          </div>
          {mode === "basic" ? <BasicBuilder jql={jql} onRun={run} /> : (
            <form className="jql-form" onSubmit={(e) => { e.preventDefault(); if (!preview.e) run(draft); }}>
              <div className="jql-box">
                <JqlEditor value={draft} onChange={setDraft} invalid={Boolean(preview.e)} onSubmit={() => { if (!preview.e) run(draft); }} />
                <button className="btn btn-primary" disabled={Boolean(preview.e)}>Search</button>
              </div>
              <div className="jql-hint">
                {preview.e ? <span className="err">⚠ {preview.e}</span> : <span className="muted">Type for suggestions (Ctrl+Space to show them) · Tab inserts · Enter searches · OR runs as parallel FHIR searches</span>}
              </div>
            </form>
          )}
          {preview.c && <CompiledQuery c={preview.c} />}
          {error && <div className="banner-error">{error}</div>}
          <div className="results-head">
            {loading ? <Spinner /> : results && <span><b>{total ?? results.length}</b> issue{total === 1 ? "" : "s"}{results.length < (total ?? 0) ? `, showing ${results.length}` : ""}</span>}
            {!loading && results && ran && <span className="muted small" title={ran.fellBack ? "Too many matches to merge by id, so the single _filter search ran instead" : undefined}>
              {" "}· {(ran.ms / 1000).toFixed(2)} s{compiled?.branches ? (ran.fellBack ? ` · ran as one _filter search` : ` · ${compiled.branches.length} searches merged in the browser`) : ""}
            </span>}
            <div className="grow" />
            {results && results.length > 0 && compiled && <ExportMenu compiled={compiled} jql={jql} />}
            {results && results.length > 0 && <ColumnChooser cols={cols} setCols={setCols} />}
          </div>
          {results && results.length > 0 && (
            <div className="table-scroll"><table className={`issue-table results-table ${writable ? "with-sel" : ""}`}>
              <thead><tr>{writable && <th className="sel-cell"><SelectBox checked={results.every((i) => selection.sel.has(i.id))} label={`Select all ${results.length} shown`} onToggle={() => (results.every((i) => selection.sel.has(i.id)) ? selection.clear() : selection.set(results.map((i) => i.id)))} /></th>}{shown.map((col) => {
                const dir = col.sort && order?.field === col.sort ? order.dir : null;
                return col.sort
                  ? <th key={col.id} className="sortable" aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined}>
                      <button className="th-sort" title={`Sort by ${col.sort} (rewrites ORDER BY)`} onClick={() => run(withOrder(jql, col.sort!, dir))}>{col.label}{dir && <span className="sort-arrow">{dir === "asc" ? "▲" : "▼"}</span>}</button>
                    </th>
                  : <th key={col.id}>{col.label}</th>;
              })}</tr></thead>
              <tbody>
                {results.map(latest).map((i) => (
                  <tr key={i.id} tabIndex={0} data-issue-id={i.id} className={selection.sel.has(i.id) ? "selected" : ""}
                    onClick={(e) => { if (writable && (e.shiftKey || e.metaKey || e.ctrlKey)) { e.preventDefault(); selection.toggle(i.id, e.shiftKey); } else setQuery("selectedIssue", i.key, false); }}
                    onKeyDown={(e) => {
                      if (commonIssueKeys(e, i, () => setQuery("selectedIssue", i.key, false)) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
                      if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); moveFocus(e.currentTarget, ".results-table tbody tr", 1); }
                      else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); moveFocus(e.currentTarget, ".results-table tbody tr", -1); }
                      else if (e.key === "x" && writable) { e.preventDefault(); selection.toggle(i.id); }
                    }}>
                    {writable && <td className="sel-cell"><SelectBox checked={selection.sel.has(i.id)} label={`Select ${i.key}`} onToggle={(range) => selection.toggle(i.id, range)} /></td>}
                    {shown.map((col) => <React.Fragment key={col.id}>{col.cell(i)}</React.Fragment>)}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          {results && !results.length && !loading && !error && <div className="empty-state"><h3>No issues match</h3><p className="muted">Try one of the example searches.</p></div>}
          {writable && results && <BulkBar issues={results.map(latest).filter((i) => selection.sel.has(i.id))} onClear={selection.clear}
            onSaved={(saved) => { const by = new Map(saved.map((x) => [x.id, x])); setResults((r) => r && r.map((x) => by.get(x.id) ?? x)); }} />}
          {next && <div className="center pad"><button className="btn" onClick={more}>Load more (follows the Bundle's next link)</button></div>}
        </div>
      </div>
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

// Result table columns; `sort` is the JQL ORDER BY field a header click writes.
type Col = { id: string; label: string; name: string; sort?: string; cell: (i: Issue) => React.ReactNode };
const COLS: Col[] = [
  { id: "type", label: "T", name: "Type", sort: "type", cell: (i) => <td><TypeIcon type={i.type} /></td> },
  { id: "key", label: "Key", name: "Key", sort: "key", cell: (i) => <td className="mono nowrap"><span className={i.column === "done" ? "struck" : ""}>{i.key}</span></td> },
  { id: "summary", label: "Summary", name: "Summary", sort: "summary", cell: (i) => <td className="summary-cell">{i.summary}</td> },
  { id: "assignee", label: "Assignee", name: "Assignee", cell: (i) => <td className="nowrap"><span className="row gap-sm"><Avatar id={i.assignee} size={20} /> <span className="hide-sm"><UserName id={i.assignee} /></span></span></td> },
  { id: "reporter", label: "Reporter", name: "Reporter", cell: (i) => <td className="nowrap muted"><UserName id={i.reporter} /></td> },
  { id: "priority", label: "P", name: "Priority", sort: "priority", cell: (i) => <td><PriorityIcon p={i.priority} /></td> },
  { id: "status", label: "Status", name: "Status", sort: "status", cell: (i) => <td><StatusLozenge column={i.column} resolution={i.resolution} /></td> },
  { id: "labels", label: "Labels", name: "Labels", cell: (i) => <td><span className="row wrap gap-sm">{i.labels.slice(0, 3).map((l) => <Label key={l} name={l} />)}</span></td> },
  { id: "due", label: "Due", name: "Due date", sort: "due", cell: (i) => <td className="nowrap muted small">{i.due ? fmtDate(i.due) : ""}</td> },
  { id: "created", label: "Created", name: "Created", sort: "created", cell: (i) => <td className="nowrap muted small">{fmtDate(i.created)}</td> },
  { id: "updated", label: "Updated", name: "Updated", sort: "updated", cell: (i) => <td className="nowrap muted small" title={i.updated}>{timeAgo(i.raw?.meta?.lastUpdated ?? i.updated)}</td> },
];
const DEFAULT_COLS = ["type", "key", "summary", "assignee", "priority", "status", "labels", "updated"];

function ColumnChooser({ cols, setCols }: { cols: string[]; setCols: (c: string[]) => void }) {
  const toggle = (id: string) => {
    const next = cols.includes(id) ? cols.filter((c) => c !== id) : COLS.map((c) => c.id).filter((c) => c === id || cols.includes(c));
    if (!next.length) return;
    setCols(next);
    localStorage.setItem("jirafhir.columns", JSON.stringify(next));
  };
  return (
    <Picker options={COLS.map((c) => ({ value: c.id, label: c.name }))} value={cols} multi search={false} onPick={toggle} className="btn btn-sm">
      Columns <Icon name="chevron" size={12} />
    </Picker>
  );
}

const ORDER_RE = /\s*\bORDER\s+BY\s+([\s\S]*)$/i;
function currentOrder(jql: string): { field: string; dir: "asc" | "desc" } {
  const m = jql.match(ORDER_RE)?.[1].trim().match(/^(\w+)(?:\s+(asc|desc))?/i);
  return m ? { field: m[1].toLowerCase(), dir: (m[2]?.toLowerCase() as any) ?? "asc" } : { field: "updated", dir: "desc" };
}
/** Clicking a header: the same field flips direction; a new field starts newest / highest first for dates. */
function withOrder(jql: string, field: string, dir: "asc" | "desc" | null) {
  const next = dir ? (dir === "asc" ? "DESC" : "ASC") : ["created", "updated", "due"].includes(field) ? "DESC" : "ASC";
  return `${jql.replace(ORDER_RE, "").trim()} ORDER BY ${field} ${next}`.trim();
}

/** Download every result (all pages) as CSV, or as the FHIR Bundle of Tasks. */
function ExportMenu({ compiled, jql }: { compiled: Compiled; jql: string }) {
  const [busy, setBusy] = useState(false);
  const users = useStore((s) => s.users);
  const sprintName = (id?: string) => (id ? Object.values(getState().data).flatMap((d) => d.sprints).find((s) => s.id === id)?.name ?? id : "");
  const fetchAll = async () => {
    const r = await runCompiled(compiled, { get: (p) => fhir("GET", p), all: (p) => searchAll(p) }, 500);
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
        download(`jirafhir-${stamp}.json`, "application/fhir+json", JSON.stringify({ resourceType: "Bundle", type: "searchset", total: tasks.length, link: [{ relation: "self", url: `${location.origin}/issues?jql=${encodeURIComponent(jql)}` }], entry: tasks.map((t: any) => ({ fullUrl: `${location.origin}/fhir/Task/${t.id}`, resource: t })) }, null, 2));
      } else {
        const user = (id?: string) => (id ? users.get(id)?.name ?? id : "");
        const csv = (v: any) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
        const rows = tasks.map(taskToIssue).map((i: Issue) => [
          i.key, i.summary, ISSUE_TYPES.find((t) => t.id === i.type)?.name, COLUMNS.find((c) => c.id === i.column)?.name, PRIORITIES.find((p) => p.id === i.priority)?.name,
          user(i.assignee), user(i.reporter), i.labels.join(" "), sprintName(i.sprint), i.points, i.created, i.updated, i.resolved, i.due, `${location.origin}/browse/${i.key}`,
        ]);
        const head = ["Key", "Summary", "Type", "Status", "Priority", "Assignee", "Reporter", "Labels", "Sprint", "Story points", "Created", "Updated", "Resolved", "Due", "URL"];
        download(`jirafhir-${stamp}.csv`, "text/csv", [head, ...rows].map((r) => r.map(csv).join(",")).join("\r\n"));
      }
    } catch (e: any) {
      toast(`Export failed: ${e.message}`, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Picker options={[{ value: "csv", label: "CSV (all results)" }, { value: "bundle", label: "FHIR Bundle (JSON)" }]} search={false} onPick={go} className="btn btn-sm">
      {busy ? "Exporting…" : "Export"} <Icon name="chevron" size={12} />
    </Picker>
  );
}

function toSaved(b: any): SavedFilter {
  return { id: b.id, name: b.code?.text ?? "Filter", jql: b.extension?.find((e: any) => e.url === EXT.jql)?.valueString ?? "", owner: b.author?.reference?.replace("Practitioner/", ""), raw: b };
}
async function loadSaved(): Promise<SavedFilter[]> {
  const rs = await searchAll(`Basic?code=${encodeURIComponent(CS_KIND + "|filter")}&_count=100`, true);
  return rs.map(toSaved);
}

// Basic mode: pickers that write JQL, so both modes share one query language.
function BasicBuilder({ jql, onRun }: { jql: string; onRun: (q: string) => void }) {
  const projects = useStore((s) => s.projects);
  const users = useStore((s) => s.users);
  const parsed = useMemo(() => parseBasic(jql), [jql]);
  const [text, setText] = useState(parsed.text);
  useEffect(() => setText(parsed.text), [parsed.text]);
  const emit = (p: typeof parsed) => {
    const cl: string[] = [];
    const list = (f: string, vs: string[]) => vs.length && cl.push(vs.length === 1 ? `${f} = ${q(vs[0])}` : `${f} in (${vs.map(q).join(", ")})`);
    list("project", p.project); list("type", p.type); list("status", p.status); list("assignee", p.assignee); list("priority", p.priority);
    if (p.text) cl.push(`text ~ ${q(p.text)}`);
    onRun(`${cl.join(" AND ")} ORDER BY updated DESC`.trim());
  };
  const toggle = (k: keyof typeof parsed, v: string) => {
    const cur = parsed[k] as string[];
    emit({ ...parsed, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
  };
  const btn = (label: string, vals: string[]) => <>{label}{vals.length ? `: ${vals.length > 1 ? vals.length : vals[0]}` : ""} <Icon name="chevron" size={12} /></>;
  return (
    <div className="basic-builder">
      <Picker options={projects.map((p) => ({ value: p.key, label: p.name, hint: p.key }))} value={parsed.project} multi onPick={(v) => toggle("project", v)} className={`btn btn-toggle ${parsed.project.length ? "on" : ""}`}>{btn("Project", parsed.project)}</Picker>
      <Picker options={ISSUE_TYPES.map((t) => ({ value: t.name, label: t.name, icon: <TypeIcon type={t.id} /> }))} value={parsed.type} multi search={false} onPick={(v) => toggle("type", v)} className={`btn btn-toggle ${parsed.type.length ? "on" : ""}`}>{btn("Type", parsed.type)}</Picker>
      <Picker options={COLUMNS.map((c) => ({ value: c.name, label: c.name, icon: <StatusLozenge column={c.id} /> }))} value={parsed.status} multi search={false} onPick={(v) => toggle("status", v)} className={`btn btn-toggle ${parsed.status.length ? "on" : ""}`}>{btn("Status", parsed.status)}</Picker>
      <Picker options={[{ value: "currentUser()", label: "Current user" }, ...[...users.values()].sort((a, b) => a.name.localeCompare(b.name)).map((u) => ({ value: u.login ?? u.id, label: u.name, icon: <Avatar id={u.id} size={18} title={false} /> }))]} value={parsed.assignee} multi onPick={(v) => toggle("assignee", v)} width={300} className={`btn btn-toggle ${parsed.assignee.length ? "on" : ""}`}>{btn("Assignee", parsed.assignee)}</Picker>
      <Picker options={PRIORITIES.map((p) => ({ value: p.name, label: p.name, icon: <PriorityIcon p={p.id} /> }))} value={parsed.priority} multi search={false} onPick={(v) => toggle("priority", v)} className={`btn btn-toggle ${parsed.priority.length ? "on" : ""}`}>{btn("Priority", parsed.priority)}</Picker>
      <form className="search-box" onSubmit={(e) => { e.preventDefault(); emit({ ...parsed, text }); }}>
        <Icon name="search" /><input placeholder="Contains text" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== parsed.text && emit({ ...parsed, text })} aria-label="Contains text" />
      </form>
      {parsed.unsupported && <span className="muted small">This query uses JQL the basic view can't show; switch to JQL to edit it.</span>}
    </div>
  );
}
const q = (v: string) => (/^[\w.()@-]+$/.test(v) ? v : `"${v.replace(/"/g, '\\"')}"`);
function parseBasic(jql: string) {
  const out = { project: [] as string[], type: [] as string[], status: [] as string[], assignee: [] as string[], priority: [] as string[], text: "", unsupported: false };
  const body = jql.replace(/\s+ORDER BY[\s\S]*$/i, "").trim();
  if (!body) return out;
  if (/\bOR\b/i.test(body)) return { ...out, unsupported: true };
  for (const part of body.split(/\s+AND\s+/i)) {
    const m = part.match(/^(\w+)\s*(=|in|~)\s*(.+)$/i);
    const vals = (s: string) => s.replace(/^\(|\)$/g, "").split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
    if (!m) { out.unsupported = true; continue; }
    const f = m[1].toLowerCase();
    if (f === "text" && m[2] === "~") out.text = vals(m[3])[0] ?? "";
    else if (["project", "type", "status", "assignee", "priority"].includes(f) && m[2] !== "~") (out as any)[f] = vals(m[3]);
    else out.unsupported = true;
  }
  return out;
}

function NameFilter({ jql, onSave, onClose }: { jql: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  return (
    <Modal onClose={onClose} label="Save filter" width={520}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
        <div className="modal-head"><h2>Save filter</h2></div>
        <div className="modal-body form-grid">
          <label htmlFor="f-name">Name</label>
          <input id="f-name" autoFocus className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My open bugs" />
          <label>Query</label>
          <code className="filter-jql">{jql}</code>
        </div>
        <div className="modal-foot"><span className="muted small">Stored as a FHIR Basic resource (code = filter)</span><div className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!name.trim()}>Save</button>
        </div>
      </form>
    </Modal>
  );
}
