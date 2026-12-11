import { useSyncExternalStore } from "react";
import { fhir, FhirError, searchAll, setActingAs, update } from "./fhir";
import { provenanceAgent, viaOf } from "./agent/model";
import {
  COLUMNS, CS_KIND, EXT, SYS_ISSUE_KEY, SYS_SPACE_KEY, groupToSpace, resolutionName, basicToSprint, commToComment, issueToTask, practitionerToUser,
  sprintToBasic, taskToIssue, type ColumnId, type Comment, type Issue, type Space, type Sprint, type User,
} from "./model";

/** What the Issues app has loaded for one space, by space key. */
interface SpaceData { issues: Map<string, Issue>; sprints: Sprint[]; loaded: boolean; since?: string; error?: string }
interface Toast { id: number; text: string; kind: "info" | "error" | "success"; action?: { label: string; run: () => void } }

interface State {
  users: Map<string, User>;
  spaces: Space[];
  spacesLoaded: boolean;
  data: Record<string, SpaceData>;
  me: string;
  toasts: Toast[];
  live: boolean;
  accountPrompt: boolean;
  /** The space a page outside /s/<KEY> belongs to (a form's page), so the sidebar can show it. */
  pageSpace?: string;
  auth: { githubEnabled: boolean; user: { login: string; practitioner: string; name: string; avatar?: string } | null; loaded: boolean; canWrite: boolean; exeUser?: string };
}

let state: State = {
  users: new Map(),
  spaces: [],
  spacesLoaded: false,
  data: {},
  me: localStorage.getItem("jirafhir.me") || "",
  toasts: [],
  live: true,
  auth: { githubEnabled: false, user: null, loaded: false, canWrite: false },
  accountPrompt: false,
};
setActingAs(state.me);
const subs = new Set<() => void>();
function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  subs.forEach((f) => f());
}
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => sel(state));
}
export const getState = () => state;

// ---------- toasts ----------
let toastSeq = 0;
export function toast(text: string, kind: Toast["kind"] = "info", action?: Toast["action"]) {
  const id = ++toastSeq;
  set((s) => ({ toasts: [...s.toasts, { id, text, kind, action }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), action ? 7000 : 4000);
}
export const dismissToast = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/**
 * Run a write from the UI. On failure, toast what went wrong (the server's OperationOutcome
 * diagnostics when there is one) and resolve to undefined, so callers keep the user's input.
 */
export async function attempt<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e: any) {
    toast(`${what}: ${e?.message ?? e}`, "error");
  }
}

// ---------- bootstrap ----------
export async function loadAuth() {
  const a = await fetch("/auth/me").then((r) => r.json()).catch(() => ({ githubEnabled: false, user: null, canWrite: false }));
  set({ auth: { githubEnabled: a.githubEnabled, user: a.user, loaded: true, canWrite: a.canWrite, exeUser: a.exeUser } });
  if (a.user) set({ me: a.user.practitioner });
}

/** Anyone can write once they have picked (or created) an account; a GitHub session also counts. */
export const canWrite = (s: State) => Boolean(s.auth.user || s.me);

/** Open the account chooser; resolves once an account is picked (false if dismissed). */
let accountWaiters: ((ok: boolean) => void)[] = [];
export function requireAccount(): Promise<boolean> {
  if (canWrite(state)) return Promise.resolve(true);
  set({ accountPrompt: true });
  return new Promise((res) => accountWaiters.push(res));
}
export function closeAccountPrompt(ok: boolean) {
  set({ accountPrompt: false });
  accountWaiters.forEach((f) => f(ok));
  accountWaiters = [];
}

export async function createAccount(name: string, githubLogin?: string): Promise<User> {
  const p = await fhir("POST", "Practitioner", {
    resourceType: "Practitioner", name: [{ text: name }],
    ...(githubLogin ? { extension: [{ url: EXT.githubLogin, valueString: githubLogin }] } : {}),
  });
  const u = practitionerToUser(p);
  set((s) => ({ users: new Map(s.users).set(u.id, u) }));
  return u;
}

