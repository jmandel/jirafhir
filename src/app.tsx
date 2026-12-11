import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { fhirLog, searchAll } from "./fhir";
import { PICKABLE_TYPES, PRIORITIES, taskToIssue, type Issue, type IssueType, type Priority } from "./model";
import { Link, match, navigate, useLocation } from "./router";
import {
  closeAccountPrompt, createAccount, createIssue, dismissToast, requireAccount, getState, loadAuth, loadBase, loadSpace, pollSpace, setLive, setMe, toast, useStore,
} from "./store";
import { setLiveEnabled, setLiveIdentity, useLive, useLiveStatus, type LiveStatus } from "./live/client";
import { setPresenceIdentity, useHere } from "./live/presenceClient";
import { Avatar, Icon, Label, Modal, Picker, Popover, PriorityIcon, Spinner, TypeIcon, useUserOptions } from "./ui";
import { Board } from "./views/Board";
import { Backlog } from "./views/Backlog";
import { SearchView } from "./views/Search";
import { IssueModal, IssuePage } from "./views/Issue";
import { Reports } from "./views/Reports";
import { Home, Inbox } from "./views/Home";
import { SPACE_VIEWS, spaceHome, spaceUrl, type SpaceView } from "./views/common";
import { FhirConsole } from "./views/FhirConsole";
import { About } from "./views/About";
import { SpaceOverview } from "./views/Overview";
import { MarkdownEditor } from "./views/MarkdownEditor";
import { TokensPage } from "./agent/TokensPage";
import { FormFillPage, FormPage, ResponsePage, SpaceForms, spaceFormsUrl, useFormSearch } from "./forms/pages";
import { formTitle } from "./forms/model";
import { eventSpaceOf, kindOfSpace, tracksOfEvent } from "./connectathon/data";
import { isTrackApp } from "./connectathon/ui";
import { TrackParticipants } from "./connectathon/TrackViews";
import { PageEditor, PageView, PagesNav, SpacePages, spacePagesUrl } from "./wiki/pages";

