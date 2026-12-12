import { expect, test } from "bun:test";
import { Bus, REPLAY_BYTES } from "./bus";

test("the replay buffer is bounded by bytes: old big events go, and a resume from before them is a gap", async () => {
  const bus = new Bus();
  const big = { resourceType: "Composition", text: "x".repeat(1_000_000) }; // ~1 MB as JSON
  const first = bus.publish({ kind: "change", facts: {} as any, resource: big, actor: { method: "server" }, source: "proxy" });
  for (let i = 0; i < 40; i++) bus.publish({ kind: "change", facts: {} as any, resource: big, actor: { method: "server" }, source: "proxy" });
  await Bun.sleep(0); // delivery is a microtask
  expect(bus.buffered.bytes).toBeLessThanOrEqual(REPLAY_BYTES);
  expect(bus.buffered.events).toBeLessThan(41);
  expect(bus.since(first.seq)).toBe("gap");
  // Recent events are still replayed.
  const last = bus.publish({ kind: "change", facts: {} as any, resource: { resourceType: "Task" }, actor: { method: "server" }, source: "proxy" });
  await Bun.sleep(0);
  const missed = bus.since(last.seq - 1);
  expect(missed === "gap" ? [] : missed.map((e) => e.seq)).toEqual([last.seq]);
});
