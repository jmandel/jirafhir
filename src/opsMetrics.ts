// Cheap request accounting for ops (/ops/stats): how many requests of each class the server answered,
// how long they took in the server, and how much of that was waiting on HAPI. Monotonic counters, so a
// sampler can turn two readings into requests per second.
//
//  - class: "static" (the app shell and its files), "read" (GET /fhir and /auth/me: what a page loads),
//    "live" (Subscriptions, $process-message: presence and co-editing, $stream opens), "write" (every
//    other change). `track(cls, key, fn)` times one request; inside it, `upstreamFetch` adds the time
//    spent on each HAPI call to that request (AsyncLocalStorage, so concurrent requests don't mix).
//  - routes: per route shape (method + resource type + parameter names, no values), count, total and
//    max time, HAPI calls and HAPI time, and how the read cache answered. Bounded to MAX_ROUTES shapes.
//  - Server-Timing: `serverTiming()` describes the current request (app;dur, hapi;dur, cache;desc), so
//    a client can tell network from server time.
import { AsyncLocalStorage } from "node:async_hooks";

export type ReqClass = "static" | "read" | "live" | "write";
interface Ctx { t0: number; hapiMs: number; hapiCalls: number; cache?: string }
interface Route { n: number; ms: number; max: number; hapiCalls: number; hapiMs: number; hits: number; misses: number; coalesced: number }

const MAX_ROUTES = 400;
const als = new AsyncLocalStorage<Ctx>();
const started = Date.now();
const classes: Record<ReqClass, { n: number; ms: number }> = { static: { n: 0, ms: 0 }, read: { n: 0, ms: 0 }, live: { n: 0, ms: 0 }, write: { n: 0, ms: 0 } };
const routes = new Map<string, Route>();
const hapi = { calls: 0, ms: 0, inflight: 0, maxInflight: 0 };
const sse: Record<string, number> = {};

/** "GET Task?group-identifier&_count", "POST $process-message", "GET Task/:id/_history?_since". */
export function routeKey(method: string, path: string): string {
  const [p, q = ""] = path.split("?");
  const shape = p.split("/").map((s, i) => (i > 0 && s && !s.startsWith("_") && !s.startsWith("$") ? ":id" : s)).join("/");
  const names = [...new Set([...new URLSearchParams(q).keys()])].sort().join("&");
  return `${method} ${shape}${names ? `?${names}` : ""}`;
}

export async function track(cls: ReqClass, key: string, fn: () => Promise<Response> | Response): Promise<Response> {
  const ctx: Ctx = { t0: performance.now(), hapiMs: 0, hapiCalls: 0 };
  const res = await als.run(ctx, fn);
  const ms = performance.now() - ctx.t0;
  classes[cls].n++;
  classes[cls].ms += ms;
  let r = routes.get(key);
  if (!r) {
    if (routes.size >= MAX_ROUTES) key = "(other)";
    r = routes.get(key) ?? { n: 0, ms: 0, max: 0, hapiCalls: 0, hapiMs: 0, hits: 0, misses: 0, coalesced: 0 };
    routes.set(key, r);
  }
  r.n++; r.ms += ms; r.max = Math.max(r.max, ms); r.hapiCalls += ctx.hapiCalls; r.hapiMs += ctx.hapiMs;
  if (ctx.cache === "hit") r.hits++; else if (ctx.cache === "miss") r.misses++; else if (ctx.cache === "coalesced") r.coalesced++;
  return res;
}

/** The read cache's answer for the current request (hit, miss, coalesced, bypass). */
export const noteCache = (how: string) => { const c = als.getStore(); if (c) c.cache = how; };

/** A `Server-Timing` value for the current request so far. */
export function serverTiming(): string | undefined {
  const c = als.getStore();
  if (!c) return;
  return `app;dur=${(performance.now() - c.t0).toFixed(1)}, hapi;dur=${c.hapiMs.toFixed(1)}${c.cache ? `, cache;desc=${c.cache}` : ""}`;
}

/** fetch, counting calls to `upstream` (HAPI) and their time against the current request. */
export function countingFetch(upstream: string, inner: typeof fetch): typeof fetch {
  const wrapped = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? "";
    if (!url.startsWith(upstream)) return inner(input, init);
    const t0 = performance.now();
    hapi.calls++; hapi.inflight++; hapi.maxInflight = Math.max(hapi.maxInflight, hapi.inflight);
    try { return await inner(input, init); } finally {
      const ms = performance.now() - t0;
      hapi.inflight--; hapi.ms += ms;
      const c = als.getStore();
      if (c) { c.hapiCalls++; c.hapiMs += ms; }
    }
  }) as typeof fetch;
  return Object.assign(wrapped, inner);
}

/** One SSE frame of this event type went to a client. */
export const notePush = (event: string) => { sse[event] = (sse[event] ?? 0) + 1; };

export function opsMetrics(withRoutes = false) {
  const r2 = (x: number) => Math.round(x);
  const out: any = {
    since: new Date(started).toISOString(),
    requests: Object.fromEntries(Object.entries(classes).map(([k, v]) => [k, { n: v.n, ms: r2(v.ms) }])),
    hapi: { calls: hapi.calls, ms: r2(hapi.ms), inflight: hapi.inflight, maxInflight: hapi.maxInflight },
    ssePushes: { ...sse },
  };
  if (withRoutes) out.routes = Object.fromEntries([...routes].sort((a, b) => b[1].ms - a[1].ms).map(([k, v]) => [k, { ...v, ms: r2(v.ms), max: r2(v.max), hapiMs: r2(v.hapiMs) }]));
  return out;
}
