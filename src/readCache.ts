// The proxy's read cache (docs/fhir-design.md, "Read cache"): GET /fhir responses, kept until a
// write could have changed them.
//
//  - What is cached: 200 answers to GET reads and searches, keyed by path + query, Accept and
//    Prefer. Reads are open and the proxy forwards no identity to HAPI on a read, so one answer
//    serves every principal (identity is still checked first: a bad or revoked token is refused
//    before the cache is asked). Subscriptions and everything src/live answers are not cached.
//  - Invalidation is by resource type, exact and synchronous: every write the proxy commits
//    (server.ts `send`, account creation, token minting) calls `wrote(types)` before its response
//    goes back, so the writer's next read, and everyone else's, sees the write (read-your-writes).
//    An answer depends on the type it reads (`Task?…`, `Task/x`, `Task/_history`); answers that
//    may draw on other types (_include, _revinclude, _has, chained parameters, operations, system
//    level searches and _history, paging links) depend on every type.
//  - Writes that bypass the proxy (admin scripts) are seen by the backstop poll (every 4 s) and
//    invalidate the same way; TTL_MS is a safety net for anything else.
//  - Identical requests in flight are coalesced: the second waits for the first's answer, unless a
//    write happened since the first was sent (then it goes to HAPI itself).
//  - Bounded: at most maxBytes of bodies (LRU), and no single answer above maxEntryBytes.
//  - `Cache-Control: no-store` on a request bypasses the cache. (The SPA sends no-cache on every
//    read to get past HAPI's own time-based search cache; this cache is write-invalidated, so it
//    honours no-cache by being current, not by skipping.)

export interface Cached { status: number; headers: [string, string][]; body: string; /** The body gzipped, for clients that accept it. */ gz?: Uint8Array<ArrayBuffer> }
interface Entry { value: Cached; bytes: number; at: number; deps: string[]; gens: number[] }

const ALL = "*";
/** Types whose writes change the CapabilityStatement (metadata). */
const META_TYPES = ["SearchParameter", "StructureDefinition", "OperationDefinition", "CapabilityStatement", "ImplementationGuide"];

/** The types an answer for this GET (path relative to the FHIR base, with query) depends on; undefined: not cacheable. */
export function depsOf(path: string): string[] | undefined {
  const [pathname, query = ""] = path.split("?");
  const first = pathname.split("/")[0];
  if (first === "Subscription" || first === "SubscriptionTopic" || pathname.startsWith("$")) return;
  if (first === "metadata") return META_TYPES;
  if (!/^[A-Z][A-Za-z]+$/.test(first)) return [ALL]; // the base: system search, _history, paging links
  if (pathname.split("/").some((s) => s.startsWith("$"))) return [ALL]; // operations
  const q = new URLSearchParams(query);
  for (const k of q.keys()) if (/^_(include|revinclude|has)|\./.test(k) || k.startsWith("_has:")) return [ALL];
  return [first];
}

export function readCache(opts: { maxBytes?: number; maxEntryBytes?: number; ttlMs?: number } = {}) {
  const maxBytes = opts.maxBytes ?? 64 * 2 ** 20, maxEntryBytes = opts.maxEntryBytes ?? 2 * 2 ** 20, ttl = opts.ttlMs ?? 60_000;
  const gens = new Map<string, number>();
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, { p: Promise<Cached>; gens: number[]; deps: string[] }>();
  let bytes = 0;
  const stats = { hits: 0, misses: 0, coalesced: 0, bypassed: 0, stored: 0, evicted: 0, invalidations: 0, since: new Date().toISOString() };

  const gen = (t: string) => gens.get(t) ?? 0;
  // An entry that depends on every type is invalidated by any write: its single dep is ALL, bumped on each write.
  const snapshot = (deps: string[]) => deps.map(gen);
  const fresh = (deps: string[], g: number[]) => deps.every((t, i) => gen(t) === g[i]);
  const drop = (k: string) => { const e = entries.get(k); if (e) { bytes -= e.bytes; entries.delete(k); } };

  /** A write committed (or was seen by the backstop) for these resource types. */
  function wrote(types: Iterable<string>) {
    let any = false;
    for (const t of new Set(types)) { gens.set(t, gen(t) + 1); any = true; }
    if (any) { gens.set(ALL, gen(ALL) + 1); stats.invalidations++; }
  }

  /**
   * The answer for `key`: from the cache when still current, else from `load` (coalesced with an
   * identical request in flight). `how` says which.
   */
  async function get(key: string, deps: string[], load: () => Promise<Cached>, bypass = false): Promise<{ value: Cached; how: "hit" | "miss" | "coalesced" | "bypass" }> {
    if (bypass) { stats.bypassed++; return { value: await load(), how: "bypass" }; }
    const e = entries.get(key);
    if (e) {
      if (fresh(e.deps, e.gens) && Date.now() - e.at < ttl) {
        entries.delete(key); entries.set(key, e); // most recently used goes last
        stats.hits++;
        return { value: e.value, how: "hit" };
      }
      drop(key);
    }
    const f = inflight.get(key);
    if (f && fresh(f.deps, f.gens)) { stats.coalesced++; return { value: await f.p, how: "coalesced" }; }
    stats.misses++;
    const g = snapshot(deps); // before the request goes out: a write after this makes the answer stale
    const p = load();
    const mine = { p, gens: g, deps };
    inflight.set(key, mine);
    try {
      const value = await p;
      const size = value.body.length * 2 + (value.gz?.byteLength ?? 0) + 200;
      if (value.status === 200 && size <= maxEntryBytes && fresh(deps, g)) {
        drop(key);
        entries.set(key, { value, bytes: size, at: Date.now(), deps, gens: g });
        bytes += size;
        stats.stored++;
        for (const k of entries.keys()) { if (bytes <= maxBytes) break; drop(k); stats.evicted++; }
      }
      return { value, how: "miss" };
    } finally {
      if (inflight.get(key) === mine) inflight.delete(key);
    }
  }

  return {
    get, wrote,
    stats: () => ({ ...stats, entries: entries.size, bytes, maxBytes, hitRate: stats.hits + stats.misses + stats.coalesced ? +((stats.hits + stats.coalesced) / (stats.hits + stats.misses + stats.coalesced)).toFixed(3) : 0 }),
    clear: () => { entries.clear(); bytes = 0; },
  };
}
export type ReadCache = ReturnType<typeof readCache>;