export async function loadBase() {
  const [practs, groups] = await Promise.all([
    searchAll("Practitioner?_count=1000&_elements=name,photo,extension"),
    searchAll(spacesQuery),
  ]);
  set({
    users: new Map(practs.map((p) => [p.id, practitionerToUser(p)])),
    spaces: groups.map(groupToSpace).sort((a, b) => a.name.localeCompare(b.name)),
    spacesLoaded: true,
  });
}

export function setMe(id: string) {
  if (id) localStorage.setItem("jirafhir.me", id);
  else localStorage.removeItem("jirafhir.me");
  setActingAs(id);
  set({ me: id });
}

/** Every space: a Group with a space key (`identifier=system|` matches any value in that system). */
const spacesQuery = `Group?identifier=${encodeURIComponent(SYS_SPACE_KEY + "|")}&_count=100`;

const pd = (key: string): SpaceData => state.data[key] ?? { issues: new Map(), sprints: [], loaded: false };
function setPD(key: string, patch: Partial<SpaceData>) {
  set((s) => ({ data: { ...s.data, [key]: { ...pd(key), ...patch } } }));
}
const maxUpdated = (rs: any[], prev?: string) =>
  rs.reduce((m, r) => (r.meta?.lastUpdated && (!m || r.meta.lastUpdated > m) ? r.meta.lastUpdated : m), prev);

