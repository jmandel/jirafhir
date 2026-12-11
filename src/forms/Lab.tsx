// /forms-lab: a temporary page that wires the forms modules together until the workspace
// shell gives forms their own pages. ?fhir=<base> talks to a FHIR server directly (writes to
// Questionnaire / QuestionnaireResponse don't go through the proxy yet); ?form=<id>&tab=<tab>.
import React, { useEffect, useState } from "react";
import { navigate, setQuery, useLocation } from "../router";
import { configureFormsApi, createForm, getForm, getResponse, listForms, listResponses, listSpaces, resolveForm, type SpaceRef } from "./api";
import { FormBuilder } from "./Builder";
import { FormFill } from "./Fill";
import { formTitle, spaceOf, type PrefillValues, type Questionnaire, type QuestionnaireResponse } from "./model";
import { FormResponses } from "./Responses";
import { ResponseView } from "./ResponseView";

const PEOPLE: { id?: string; name: string }[] = [{ id: "u-you", name: "Demo User" }, { id: "u-joshbot", name: "joshbot" }, { id: "u-lloydbot", name: "lloydbot" }, { name: "Anonymous" }];
const nameOf = (id?: string) => PEOPLE.find((p) => p.id === id)?.name ?? id ?? "Anonymous";
type Tab = "build" | "fill" | "responses" | "page";
const TABS: { id: Tab; name: string }[] = [{ id: "build", name: "Build" }, { id: "fill", name: "Fill in" }, { id: "responses", name: "Responses" }, { id: "page", name: "Response page" }];

