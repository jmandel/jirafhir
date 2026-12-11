// Computed events (docs/realtime-design.md, "Computed events"): values the proxy recomputes when
// their inputs change, published only on a real change.
//
// `live.computed.register(def)` adds one: `inputs(facts)` names the keys a committed change may
// affect (e.g. a track id), `compute(key)` returns the current value with the attrs Subscription
// filters match and the focus reference, `same` compares. Recomputation is debounced per key; the
// first value for a key is only a baseline (`baseline()` can take them at boot). The event goes to
// Subscriptions on `def.topic` (add the topic to src/live/topics.ts with source "computed").
//
// None is registered now: the track readiness checks and FMM 2 verdict that readiness-changed was
// designed for were removed from the app (Dec 2026 Connectathon simplification).
import type { Bus, ChangeEvent } from "./bus";
import type { Facts } from "../topics";

/** A computed event: which changes may affect it (keys to recompute), and the value to compare. */
export interface ComputedDef<V> {
  topic: string;
  /** Keys (e.g. a track id) this change may affect. */
  inputs: (f: Facts) => string[];
  /** The current value for a key; `attrs` are what Subscription filters match; `same` compares. */
  compute: (key: string) => Promise<{ value: V; attrs: Record<string, string | string[] | undefined>; focus: string } | undefined>;
  same: (a: V, b: V) => boolean;
  /** What the notification carries besides the focus (previous and new value, in words). */
  describe?: (prev: V, next: V) => any;
  /** Keys to take a baseline for at boot. */
  baseline?: () => Promise<string[]>;
}

export function computedEvents(bus: Bus) {
  const defs: { def: ComputedDef<any>; last: Map<string, any>; timers: Map<string, ReturnType<typeof setTimeout>> }[] = [];

  function register<V>(def: ComputedDef<V>, debounceMs = 1500) {
    const entry = { def, last: new Map<string, V>(), timers: new Map<string, ReturnType<typeof setTimeout>>() };
    defs.push(entry);
    const run = async (key: string, emit: boolean) => {
      try {
        const r = await def.compute(key);
        if (!r) return;
        const prev = entry.last.get(key);
        entry.last.set(key, r.value);
        if (!emit || prev === undefined || def.same(prev, r.value)) return;
        bus.publish({ kind: "computed", topic: def.topic, focus: r.focus, attrs: r.attrs, data: def.describe?.(prev, r.value) ?? r.value });
      } catch (e) { console.error(`live: computing ${def.topic} for ${key}:`, (e as Error)?.message); }
    };
    bus.listen((e) => {
      if (e.kind !== "change") return;
      for (const key of def.inputs((e as ChangeEvent).facts)) {
        clearTimeout(entry.timers.get(key));
        entry.timers.set(key, setTimeout(() => { entry.timers.delete(key); run(key, true); }, debounceMs));
      }
    });
    if (def.baseline) def.baseline().then(async (keys) => { for (const k of keys) await run(k, false); }).catch((e) => console.error(`live: baseline for ${def.topic}:`, e?.message));
    return { recompute: (key: string) => run(key, true) };
  }
  return { register };
}
