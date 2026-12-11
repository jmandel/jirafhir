import { expect, test } from "bun:test";
import { liveEvents } from ".";
import { bodyBudget } from "../../binary/server";
import { DOC_MAX_BYTES } from "../doc";

// $process-message and Subscription writes read their bodies under the proxy's shared body
// budget (the lease server.ts passes to route) and their own caps. Nothing here reaches a server:
// every request is refused before the body is used.
const live = liveEvents({
  upstream: "http://127.0.0.1:9/fhir", publicUrl: "http://localhost", production: false, pepper: "test",
  read: async () => undefined, deny: (status, message) => Object.assign(new Error(message), { status }),
  tokenActive: async () => false, mayWriteDoc: async () => "no",
});
const post = (path: string, body: string) => new Request(`http://localhost/fhir/${path}`, { method: "POST", body, headers: { "content-type": "application/fhir+json" } });
const who = { practitioner: "u-a", method: "picked" };

test("$process-message and Subscription writes past the shared budget: 503 with Retry-After, and the share is given back", async () => {
  const budget = bodyBudget(1000);
  const held = budget.lease();
  held.take(900);
  for (const path of ["$process-message", "Subscription"]) {
    const lease = budget.lease();
    const r = (await live.route(post(path, "x".repeat(500)), path, who, "1.2.3.4", lease))!;
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("2");
    expect((await r.json()).issue[0].code).toBe("transient");
    lease.release();
  }
  held.release();
  expect(budget.used()).toBe(0);
});

test("within the budget, the body is held until released, and their own caps still apply", async () => {
  const budget = bodyBudget(10_000_000);
  const lease = budget.lease();
  const r = (await live.route(post("$process-message", "{}"), "$process-message", who, "1.2.3.4", lease))!;
  expect(r.status).toBe(422); // read (and counted), then refused as not a message
  expect(budget.used()).toBe(2);
  lease.release();
  expect(budget.used()).toBe(0);
  const big = (await live.route(post("$process-message", "x".repeat(DOC_MAX_BYTES + 1)), "$process-message", who, "1.2.3.4", budget.lease()))!;
  expect(big.status).toBe(413);
  const sub = (await live.route(post("Subscription", "x".repeat(50_001)), "Subscription", who, "1.2.3.4", budget.lease()))!;
  expect(sub.status).toBe(413);
});