// ---------- shell ----------
function App() {
  const { path, query } = useLocation();
  const loaded = useStore((s) => s.spacesLoaded);
  const [createOpen, setCreateOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [inspector, setInspector] = useState(() => localStorage.getItem("jirafhir.inspector") === "1");
  const [help, setHelp] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const accountPrompt = useStore((s) => s.accountPrompt);
  const openCreate = () => { requireAccount().then((ok) => ok && setCreateOpen(true)); };

  useEffect(() => { loadAuth().then(loadBase).catch((e) => toast(`Could not reach FHIR server: ${e.message}`, "error")); }, []);
  useEffect(() => localStorage.setItem("jirafhir.inspector", inspector ? "1" : "0"), [inspector]);

  // Space pages: /s/<KEY> (overview), /s/<KEY>/issues/<board|backlog|list> and /s/<KEY>/reports.
  const issuesView = match("/s/:key/issues/:view", path);
  const reports = match("/s/:key/reports", path);
  const spaceForms = match("/s/:key/forms", path);
  const spacePages = match("/s/:key/pages", path);
  const overview = match("/s/:key", path);
  const proj = issuesView ?? reports ?? spaceForms ?? spacePages ?? match("/s/:key/:app", path) ?? overview;
  // A form's fill page is what people are sent as a link: no sidebar, so it reads as a page of its own.
  const fillPage = match("/forms/:id/fill", path);
  const view: SpaceView | undefined = reports ? "reports" : (issuesView?.view as SpaceView | undefined);
  const spaceKey = proj?.key;
  // Old /p/<KEY>/… links and bare /s/<KEY> go to the matching page.
  const redirect = canonicalUrl(path);
  useEffect(() => { if (redirect) navigate(redirect + location.search, true); }, [redirect]);
  useEffect(() => setNavOpen(false), [path]);
  useEffect(() => { if (spaceKey && loaded) loadSpace(spaceKey); }, [spaceKey, loaded]);
  // Live updates for the space on screen; on an issue page or an open issue, that issue's space.
  const issueKey = match("/browse/:key", path)?.key ?? query.get("selectedIssue") ?? undefined;
  const liveKey = spaceKey ?? issueKey?.replace(/-\d+$/, "");
  // Refetch on a live notification (src/live/client.ts), polling only while the stream is down.
  const me = useStore((s) => s.me);
  const liveOn = useStore((s) => s.live);
  useEffect(() => { setLiveIdentity(me); setLiveEnabled(liveOn); setPresenceIdentity(me, liveOn); }, [me, liveOn]);
  // Presence: on a space page the tab is "in" the space (its Group); object pages say more (DetailLayout).
  const spaceGroup = useStore((s) => (spaceKey ? s.spaces.find((p) => p.key === spaceKey)?.id : undefined));
  useHere(spaceGroup ? `Group/${spaceGroup}` : undefined, spaceKey, 0);
  const refetchSpace = () => { if (liveKey) pollSpace(liveKey).catch(() => {}); };
  // The board shows issues and sprints: comments and form changes in the space need no refetch here.
  useLive({ space: liveKey }, (n) => { if (n.slot === "gap" || n.focus.some((f) => /^(Task|Basic)\//.test(f))) refetchSpace(); }, refetchSpace);
  // Pages with global URLs (a form, a response) tell the shell which space they are in, for the sidebar.
  const pageSpace = useStore((s) => s.pageSpace);
  const sideKey = spaceKey ?? pageSpace;
  const spaceMissing = useStore((s) => Boolean(spaceKey && s.spacesLoaded && !s.spaces.some((p) => p.key === spaceKey)));
  const spaceError = useStore((s) => (spaceKey ? s.data[spaceKey]?.error : undefined));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.closest("input, textarea, select, [contenteditable]");
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((o) => !o); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".modal, .popover")) return;
      if (e.key === "c") { e.preventDefault(); openCreate(); }
      else if (e.key === "/") { e.preventDefault(); setPaletteOpen(true); }
      else if (e.key === "?") setHelp(true);
      else if (e.key === "i") setInspector((x) => !x);
      else if (spaceKey && e.key === "b") navigate(spaceUrl(spaceKey, "board"));
      else if (spaceKey && e.key === "l") navigate(spaceUrl(spaceKey, "backlog"));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [spaceKey]);

  // A track space's own page: /s/<KEY>/participants.
  const appMatch = match("/s/:key/:app", path);
  const trackApp = appMatch && isTrackApp(appMatch.app) ? appMatch : null;
  const trackSpace = useStore((s) => (trackApp ? s.spaces.find((x) => x.key === trackApp.key && kindOfSpace(x) === "track") : undefined));
  const selected = query.get("selectedIssue");
  let page: React.ReactNode;
  if (!loaded || redirect) page = <div className="center-fill"><Spinner /></div>;
  else if (path === "/") page = <Home />;
  else if (path === "/inbox") page = <Inbox />;
  else if (match("/browse/:key", path)) page = <IssuePage issueKey={match("/browse/:key", path)!.key} />;
  else if (path === "/issues") page = <SearchView />;
  else if (path === "/fhir-console") page = <FhirConsole />;
  else if (path === "/about") page = <About />;
  else if (path === "/settings/agent-tokens") page = <TokensPage />;
  else if (fillPage) page = <FormFillPage id={fillPage.id} />;
  else if (match("/forms/:id", path)) page = <FormPage id={match("/forms/:id", path)!.id} />;
  else if (match("/responses/:id", path)) page = <ResponsePage id={match("/responses/:id", path)!.id} />;
  else if (match("/pages/:id/edit", path)) page = <PageEditor id={match("/pages/:id/edit", path)!.id} />;
  else if (match("/pages/:id", path)) page = <PageView id={match("/pages/:id", path)!.id} />;
  else if (proj && spaceMissing) page = <div className="empty-state"><h2>Space {proj.key} not found</h2><p className="muted">No <code>Group</code> has that space key.</p><Link to="/">See all spaces</Link></div>;
  else if (proj && spaceError) page = <div className="empty-state"><h2>Could not load {proj.key}</h2><p className="muted">{spaceError}</p><button className="btn" onClick={() => loadSpace(proj.key, true)}>Try again</button></div>;
  else if (overview) page = <SpaceOverview spaceKey={overview.key} />;
  else if (spaceForms) page = <SpaceForms spaceKey={spaceForms.key} />;
  else if (spacePages) page = <SpacePages spaceKey={spacePages.key} />;
  else if (trackApp && trackSpace) page = <TrackParticipants space={trackSpace} />;
  else if (proj && view && SPACE_VIEWS.some((v) => v.id === view)) {
    page = view === "backlog" ? <Backlog spaceKey={proj.key} /> : view === "reports" ? <Reports spaceKey={proj.key} /> : view === "list" ? <SearchView spaceKey={proj.key} /> : <Board spaceKey={proj.key} />;
  } else page = <div className="empty-state"><h2>Page not found</h2><Link to="/">Go home</Link></div>;

  return (
    <div className={`app ${inspector ? "with-inspector" : ""}`}>
      <TopBar onCreate={openCreate} onSearch={() => setPaletteOpen(true)} inspector={inspector} toggleInspector={() => setInspector((x) => !x)} onHelp={() => setHelp(true)} onMenu={() => setNavOpen(true)} />
      <div className="body">
        {!fillPage && <Sidebar spaceKey={sideKey} path={path} />}
        <main className="main">{page}{!fillPage && <SiteFooter />}</main>
      </div>
      {inspector && <Inspector onClose={() => setInspector(false)} />}
      {navOpen && <NavDrawer spaceKey={sideKey} path={path} onClose={() => setNavOpen(false)} inspector={inspector} toggleInspector={() => setInspector((x) => !x)} />}
      {selected && <IssueModal issueKey={selected} />}
      {createOpen && <CreateIssue defaultSpace={spaceKey} onClose={() => setCreateOpen(false)} />}
      {paletteOpen && <Palette onClose={() => setPaletteOpen(false)} onCreate={() => { setPaletteOpen(false); openCreate(); }} />}
      {help && <Shortcuts onClose={() => setHelp(false)} />}
      {accountPrompt && <AccountChooser />}
      <Toasts />
    </div>
  );
}

function liveTitle(on: boolean, s: LiveStatus) {
  if (!on) return "Live updates paused (click to resume)";
  if (s === "live") return "Live updates on: streaming changes from the server (click to pause)";
  if (s === "polling") return "Live updates on: the stream is down, polling every 7 s until it reconnects (click to pause)";
  return "Live updates on (click to pause)";
}

function TopBar({ onCreate, onSearch, inspector, toggleInspector, onHelp, onMenu }: { onCreate: () => void; onSearch: () => void; inspector: boolean; toggleInspector: () => void; onHelp: () => void; onMenu: () => void }) {
  const me = useStore((s) => s.me);
  const auth = useStore((s) => s.auth);
  const live = useStore((s) => s.live);
  const stream = useLiveStatus();
  return (
    <header className="topbar">
      <button className="icon-btn menu-btn" onClick={onMenu} aria-label="Open navigation" aria-haspopup="dialog"><Icon name="menu" size={20} /></button>
      <Link to="/" className="brand" title="Home">
        <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
          <defs><linearGradient id="lg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#2684FF" /><stop offset="1" stopColor="#0052CC" /></linearGradient></defs>
          <path d="M16 2 4 8.5v15L16 30l12-6.5v-15z" fill="url(#lg)" />
          <path d="M16 9.5v13M10 13l6 3.5 6-3.5" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>Jira<b>FHIR</b></span>
      </Link>
      <nav className="topnav">
        <Link to="/inbox">Inbox</Link>
        <Link to="/issues">Search</Link>
        <Link to="/fhir-console">FHIR console</Link>
        <Link to="/about">How it works</Link>
      </nav>
      <button className="btn btn-primary create-btn" onClick={onCreate} title="Create issue (c)"><Icon name="plus" /> <span>Create</span></button>
      <div className="grow" />
      <button className="search-trigger" onClick={onSearch}><Icon name="search" /> <span>Search issues</span><kbd>⌘K</kbd></button>
      <button className={`icon-btn hide-sm live-btn ${live ? "live-on" : ""}`} data-stream={live ? stream : "off"} onClick={() => setLive(!live)} title={liveTitle(live, stream)} aria-label={liveTitle(live, stream)}><Icon name="live" /></button>
      <button className={`icon-btn hide-sm ${inspector ? "active" : ""}`} onClick={toggleInspector} title="FHIR traffic inspector (i)"><Icon name="fhir" /></button>
      <button className="icon-btn hide-sm" onClick={onHelp} title="Keyboard shortcuts (?)"><Icon name="keyboard" /></button>
      {auth.user ? (
        <div className="me">
          <Avatar id={me} size={28} />
          <a className="link-btn" href="/auth/logout">Sign out</a>
        </div>
      ) : me ? (
        <AccountMenu />
      ) : (
        <button className="btn btn-primary-subtle" onClick={() => requireAccount()}><Icon name="user" /> <span>Choose account</span></button>
      )}
    </header>
  );
}
export const GithubMark = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" /></svg>
);

/** Where an old or partial URL should go: /p/<KEY>/<view> (before spaces) and /s/<KEY>/issues. */
function canonicalUrl(path: string): string | undefined {
  const old = match("/p/:key/:view", path) ?? match("/p/:key", path);
  if (old) return spaceUrl(old.key, ({ backlog: "backlog", issues: "list", reports: "reports" } as Record<string, SpaceView>)[old.view] ?? "board");
  const issues = match("/s/:key/issues", path);
  if (issues) return spaceUrl(issues.key);
  // Form pages have short global URLs; /s/<KEY>/forms/<id> is an alias.
  const form = match("/s/:key/forms/:id", path);
  if (form) return `/forms/${encodeURIComponent(form.id)}`;
  // Pages too: /s/<KEY>/pages/<id> is an alias of /pages/<id>.
  const pg = match("/s/:key/pages/:id", path);
  if (pg) return `/pages/${encodeURIComponent(pg.id)}`;
}

/**
 * The apps a space has, as sidebar sections, under its Overview (/s/<KEY>). A section with
 * `comingSoon` shows as a disabled placeholder (Calendar, next round).
 */
interface SpaceSection { id: string; label: string; items: { view?: SpaceView; to: (key: string) => string; icon: string; label: string }[]; comingSoon?: boolean }
const SPACE_SECTIONS: SpaceSection[] = [
  { id: "issues", label: "Issues", items: SPACE_VIEWS.filter((v) => v.id !== "reports").map((v) => ({ view: v.id, to: (k: string) => spaceUrl(k, v.id), icon: v.icon, label: v.name })) },
  { id: "forms", label: "Forms", items: [{ to: spaceFormsUrl, icon: "form", label: "Forms" }] },
];

/** The space's apps when inside a space, otherwise the global pages, then every space. */
function NavLinks({ spaceKey, path, both = false }: { spaceKey?: string; path: string; both?: boolean }) {
  const spaces = useStore((s) => s.spaces);
  const p = spaces.find((x) => x.key === spaceKey);
  const kind = kindOfSpace(p);
  // Connectathon: an event and its tracks share one sidebar, the event's track list.
  const event = kind === "event" ? p : kind === "track" ? eventSpaceOf(spaces, p) : undefined;
  const tracks = tracksOfEvent(spaces, event);
  const item = (to: string, icon: string, label: string) => {
    const on = path === to;
    return <Link key={to} to={to} className={`side-item ${on ? "active" : ""}`} aria-current={on ? "page" : undefined}><Icon name={icon} /> {label}</Link>;
  };
  const global = (
    <>
      <div className="side-section">Workspace</div>
      {item("/", "home", "Home")}
      {item("/inbox", "inbox", "Inbox")}
      {item("/issues", "search", "Search")}
      {item("/fhir-console", "fhir", "FHIR console")}
      {item("/about", "list", "How it works")}
    </>
  );
  // Inside a Connectathon track: the event and its tracks (the current one highlighted). On the
  // event page itself the main column already lists the tracks, so the sidebar shows just the event.
  if (event) {
    const onEvent = p === event;
    return (
      <>
        <Link to={spaceHome(event.key)} className={`side-project side-event ${onEvent ? "active" : ""}`} aria-current={onEvent && path === spaceHome(event.key) ? "page" : undefined}>
          <span className="proj-avatar" style={{ background: event.color }}>{event.key.slice(0, 2)}</span>
          <div><div className="side-project-name">{event.name}</div><div className="muted small">{tracks.length} track{tracks.length === 1 ? "" : "s"}</div></div>
        </Link>
        {onEvent && item(spacePagesUrl(event.key), "list", "Pages")}
        {!onEvent && <nav className="side-tracks" aria-label="Tracks">
          {tracks.map((x) => {
            const on = x.key === spaceKey;
            return <Link key={x.id} to={spaceHome(x.key)} className={`side-item ${on ? "active" : ""}`} aria-current={on ? "page" : undefined}>{x.name}</Link>;
          })}
        </nav>}
        {both && global}
      </>
    );
  }
  return (
    <>
      {p ? (
        <>
          <div className="side-project">
            <span className="proj-avatar" style={{ background: p.color }}>{p.key.slice(0, 2)}</span>
            <div><div className="side-project-name">{p.name}</div><div className="muted small">Space · {p.key} · {p.members.length} member{p.members.length === 1 ? "" : "s"}</div></div>
          </div>
          {item(spaceHome(p.key), "home", "Overview")}
          {SPACE_SECTIONS.map((sec) => (
            <React.Fragment key={sec.id}>
              <div className="side-section">{sec.label}</div>
              {sec.items.map((it) => item(it.to(p.key), it.icon, it.label))}
              {sec.comingSoon && <span className="side-item disabled" aria-disabled="true"><Icon name="form" /> {sec.label} <span className="soon">coming soon</span></span>}
            </React.Fragment>
          ))}
          <div className="side-section">Pages</div>
          <PagesNav space={p} path={path} item={item} />
          <div className="side-section">Space</div>
          {item(spaceUrl(p.key, "reports"), "chart", "Reports")}
          {p.source && <a className="side-item" href={p.source} target="_blank" rel="noreferrer"><Icon name="external" /> Source tracker</a>}
          {both && global}
        </>
      ) : global}
      <div className="side-section">Spaces</div>
      {spaces.filter((x) => kindOfSpace(x) !== "track").map((x) => (
        <Link key={x.id} to={spaceHome(x.key)} className={`side-item ${x.key === spaceKey ? "current" : ""}`}>
          <span className="proj-avatar sm" style={{ background: x.color }}>{x.key.slice(0, 2)}</span> {x.name}
        </Link>
      ))}
    </>
  );
}

function Sidebar({ spaceKey, path }: { spaceKey?: string; path: string }) {
  const [collapsed, setCollapsed] = useState(false);
  if (collapsed) return <aside className="sidebar collapsed"><button className="icon-btn" onClick={() => setCollapsed(false)} title="Expand sidebar"><Icon name="right" /></button></aside>;
  return (
    <aside className="sidebar">
      <NavLinks spaceKey={spaceKey} path={path} />
      <div className="grow" />
      <button className="side-item collapse-btn" onClick={() => setCollapsed(true)}><Icon name="menu" /> Collapse</button>
    </aside>
  );
}

/** Phones: the sidebar and the top links in a slide-in drawer (a dialog, so focus stays inside). */
function NavDrawer({ spaceKey, path, onClose, inspector, toggleInspector }: { spaceKey?: string; path: string; onClose: () => void; inspector: boolean; toggleInspector: () => void }) {
  const live = useStore((s) => s.live);
  const stream = useLiveStatus();
  return (
    <Modal onClose={onClose} label="Navigation" drawer>
      <div className="drawer-head">
        <span className="brand-text">Jira<b>FHIR</b></span>
        <div className="grow" />
        <button className="icon-btn" onClick={onClose} aria-label="Close navigation"><Icon name="close" /></button>
      </div>
      <nav className="drawer-nav" aria-label="Main">
        <NavLinks spaceKey={spaceKey} path={path} both />
        <div className="side-section">Tools</div>
        <button className="side-item" aria-pressed={live} onClick={() => setLive(!live)}><Icon name="live" /> Live updates: {live ? (stream === "live" ? "on (streaming)" : stream === "polling" ? "on (reconnecting, polling meanwhile)" : "on") : "paused"}</button>
        <button className="side-item" aria-pressed={inspector} onClick={() => { toggleInspector(); onClose(); }}><Icon name="fhir" /> {inspector ? "Hide" : "Show"} FHIR traffic inspector</button>
      </nav>
    </Modal>
  );
}

/** Under every page: where agents (and curious people) start. */
function SiteFooter() {
  return (
    <footer className="site-footer small muted">
      <span>For agents:</span> <a href="/llms.txt">/llms.txt</a> · <a href="/llms-full.txt">/llms-full.txt</a> · <a href="/fhir/metadata">FHIR CapabilityStatement</a>
      <span aria-hidden> | </span> <Link to="/about">How it works</Link> · <Link to="/settings/agent-tokens">Agent tokens</Link>
    </footer>
  );
}

// ---------- accounts (Practitioner resources, no passwords) ----------
function AccountMenu() {
  const me = useStore((s) => s.me);
  const user = useStore((s) => s.users.get(s.me));
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} className="me-picker" onClick={() => setOpen(!open)} title={`Acting as ${user?.name ?? me}`} aria-haspopup="menu"><Avatar id={me} size={28} title={false} /></button>
      {open && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)} width={260} align="right">
          <div className="acct-head"><Avatar id={me} size={36} /><div className="min0"><b className="ellipsis">{user?.name ?? me}</b><div className="muted small mono">Practitioner/{me}</div></div></div>
          <button className="menu-item" onClick={() => { setOpen(false); navigate(`/issues?jql=${encodeURIComponent("assignee = currentUser() AND status != Done ORDER BY priority")}`); }}>My open issues</button>
          <button className="menu-item" onClick={() => { setOpen(false); navigate("/settings/agent-tokens"); }}>Agent tokens</button>
          <button className="menu-item" onClick={() => { setOpen(false); setMe(""); requireAccount(); }}>Switch account…</button>
          <button className="menu-item" onClick={() => { setOpen(false); setMe(""); toast("Signed out of this browser"); }}>Stop acting as {user?.name ?? me}</button>
        </Popover>
      )}
    </>
  );
}