const inflight = new Map<string, Promise<void>>();
/** Load a space's issues and sprints (the Issues app's data for that space). */
export function loadSpace(key: string, force = false): Promise<void> {
  if (!force && (pd(key).loaded || inflight.has(key))) return inflight.get(key) ?? Promise.resolve();
  const space = state.spaces.find((p) => p.key === key);
  if (!space) return Promise.resolve();
  const p = (async () => {
    setPD(key, { error: undefined });
    const [tasks, sprints] = await Promise.all([
      searchAll(`Task?group-identifier=${encodeURIComponent(key)}&_count=1000`),
      searchAll(sprintsQuery(space.id)),
    ]);
    setPD(key, {
      issues: new Map(tasks.map((t) => [t.id, taskToIssue(t)])),
      sprints: sprints.map(basicToSprint).sort(sprintOrder),
      loaded: true,
      since: maxUpdated(tasks),
    });
  })().catch((e) => setPD(key, { error: e.message })).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
const sprintsQuery = (groupId: string) => `Basic?code=${encodeURIComponent(CS_KIND + "|sprint")}&subject=Group/${groupId}&_count=200`;
const sprintOrder = (a: Sprint, b: Sprint) => {
  const o = { closed: 0, active: 1, future: 2 };
  return o[a.state] - o[b.state] || (a.start ?? "9").localeCompare(b.start ?? "9") || a.name.localeCompare(b.name, undefined, { numeric: true });
};

/**
 * Pull what others changed since our last look (live board). Type-level `Task/_history?_since=`
 * returns new versions and deletions alike (a DELETE leaves a version with no resource);
 * sprints are few, so they are simply re-read.
 */
export async function pollSpace(key: string) {
  const d = pd(key);
  const space = state.spaces.find((p) => p.key === key);
  if (!d.loaded || !d.since || !state.live || !space) return;
  const [entries, sprintRes] = await Promise.all([historySince(d.since), searchAll(sprintsQuery(space.id), true)]);
  const issues = new Map(pd(key).issues);
  const seen = new Set<string>();
  const notes: string[] = [];
  const live: any[] = [];
  for (const e of entries) { // newest first: the first entry per id is its current state
    const id = e.fullUrl?.match(/Task\/([^/]+)/)?.[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const prev = issues.get(id);
    if (e.request?.method === "DELETE") {
      if (prev) { issues.delete(id); notes.push(`${prev.key} was deleted`); }
      continue;
    }
    const t = e.resource;
    if (!t || t.groupIdentifier?.value !== key) continue;
    live.push(t);
    if (prev && prev.versionId === t.meta?.versionId) continue;
    const next = taskToIssue(t);
    issues.set(id, next);
    // Your own edits need no toast, but your agent's do.
    if (next.modifiedBy !== state.me || viaOf(t)) notes.push(describeChange(prev, next));
  }
  const sprints = sprintRes.map(basicToSprint).sort(sprintOrder);
  const sprintNote = sprintChange(pd(key).sprints, sprints);
  setPD(key, { issues, since: maxUpdated(live, d.since), ...(sprintNote !== null ? { sprints } : {}) });
  if (sprintNote) notes.push(sprintNote);
  if (notes.length) toast(notes.length > 3 ? `${notes.length} changes: ${notes.slice(0, 2).join("; ")}; …` : notes.join("; "), "info");
}

async function historySince(since: string) {
  const out: any[] = [];
  let b = await fhir("GET", `Task/_history?_since=${encodeURIComponent(since)}&_count=200`, undefined, {}, true);
  for (;;) {
    out.push(...(b.entry || []));
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    if (!next) return out;
    b = await fhir("GET", next.replace(/^.*?\/fhir\/?/, ""), undefined, {}, true);
  }
}

/** "lloydbot moved SIG-12 to In Review", for the live-update toast. */
function describeChange(prev: Issue | undefined, next: Issue) {
  const via = viaOf(next.raw);
  const who = (next.modifiedBy ? state.users.get(next.modifiedBy)?.name ?? "Someone" : "Someone") + (via ? ` via agent (${via.label})` : "");
  if (!prev) return `${who} created ${next.key}`;
  if (prev.column !== next.column || prev.resolution !== next.resolution) {
    const to = next.resolution && next.resolution !== "done" ? resolutionName(next.resolution) : COLUMNS.find((c) => c.id === next.column)?.name;
    return `${who} moved ${next.key} to ${to}`;
  }
  if (prev.assignee !== next.assignee) return `${who} assigned ${next.key} to ${next.assignee ? state.users.get(next.assignee)?.name ?? next.assignee : "nobody"}`;
  return `${who} updated ${next.key}`;
}

/** null when nothing changed; "" when something changed that needs no toast. */
function sprintChange(before: Sprint[], after: Sprint[]): string | null {
  const sig = (xs: Sprint[]) => xs.map((s) => `${s.id}@${s.versionId}`).join(",");
  if (sig(before) === sig(after)) return null;
  for (const s of after) {
    const old = before.find((x) => x.id === s.id);
    if (!old) return `Sprint “${s.name}” was created`;
    if (old.state !== s.state) return `Sprint “${s.name}” ${s.state === "active" ? "was started" : s.state === "closed" ? "was completed" : "was reopened"}`;
  }
  return "";
}

// ---------- issues ----------
export function findIssueByKey(issueKey: string): Issue | undefined {
  for (const d of Object.values(state.data)) for (const i of d.issues.values()) if (i.key === issueKey) return i;
}

export async function fetchIssueByKey(issueKey: string): Promise<Issue | undefined> {
  const [t] = await searchAll(`Task?identifier=${encodeURIComponent(SYS_ISSUE_KEY + "|" + issueKey)}`);
  if (!t) return;
  const i = taskToIssue(t);
  putLocal(i);
  return i;
}

function putLocal(i: Issue) {
  const d = pd(i.space);
  const issues = new Map(d.issues);
  issues.set(i.id, i);
  setPD(i.space, { issues, since: d.since && i.raw?.meta?.lastUpdated > d.since ? i.raw.meta.lastUpdated : d.since });
}

/** PUT with If-Match on the version the edit started from (issueToTask leaves meta out). */
const putIssue = (i: Issue) => update({ ...issueToTask(i), meta: { versionId: i.versionId } });

export async function saveIssue(i: Issue, patch: Partial<Issue>, opts: { silent?: boolean } = {}): Promise<Issue | undefined> {
  const now = new Date().toISOString();
  let next: Issue = { ...i, ...patch, updated: now, modifiedBy: state.me };
  if (patch.column === "done" && i.column !== "done") { next.resolved = now; next.resolution = patch.resolution ?? "done"; }
  if (patch.column && patch.column !== "done") { next.resolved = undefined; next.resolution = undefined; }
  putLocal(next); // optimistic
  try {
    let saved: any;
    try {
      saved = await putIssue(next);
    } catch (e) {
      // HAPI answers a stale If-Match with 409 rather than 412.
      if (!(e instanceof FhirError) || (e.status !== 412 && e.status !== 409)) throw e;
      // Someone else saved first: re-read, re-apply only our fields, try once more.
      const fresh = taskToIssue(await fhir("GET", `Task/${i.id}`));
      next = { ...fresh, ...patch, updated: now, modifiedBy: state.me };
      saved = await putIssue(next);
      toast(`${i.key} changed elsewhere; your edit was merged on top`, "info");
    }
    const out = taskToIssue(saved);
    putLocal(out);
    return out;
  } catch (e: any) {
    putLocal(i);
    toast(`Could not save ${i.key}: ${e.message}`, "error");
  }
}

export function createIssue(spaceKey: string, fields: Partial<Issue>): Promise<Issue | undefined> {
  return attempt("Could not create the issue", () => createIssueOrThrow(spaceKey, fields));
}

async function createIssueOrThrow(spaceKey: string, fields: Partial<Issue>): Promise<Issue | undefined> {
  // One transaction bumps the counter on the space's Group (If-Match guards races) and
  // creates the Task, so they succeed or fail together and a failed create burns no key.
  for (let tries = 0; tries < 5; tries++) {
    const b = await fhir("GET", `Group/${state.spaces.find((p) => p.key === spaceKey)!.id}`);
    const n = groupToSpace(b).counter + 1;
    b.extension = (b.extension || []).filter((e: any) => e.url !== EXT.issueCounter).concat({ url: EXT.issueCounter, valueInteger: n });
    const now = new Date().toISOString();
    const ranks = [...pd(spaceKey).issues.values()].map((x) => x.rank);
    const issue: Issue = {
      id: "", key: `${spaceKey}-${n}`, space: spaceKey, summary: "", description: "", type: "task", column: "todo",
      priority: "urgent", labels: [], links: [], rank: (ranks.length ? Math.max(...ranks) : 0) + 1, created: now, updated: now,
      reporter: state.me, modifiedBy: state.me, ...fields,
    };
    const t = issueToTask(issue);
    delete t.id;
    let res: any;
    try {
      res = await fhir("POST", "", {
        resourceType: "Bundle", type: "transaction",
        entry: [
          { resource: b, request: { method: "PUT", url: `Group/${b.id}`, ifMatch: `W/"${b.meta.versionId}"` } },
          { fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource: t, request: { method: "POST", url: "Task", ifNoneExist: `identifier=${encodeURIComponent(SYS_ISSUE_KEY + "|" + issue.key)}` } },
        ],
      }, { prefer: "return=representation" });
    } catch (e) {
      // HAPI answers a stale If-Match with 409 (412 in the spec): someone else took this number.
      if (e instanceof FhirError && (e.status === 409 || e.status === 412)) continue;
      throw e;
    }
    set((s) => ({ spaces: s.spaces.map((p) => (p.key === spaceKey ? { ...p, counter: n } : p)) }));
    const out = taskToIssue(res.entry[1].resource);
    putLocal(out);
    return out;
  }
  throw new Error("could not allocate an issue key, try again");
}

/**
 * Delete the Task, its comments and the links other issues have to it, in one transaction
 * (HAPI blocks deleting a Task that is still referenced).
 */
export async function deleteIssue(i: Issue): Promise<boolean> {
  const [comms, linking] = await Promise.all([
    searchAll(`Communication?part-of=Task/${i.id}&_elements=id&_count=500`),
    searchAll(`Task?link-target=Task/${i.id}&_count=200`),
  ]);
  const unlink = linking.map(taskToIssue).map((src) => ({
    resource: issueToTask({ ...src, links: src.links.filter((l) => l.target !== i.id), modifiedBy: state.me, updated: new Date().toISOString() }),
    request: { method: "PUT", url: `Task/${src.id}`, ifMatch: `W/"${src.versionId}"` },
  }));
  try {
    await fhir("POST", "", {
      resourceType: "Bundle", type: "transaction",
      entry: [...unlink, ...comms.map((c) => ({ request: { method: "DELETE", url: `Communication/${c.id}` } })), { request: { method: "DELETE", url: `Task/${i.id}` } }],
    });
    for (const u of unlink) putLocal(taskToIssue(await fhir("GET", u.request.url, undefined, {}, true)));
  } catch (e: any) {
    toast(/reference/i.test(e.message) ? `${i.key} is still the parent of other issues; move them first` : `Could not delete ${i.key}: ${e.message}`, "error");
    return false;
  }
  const issues = new Map(pd(i.space).issues);
  issues.delete(i.id);
  setPD(i.space, { issues });
  return true;
}

/** Rank so that the issue lands between `before` and `after` (either may be missing). */
export function rankBetween(before?: Issue, after?: Issue) {
  if (before && after) return (before.rank + after.rank) / 2;
  if (before) return before.rank + 1;
  if (after) return after.rank - 1;
  return 0;
}

export async function moveIssue(i: Issue, column: ColumnId, before?: Issue, after?: Issue) {
  const rank = rankBetween(before, after);
  if (i.column === column && i.rank === rank) return;
  return saveIssue(i, { column, rank });
}

/**
 * Apply `change` to many issues and save them as ONE FHIR transaction Bundle, each PUT guarded
 * with If-Match. A transaction is all-or-nothing: if any entry is stale (HAPI answers 409/412),
 * nothing is written; we then re-read those Tasks, re-apply the change once, and try again.
 * Resolves to the saved issues, or undefined if nothing was saved (the error is toasted).
 */
export async function bulkUpdate(issues: Issue[], change: (i: Issue) => Partial<Issue>): Promise<Issue[] | undefined> {
  const now = new Date().toISOString();
  const apply = (i: Issue) => {
    const patch = change(i);
    const next: Issue = { ...i, ...patch, updated: now, modifiedBy: state.me };
    if (patch.column === "done" && i.column !== "done") next.resolved = now;
    if (patch.column && patch.column !== "done") next.resolved = undefined;
    return next;
  };
  const send = (list: Issue[]) => fhir("POST", "", {
    resourceType: "Bundle", type: "transaction",
    entry: list.map((i) => ({ resource: issueToTask(i), request: { method: "PUT", url: `Task/${i.id}`, ...(i.versionId ? { ifMatch: `W/"${i.versionId}"` } : {}) } })),
  }, { prefer: "return=representation" });
  let next = issues.map(apply);
  next.forEach(putLocal); // optimistic
  try {
    let res: any;
    try {
      res = await send(next);
    } catch (e) {
      if (!(e instanceof FhirError) || (e.status !== 409 && e.status !== 412)) throw e;
      // Someone saved one of these first, so nothing was written. Re-read all of them and retry once.
      const fresh = await searchAll(`Task?_id=${issues.map((i) => i.id).join(",")}&_count=${issues.length}`);
      const byId = new Map(fresh.map((t) => [t.id, taskToIssue(t)]));
      const gone = issues.filter((i) => !byId.has(i.id));
      if (gone.length) throw new Error(`${gone.map((i) => i.key).join(", ")} no longer exist${gone.length === 1 ? "s" : ""}`);
      next = issues.map((i) => apply(byId.get(i.id)!));
      res = await send(next);
      toast("Some of these issues changed elsewhere; your edit was applied on top of the latest versions", "info");
    }
    const out = (res.entry || []).map((e: any, ix: number) =>
      e.resource?.resourceType === "Task" ? taskToIssue(e.resource) : { ...next[ix], versionId: e.response?.location?.split("/_history/")[1] ?? next[ix].versionId });
    out.forEach(putLocal);
    return out;
  } catch (e: any) {
    issues.forEach(putLocal);
    toast(`Nothing was saved (the transaction is all-or-nothing): ${e.message}`, "error");
  }
}

// ---------- sprints ----------
export async function saveSprint(s: Sprint) {
  const res = s.id ? await update({ ...sprintToBasic(s), meta: { versionId: s.versionId } }) : await fhir("POST", "Basic", sprintToBasic(s));
  const out = basicToSprint(res);
  const key = state.spaces.find((p) => p.id === out.space)!.key;
  const sprints = pd(key).sprints.filter((x) => x.id !== out.id).concat(out).sort(sprintOrder);
  setPD(key, { sprints });
  return out;
}

export async function completeSprint(key: string, s: Sprint, moveTo: string | undefined) {
  const open = [...pd(key).issues.values()].filter((i) => i.sprint === s.id && i.column !== "done");
  // One FHIR transaction moves every unfinished issue atomically.
  if (open.length) {
    const now = new Date().toISOString();
    const updated = open.map((i) => ({ ...i, sprint: moveTo, column: (moveTo ? i.column : "backlog") as ColumnId, updated: now, modifiedBy: state.me }));
    const res = await fhir("POST", "", {
      resourceType: "Bundle", type: "transaction",
      entry: updated.map((i) => ({ resource: issueToTask(i), request: { method: "PUT", url: `Task/${i.id}`, ifMatch: `W/"${i.versionId}"` } })),
    });
    const issues = new Map(pd(key).issues);
    for (const e of res.entry || []) {
      const loc = e.response?.location?.match(/Task\/([^/]+)/)?.[1];
      if (loc) issues.set(loc, { ...updated.find((u) => u.id === loc)!, versionId: e.response.location.split("/_history/")[1] });
    }
    setPD(key, { issues });
    await loadSpace(key, true);
  }
  await saveSprint({ ...s, state: "closed", end: localDay() });
}

// ---------- comments & history (any resource, addressed by reference: "Task/x") ----------
export async function loadComments(target: string, quiet = false): Promise<Comment[]> {
  const cs = await searchAll(`Communication?part-of=${target}&_sort=sent&_count=500`, quiet);
  return cs.map(commToComment);
}

/** @handles in a comment become Communication.recipient, so mentions are searchable (recipient=Practitioner/x). */
function mentioned(body: string) {
  const byHandle = new Map<string, string>();
  for (const u of state.users.values()) {
    if (u.login) byHandle.set(u.login.toLowerCase(), u.id);
    if (!/\s/.test(u.name)) byHandle.set(u.name.toLowerCase(), u.id);
  }
  const ids = new Set<string>();
  const prose = body.replace(/```[\s\S]*?```|`[^`]*`/g, "");
  for (const m of prose.matchAll(/(?:^|[^\w`])@([A-Za-z0-9][\w-]{0,38})/g)) {
    const id = byHandle.get(m[1].toLowerCase());
    if (id) ids.add(id);
  }
  return [...ids].map((id) => ({ reference: `Practitioner/${id}` }));
}

