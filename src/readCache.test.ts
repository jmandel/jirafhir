import { describe, expect, test } from "bun:test";
import { depsOf, readCache, type Cached } from "./readCache";

const ok = (body: string): Cached => ({ status: 200, headers: [["content-type", "application/fhir+json"]], body });
/** A loader that counts calls and answers with the current "server" value. */
function server(initial: string) {
  let value = initial, calls = 0;
  return { load: async () => { calls++; return ok(value); }, set: (v: string) => { value = v; }, get calls() { return calls; } };
}

describe("read cache", () => {
  test("what an answer depends on", () => {
    expect(depsOf("Task?group-identifier=SIA&_count=1000")).toEqual(["Task"]);
    expect(depsOf("Task/_history?_since=2026-01-01")).toEqual(["Task"]);
    expect(depsOf("Task/abc")).toEqual(["Task#all", "Task|_id|abc"]);
    expect(depsOf("Task/abc/_history?_count=50")).toEqual(["Task#all", "Task|_id|abc"]);
    expect(depsOf("Composition?_id=p-draft")).toEqual(["Composition#all", "Composition|_id|p-draft"]);
    expect(depsOf("Provenance?target=Task/abc&_count=500")).toEqual(["Provenance#all", "Provenance|target|Task/abc"]);
    expect(depsOf("Composition?subject=Group/a,Group/b&category=x|home")).toEqual(["Composition#all", "Composition|subject|Group/a", "Composition|subject|Group/b"]);
    // Not narrowed: a modifier, a value that is not a literal reference, or the parameter twice.
    expect(depsOf("Communication?part-of:Task=abc")).toEqual(["Communication"]);
    expect(depsOf("Communication?part-of=abc")).toEqual(["Communication"]);
    expect(depsOf("Provenance?target=Task/a&target=Task/b")).toEqual(["Provenance"]);
    expect(depsOf("Communication?recipient=Practitioner/u&_include=Communication:part-of")).toEqual(["*"]);
    expect(depsOf("Task?subject:Group.name=x")).toEqual(["*"]);
    expect(depsOf("Patient?_has:Observation:patient:code=1234")).toEqual(["*"]);
    expect(depsOf("?_getpages=abc&_getpagesoffset=200")).toEqual(["*"]);
    expect(depsOf("_history?_since=2026-01-01")).toEqual(["*"]);
    expect(depsOf("ValueSet/x/$expand")).toEqual(["*"]);
    expect(depsOf("metadata")).toContain("SearchParameter");
    // Not cached: Subscriptions (some held in memory, owner-specific operations) and operations at the base.
    expect(depsOf("Subscription?status=active")).toBeUndefined();
    expect(depsOf("Subscription/abc")).toBeUndefined();
    expect(depsOf("$process-message")).toBeUndefined();
    expect(depsOf("Binary/abc")).toBeUndefined();
  });

  test("a hit until a write of the type it reads; then the next read sees the write (read-your-writes)", async () => {
    const c = readCache();
    const s = server("v1");
    expect((await c.get("k", ["Task"], s.load)).how).toBe("miss");
    expect((await c.get("k", ["Task"], s.load)).how).toBe("hit");
    s.set("v2");
    c.wrote(["Communication", "Provenance"]); // another type: still current
    expect((await c.get("k", ["Task"], s.load)).value.body).toBe("v1");
    c.wrote(["Task", "Provenance"]);
    const r = await c.get("k", ["Task"], s.load);
    expect(r.how).toBe("miss");
    expect(r.value.body).toBe("v2");
    expect(s.calls).toBe(2);
  });

  test("narrowed answers: only writes touching their ids or references invalidate them", async () => {
    const c = readCache();
    const s = server("x");
    const comments = (task: string) => depsOf(`Communication?part-of=Task/${task}&_sort=sent`)!;
    const task = (id: string) => depsOf(`Task/${id}`)!;
    for (const k of ["a", "b"]) { await c.get(`c-${k}`, comments(k), s.load); await c.get(`t-${k}`, task(k), s.load); }
    await c.get("list", depsOf("Communication?_count=10")!, s.load);
    // A comment on Task/a: Task/a's comment list and the unnarrowed list go; Task/b's stays.
    c.wroteResources([{ type: "Communication", id: "n1", after: { resourceType: "Communication", partOf: [{ reference: "Task/a" }] } }]);
    expect((await c.get("c-a", comments("a"), s.load)).how).toBe("miss");
    expect((await c.get("c-b", comments("b"), s.load)).how).toBe("hit");
    expect((await c.get("list", depsOf("Communication?_count=10")!, s.load)).how).toBe("miss");
    // An update of Task/a: Task/a goes, Task/b stays.
    c.wroteResources([{ type: "Task", id: "a", before: { id: "a" }, after: { id: "a" } }]);
    expect((await c.get("t-a", task("a"), s.load)).how).toBe("miss");
    expect((await c.get("t-b", task("b"), s.load)).how).toBe("hit");
    // A comment moved from Task/b to Task/a: both lists go (judged before and after).
    await c.get("c-a", comments("a"), s.load);
    c.wroteResources([{ type: "Communication", id: "n2", before: { partOf: [{ reference: "Task/b" }] }, after: { partOf: [{ reference: "Task/a" }] } }]);
    expect((await c.get("c-a", comments("a"), s.load)).how).toBe("miss");
    expect((await c.get("c-b", comments("b"), s.load)).how).toBe("miss");
    // Versioned or absolute references count as the resource (Provenance targets are versioned).
    await c.get("p-a", depsOf("Provenance?target=Task/a")!, s.load);
    c.wroteResources([{ type: "Provenance", id: "pv", after: { target: [{ reference: "Task/a/_history/7" }] } }]);
    expect((await c.get("p-a", depsOf("Provenance?target=Task/a")!, s.load)).how).toBe("miss");
    // An update whose before is unknown, or a write seen only by type (backstop): everything of the type.
    await c.get("c-b", comments("b"), s.load);
    c.wroteResources([{ type: "Communication", id: "z", unknownBefore: true }]);
    expect((await c.get("c-b", comments("b"), s.load)).how).toBe("miss");
    await c.get("t-b", task("b"), s.load);
    c.wrote(["Task"]);
    expect((await c.get("t-b", task("b"), s.load)).how).toBe("miss");
  });

  test("an answer that may draw on any type is invalidated by any write", async () => {
    const c = readCache();
    const s = server("a");
    await c.get("inc", ["*"], s.load);
    expect((await c.get("inc", ["*"], s.load)).how).toBe("hit");
    c.wrote(["Basic"]);
    expect((await c.get("inc", ["*"], s.load)).how).toBe("miss");
  });

  test("identical requests in flight share one upstream request", async () => {
    const c = readCache();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const load = async () => { calls++; await gate; return ok("x"); };
    const all = [c.get("k", ["Task"], load), c.get("k", ["Task"], load), c.get("k", ["Task"], load)];
    release();
    const rs = await Promise.all(all);
    expect(calls).toBe(1);
    expect(rs.map((r) => r.how).sort()).toEqual(["coalesced", "coalesced", "miss"]);
  });

  test("a write while a read is in flight: later readers don't join it, and its answer is not kept", async () => {
    const c = readCache();
    let value = "old";
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = async () => { const v = value; await gate; return ok(v); }; // read before the write landed
    const first = c.get("k", ["Task"], slow);
    value = "new";
    c.wrote(["Task"]);
    const second = c.get("k", ["Task"], async () => ok(value));
    expect((await second).value.body).toBe("new");
    release();
    expect((await first).value.body).toBe("old"); // that reader asked before the write
    expect((await c.get("k", ["Task"], async () => ok(value))).value.body).toBe("new");
  });

  test("bounded: least recently used answers go first; big answers and errors are not kept", async () => {
    const c = readCache({ maxBytes: 5000, maxEntryBytes: 3000 });
    const body = "x".repeat(1000); // ~2.2 kB counted
    await c.get("a", ["Task"], async () => ok(body));
    await c.get("b", ["Task"], async () => ok(body));
    await c.get("a", ["Task"], async () => ok(body)); // a is now the most recent
    await c.get("c", ["Task"], async () => ok(body)); // over 5000: b goes
    expect((await c.get("a", ["Task"], async () => ok(body))).how).toBe("hit");
    expect((await c.get("b", ["Task"], async () => ok(body))).how).toBe("miss");
    expect(c.stats().bytes).toBeLessThanOrEqual(5000);
    await c.get("big", ["Task"], async () => ok("y".repeat(2000)));
    expect((await c.get("big", ["Task"], async () => ok("y"))).how).toBe("miss");
    await c.get("err", ["Task"], async () => ({ ...ok("{}"), status: 404 }));
    expect((await c.get("err", ["Task"], async () => ok("{}"))).how).toBe("miss");
  });

  test("a TTL is the safety net for writes nobody reported; no-store bypasses", async () => {
    const c = readCache({ ttlMs: 30 });
    const s = server("1");
    await c.get("k", ["Task"], s.load);
    await Bun.sleep(40);
    expect((await c.get("k", ["Task"], s.load)).how).toBe("miss");
    expect((await c.get("k", ["Task"], s.load, true)).how).toBe("bypass");
    expect(c.stats().hits + c.stats().misses).toBe(2);
  });
});
