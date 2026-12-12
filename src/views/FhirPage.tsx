// /fhir: the FHIR page. Query: any read, with the JSON explorer, paging, headers and curl; a
// resource of a known kind also gets its field-to-element table and Validate (`&show=validate`
// runs it, `&show=fields` scrolls to the table: the FHIR ▾ menu's links). Traffic: every FHIR
// request this tab has made, with its payloads. (docs/fhir-design.md, "The FHIR page")
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fhir, fhirLog, fhirRequest, type FhirResponse } from "../fhir";
import { knownKind, type Kind } from "../kinds";
import { Link, useLocation, setQuery } from "../router";
import { Icon, Spinner } from "../ui";
import { JsonView, OutcomeView } from "./JsonView";
import { consoleTarget } from "../agent/AgentMenu";
import { PageHeader, fhirPageUrl } from "./kit/PageHeader";

const EXAMPLES = [
  ["Spaces and their members", "Group?identifier=https://stoke.exe.xyz/fhir/sid/project-key|&_include=Group:member"],
  ["Active sprints", "Basic?sprint-state=active"],
  ["Issue by key", "Task?identifier=https://stoke.exe.xyz/fhir/sid/issue-key|SIA-13"],
  ["Trackers (key prefix, workflow, fields)", "Basic?code=https://stoke.exe.xyz/fhir/CodeSystem/kind|tracker"],
  ["Open decisions in the SIA tracker (chained on its key)", "Task?tracker:Basic.identifier=https://stoke.exe.xyz/fhir/sid/tracker-key|SIA&code=https://stoke.exe.xyz/fhir/CodeSystem/issue-type|decision&status:not=completed,cancelled"],
  ["Issues in active sprints (chained)", "Task?sprint:Basic.sprint-state=active&_summary=count"],
  ["Tasks a person commented on (_has)", "Task?_has:Communication:part-of:sender=Practitioner/u-lloydbot&_elements=identifier,description"],
  ["Comments with their senders (_include)", "Communication?part-of=Task/sia-1&_include=Communication:sender"],
  ["Issue with the issues that link to it (_revinclude)", "Task?_id=sia-13&_revinclude=Task:link-target"],
  ["Version history of an issue", "Task/sia-2/_history"],
  ["Everything changed today", `Task/_history?_since=${new Date().toISOString().slice(0, 10)}`],
  ["Custom SearchParameters", "SearchParameter?base=Task,Basic&_elements=code,expression"],
  ["Server capabilities", "metadata?_elements=fhirVersion,software"],
  ["Recent changes and who made them (Provenance)", "Provenance?_sort=-recorded&_include=Provenance:agent&_count=20"],
  ["The issue profile", "StructureDefinition/issue"],
  ["Extension definitions", "StructureDefinition?type=Extension&_elements=url,title,context&_count=50"],
  ["Code systems", "CodeSystem?_elements=url,title,content,count"],
];

const MAPPING = [
  ["Space", "Group (type = practitioner)", "identifier = key, name, member = Practitioner; extensions for description, lead, colour and the trackers it uses"],
  ["Tracker", "Basic (code tracker)", "identifier = key prefix; extensions for the counter, workflow states, resolutions, types, fields; a mirror's source and read-only flag"],
  ["Issue", "Task", "identifier = issue key; issue-tracker → its tracker, issue-space → the space that owns it; description = summary, note = description; issue-field = custom field values"],
  ["Status", "Task.status + Task.businessStatus", "the tracker's state code in businessStatus; status is what that state (or a done state's resolution) is written as"],
  ["Priority", "Task.priority", "stat / asap / urgent / routine shown as Highest / High / Medium / Low"],
  ["Type", "Task.code", "one of the tracker's types (Stoke's: epic, story, task, bug, improvement, sub-task, decision, form request)"],
  ["Assignee / reporter", "Task.owner / Task.requester", "→ Practitioner"],
  ["Epic / parent", "Task.partOf", "searchable with part-of"],
  ["Sprint", "Basic (code = sprint, subject = Group) + Task extension", "custom SearchParameters: sprint, sprint-state"],
  ["Labels, rank, points, links", "Task extensions", "custom SearchParameter: label"],
  ["Comment", "Communication", "partOf = Task (or any resource), sender = Practitioner"],
  ["Activity / history", "_history + Provenance", "versions diffed in the browser; each write also records a Provenance (target = the resource version, agent = Practitioner)"],
  ["Extensions and codes", "StructureDefinition, CodeSystem, ValueSet", "every extension URL and code system in the data resolves on this server"],
  ["Saved filter", "Basic (code = filter)", "stores the query text"],
  ["Concurrent edits", "If-Match: W/\"version\"", "412 → re-read, re-apply, retry"],
  ["Live board", "_lastUpdated=gt…", "polled every 7 s"],
];