export async function addComment(target: string, body: string): Promise<Comment> {
  const recipient = mentioned(body);
  const c = await fhir("POST", "Communication", {
    resourceType: "Communication", status: "completed",
    partOf: [{ reference: target }],
    ...(recipient.length ? { recipient } : {}),
    sender: { reference: `Practitioner/${state.me}` },
    sent: new Date().toISOString(),
    payload: [{ contentString: body }],
  });
  return commToComment(c);
}

export async function editComment(c: Comment, body: string): Promise<Comment> {
  const recipient = mentioned(body);
  const { recipient: _old, ...rest } = c.raw;
  const res = await update({ ...rest, ...(recipient.length ? { recipient } : {}), payload: [{ contentString: body }] });
  return commToComment(res);
}

export async function deleteComment(c: Comment) {
  await fhir("DELETE", `Communication/${c.id}`);
}

/** Every stored version of a resource, oldest first. */
export async function loadVersions(target: string): Promise<any[]> {
  // HAPI caches the version count of a plain instance `_history` for about a minute, so a
  // re-read right after an edit can come back short. With `_since` the count is not cached.
  const b = await fhir("GET", `${target}/_history?_since=1970-01-01T00:00:00Z&_count=200`);
  return (b.entry || []).filter((e: any) => e.resource).map((e: any) => e.resource).reverse();
}

/** Version id -> the Provenance the proxy wrote for it (older versions have none), with the agent (Device) when a token made it. */
export async function loadProvenance(target: string): Promise<Map<string, { id: string; via?: { device: string; label: string } }>> {
  const ps = await searchAll(`Provenance?target=${target}&_count=500`, true);
  return new Map(ps.map((p) => [p.target?.[0]?.reference?.split("/_history/")[1], { id: p.id, via: provenanceAgent(p) }]));
}

export const setLive = (live: boolean) => set({ live });
export const setPageSpace = (pageSpace: string | undefined) => { if (state.pageSpace !== pageSpace) set({ pageSpace }); };

/** Today's calendar date in the browser's time zone, as YYYY-MM-DD. */
export function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
