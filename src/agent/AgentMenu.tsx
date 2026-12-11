// The agent menu (docs/agent-pivots.md, "Visual language"): one glyph, top right of an object's
// header, that hands the object to an LLM agent.
//   Copy prompt  desktop: an editable preview with the token's label, scope and lifetime;
//                phones: copies at once (with a token of the narrowest scope) and says what it holds
//   Copy token   a new token of the narrowest scope
//   Copy curl    the object's main request
//   Open the /llms-full.txt section for the object
// Usage: <AgentMenu target={formTarget({ form })} /> (targets in ./targets).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, navigate } from "../router";
import { canWrite, requireAccount, toast, useStore } from "../store";
import { Icon, Modal, Popover } from "../ui";
import { useIsPhone } from "../views/IssueQuickBar";
import { copyText, createToken, type MintedToken } from "./client";
import { sectionUrl } from "./llms-sections";
import { DEFAULT_LABEL, DEFAULT_LIFETIME_DAYS, TOKEN_PLACEHOLDER, scopeSummary } from "./model";
import type { PromptContext } from "./prompts";
import type { AgentTarget } from "./targets";

export type { AgentTarget } from "./targets";
export * from "./targets";

const LABEL_KEY = "jirafhir.agentLabel";
const NO_TOKEN = "none";
const LIFETIMES = [1, 7, 30, 90, DEFAULT_LIFETIME_DAYS];
const lifetimeName = (d: number) => (d === 365 ? "1 year" : d === 1 ? "1 day" : `${d} days`);
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

/** The agent glyph: a small robot head. Used only for this menu. */
export function AgentIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="icon">
      <path d="M5 5.5h6A1.5 1.5 0 0 1 12.5 7v4a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 11V7A1.5 1.5 0 0 1 5 5.5zM8 5.5V3.25M1.75 8.5v1.5M14.25 8.5v1.5" />
      <circle cx="8" cy="2.6" r=".9" fill="currentColor" stroke="none" />
      <circle cx="6.25" cy="9" r="1" fill="currentColor" stroke="none" />
      <circle cx="9.75" cy="9" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** "Demo User via agent (Claude)": shown wherever a write made with a token is listed. */
export function ViaAgent({ via }: { via?: { label: string; device?: string } }) {
  if (!via) return null;
  return <span className="via-agent" title={via.device ? `Written with an agent token (Device/${via.device})` : "Written with an agent token"}> via agent ({via.label})</span>;
}

function useOwner() {
  const me = useStore((s) => s.me);
  const name = useStore((s) => s.users.get(s.me)?.name ?? s.me);
  const can = useStore(canWrite);
  return { me, name, signedIn: Boolean(me) && can };
}

function context(owner: string, scope: string, label: string, days: number, token?: string, subscribe?: PromptContext["subscribe"], presence?: boolean): PromptContext {
  return { ...baseContext(owner, scope, label, days, token), ...(subscribe ? { subscribe } : {}), ...(presence ? { presence } : {}) };
}
function baseContext(owner: string, scope: string, label: string, days: number, token?: string): PromptContext {
  const origin = location.origin;
  if (scope === NO_TOKEN) return { origin };
  return { origin, token: token ?? TOKEN_PLACEHOLDER, scope, ownerName: owner, label, expires: new Date(Date.now() + days * 864e5).toISOString() };
}

async function mint(scope: string, label: string, days: number): Promise<MintedToken> {
  return createToken({ label, scope, expiresInDays: days });
}