export function FormsLab() {
  const { query } = useLocation();
  const base = query.get("fhir") ?? undefined;
  configureFormsApi({ base });
  const formId = query.get("form") ?? undefined;
  const tab = (query.get("tab") as Tab) || "build";
  const [forms, setForms] = useState<Questionnaire[] | null>(null);
  const [spaces, setSpaces] = useState<SpaceRef[]>([]);
  const [space, setSpace] = useState("");
  const [form, setForm] = useState<Questionnaire | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actor, setActor] = useState<string>("u-you");
  const [tick, setTick] = useState(0);

  useEffect(() => { listSpaces().then(setSpaces).catch(() => {}); }, [base]);
  useEffect(() => { listForms({ space: space || undefined }).then(setForms).catch((e) => setError(String(e?.message ?? e))); }, [base, space, tick]);
  useEffect(() => { setForm(null); if (formId) getForm(formId).then(setForm).catch((e) => setError(String(e?.message ?? e))); }, [formId, base]);

  const go = (id?: string, t: Tab = "build") => {
    const u = new URLSearchParams(query);
    if (id) u.set("form", id); else u.delete("form");
    u.set("tab", t);
    navigate(`/forms-lab?${u}`);
  };
  const newForm = async () => {
    const title = prompt("Title of the new form");
    if (!title?.trim()) return;
    const q = await createForm({ title: title.trim(), space: space || undefined, owner: actor === "anon" ? undefined : actor, ownerName: nameOf(actor) });
    setTick((t) => t + 1);
    go(q.id, "build");
  };

  return (
    <div className="flab">
      <header className="flab-head">
        <h1>Forms lab</h1>
        <p className="muted small">Temporary page for the forms engine. FHIR: <code>{base ?? "/fhir (app proxy)"}</code></p>
        <div className="row wrap gap">
          <label className="fb-field fb-inline"><span className="fb-label">Space</span>
            <select className="select" aria-label="Space" value={space} onChange={(e) => setSpace(e.target.value)}>
              <option value="">All</option>
              {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="fb-field fb-inline"><span className="fb-label">Acting as</span>
            <select className="select" aria-label="Acting as" value={actor} onChange={(e) => setActor(e.target.value)}>
              {PEOPLE.map((p) => <option key={p.id ?? "anon"} value={p.id ?? "anon"}>{p.name}</option>)}
            </select>
          </label>
        </div>
      </header>
      {error && <p className="ff-notice error" role="alert">{error}</p>}
      <div className="flab-cols">
        <nav className="flab-list" aria-label="Forms">
          <button type="button" className="btn btn-sm btn-primary" onClick={newForm}>+ New form</button>
          {!forms ? <p className="muted">Loading…</p> : (
            <ul>
              {forms.map((f) => (
                <li key={f.id}>
                  <a href={`/forms-lab?${new URLSearchParams({ ...(base ? { fhir: base } : {}), form: f.id!, tab })}`} aria-current={f.id === formId ? "page" : undefined}
                    className={f.id === formId ? "on" : ""} onClick={(e) => { e.preventDefault(); go(f.id, tab); }}>
                    <span>{formTitle(f)}</span>
                    <span className="muted small"> v{f.version} · {f.status}{spaceOf(f) ? ` · ${spaceOf(f)}` : ""}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <main className="flab-main min0">
          {!form ? <p className="muted">{formId ? "Loading…" : "Pick a form, or make a new one."}</p> : (
            <>
              <div className="fb-tabs flab-tabs" role="tablist" aria-label="Form">
                {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} className={`fb-tab ${tab === t.id ? "on" : ""}`} onClick={() => setQuery("tab", t.id)}>{t.name}</button>)}
              </div>
              {tab === "build" && <FormBuilder key={form.id} questionnaire={form} spaces={spaces}
                onSaved={(q, info) => { setTick((t) => t + 1); if (info.newVersion) go(q.id, "build"); else setForm(q); }} onDeleted={() => { setTick((t) => t + 1); go(undefined); }} />}
              {tab === "fill" && <FillTab key={`${form.id}-${actor}`} q={form} actor={actor === "anon" ? undefined : actor} />}
              {tab === "responses" && <FormResponses key={form.id} questionnaire={form} authorName={(id) => nameOf(id)} />}
              {tab === "page" && <PageTab key={form.id} q={form} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function FillTab({ q, actor }: { q: Questionnaire; actor?: string }) {
  const [prefillText, setPrefillText] = useState("");
  const [prefill, setPrefill] = useState<PrefillValues | undefined>();
  const [draft, setDraft] = useState<QuestionnaireResponse | null | undefined>(undefined);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!actor) { setDraft(null); return; }
    listResponses(`${q.url}|${q.version}`, { status: ["in-progress"], author: actor }).then((r) => setDraft(r[0] ?? null)).catch(() => setDraft(null));
  }, [q.id, actor]);
  if (draft === undefined) return <p className="muted">Loading…</p>;
  return (
    <div className="flab-fill">
      <details className="flab-prefill">
        <summary>Start with values (prefill)</summary>
        <p className="muted small">JSON by linkId, e.g. <code>{`{"summary": "x", "area": ["rendering"]}`}</code>. Used instead of a saved draft.</p>
        <textarea className="input mono" rows={4} aria-label="Prefill values (JSON)" value={prefillText} onChange={(e) => setPrefillText(e.target.value)} />
        <button type="button" className="btn btn-sm" onClick={() => { try { setPrefill(prefillText.trim() ? JSON.parse(prefillText) : undefined); setDraft(null); setN((x) => x + 1); } catch (e: any) { alert(`Not JSON: ${e.message}`); } }}>Apply</button>
      </details>
      <FormFill key={n} questionnaire={q} response={draft ?? undefined} prefill={prefill} author={actor} />
    </div>
  );
}

function PageTab({ q }: { q: Questionnaire }) {
  const [list, setList] = useState<QuestionnaireResponse[] | null>(null);
  const [pick, setPick] = useState<string>("");
  const [qr, setQr] = useState<QuestionnaireResponse | null>(null);
  const [form, setForm] = useState<Questionnaire | undefined>();
  useEffect(() => { listResponses(q.url!).then((r) => { setList(r); setPick(r[0]?.id ?? ""); }); }, [q.url]);
  useEffect(() => {
    if (!pick) { setQr(null); return; }
    getResponse(pick).then(async (r) => { setForm(await resolveForm(r.questionnaire!)); setQr(r); });
  }, [pick]);
  if (!list) return <p className="muted">Loading…</p>;
  if (!list.length) return <p className="muted">No responses yet.</p>;
  return (
    <div>
      <label className="fb-field fb-inline"><span className="fb-label">Response</span>
        <select className="select" aria-label="Response" value={pick} onChange={(e) => setPick(e.target.value)}>
          {list.map((r) => <option key={r.id} value={r.id}>{nameOf(r.author?.reference?.split("/")[1])} · {r.status} · {r.authored?.slice(0, 10)}</option>)}
        </select>
      </label>
      {qr && <ResponseView response={qr} questionnaire={form} authorName={nameOf(qr.author?.reference?.split("/")[1])} />}
    </div>
  );
}
