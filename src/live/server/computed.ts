// Computed events (docs/realtime-design.md, "Computed events"): recomputed by the proxy when their
// inputs change, published only on a real change.
//
// readiness-changed: a Connectathon track's readiness checks (score and failing checks) or its FMM 2
// verdict changed. Recomputed (debounced) after any change whose facts name a track: its Group, or
// a response about it (track page, sign-up, result, report-out). The computation is the screens'
// own (src/connectathon/data.ts computeTrack, from the pure readiness.ts and fmm.ts). The first
// computation for a track only records a baseline; baselines for every track are taken at boot.
//
// Other computed events register with `computedEvent(name, { inputs, compute })` (see `register`).
import { Q_URL, participationUrl, resultUrl } from "../../connectathon/questionnaires";
import { eventDates, eventFromResponse, eventOfTrack, trackFromResponse, emptyTrack, CS_SPACE_KIND } from "../../connectathon/model";
import { readiness, readinessScore } from "../../connectathon/readiness";
import { fmm2Check, participantFromResponse, resolveResults, resultFromResponse, roster, scenarioOutcomes } from "../../connectathon/fmm";
import { SYS_SPACE_KEY } from "../../model";
import type { Bus, ChangeEvent } from "./bus";
import type { Facts } from "../topics";

type Read = (path: string) => Promise<any>;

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

interface Readiness { score: number; failing: string[]; verdict: string }

/** readiness-changed: score, failing checks and FMM 2 verdict of a track. */
export function readinessChanged(read: Read): ComputedDef<Readiness> {
  const all = async (path: string) => {
    const out: any[] = [];
    let b = await read(path);
    while (b) {
      out.push(...(b.entry || []).map((e: any) => e.resource));
      const next = b.link?.find((l: any) => l.relation === "next")?.url;
      b = next ? await read(next.replace(/^.*?\/fhir\/?/, "")) : undefined;
    }
    return out;
  };
  const key = (g: any) => g?.identifier?.find((i: any) => i.system === SYS_SPACE_KEY)?.value;
  const urlOf = (c?: string) => (c ?? "").split("|")[0];
  const liveQr = (q: any) => q.status !== "entered-in-error" && q.status !== "stopped";
  const newest = (qs: any[], url: string) => qs.filter((q) => urlOf(q.questionnaire) === url && liveQr(q)).sort((a, b) => (b.authored ?? "").localeCompare(a.authored ?? ""))[0];
  return {
    topic: "readiness-changed",
    inputs: (f) => (f.track ? [f.track] : []),
    async compute(trackId) {
      const g = await read(`Group/${trackId}`);
      if (!g) return;
      const evId = eventOfTrack(g);
      const [qrs, evQrs, ev] = await Promise.all([
        all(`QuestionnaireResponse?subject=Group/${trackId}&_count=500`),
        evId ? all(`QuestionnaireResponse?questionnaire=${encodeURIComponent(Q_URL.eventPage)}&subject=Group/${evId}&_count=10`) : Promise.resolve([]),
        evId ? read(`Group/${evId}`) : Promise.resolve(undefined),
      ]);
      const evPage = evQrs.filter(liveQr).sort((a: any, b: any) => (b.authored ?? "").localeCompare(a.authored ?? ""))[0];
      const evDates = evPage ? eventDates(eventFromResponse(evPage)) : {};
      const page = newest(qrs, Q_URL.trackPage);
      const track = page ? trackFromResponse(page) : emptyTrack(g.name ?? g.id);
      const parts = qrs.filter((q) => urlOf(q.questionnaire) === participationUrl(trackId) && liveQr(q)).map(participantFromResponse);
      const r = roster(track, parts);
      const results = resolveResults(qrs.filter((q) => urlOf(q.questionnaire) === resultUrl(trackId) && liveQr(q)).map(resultFromResponse), r.participants);
      const checks = readiness(track, evDates, new Date().toISOString().slice(0, 10));
      const fmm = fmm2Check(r, scenarioOutcomes(track, r, results), newest(qrs, Q_URL.reportOut));
      return {
        value: { score: Math.round(readinessScore(checks) * 100), failing: checks.filter((c) => !c.ok && c.severity !== "info").map((c) => c.id).sort(), verdict: fmm.verdict },
        attrs: { track: [trackId, key(g)].filter(Boolean) as string[], event: evId ? [evId, key(ev)].filter(Boolean) as string[] : undefined },
        focus: `Group/${trackId}`,
      };
    },
    same: (a, b) => a.score === b.score && a.verdict === b.verdict && a.failing.join() === b.failing.join(),
    describe: (prev, next) => ({
      readiness: { from: prev.score, to: next.score, nowFailing: next.failing.filter((x) => !prev.failing.includes(x)), nowPassing: prev.failing.filter((x) => !next.failing.includes(x)) },
      fmm2: { from: prev.verdict, to: next.verdict },
    }),
    baseline: async () => (await all(`Group?code=${encodeURIComponent(`${CS_SPACE_KIND}|track`)}&_elements=id&_count=200`)).map((g) => g.id),
  };
}