const clean = (p: string) => p.trim().replace(/^(https?:\/\/[^/]+)?\/?(fhir(\/|(?=\?)))?/, "");
const SHOW_HEADERS = ["etag", "last-modified", "location", "content-location", "content-type"];
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);

export function FhirPage() {
  const { query } = useLocation();
  const tab = query.get("tab") === "traffic" ? "traffic" : "query";
  return (
    <div className="page console-page">
      <div className="page-head">
        <PageHeader title={<h1 className="fhir-title"><Icon name="fhir" size={22} /> FHIR</h1>} agent={tab === "query" ? consoleTarget({ path: clean(query.get("q") ?? EXAMPLES[1][1]) }) : undefined} />
        <p className="muted">The app has no database of its own: everything is a FHIR resource on this server. Query makes any read; Traffic lists every request this tab has made.</p>
        <nav className="view-tabs" aria-label="FHIR page">
          <Link to={`/fhir${query.get("q") ? `?q=${encodeURIComponent(query.get("q")!)}` : ""}`} className={`view-tab ${tab === "query" ? "on" : ""}`}>Query</Link>
          <Link to="/fhir?tab=traffic" className={`view-tab ${tab === "traffic" ? "on" : ""}`}>Traffic</Link>
        </nav>
      </div>
      {tab === "query" ? <Query /> : <Traffic />}
    </div>
  );
}

function Query() {
  const { query } = useLocation();
  // The URL holds the request, so references open with a history entry and Back returns.
  const q = query.get("q") ?? EXAMPLES[1][1];
  const [path, setPath] = useState(q);
  const [res, setRes] = useState<(FhirResponse & { path: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [again, setAgain] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    setPath(q);
    const n = ++seq.current;
    setBusy(true);
    fhirRequest("GET", clean(q))
      .then((r) => { if (n === seq.current) setRes({ ...r, path: clean(q) }); })
      .catch((e) => { if (n === seq.current) setRes({ ok: false, status: 0, statusText: String(e), ms: 0, bytes: 0, headers: {}, json: null, path: clean(q) }); })
      .finally(() => { if (n === seq.current) setBusy(false); });
  }, [q, again]);
  const open = (p: string) => (clean(p) === clean(q) ? setAgain((n) => n + 1) : setQuery("q", clean(p), false));
  const url = res ? `${location.origin}/fhir/${res.path}` : "";
  const curl = `curl -H 'Accept: application/fhir+json' '${url}'`;
  const body = res?.json;
  const links: any[] = body?.resourceType === "Bundle" ? (body.link || []).filter((l: any) => l.relation !== "self") : [];
  const kind = body?.resourceType && body.id && res?.ok ? knownKind(body) : undefined;
  const item = kind ? kind.parse(body) : undefined;
  return (
    <>
      <form className="console-form" onSubmit={(e) => { e.preventDefault(); open(path); }}>
        <span className="mono muted">GET /fhir/</span>
        <input className="input mono" value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} aria-label="FHIR request path" />
        <button className="btn btn-primary" disabled={busy}>{busy ? "…" : "Send"}</button>
      </form>
      <div className="console-layout">
        <aside className="filter-panel">
          <div className="filter-group-h">Try these</div>
          {EXAMPLES.map(([name, p]) => <button key={name} className={`filter-item ${q === p ? "sel" : ""}`} onClick={() => open(p)} title={p}>{name}</button>)}
        </aside>
        <div className="grow min0">
          {res ? (
            <div className={busy ? "console-stale" : ""}>
              <div className="console-status">
                <span className="mono"><b>GET</b> /fhir/{res.path}</span>
                <span className={`console-code ${res.ok ? "ok" : "bad"}`}>{res.status || "network error"} {res.statusText}</span>
                <span className="muted small">{res.ms} ms · {kb(res.bytes)}{body?.resourceType === "Bundle" && ` · ${body.total != null ? `total ${body.total}` : `${body.entry?.length ?? 0} entries`}`}</span>
                <span className="grow" />
                {kind && <Link to={kind.href(item)} className="btn btn-sm">Open as {kind.name.toLowerCase()}</Link>}
                <a className="btn btn-sm" href={url} target="_blank" rel="noreferrer"><Icon name="external" size={12} /> Raw</a>
                <button className="btn btn-sm" onClick={() => { navigator.clipboard.writeText(curl); setCopied(true); setTimeout(() => setCopied(false), 1500); }}><Icon name="copy" size={12} /> {copied ? "Copied" : "Copy curl"}</button>
              </div>
              <dl className="console-headers">
                {SHOW_HEADERS.filter((h) => res.headers[h]).map((h) => <React.Fragment key={h}><dt>{h}</dt><dd className="mono">{res.headers[h]}</dd></React.Fragment>)}
              </dl>
              {links.length > 0 && (
                <div className="row gap-sm console-paging">
                  <span className="muted small">Paging</span>
                  {links.map((l) => <button key={l.relation} className="btn btn-sm" onClick={() => open(l.url)} title={l.url}>{l.relation}</button>)}
                </div>
              )}
              {kind && <KnownResource kind={kind} item={item} r={body} open={open} show={query.get("show")} />}
              {body?.resourceType === "OperationOutcome" && <OutcomeView outcome={body} />}
              {typeof body === "string" ? <pre className="json tall">{body}</pre> : <JsonView value={body} onOpen={open} className="tall" />}
            </div>
          ) : busy ? <p className="muted">Loading…</p> : <p className="muted">Pick an example or type a FHIR search.</p>}
          <h2 className="section-h">How Stoke maps onto FHIR</h2>
          <div className="table-scroll"><table className="issue-table mapping">
            <thead><tr><th>Concept</th><th>FHIR</th><th>Notes</th></tr></thead>
            <tbody>{MAPPING.map(([a, b, c]) => <tr key={a}><td>{a}</td><td className="mono">{b}</td><td className="muted">{c}</td></tr>)}</tbody>
          </table></div>
        </div>
      </div>
    </>
  );
}

