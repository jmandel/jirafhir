// The backstop reader (docs/realtime-design.md, "Backstop reader"): writes that bypassed the proxy
// (admin and seed scripts, token records written by the server itself) still become events.
//
// One poll of the server-wide `_history?_since=` every POLL_MS (type-level history also has the
// deletes, which Provenance can't show: the proxy deletes a resource's Provenance with it). Each
// version is identified as Type/id/version. The proxy's post-commit hook marks what it emits
// (`seen`) before doing anything else, so a version is emitted once. A version the backstop finds
// that is not marked waits one more poll (the proxy may still be emitting it), then is emitted with
// the actor from its Provenance when there is one ("server" otherwise).
import type { Actor } from "./bus";

const POLL_MS = 4_000;
const OVERLAP_MS = 5_000;
const SEEN_MS = 20 * 60_000;
/** Never events: the audit trail, listener state, images (immutable bytes) and the server's own token bookkeeping. */
export const SILENT_TYPES = new Set(["Binary", "Provenance", "Subscription", "AuditEvent", "Device", "SearchParameter", "StructureDefinition", "CodeSystem", "ValueSet"]);

export interface Found { type: string; id: string; version: string; method: "POST" | "PUT" | "DELETE"; resource?: any }

export function backstop(upstream: string, emit: (f: Found, actor: Actor) => Promise<void>, external?: (type: string) => void) {
  const seen = new Map<string, number>();
  const pending = new Map<string, Found>();
  const told = new Map<string, number>();
  let cursor = Date.now();
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;

  const mark = (key: string) => seen.set(key, Date.now());
  const read = async (path: string) => {
    const r = await fetch(path.startsWith("http") ? path : `${upstream}/${path}`, { headers: { accept: "application/fhir+json", "cache-control": "no-cache" } });
    return r.ok ? r.json() : undefined;
  };

  async function actorOf(f: Found): Promise<Actor> {
    if (f.method === "DELETE") return { method: "server" };
    const b = await read(`Provenance?target=${f.type}/${f.id}/_history/${f.version}&_count=1`).catch(() => undefined);
    const p = b?.entry?.[0]?.resource;
    const author = p?.agent?.find((a: any) => a.type?.coding?.some((c: any) => c.code === "author"));
    const device = p?.agent?.find((a: any) => a.who?.reference?.startsWith("Device/"));
    const method = author?.extension?.find((e: any) => /auth-method$/.test(e.url))?.valueCoding?.code;
    return author
      ? { practitioner: author.who?.reference?.replace("Practitioner/", ""), method: method ?? "picked", ...(device ? { via: { device: device.who.reference.slice(7), label: device.who.display ?? "" } } : {}) }
      : { method: "server" };
  }

  async function poll() {
    if (busy) return;
    busy = true;
    const started = Date.now();
    try {
      const found: Found[] = [];
      let b = await read(`_history?_since=${encodeURIComponent(new Date(cursor - OVERLAP_MS).toISOString())}&_count=500`);
      for (let pages = 0; b && pages < 20; pages++) {
        for (const e of b.entry || []) {
          const m = /^([A-Za-z]+)\/([^/]+)\/_history\/([^/]+)$/.exec(e.request?.url ?? "");
          // A version the proxy did not write: the read cache forgets its type at once (any type).
          if (m && external && !seen.has(`${m[1]}/${m[2]}/${m[3]}`) && !told.has(`${m[1]}/${m[2]}/${m[3]}`)) { told.set(`${m[1]}/${m[2]}/${m[3]}`, Date.now()); external(m[1]); }
          if (!m || SILENT_TYPES.has(m[1])) continue;
          found.push({ type: m[1], id: m[2], version: m[3], method: e.request.method, resource: e.resource });
        }
        const next = b.link?.find((l: any) => l.relation === "next")?.url;
        b = next ? await read(next.replace(/^.*?\/fhir\/?/, "")) : undefined;
      }
      // Oldest first, so a create comes before its update.
      found.reverse();
      const due: Found[] = [];
      for (const f of found) {
        const key = `${f.type}/${f.id}/${f.version}`;
        if (seen.has(key)) { pending.delete(key); continue; }
        if (pending.has(key)) { pending.delete(key); due.push(f); mark(key); }
        else pending.set(key, f);
      }
      for (const f of due) await emit(f, await actorOf(f)).catch((e) => console.error("live: backstop emit failed:", e?.message));
      cursor = started;
      const old = Date.now() - SEEN_MS;
      for (const [k, t] of seen) if (t < old) seen.delete(k);
      for (const [k, t] of told) if (t < old) told.delete(k);
    } catch (e) {
      console.error("live: backstop poll failed:", (e as Error)?.message);
    } finally { busy = false; }
  }

  return {
    /** The proxy emitted (or is emitting) this version. */
    mark: (type: string, id: string, version: string) => mark(`${type}/${id}/${version}`),
    start() { timer ??= setInterval(poll, POLL_MS); },
    stop() { if (timer) clearInterval(timer); timer = undefined; },
    poll,
  };
}