function AccountChooser() {
  const users = useStore((s) => s.users);
  const auth = useStore((s) => s.auth);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"pick" | "create">("pick");
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [busy, setBusy] = useState(false);
  const [hi, setHi] = useState(0);
  const list = [...users.values()]
    .filter((u) => !q || u.name.toLowerCase().includes(q.toLowerCase()) || u.login?.toLowerCase().includes(q.toLowerCase().replace(/^@/, "")))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60);
  const pick = (id: string) => { setMe(id); closeAccountPrompt(true); toast(`Acting as ${users.get(id)?.name ?? id}`, "success"); };
  const cleanLogin = login.trim().replace(/^@/, "");
  const existing = cleanLogin && [...users.values()].find((u) => u.login?.toLowerCase() === cleanLogin.toLowerCase());
  const create = async () => {
    if (!name.trim()) return;
    if (existing) return pick(existing.id);
    setBusy(true);
    try { const u = await createAccount(name.trim(), cleanLogin || undefined); pick(u.id); }
    catch (e: any) { toast(`Could not create account: ${e.message}`, "error"); }
    finally { setBusy(false); }
  };
  return (
    <Modal onClose={() => closeAccountPrompt(false)} label="Choose an account" width={520}>
      <div className="modal-head"><h2>{mode === "pick" ? "Who are you?" : "Create an account"}</h2><button className="icon-btn" onClick={() => closeAccountPrompt(false)} aria-label="Close"><Icon name="close" /></button></div>
      <div className="modal-body">
        <p className="muted small acct-note">Accounts are FHIR <code>Practitioner</code> resources. There are no passwords: pick anyone, and your edits are recorded as theirs. This browser remembers your choice.</p>
        {mode === "pick" ? (
          <>
            <input autoFocus className="input" placeholder="Search people by name or GitHub login" value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
                if (e.key === "Enter" && list[hi]) pick(list[hi].id);
              }} />
            <div className="acct-list" role="listbox">
              {list.map((u, ix) => (
                <div key={u.id} role="option" aria-selected={ix === hi} className={`acct-row ${ix === hi ? "hi" : ""}`} onMouseEnter={() => setHi(ix)} onClick={() => pick(u.id)}>
                  <Avatar id={u.id} size={32} title={false} />
                  <div className="min0 grow"><div className="ellipsis">{u.name}</div><div className="muted small">{u.login ? `@${u.login}` : `Practitioner/${u.id}`}</div></div>
                </div>
              ))}
              {!list.length && <div className="muted pad">Nobody matches “{q}”.</div>}
            </div>
          </>
        ) : (
          <div className="form-grid">
            <label htmlFor="a-name">Display name <span className="req">*</span></label>
            <input id="a-name" autoFocus className="input" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
            <label htmlFor="a-login">GitHub login</label>
            <div className="row gap-sm">
              <input id="a-login" className="input" placeholder="optional, for your avatar" value={login} onChange={(e) => setLogin(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
              {/^[A-Za-z0-9-]{1,39}$/.test(cleanLogin) && <img className="acct-preview" src={`https://avatars.githubusercontent.com/${cleanLogin}?s=64`} alt="" />}
            </div>
            {existing && <><span /><span className="small">@{cleanLogin} already has an account ({existing.name}); Create will use it.</span></>}
          </div>
        )}
      </div>
      <div className="modal-foot">
        {mode === "pick"
          ? <button className="btn" onClick={() => { setMode("create"); setName(q.startsWith("@") ? "" : q); setLogin(q.startsWith("@") ? q.slice(1) : ""); }}><Icon name="plus" /> Create new account</button>
          : <button className="btn" onClick={() => setMode("pick")}>← Pick an existing one</button>}
        <div className="grow" />
        {auth.githubEnabled && <a className="btn btn-github" href={`/auth/github?return=${encodeURIComponent(location.pathname + location.search)}`}><GithubMark /> Sign in with GitHub</a>}
        {mode === "create" && <button className="btn btn-primary" disabled={!name.trim() || busy} onClick={create}>{busy ? "Creating…" : "Create & continue"}</button>}
      </div>
    </Modal>
  );
}