export function AgentMenu({ target, className = "" }: { target: AgentTarget; className?: string }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const phone = useIsPhone();
  const owner = useOwner();
  const narrowest = target.scopes[0];
  const label = () => localStorage.getItem(LABEL_KEY) || DEFAULT_LABEL;

  useEffect(() => { if (open) requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus()); }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (k: number) => { e.preventDefault(); items[(k + items.length) % items.length]?.focus(); };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Tab") setOpen(false);
  };
  const close = () => setOpen(false);
  const manage = { label: "Agent tokens", run: () => navigate("/settings/agent-tokens") };

  const copyPrompt = async () => {
    close();
    if (!phone) { setPreview(true); return; }
    // Phones: copy at once. With an account and a narrow scope, the prompt carries a new token.
    if (!owner.signedIn || !narrowest) {
      try { await copyText(target.prompt(context(owner.name, NO_TOKEN, "", 0))); toast(`Copied a prompt for the ${target.what} without a token (it can read, not write)${owner.signedIn ? "" : "; choose an account to include one"}`, "success"); }
      catch (e: any) { toast(`Could not copy: ${e.message}`, "error"); }
      return;
    }
    const l = label(), days = DEFAULT_LIFETIME_DAYS;
    const tok = mint(narrowest, l, days);
    try {
      await copyText(tok.then((t) => target.prompt(context(owner.name, narrowest, l, days, t.token))));
      const t = await tok;
      toast(`Copied a prompt for the ${target.what} with a new token “${t.label}” (${t.scope}), valid until ${shortDate(t.expires)}`, "success", manage);
    } catch (e: any) { toast(`Could not copy the prompt: ${e.message}`, "error"); }
  };
  const copyToken = async () => {
    close();
    if (!owner.signedIn) { if (!(await requireAccount())) return; }
    if (!narrowest) { setPreview(true); return; } // only "account" fits: that needs the explicit opt-in in the preview
    const l = label();
    const tok = mint(narrowest, l, DEFAULT_LIFETIME_DAYS);
    try {
      await copyText(tok.then((t) => t.token));
      const t = await tok;
      toast(`Copied a new token “${t.label}” for ${t.scope}, valid until ${shortDate(t.expires)}. It is shown only once.`, "success", manage);
    } catch (e: any) { toast(`Could not create the token: ${e.message}`, "error"); }
  };
  const copyCurl = async () => {
    close();
    try { await copyText(target.curl(location.origin)); toast("Copied the curl command (set JIRAFHIR_TOKEN for writes)", "success"); }
    catch (e: any) { toast(`Could not copy: ${e.message}`, "error"); }
  };

  return (
    <>
      <button ref={btn} type="button" className={`icon-btn agent-btn ${open ? "open" : ""} ${className}`} onClick={() => setOpen((o) => !o)}
        aria-label={`Hand this ${target.what} to an agent`} title="Hand this to an agent" aria-haspopup="menu" aria-expanded={open}>
        <AgentIcon size={18} />
      </button>
      {open && (
        <Popover anchor={btn.current} onClose={close} width={300} align="right">
          <div ref={menu} role="menu" aria-label="Agent" className="agent-menu" onKeyDown={onKey}>
            <div className="agent-menu-head"><AgentIcon size={14} /> Hand this {target.what} to an agent</div>
            <button role="menuitem" className="menu-item" onClick={copyPrompt}><b>Copy prompt</b><span className="muted small">Goal, requests and rules{phone ? (owner.signedIn && narrowest ? ", with a new token" : "") : "; preview first"}</span></button>
            <button role="menuitem" className="menu-item" onClick={copyToken}>Copy token<span className="muted small">{narrowest ? scopeSummary(narrowest) : "Choose a scope first"}</span></button>
            <button role="menuitem" className="menu-item" onClick={copyCurl}>Copy curl<span className="muted small">The main request</span></button>
            <a role="menuitem" className="menu-item" href={sectionUrl(location.origin, target.section)} target="_blank" rel="noreferrer" onClick={close}>Open the llms.txt section <Icon name="external" size={12} /><span className="muted small">/llms-full.txt?section={target.section}</span></a>
            <a role="menuitem" className="menu-item agent-menu-foot" href="/settings/agent-tokens" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); close(); navigate("/settings/agent-tokens"); }}>Manage agent tokens</a>
          </div>
        </Popover>
      )}
      {preview && <AgentPreview target={target} onClose={() => setPreview(false)} />}
    </>
  );
}

