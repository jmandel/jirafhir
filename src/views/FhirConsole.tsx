import React, { useEffect, useRef, useState } from "react";
import { fhirRequest, type FhirResponse } from "../fhir";
import { taskToIssue } from "../model";
import { Link, useLocation, setQuery } from "../router";
import { Icon } from "../ui";
import { JsonView, OutcomeView } from "./JsonView";
import { AgentMenu, consoleTarget } from "../agent/AgentMenu";

const EXAMPLES = [
  ["Spaces and their members", "Group?identifier=https://jirafhir.exe.xyz/fhir/sid/project-key|&_include=Group:member"],
  ["Active sprints", "Basic?sprint-state=active"],
  ["Issue by key", "Task?identifier=https://jirafhir.exe.xyz/fhir/sid/issue-key|IGP-1100"],
  ["Open bugs in SIG", "Task?group-identifier=SIG&code=https://jirafhir.exe.xyz/fhir/CodeSystem/issue-type|bug&status:not=completed"],
  ["Issues in active sprints (chained)", "Task?sprint:Basic.sprint-state=active&_summary=count"],
  ["Tasks a person commented on (_has)", "Task?_has:Communication:part-of:sender=Practitioner/gh-grahamegrieve&_elements=identifier,description"],
  ["Comments with their senders (_include)", "Communication?part-of=Task/igp-1100&_include=Communication:sender"],
  ["Epic with its children (_revinclude)", "Task?_id=sig-1&_revinclude=Task:part-of"],
  ["Version history of an issue", "Task/sig-2/_history"],
  ["Everything changed today", `Task/_history?_since=${new Date().toISOString().slice(0, 10)}`],
  ["Custom SearchParameters", "SearchParameter?base=Task,Basic&_elements=code,expression"],
  ["Server capabilities", "metadata?_elements=fhirVersion,software"],
  ["Recent changes and who made them (Provenance)", "Provenance?_sort=-recorded&_include=Provenance:agent&_count=20"],
  ["The issue profile", "StructureDefinition/issue"],
  ["Extension definitions", "StructureDefinition?type=Extension&_elements=url,title,context&_count=50"],
  ["Code systems", "CodeSystem?_elements=url,title,content,count"],
];

const MAPPING = [
  ["Space", "Group (type = practitioner)", "identifier = key, name, member = Practitioner; extensions for description, lead, colour, issue counter"],
  ["Issue", "Task", "identifier = issue key, groupIdentifier = space key, description = summary, note = description"],
  ["Status / column", "Task.status + Task.businessStatus", "column code in businessStatus; status mirrors it (draft, ready, in-progress, completed)"],
  ["Priority", "Task.priority", "stat / asap / urgent / routine shown as Highest / High / Medium / Low"],
  ["Type", "Task.code", "epic, story, task, bug, improvement, sub-task, decision, form request"],
  ["Assignee / reporter", "Task.owner / Task.requester", "→ Practitioner"],
  ["Epic / parent", "Task.partOf", "searchable with part-of"],
  ["Sprint", "Basic (code = sprint, subject = Group) + Task extension", "custom SearchParameters: sprint, sprint-state"],
  ["Labels, rank, points, links", "Task extensions", "custom SearchParameter: label"],
  ["Comment", "Communication", "partOf = Task (or any resource), sender = Practitioner"],
  ["Activity / history", "_history + Provenance", "versions diffed in the browser; each write also records a Provenance (target = the resource version, agent = Practitioner)"],
  ["Extensions and codes", "StructureDefinition, CodeSystem, ValueSet", "every extension URL and code system in the data resolves on this server"],
  ["Saved filter", "Basic (code = filter)", "stores the JQL text"],
  ["Concurrent edits", "If-Match: W/\"version\"", "412 → re-read, re-apply, retry"],
  ["Live board", "_lastUpdated=gt…", "polled every 7 s"],
];

const clean = (p: string) => p.trim().replace(/^(https?:\/\/[^/]+)?\/?(fhir(\/|(?=\?)))?/, "");
const SHOW_HEADERS = ["etag", "last-modified", "location", "content-location", "content-type"];
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);

export function FhirConsole() {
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
  const task = body?.resourceType === "Task" ? taskToIssue(body) : undefined;
  return (
    <div className="page console-page">
      <div className="page-head"><div className="row"><h1>FHIR console</h1><div className="grow" /><AgentMenu target={consoleTarget({ path: clean(q), resourceType: body?.resourceType, total: body?.total })} /></div><p className="muted">The app has no database of its own. Try the same reads it makes; the proxy is read-only for anything except Task, Communication and Basic.</p></div>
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
                {task && <Link to={`/browse/${task.key}`} className="btn btn-sm">Open {task.key} as issue</Link>}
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
              {body?.resourceType === "OperationOutcome" && <OutcomeView outcome={body} />}
              {typeof body === "string" ? <pre className="json tall">{body}</pre> : <JsonView value={body} onOpen={open} className="tall" />}
            </div>
          ) : busy ? <p className="muted">Loading…</p> : <p className="muted">Pick an example or type a FHIR search.</p>}
          <h2 className="section-h">How Jira maps onto FHIR</h2>
          <div className="table-scroll"><table className="issue-table mapping">
            <thead><tr><th>Jira concept</th><th>FHIR</th><th>Notes</th></tr></thead>
            <tbody>{MAPPING.map(([a, b, c]) => <tr key={a}><td>{a}</td><td className="mono">{b}</td><td className="muted">{c}</td></tr>)}</tbody>
          </table></div>
        </div>
      </div>
    </div>
  );
}