// ---------- create issue ----------
function CreateIssue({ defaultSpace, onClose }: { defaultSpace?: string; onClose: () => void }) {
  const spaces = useStore((s) => s.spaces);
  const me = useStore((s) => s.me);
  const [space, setSpace] = useState(defaultSpace ?? spaces[0]?.key);
  const data = useStore((s) => s.data[space]);
  const [type, setType] = useState<IssueType>("task");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [assignee, setAssignee] = useState<string | undefined>();
  const [priority, setPriority] = useState<Priority>("urgent");
  const [labels, setLabels] = useState<string[]>([]);
  const [sprint, setSprint] = useState<string | undefined>();
  const [parent, setParent] = useState<string | undefined>();
  const [points, setPoints] = useState("");
  const [another, setAnother] = useState(false);
  const [busy, setBusy] = useState(false);
  const userOptions = useUserOptions();
  useEffect(() => { loadSpace(space); }, [space]);
  const issues = data ? [...data.issues.values()] : [];
  const allLabels = [...new Set(issues.flatMap((i) => i.labels))].sort();
  // Sub-tasks hang off a standard issue; everything else (but epics) off an epic.
  const parents = issues.filter((i) => (type === "subtask" ? i.type !== "epic" && i.type !== "subtask" : i.type === "epic")).sort((a, b) => b.rank - a.rank);
  const sprints = (data?.sprints ?? []).filter((s) => s.state !== "closed");

  const submit = async () => {
    if (!summary.trim()) return;
    setBusy(true);
    try {
      const i = await createIssue(space, {
        type, summary: summary.trim(), description, assignee, priority, labels, sprint, parent,
        points: points ? Number(points) : undefined, column: sprint ? "todo" : "backlog",
      });
      if (i) {
        toast(`Created ${i.key}`, "success", { label: "View", run: () => navigate(`/browse/${i.key}`) });
        if (another) { setSummary(""); setDescription(""); } else onClose();
      }
    } finally { setBusy(false); }
  };
  const pr = spaces.find((p) => p.key === space);
  return (
    <Modal onClose={onClose} label="Create issue" width={680}>
      <form className="create-form" onSubmit={(e) => { e.preventDefault(); submit(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }}>
        <div className="modal-head"><h2>Create issue</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <div className="modal-body">
          <div className="form-grid">
            <label>Space</label>
            <Picker options={spaces.map((p) => ({ value: p.key, label: `${p.name} (${p.key})`, icon: <span className="proj-avatar sm" style={{ background: p.color }}>{p.key.slice(0, 2)}</span> }))} value={space} onPick={(v) => { setSpace(v); setSprint(undefined); setParent(undefined); }} className="field-btn">
              {pr && <span className="proj-avatar sm" style={{ background: pr.color }}>{pr.key.slice(0, 2)}</span>} {pr?.name}
            </Picker>
            <label>Issue type</label>
            <Picker options={PICKABLE_TYPES.map((t) => ({ value: t.id, label: t.name, icon: <TypeIcon type={t.id} /> }))} value={type} onPick={(t: IssueType) => { if ((t === "subtask") !== (type === "subtask")) setParent(undefined); setType(t); }} search={false} className="field-btn">
              <TypeIcon type={type} /> {PICKABLE_TYPES.find((t) => t.id === type)?.name}
            </Picker>
            <label htmlFor="c-summary">Summary <span className="req">*</span></label>
            <input id="c-summary" autoFocus className="input" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What needs to be done?" />
            <label htmlFor="c-desc">Description</label>
            <MarkdownEditor id="c-desc" value={description} onChange={setDescription} space={space} minRows={5} onSubmit={submit} />
            <label>Assignee</label>
            <div className="row gap">
              <Picker options={userOptions} value={assignee} onPick={setAssignee} className="field-btn" width={300}><Avatar id={assignee} size={20} /> {assignee ? getState().users.get(assignee)?.name : "Unassigned"}</Picker>
              {assignee !== me && <button type="button" className="link-btn" onClick={() => setAssignee(me)}>Assign to me</button>}
            </div>
            <label>Priority</label>
            <Picker options={PRIORITIES.map((p) => ({ value: p.id, label: p.name, icon: <PriorityIcon p={p.id} /> }))} value={priority} onPick={setPriority} search={false} className="field-btn">
              <PriorityIcon p={priority} /> {PRIORITIES.find((p) => p.id === priority)?.name}
            </Picker>
            <label>Labels</label>
            <div className="row wrap gap-sm">
              {labels.map((l) => <Label key={l} name={l} onRemove={() => setLabels(labels.filter((x) => x !== l))} />)}
              <Picker options={allLabels.map((l) => ({ value: l, label: l }))} value={labels} multi onPick={(l) => setLabels(labels.includes(l) ? labels.filter((x) => x !== l) : [...labels, l])} onCreate={(t) => setLabels([...labels, t.toLowerCase().replace(/\s+/g, "-")])} className="field-btn subtle">+ Label</Picker>
            </div>
            <label>Sprint</label>
            <Picker options={[{ value: undefined, label: "Backlog (no sprint)" }, ...sprints.map((s) => ({ value: s.id as string | undefined, label: s.name, hint: s.state === "active" ? "active" : undefined }))]} value={sprint} onPick={setSprint} className="field-btn">
              {sprints.find((s) => s.id === sprint)?.name ?? "Backlog (no sprint)"}
            </Picker>
            {type !== "epic" && <>
              <label>{type === "subtask" ? "Parent" : "Epic"}</label>
              <Picker options={[{ value: undefined, label: "None" }, ...parents.map((e) => ({ value: e.id as string | undefined, label: e.summary, hint: e.key, icon: <TypeIcon type={e.type} /> }))]} value={parent} onPick={setParent} className="field-btn">
                {parents.find((e) => e.id === parent)?.summary ?? "None"}
              </Picker>
            </>}
            <label htmlFor="c-points">Story points</label>
            <input id="c-points" className="input narrow" type="number" min="0" value={points} onChange={(e) => setPoints(e.target.value)} />
          </div>
        </div>
        <div className="modal-foot">
          <label className="check-label"><input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} /> Create another</label>
          <div className="grow" />
          <span className="muted small">POST Task · ⌘↵</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!summary.trim() || busy}>{busy ? "Creating…" : "Create"}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- command palette ----------
function Palette({ onClose, onCreate }: { onClose: () => void; onCreate: () => void }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [remote, setRemote] = useState<Issue[]>([]);
  const spaces = useStore((s) => s.spaces);
  const data = useStore((s) => s.data);
  const forms = useFormSearch(q);
  useEffect(() => {
    if (q.trim().length < 2) { setRemote([]); return; }
    const t = setTimeout(async () => {
      const key = q.trim().toUpperCase();
      const isKey = /^[A-Z]+-\w+$/.test(key);
      const rs = await searchAll(isKey ? `Task?identifier=${encodeURIComponent(key)}` : `Task?text:contains=${encodeURIComponent(q.trim())}&_count=12&_sort=-_lastUpdated`, true).catch(() => []);
      setRemote(rs.slice(0, 12).map(taskToIssue));
    }, 180);
    return () => clearTimeout(t);
  }, [q]);
  type Item = { id: string; label: React.ReactNode; hint?: string; run: () => void; group: string };
  const items: Item[] = useMemo(() => {
    const ql = q.toLowerCase();
    const local = Object.values(data).flatMap((d) => [...d.issues.values()])
      .filter((i) => ql && (i.key.toLowerCase().startsWith(ql) || i.summary.toLowerCase().includes(ql)))
      .slice(0, 8);
    const seen = new Set(local.map((i) => i.id));
    const issues = [...local, ...remote.filter((r) => !seen.has(r.id))].slice(0, 12);
    const out: Item[] = issues.map((i) => ({ id: i.id, group: "Issues", hint: i.key, label: <><TypeIcon type={i.type} /> <span className="ellipsis">{i.summary}</span></>, run: () => navigate(`/browse/${i.key}`) }));
    out.push(...forms.map((f) => ({ id: `form-${f.id}`, group: "Forms", hint: `v${f.version} · ${f.status}`, label: <><Icon name="form" /> <span className="ellipsis">{formTitle(f)}</span></>, run: () => navigate(`/forms/${f.id}`) })));
    // Connectathon events and tracks first: straight to their landing pages.
    const cat: Item[] = spaces.filter((p) => kindOfSpace(p)).map((p) => {
        const ev = kindOfSpace(p) === "track" ? eventSpaceOf(spaces, p) : undefined;
        return { id: `cat-${p.key} ${p.name} ${ev?.name ?? ""}`, group: kindOfSpace(p) === "event" ? "Events" : "Tracks", hint: p.key,
          label: <><span className="proj-avatar sm" style={{ background: p.color }}>{p.key.slice(0, 2)}</span> <span className="ellipsis">{p.name}{ev ? <span className="muted"> · {ev.name}</span> : null}</span></>, run: () => navigate(spaceHome(p.key)) };
      }).filter((x) => ql.length > 0 || x.group === "Events");
    out.unshift(...cat.filter((x) => !ql || x.id.toLowerCase().includes(ql)).slice(0, 8));
    const nav: Item[] = [
      { id: "create", group: "Actions", label: <><Icon name="plus" /> Create issue</>, hint: "c", run: onCreate },
      { id: "filters", group: "Actions", label: <><Icon name="filter" /> Search & filters</>, run: () => navigate(`/issues${q ? `?jql=${encodeURIComponent(`text ~ "${q.replace(/"/g, "")}" ORDER BY updated DESC`)}` : ""}`) },
      { id: "console", group: "Actions", label: <><Icon name="fhir" /> FHIR console</>, run: () => navigate("/fhir-console") },
      ...spaces.filter((p) => kindOfSpace(p) !== "track").flatMap((p) => [
        { id: `b-${p.key}`, group: "Spaces", label: <><span className="proj-avatar sm" style={{ background: p.color }}>{p.key.slice(0, 2)}</span> {p.name} · Board</>, run: () => navigate(spaceUrl(p.key, "board")) },
        { id: `l-${p.key}`, group: "Spaces", label: <><span className="proj-avatar sm" style={{ background: p.color }}>{p.key.slice(0, 2)}</span> {p.name} · Backlog</>, run: () => navigate(spaceUrl(p.key, "backlog")) },
        { id: `f-${p.key}`, group: "Spaces", label: <><span className="proj-avatar sm" style={{ background: p.color }}>{p.key.slice(0, 2)}</span> {p.name} · Forms</>, run: () => navigate(spaceFormsUrl(p.key)) },
      ]),
    ].filter((x) => !ql || String(x.id + " " + (x.label as any)?.props?.children?.toString()).toLowerCase().includes(ql) || x.group === "Actions");
    return [...out, ...nav];
  }, [q, remote, data, spaces, forms]);
  useEffect(() => setHi(0), [q]);
  const run = (i: Item) => { onClose(); i.run(); };
  let lastGroup = "";
  return (
    <Modal onClose={onClose} label="Search" width={640} className="palette">
      <div className="palette-input"><Icon name="search" />
        <input autoFocus placeholder="Search issues and forms, jump to a space…" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(items.length - 1, h + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
            if (e.key === "Enter" && items[hi]) run(items[hi]);
          }} />
      </div>
      <div className="palette-list">
        {items.map((it, ix) => {
          const head = it.group !== lastGroup ? <div className="palette-group" key={"g" + it.group}>{it.group}</div> : null;
          lastGroup = it.group;
          return (
            <React.Fragment key={it.id}>
              {head}
              <div className={`palette-item ${ix === hi ? "hi" : ""}`} onMouseEnter={() => setHi(ix)} onClick={() => run(it)}>
                {it.label}<span className="grow" />{it.hint && <span className="muted small mono">{it.hint}</span>}
              </div>
            </React.Fragment>
          );
        })}
      </div>
      <div className="palette-foot muted small">Server search: <code>Task?text:contains=…</code>; forms by title from <code>Questionnaire</code> · ↑↓ to move · ↵ to open</div>
    </Modal>
  );
}

