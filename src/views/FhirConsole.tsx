import React, { useEffect, useState } from "react";
import { fhir } from "../fhir";
import { useLocation, setQuery } from "../router";

const EXAMPLES = [
  ["Projects", "Basic?code=https://jirafhir.exe.xyz/fhir/CodeSystem/kind|project"],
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
];

const MAPPING = [
  ["Project", "Basic (code = project)", "identifier = key; extensions for name, lead, colour, issue counter"],
  ["Issue", "Task", "identifier = issue key, groupIdentifier = project, description = summary, note = description"],
  ["Status / column", "Task.status + Task.businessStatus", "column code in businessStatus; status mirrors it (draft, ready, in-progress, completed)"],
  ["Priority", "Task.priority", "stat / asap / urgent / routine shown as Highest / High / Medium / Low"],
  ["Type", "Task.code", "epic, story, task, bug, improvement, sub-task"],
  ["Assignee / reporter", "Task.owner / Task.requester", "→ Practitioner"],
  ["Epic / parent", "Task.partOf", "searchable with part-of"],
  ["Sprint", "Basic (code = sprint) + Task extension", "custom SearchParameters: sprint, sprint-state"],
  ["Labels, rank, points, links", "Task extensions", "custom SearchParameter: label"],
  ["Comment", "Communication", "partOf = Task, sender = Practitioner"],
  ["Activity / history", "Task/_history", "versions diffed in the browser; modified-by extension names the editor"],
  ["Saved filter", "Basic (code = filter)", "stores the JQL text"],
  ["Concurrent edits", "If-Match: W/\"version\"", "412 → re-read, re-apply, retry"],
  ["Live board", "_lastUpdated=gt…", "polled every 7 s"],
];

export function FhirConsole() {
  const { query } = useLocation();
  const [path, setPath] = useState(query.get("q") ?? EXAMPLES[1][1]);
  const [res, setRes] = useState<{ status: number; ms: number; body: any } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { run(query.get("q") ?? path); }, []); // run the preselected example too, so the page never opens empty
  const run = async (p = path) => {
    setPath(p);
    setQuery("q", p);
    setBusy(true);
    const t0 = performance.now();
    try {
      const body = await fhir("GET", p.replace(/^\/?(fhir\/)?/, ""));
      setRes({ status: 200, ms: Math.round(performance.now() - t0), body });
    } catch (e: any) {
      setRes({ status: e.status ?? 0, ms: Math.round(performance.now() - t0), body: e.outcome ?? String(e) });
    } finally { setBusy(false); }
  };
  return (
    <div className="page console-page">
      <div className="page-head"><h1>FHIR console</h1><p className="muted">The app has no database of its own. Try the same reads it makes; the proxy is read-only for anything except Task, Communication and Basic.</p></div>
      <form className="console-form" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <span className="mono muted">GET /fhir/</span>
        <input className="input mono" value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} aria-label="FHIR request path" />
        <button className="btn btn-primary" disabled={busy}>{busy ? "…" : "Send"}</button>
      </form>
      <div className="console-layout">
        <aside className="filter-panel">
          <div className="filter-group-h">Try these</div>
          {EXAMPLES.map(([name, p]) => <button key={name} className={`filter-item ${path === p ? "sel" : ""}`} onClick={() => run(p)} title={p}>{name}</button>)}
        </aside>
        <div className="grow min0">
          {res ? (
            <>
              <div className="muted small pad-b">HTTP {res.status} · {res.ms} ms {res.body?.resourceType === "Bundle" && `· ${res.body.total != null ? `total ${res.body.total}` : `${res.body.entry?.length ?? 0} entries`}`}</div>
              <pre className="json tall">{JSON.stringify(res.body, null, 2)}</pre>
            </>
          ) : <p className="muted">Pick an example or type a FHIR search.</p>}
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