/** "extension: sprint" links to the extension's StructureDefinition, which this server publishes. */
function extLink(path: string, open: (p: string) => void) {
  const m = /^extension: ([\w-]+)(.*)$/.exec(path);
  if (!m) return path;
  return <>extension: <a href={fhirPageUrl(`StructureDefinition/${m[1]}`)} onClick={(e) => { e.preventDefault(); open(`StructureDefinition/${m[1]}`); }}>{m[1]}</a>{m[2]}</>;
}

/** A resource of a known kind: related reads, Validate, and where each of its fields lives. */
function KnownResource<T>({ kind, item, r, open, show }: { kind: Kind<T>; item: T; r: any; open: (p: string) => void; show?: string | null }) {
  const ref = `${r.resourceType}/${r.id}`;
  const [validation, setValidation] = useState<{ profile: boolean; outcome?: any; busy?: boolean } | null>(null);
  const fields = useRef<HTMLElement>(null);
  const checks = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setValidation(null);
    // Opened from FHIR ▾ → Validate or Where each field lives.
    if (show === "validate") { validate(Boolean(kind.profile)); requestAnimationFrame(() => checks.current?.scrollIntoView({ block: "start" })); }
    if (show === "fields") requestAnimationFrame(() => fields.current?.scrollIntoView({ block: "start" }));
  }, [ref, r.meta?.versionId, show]);
  const validate = async (profile: boolean) => {
    setValidation({ profile, busy: true });
    // $validate answers with an OperationOutcome (with an error status if HAPI finds errors).
    const outcome = await fhir("POST", `${r.resourceType}/$validate${profile ? `?profile=${encodeURIComponent(kind.profile!)}` : ""}`, r)
      .catch((e) => e.outcome ?? { issue: [{ severity: "error", diagnostics: e.message }] });
    setValidation({ profile, outcome });
  };
  const profileId = kind.profile?.split("/").pop();
  const rows = kind.fhir.rows(item, r);
  const related = [
    { label: "_history", query: `${ref}/_history` },
    { label: "Provenance", query: `Provenance?target=${ref}&_include=Provenance:agent&_sort=-recorded` },
    ...(kind.activity.comments ? [{ label: "Comments", query: `Communication?part-of=${ref}&_include=Communication:sender` }] : []),
    ...(kind.fhir.queries?.(item, r) ?? []),
  ];
  return (
    <div className="known-resource">
      <div className="row wrap gap-sm">
        <span className="muted small">Related</span>
        {related.map((x) => <button key={x.label} className="btn btn-sm" onClick={() => open(x.query)} title={x.query}>{x.label}</button>)}
      </div>
      <div className="row wrap gap-sm" ref={checks}>
        <span className="muted small">Validate</span>
        {kind.profile && <button className="btn btn-sm" onClick={() => validate(true)} disabled={validation?.busy}>Against the {kind.name.toLowerCase()} profile</button>}
        <button className="btn btn-sm" onClick={() => validate(false)} disabled={validation?.busy}>As a base R4 {r.resourceType}</button>
        {kind.profile && <button className="btn btn-sm" onClick={() => open(`StructureDefinition/${profileId}`)}>View the profile</button>}
      </div>
      {validation && (
        <div className="fhir-validate">
          <p className="muted small"><code>POST {r.resourceType}/$validate{validation.profile ? `?profile=…/StructureDefinition/${profileId}` : ""}</code> with the resource below.
            {r.resourceType === "Task" && <>{" "}Labels are free text, so a label missing from the label code system is only a warning.</>}</p>
          {validation.busy ? <Spinner /> : <OutcomeView outcome={validation.outcome} />}
        </div>
      )}
      {rows.length > 0 && (
        <section className="fhir-map-details" ref={fields}>
          <h3 className="section-h">Where each {kind.name.toLowerCase()} field lives</h3>
          <div className="table-scroll"><table className="issue-table mapping fhir-map">
            <thead><tr><th>Field</th><th>FHIR element</th><th>Value</th></tr></thead>
            <tbody>{rows.map((x) => <tr key={x.field}><td>{x.field}</td><td className="mono">{extLink(x.element, open)}</td><td className="mono ellipsis-cell" title={x.value}>{x.value}</td></tr>)}</tbody>
          </table></div>
        </section>
      )}
      <p className="muted small">The app saves changes to it with <code>PATCH</code> or <code>PUT {ref}</code> (with <code>If-Match: W/"{r.meta?.versionId}"</code>); a stale version gets 409 Conflict.</p>
    </div>
  );
}

