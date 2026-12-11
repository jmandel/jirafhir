// Read-only JSON explorer for FHIR resources: syntax colouring, collapsible objects and
// arrays (Bundle entries start collapsed), and references and canonical URLs that open
// in the FHIR console.
import React, { createContext, useContext, useState } from "react";
import { NS } from "../model";
import { Link } from "../router";

/** A FHIR server path ("Task/sig-1", "StructureDefinition/sprint") for a JSON string, if it points at one. */
export function fhirPathOf(key: string, v: string): string | undefined {
  // Resource paths and paging links ("?_getpages=…"), not identifier systems like …/sid/issue-key.
  for (const base of [`${location.origin}/fhir`, NS]) {
    const rest = v.startsWith(base) ? v.slice(base.length).replace(/^\//, "") : "";
    if (/^[A-Z?]/.test(rest)) return rest;
  }
  if (key === "reference" && /^[A-Z][A-Za-z]+\/[A-Za-z0-9.-]{1,64}(\/_history\/[A-Za-z0-9.-]+)?$/.test(v)) return v;
}

interface Ctx { open?: (path: string) => void; all: { gen: number; open: boolean } }
const JsonCtx = createContext<Ctx>({ all: { gen: 0, open: true } });

/** Render `value` as JSON. `onOpen` handles clicks on references; without it they link to the console. */
export function JsonView({ value, onOpen, className = "" }: { value: any; onOpen?: (path: string) => void; className?: string }) {
  const [all, setAll] = useState({ gen: 0, open: true });
  const collapsible = value && typeof value === "object";
  return (
    <JsonCtx.Provider value={{ open: onOpen, all }}>
      <div className={`json json-view ${className}`}>
        {collapsible && (
          <div className="jv-tools">
            <button className="jv-tool" onClick={() => setAll((a) => ({ gen: a.gen + 1, open: true }))}>Expand all</button>
            <button className="jv-tool" onClick={() => setAll((a) => ({ gen: a.gen + 1, open: false }))}>Collapse all</button>
          </div>
        )}
        <Node k={undefined} v={value} depth={0} last />
      </div>
    </JsonCtx.Provider>
  );
}

/** One-line description of a collapsed object, e.g. "Task/sig-1 · v3" for a Bundle entry. */
function summary(v: any): string {
  const r = v?.resource ?? v;
  if (r?.resourceType) return `${r.resourceType}${r.id ? `/${r.id}` : ""}${r.meta?.versionId ? ` · v${r.meta.versionId}` : ""}${r.description ? ` · ${String(r.description).slice(0, 60)}` : ""}`;
  if (v?.request) return `${v.request.method} ${v.request.url}`;
  if (v?.url) return String(v.url).replace(/^.*\//, "");
  if (v?.reference) return v.reference;
  return Object.keys(v).slice(0, 4).join(", ");
}

function Node({ k, v, depth, last, startOpen = true }: { k?: string | number; v: any; depth: number; last: boolean; startOpen?: boolean }) {
  const ctx = useContext(JsonCtx);
  const [state, setState] = useState({ gen: ctx.all.gen, open: startOpen });
  const open = state.gen === ctx.all.gen ? state.open : ctx.all.open;
  const keyEl = typeof k === "string" ? <><span className="jv-key">"{k}"</span>: </> : null;
  const comma = last ? "" : ",";
  const pad = { paddingLeft: depth ? 16 : 0 };
  if (v === null || typeof v !== "object") return <div style={pad}>{keyEl}<Scalar k={typeof k === "string" ? k : ""} v={v} />{comma}</div>;
  const isArr = Array.isArray(v);
  const items: [string | number, any][] = isArr ? v.map((x: any, i: number) => [i, x]) : Object.entries(v);
  const [o, c] = isArr ? ["[", "]"] : ["{", "}"];
  if (!items.length) return <div style={pad}>{keyEl}{o}{c}{comma}</div>;
  const toggle = <button className="jv-toggle" aria-expanded={open} aria-label={open ? "Collapse" : "Expand"} onClick={() => setState({ gen: ctx.all.gen, open: !open })}>{open ? "▾" : "▸"}</button>;
  if (!open) {
    return (
      <div style={pad}>{toggle}{keyEl}<button className="jv-collapsed" onClick={() => setState({ gen: ctx.all.gen, open: true })}>
        {o} {isArr ? `${items.length} item${items.length === 1 ? "" : "s"}` : summary(v)} {c}</button>{comma}</div>
    );
  }
  // A Bundle's entries start collapsed so a search result reads as a list.
  const entryList = k === "entry" && isArr && items.length > 1;
  return (
    <div style={pad}>
      {toggle}{keyEl}{o}
      {items.map(([ck, cv], i) => <Node key={ck} k={isArr ? undefined : ck} v={cv} depth={depth + 1} last={i === items.length - 1} startOpen={!entryList} />)}
      <div>{c}{comma}</div>
    </div>
  );
}

function Scalar({ k, v }: { k: string; v: any }) {
  const ctx = useContext(JsonCtx);
  if (typeof v !== "string") return <span className={v === null ? "jv-null" : typeof v === "number" ? "jv-num" : "jv-bool"}>{String(v)}</span>;
  const path = fhirPathOf(k, v);
  const text = JSON.stringify(v);
  if (!path) return <span className="jv-str">{text}</span>;
  const title = `Open ${path} in the FHIR console`;
  if (ctx.open) return <a className="jv-str jv-ref" href={`/fhir-console?q=${encodeURIComponent(path)}`} title={title} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); ctx.open!(path); }}>{text}</a>;
  return <Link className="jv-str jv-ref" to={`/fhir-console?q=${encodeURIComponent(path)}`} title={title}>{text}</Link>;
}

const SEVERITY = ["fatal", "error", "warning", "information"];

/** An OperationOutcome as a list: severity, message and where. */
export function OutcomeView({ outcome }: { outcome: any }) {
  const issues = [...(outcome?.issue || [])].sort((a: any, b: any) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity));
  const count = (s: string) => issues.filter((i: any) => i.severity === s).length;
  const errors = count("error") + count("fatal");
  const clean = issues.every((i: any) => i.severity === "information");
  return (
    <div className="outcome">
      <div className={`outcome-sum ${errors ? "bad" : clean ? "good" : "warn"}`}>
        {errors ? `${errors} error${errors > 1 ? "s" : ""}` : "Valid"}
        {count("warning") > 0 && ` · ${count("warning")} warning${count("warning") > 1 ? "s" : ""}`}
        {count("information") > 0 && !clean && ` · ${count("information")} note${count("information") > 1 ? "s" : ""}`}
      </div>
      <ul className="outcome-list">
        {issues.map((i: any, n: number) => (
          <li key={n} className={`outcome-issue sev-${i.severity}`}>
            <span className="outcome-sev">{i.severity}</span>
            <span className="grow min0">
              {i.diagnostics ?? i.details?.text ?? i.code}
              {(i.expression?.[0] ?? i.location?.[0]) && <span className="mono muted small outcome-where">{i.expression?.[0] ?? i.location?.[0]}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