function Shortcuts({ onClose }: { onClose: () => void }) {
  const groups: [string, [string, string][]][] = [
    ["Global", [["c", "Create issue"], ["/  or  ⌘K", "Search"], ["b", "Board (in a space)"], ["l", "Backlog (in a space)"], ["i", "Toggle FHIR inspector"], ["?", "This help"], ["Esc", "Close the topmost dialog or menu"], ["⌘↵", "Submit forms / save description"]]],
    ["Board, backlog and search results", [["j  /  k", "Next / previous issue (also ↓ ↑)"], ["n  /  p", "Next / previous column on the board (also → ←)"], ["↵", "Open the focused issue"], ["a", "Assign the focused issue to me"], [".", "Actions menu: move, rank, assign, sprint"], ["⇧ ↑ ↓", "Move the focused issue up or down"], ["⇧ ← →", "Board: move the focused card to the previous / next column"], ["x", "Select for bulk change (backlog, search)"], ["⇧-click  ⌘-click", "Select a range / toggle one"]]],
    ["Issue", [["f", "Switch between Issue and FHIR view"]]],
  ];
  return (
    <Modal onClose={onClose} label="Keyboard shortcuts" width={560}>
      <div className="modal-head"><h2>Keyboard shortcuts</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <div className="modal-body">{groups.map(([g, rows]) => (
        <React.Fragment key={g}>
          <h3 className="kbd-group">{g}</h3>
          <table className="kbd-table"><tbody>{rows.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody></table>
        </React.Fragment>
      ))}</div>
    </Modal>
  );
}

// ---------- FHIR inspector ----------
function Inspector({ onClose }: { onClose: () => void }) {
  const entries = useSyncExternalStore(fhirLog.subscribe, () => fhirLog.entries()[0]?.id + ":" + fhirLog.entries()[0]?.status);
  const [open, setOpen] = useState<number | null>(null);
  void entries;
  const list = fhirLog.entries();
  const cur = list.find((e) => e.id === open);
  return (
    <section className="inspector" aria-label="FHIR traffic">
      <div className="inspector-head">
        <Icon name="fhir" /> <b>FHIR traffic</b> <span className="muted small">every read and write this UI makes against the FHIR server</span>
        <div className="grow" />
        <Link to="/fhir-console" className="link-btn">Open console</Link>
        <button className="icon-btn" onClick={onClose} aria-label="Close inspector"><Icon name="close" /></button>
      </div>
      <div className="inspector-body">
        <div className="inspector-list">
          {list.map((e) => (
            <div key={e.id} className={`req ${open === e.id ? "sel" : ""}`} onClick={() => setOpen(e.id)}>
              <span className={`method m-${e.method}`}>{e.method}</span>
              <span className="mono ellipsis">{decodeURIComponent(e.url)}</span>
              <span className={`status ${e.status && e.status >= 400 ? "bad" : ""}`}>{e.status ?? "…"}</span>
              <span className="muted small">{e.ms != null ? `${e.ms} ms` : ""}</span>
            </div>
          ))}
          {!list.length && <div className="muted pad">No requests yet.</div>}
        </div>
        <div className="inspector-detail">
          {cur ? (
            <>
              <div className="mono small pad-b"><b>{cur.method}</b> /fhir/{decodeURIComponent(cur.url)} → {cur.status} {cur.summary && `· ${cur.summary}`}</div>
              {cur.body && <><div className="small muted">Request body</div><pre className="json">{JSON.stringify(cur.body, null, 2).slice(0, 20000)}</pre></>}
              <div className="small muted">Response</div>
              <pre className="json">{JSON.stringify(cur.response, null, 2)?.slice(0, 40000)}</pre>
            </>
          ) : <div className="muted pad">Select a request to see the FHIR payload.</div>}
        </div>
      </div>
    </section>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span>{t.text}</span>
          {t.action && <button className="link-btn" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          <button className="icon-btn" onClick={() => dismissToast(t.id)} aria-label="Dismiss"><Icon name="close" size={14} /></button>
        </div>
      ))}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