/** Every FHIR request this tab has made (src/fhir.ts keeps the last 200), newest first. */
function Traffic() {
  useSyncExternalStore(fhirLog.subscribe, () => fhirLog.entries()[0]?.id + ":" + fhirLog.entries()[0]?.status);
  const list = fhirLog.entries();
  const [sel, setSel] = useState<number | null>(null);
  const cur = list.find((e) => e.id === sel);
  return (
    <div className="traffic">
      <div className="traffic-list" role="listbox" aria-label="Requests">
        {list.map((e) => (
          <button key={e.id} role="option" aria-selected={sel === e.id} className={`req ${sel === e.id ? "sel" : ""}`} onClick={() => setSel(e.id)}>
            <span className={`method m-${e.method}`}>{e.method}</span>
            <span className="mono ellipsis">{decodeURIComponent(e.url)}</span>
            <span className={`status ${e.status && e.status >= 400 ? "bad" : ""}`}>{e.status ?? "…"}</span>
            <span className="muted small">{e.ms != null ? `${e.ms} ms` : ""}</span>
          </button>
        ))}
        {!list.length && <div className="muted pad">No requests yet.</div>}
      </div>
      <div className="traffic-detail">
        {cur ? (
          <>
            <div className="mono small pad-b"><b>{cur.method}</b> /fhir/{decodeURIComponent(cur.url)} → {cur.status} {cur.summary && `· ${cur.summary}`}</div>
            {cur.method === "GET" && <p><Link to={fhirPageUrl(cur.url)} className="btn btn-sm">Open in Query</Link></p>}
            {cur.body && <><div className="small muted">Request body</div><JsonView value={cur.body} /></>}
            <div className="small muted">Response</div>
            {typeof cur.response === "object" && cur.response ? <JsonView value={cur.response} /> : <pre className="json">{String(cur.response ?? "")}</pre>}
          </>
        ) : <div className="muted pad">{list.length ? "Select a request to see its payload." : ""}</div>}
      </div>
    </div>
  );
}