/** The desktop preview: label, scope (narrowest first), lifetime and the editable prompt, then Copy. */
export function AgentPreview({ target, onClose }: { target: AgentTarget; onClose: () => void }) {
  const owner = useOwner();
  const [label, setLabel] = useState(() => localStorage.getItem(LABEL_KEY) || DEFAULT_LABEL);
  const [scope, setScope] = useState(() => (owner.signedIn ? target.scopes[0] ?? NO_TOKEN : NO_TOKEN));
  const [days, setDays] = useState(DEFAULT_LIFETIME_DAYS);
  const [subscribe, setSubscribe] = useState<"" | "sse" | "rest-hook">("");
  const [presence, setPresence] = useState(false);
  useEffect(() => { if (scope === NO_TOKEN && subscribe === "rest-hook") setSubscribe("sse"); }, [scope]);
  const built = useMemo(() => target.prompt(context(owner.name, scope, label.trim() || DEFAULT_LABEL, days, undefined, subscribe || undefined, presence)), [target, owner.name, scope, label, days, subscribe, presence]);
  const [text, setText] = useState(built);
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<MintedToken | "plain" | null>(null);
  useEffect(() => { if (!edited) setText(built); }, [built]);
  useEffect(() => { if (owner.signedIn && scope === NO_TOKEN && target.scopes[0]) setScope(target.scopes[0]); }, [owner.signedIn]);

  const options = [
    ...target.scopes.map((s) => ({ value: s, name: s.split(":")[0] === "form" ? "This form" : s.startsWith("issue:") ? "This issue" : "This space", hint: scopeSummary(s) })),
    { value: "account", name: "My whole account", hint: `${scopeSummary("account")}: only if the agent needs it` },
    { value: NO_TOKEN, name: "No token", hint: "The agent can read everything but write nothing" },
  ];
  const copy = async () => {
    setBusy(true);
    const l = label.trim() || DEFAULT_LABEL;
    localStorage.setItem(LABEL_KEY, l);
    try {
      if (scope === NO_TOKEN) { await copyText(text); setDone("plain"); }
      else {
        const tok = mint(scope, l, days);
        await copyText(tok.then((t) => text.split(TOKEN_PLACEHOLDER).join(t.token)));
        setDone(await tok);
      }
    } catch (e: any) { toast(`Could not copy: ${e.message}`, "error"); }
    setBusy(false);
  };
  return (
    <Modal onClose={onClose} label="Copy a prompt for an agent" width={860} className="agent-preview">
      <div className="modal-head"><h2 className="row gap-sm"><AgentIcon size={20} /> Prompt for the {target.what}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <div className="modal-body">
        {done ? (
          <div className="agent-done" role="status">
            {done === "plain" ? <p><b>Copied.</b> The prompt has no token: the agent can read, and will ask you for a token before writing.</p> : <>
              <p><b>Copied</b> the prompt with a new token, “{done.label}”.</p>
              <ul className="small">
                <li>Scope <code>{done.scope}</code>: {scopeSummary(done.scope)}.</li>
                <li>Valid until {shortDate(done.expires)}. Its writes show as “{owner.name} via agent ({done.label})”.</li>
                <li>The token is in the copied text only; JiraFHIR stores just a keyed hash of it. Revoke it any time under <Link to="/settings/agent-tokens" onClick={onClose}>Agent tokens</Link>.</li>
              </ul>
            </>}
          </div>
        ) : <>
          {!owner.signedIn && (
            <div className="agent-noacct">
              <p>A token acts as an account: the agent's writes carry your name, marked “via agent”. <b>Choose an account</b> to include one, or copy the prompt without a token (the agent can then read everything, and will ask you before it needs to write).</p>
              <button className="btn btn-sm btn-primary" onClick={() => requireAccount()}><Icon name="user" /> Choose account</button>
            </div>
          )}
          <div className="agent-settings">
            <label className="agent-field"><span className="field-label">Agent label</span>
              <input className="input" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} disabled={scope === NO_TOKEN} aria-describedby="agent-label-hint" />
              <span id="agent-label-hint" className="muted small">Shown as “{owner.name || "you"} via agent ({label.trim() || DEFAULT_LABEL})”</span>
            </label>
            <fieldset className="agent-field agent-scopes">
              <legend className="field-label">Token scope</legend>
              {options.map((o) => (
                <label key={o.value} className={`agent-scope ${scope === o.value ? "on" : ""}`}>
                  <input type="radio" name="agent-scope" value={o.value} checked={scope === o.value} disabled={!owner.signedIn && o.value !== NO_TOKEN} onChange={() => setScope(o.value)} />
                  <span><b>{o.name}</b> <span className="muted small">{o.hint}</span></span>
                </label>
              ))}
            </fieldset>
            <label className="agent-field"><span className="field-label">Lifetime</span>
              <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))} disabled={scope === NO_TOKEN}>
                {LIFETIMES.map((d) => <option key={d} value={d}>{lifetimeName(d)}</option>)}
              </select>
            </label>
            {target.subscribe && (
              <label className="agent-field"><span className="field-label">Notify the agent of changes</span>
                <select className="select" value={subscribe} onChange={(e) => setSubscribe(e.target.value as typeof subscribe)}>
                  <option value="">No</option>
                  <option value="sse">Yes, as a stream it reads (SSE)</option>
                  <option value="rest-hook" disabled={scope === NO_TOKEN}>Yes, POSTed to its HTTPS endpoint (rest-hook)</option>
                </select>
              </label>
            )}
            {target.subscribe && scope !== NO_TOKEN && (
              <label className="agent-check"><input type="checkbox" checked={presence} onChange={(e) => setPresence(e.target.checked)} /> Show the agent on the page while it works</label>
            )}
          </div>
          <label className="agent-field agent-text"><span className="field-label">Prompt <span className="muted small">(editable{scope !== NO_TOKEN ? `; ${TOKEN_PLACEHOLDER} becomes the new token when you copy` : ""})</span></span>
            <textarea className="input mono" value={text} rows={16} spellCheck={false} onChange={(e) => { setText(e.target.value); setEdited(true); }} />
          </label>
          {edited && text !== built && <p className="muted small">You edited the prompt, so changing the settings above no longer rewrites it. <button className="link-btn small" onClick={() => { setEdited(false); setText(built); }}>Rebuild it from the settings</button></p>}
        </>}
      </div>
      <div className="modal-foot">
        <a className="small" href={sectionUrl(location.origin, target.section)} target="_blank" rel="noreferrer">What the agent reads: /llms-full.txt?section={target.section}</a>
        <div className="grow" />
        {done ? <button className="btn btn-primary" onClick={onClose} autoFocus>Done</button> : <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={copy} disabled={busy}><Icon name="copy" /> {busy ? "Copying…" : scope === NO_TOKEN ? "Copy prompt" : "Create token and copy"}</button>
        </>}
      </div>
    </Modal>
  );
}
