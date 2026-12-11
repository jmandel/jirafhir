import { expect, test } from "bun:test";
import { UPLOAD_LIMIT_DEFAULTS, bodyBudget, readLimited, tokenBuckets, uploadLimits, uploadLimitsFromEnv } from "./server";

const post = (body: string | ReadableStream, chunked = false) =>
  new Request("http://x/fhir/Binary", { method: "POST", body, ...(chunked ? { duplex: "half" } : {}) } as RequestInit);
const stream = (parts: string[]) => new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); } });

test("bodies past the shared budget are refused as busy until earlier ones are answered", async () => {
  const budget = bodyBudget(1000);
  const a = budget.lease(), b = budget.lease();
  expect(await readLimited(post("x".repeat(800)), 5000, a)).toEqual({ text: "x".repeat(800) });
  expect(await readLimited(post("y".repeat(300)), 5000, b)).toEqual({ refused: "busy" });
  a.release();
  expect(budget.used()).toBe(0);
  expect(await readLimited(post("y".repeat(300)), 5000, b)).toEqual({ text: "y".repeat(300) });
  b.release();
  expect(budget.used()).toBe(0);
});

test("a body without Content-Length is counted as it is read", async () => {
  const budget = bodyBudget(1000);
  const held = budget.lease();
  held.take(900);
  const l = budget.lease();
  expect(await readLimited(post(stream(["a".repeat(60), "b".repeat(60)]), true), 5000, l)).toEqual({ refused: "busy" });
  l.release(); held.release();
  expect(budget.used()).toBe(0);
});

test("over the size cap is too-large, with or without a budget", async () => {
  expect(await readLimited(post("z".repeat(200)), 100)).toEqual({ refused: "too-large" });
  expect(await readLimited(post(stream(["z".repeat(80), "z".repeat(80)]), true), 100, bodyBudget(10_000).lease())).toEqual({ refused: "too-large" });
});

test("token buckets: a burst, then one per refill period, with the wait in seconds", () => {
  const b = tokenBuckets(2, 6000);
  expect(b.wait("k", 1, 0)).toBe(0); b.take("k", 1, 0);
  expect(b.wait("k", 1, 0)).toBe(0); b.take("k", 1, 0);
  expect(b.wait("k", 1, 0)).toBe(6);
  expect(b.wait("k", 1, 3000)).toBe(3);
  expect(b.wait("k", 1, 6000)).toBe(0);
  expect(b.wait("other", 1, 0)).toBe(0);
});

const cfg = { account: { burst: 3, everyS: 6 }, ip: { burst: 4, everyS: 6 }, site: { perMinute: 6, mbPerHour: 1 } };
const ok = (a: object) => "settle" in a;
const refusal = (a: object) => ("refused" in a ? (a as { refused: { retryAfter: number; message: string } }).refused : undefined);

test("uploads: per account, then per client address, then site-wide, each with a wait", () => {
  const logs: string[] = [];
  const u = uploadLimits(cfg, (m) => logs.push(m));
  for (let i = 0; i < 3; i++) expect(ok(u.admit("alice", "1.1.1.1", 100, 0))).toBe(true);
  const a = refusal(u.admit("alice", "1.1.1.1", 100, 0));
  expect(a?.message).toMatch(/this account/);
  expect(a?.retryAfter).toBe(6);
  // Another account at the same address: the address has one left.
  expect(ok(u.admit("bob", "1.1.1.1", 100, 0))).toBe(true);
  expect(refusal(u.admit("carol", "1.1.1.1", 100, 0))?.message).toMatch(/network address/);
  // Fresh accounts at fresh addresses: the site allows 6 a minute; 4 are gone.
  expect(ok(u.admit("dan", "2.2.2.2", 100, 0))).toBe(true);
  expect(ok(u.admit("erin", "3.3.3.3", 100, 0))).toBe(true);
  expect(logs).toEqual([]);
  const c = refusal(u.admit("frank", "4.4.4.4", 100, 0));
  expect(c?.message).toMatch(/too many image uploads \(at most 6 a minute/);
  expect(c?.retryAfter).toBe(10);
  expect(logs.length).toBe(1);
  expect(logs[0]).toMatch(/site-wide limit reached \(6 uploads a minute\).*frank from 4\.4\.4\.4/);
  // Further trips within a minute are counted, not logged each time; the next report says how many.
  expect(refusal(u.admit("gina", "5.5.5.5", 100, 1000))).toBeDefined();
  expect(logs.length).toBe(1);
  expect(ok(u.admit("hank", "6.6.6.6", 100, 10_000))).toBe(true); // one more refilled
  expect(refusal(u.admit("ivan", "7.7.7.7", 100, 61_000))).toBeUndefined();
});

test("uploads: a refused check takes nothing from the other buckets", () => {
  const u = uploadLimits(cfg, () => {});
  for (let i = 0; i < 3; i++) u.admit("alice", "1.1.1.1", 100, 0);
  for (let i = 0; i < 5; i++) expect(ok(u.admit("alice", "1.1.1.1", 100, 0))).toBe(false); // the account's bucket is empty
  // The address and the site were not charged for the refused attempts.
  expect(ok(u.admit("bob", "1.1.1.1", 100, 0))).toBe(true);
  expect(ok(u.admit("carol", "2.2.2.2", 100, 0))).toBe(true);
});

test("uploads: site-wide bytes per hour, charged the declared size and settled to what was read", () => {
  const logs: string[] = [];
  const u = uploadLimits({ ...cfg, site: { perMinute: 100, mbPerHour: 1 } }, (m) => logs.push(m));
  const a = u.admit("a", "1", 600_000, 0);
  expect(ok(a)).toBe(true);
  const b = refusal(u.admit("b", "2", 600_000, 0)); // 1.2 MB would pass 1 MB
  expect(b?.message).toMatch(/1 MB/);
  expect(b?.retryAfter).toBe(720); // 200 kB at 1 MB an hour
  expect(logs[0]).toMatch(/1 MB an hour/);
  if ("settle" in a) a.settle(100_000); // only 100 kB arrived
  expect(ok(u.admit("c", "3", 600_000, 0))).toBe(true);
});

test("uploads: no Content-Length reserves the largest upload body", () => {
  const u = uploadLimits({ ...cfg, site: { perMinute: 100, mbPerHour: 10 } }, () => {});
  expect(ok(u.admit("a", "1", 0, 0))).toBe(true); // about 7 MB reserved
  expect(ok(u.admit("b", "2", 0, 0))).toBe(false);
});

test("upload limits from the environment", () => {
  expect(uploadLimitsFromEnv({})).toEqual(UPLOAD_LIMIT_DEFAULTS);
  const c = uploadLimitsFromEnv({ STOKE_UPLOAD_IP_BURST: "10", STOKE_UPLOAD_IP_EVERY_S: "2", STOKE_UPLOAD_SITE_PER_MINUTE: "120", STOKE_UPLOAD_SITE_MB_PER_HOUR: "abc" });
  expect(c.ip).toEqual({ burst: 10, everyS: 2 });
  expect(c.site).toEqual({ perMinute: 120, mbPerHour: 300 });
  expect(uploadLimitsFromEnv({ STOKE_UPLOAD_SITE_PER_MINUTE: "0" }).site.perMinute).toBe(60);
});
