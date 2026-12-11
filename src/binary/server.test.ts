import { expect, test } from "bun:test";
import { bodyBudget, readLimited } from "./server";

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
