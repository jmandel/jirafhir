// The detail layout every kind shares: crumbs and the toolbar (the app view / FHIR toggle,
// console, copy link, delete, close), the kind's main area and Details panel, and the FHIR
// view (shortcuts, Validate, the field-to-element table and the resource itself).
import React, { useEffect, useState } from "react";
import { fhir } from "../../fhir";
import type { Kind } from "../../kinds";
import { Link } from "../../router";
import { toast } from "../../store";
import { Icon, Spinner } from "../../ui";
import { JsonView, OutcomeView } from "../JsonView";
import { AgentMenu, type AgentTarget } from "../../agent/AgentMenu";
import { useHere } from "../../live/presenceClient";
import { PresenceAvatars } from "./Presence";

/** App view or FHIR view, remembered across pages; `f` toggles it. */
export function useFhirMode() {
  const [fhirMode, setState] = useState(() => localStorage.getItem("jirafhir.issueFhir") === "1");
  const set = (v: boolean) => { localStorage.setItem("jirafhir.issueFhir", v ? "1" : "0"); setState(v); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "f" || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, select, .popover")) return;
      setState((v) => { localStorage.setItem("jirafhir.issueFhir", v ? "0" : "1"); return !v; });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return [fhirMode, set] as const;
}

export function DetailLayout<T>({ kind, item, crumbs, main, side, onClose, onDelete, agent, space, section, children }: {
  kind: Kind<T>; item: T; crumbs: React.ReactNode; main: React.ReactNode;
  /** The Details panel; without one the main column is a single readable column. */
  side?: React.ReactNode;
  onClose?: () => void; onDelete?: () => void;
  /** The space key the object is in: presence (who else is here) is shared within it. */
  space?: string;
  /** Presence tooltips: a section id (e.g. a form linkId) as words ("the description"). */
  section?: (s: string) => string;
  /** The agent menu's object (src/agent/targets.ts); shown next to the FHIR toggle. */
  agent?: AgentTarget; children?: React.ReactNode;
}) {
  const [fhirMode, setFhirMode] = useFhirMode();
  const raw = (item as any).raw ?? item;
  const ref = `${kind.resourceType}/${raw.id}`;
  useHere(ref, space);
  const copyLink = () => { navigator.clipboard.writeText(`${location.origin}${kind.href(item)}`); toast("Link copied", "success"); };
  return (
    <div className="issue-detail">
      <div className="issue-top">
        <div className="crumbs">{crumbs}</div>
        <div className="grow" />
        <div className="seg" role="group" aria-label="View as">
          <button className={!fhirMode ? "on" : ""} onClick={() => setFhirMode(false)} aria-pressed={!fhirMode}>{kind.name}</button>
          <button className={fhirMode ? "on" : ""} onClick={() => setFhirMode(true)} aria-pressed={fhirMode} title={`Show how this ${kind.name.toLowerCase()} is stored in FHIR (f)`}><Icon name="fhir" size={14} /> FHIR</button>
        </div>
        <PresenceAvatars subject={ref} space={space} section={section} />
        {agent && <AgentMenu target={agent} />}
        <Link to={`/fhir-console?q=${encodeURIComponent(ref)}`} className="icon-btn" title="Open in FHIR console" onClick={onClose}><Icon name="external" /></Link>
        <button className="icon-btn" title="Copy link" onClick={copyLink}><Icon name="link" /></button>
        {onDelete && <button className="icon-btn" title={`Delete ${kind.name.toLowerCase()}`} onClick={onDelete}><Icon name="trash" /></button>}
        {onClose && <button className="icon-btn" title="Close (Esc)" onClick={onClose}><Icon name="close" /></button>}
      </div>
      <div className={`issue-cols ${side ? "" : "single"}`}>
        <div className="issue-main">{fhirMode ? <FhirView kind={kind} item={item} onClose={onClose} /> : main}</div>
        {side && <aside className="issue-side">{side}</aside>}
      </div>
      {children}
    </div>
  );
}

/** A Details row. `note` sits under the value (e.g. who last changed it); `changed` highlights it (changed since you last looked). */
export function Field({ label, children, note, changed, title }: { label: string; children: React.ReactNode; note?: React.ReactNode; changed?: boolean; title?: string }) {
  return <div className={`field ${changed ? "changed" : ""}`}><div className="field-label" title={title}>{label}</div><div className="field-value">{children}{note}</div></div>;
}

/** "extension: sprint" links to the extension's StructureDefinition, which this server publishes. */
function extLink(path: string, onClose?: () => void) {
  const m = /^extension: ([\w-]+)(.*)$/.exec(path);
  if (!m) return path;
  return <>extension: <Link to={`/fhir-console?q=StructureDefinition/${m[1]}`} onClick={onClose} title={`StructureDefinition/${m[1]}`}>{m[1]}</Link>{m[2]}</>;
}

export function FhirView<T>({ kind, item, onClose }: { kind: Kind<T>; item: T; onClose?: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const t = (item as any).raw ?? item;
  const type = kind.resourceType;
  const ref = `${type}/${t.id}`;
  const json = JSON.stringify(t, null, 2);
  const base = `${location.origin}/fhir`;
  const curl = `curl -H 'Accept: application/fhir+json' ${base}/${ref}`;
  const copy = (what: string, text: string) => { navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1500); };
  const [validation, setValidation] = useState<{ profile: boolean; outcome?: any; busy?: boolean } | null>(null);
  const validate = async (profile: boolean) => {
    setValidation({ profile, busy: true });
    // $validate answers with an OperationOutcome (with an error status if HAPI finds errors).
    const outcome = await fhir("POST", `${type}/$validate${profile ? `?profile=${encodeURIComponent(kind.profile!)}` : ""}`, t)
      .catch((e) => e.outcome ?? { issue: [{ severity: "error", diagnostics: e.message }] });
    setValidation({ profile, outcome });
  };
  useEffect(() => setValidation(null), [t.meta?.versionId]);
  const noun = kind.name.toLowerCase();
  const profileId = kind.profile?.split("/").pop();
  const rows = kind.fhir.rows(item, t);
  const q = (query: string) => `/fhir-console?q=${encodeURIComponent(query)}`;
  return (
    <div className="fhir-view">
      <h1 className="issue-title fhir-title"><span className="mono">{ref}</span> <span className="muted small">version {t.meta?.versionId} · lastUpdated {t.meta?.lastUpdated}</span></h1>
      <div className="row wrap gap-sm">
        <Link to={q(ref)} className="btn btn-sm btn-primary" onClick={onClose}><Icon name="fhir" size={12} /> Open in FHIR console</Link>
        <a className="btn btn-sm" href={`/fhir/${ref}`} target="_blank" rel="noreferrer"><Icon name="external" size={12} /> Raw JSON</a>
        <Link to={q(`${ref}/_history`)} className="btn btn-sm" onClick={onClose}>_history</Link>
        {kind.activity.comments && <Link to={q(`Communication?part-of=${ref}&_include=Communication:sender`)} className="btn btn-sm" onClick={onClose}>Comments as Communication</Link>}
        {kind.fhir.queries?.(item, t).map((x) => <Link key={x.label} to={q(x.query)} className="btn btn-sm" onClick={onClose}>{x.label}</Link>)}
        <button className="btn btn-sm" onClick={() => copy("curl", curl)}><Icon name="copy" size={12} /> {copied === "curl" ? "Copied" : "Copy curl"}</button>
        <button className="btn btn-sm" onClick={() => copy("json", json)}><Icon name="copy" size={12} /> {copied === "json" ? "Copied" : "Copy JSON"}</button>
        <Link to={q(`Provenance?target=${ref}&_include=Provenance:agent&_sort=-recorded`)} className="btn btn-sm" onClick={onClose}>Provenance</Link>
      </div>
      <h3 className="section-h">Validate</h3>
      <div className="row wrap gap-sm">
        {kind.profile && <button className="btn btn-sm" onClick={() => validate(true)} disabled={validation?.busy}>Validate against the {noun} profile</button>}
        <button className="btn btn-sm" onClick={() => validate(false)} disabled={validation?.busy}>Validate as a base R4 {type}</button>
        {kind.profile && <Link to={q(`StructureDefinition/${profileId}`)} className="btn btn-sm" onClick={onClose}>View the profile</Link>}
      </div>
      {validation && (
        <div className="fhir-validate">
          <p className="muted small">
            <code>POST {type}/$validate{validation.profile ? `?profile=…/StructureDefinition/${profileId}` : ""}</code> with the resource below.
            {type === "Task" && <>{" "}Labels are free text, so a label missing from the label code system is only a warning.</>}
          </p>
          {validation.busy ? <Spinner /> : <OutcomeView outcome={validation.outcome} />}
        </div>
      )}
      {rows.length > 0 && <>
        <h3 className="section-h">Where each field lives</h3>
        <div className="table-scroll"><table className="issue-table mapping fhir-map">
          <thead><tr><th>Field</th><th>FHIR element</th><th>Value</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.field}><td>{r.field}</td><td className="mono">{extLink(r.element, onClose)}</td><td className="mono ellipsis-cell" title={r.value}>{r.value}</td></tr>)}</tbody>
        </table></div>
      </>}
      <h3 className="section-h">Resource <span className="muted small">GET {base}/{ref}</span></h3>
      <JsonView value={t} className="tall" />
      <p className="muted small">Edits in the {kind.name} view are sent as <code>PUT {ref}</code> with <code>If-Match: W/"{t.meta?.versionId}"</code>; HAPI answers a stale version with 409 Conflict.</p>
    </div>
  );
}
