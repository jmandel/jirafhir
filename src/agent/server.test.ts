// /auth/agent-tokens against a fake FHIR server that pages its search results.
import { afterAll, expect, test } from "bun:test";
import { agentAuth } from "./server";
import { tokenToBasic, type TokenRecord } from "./model";

const PAGE = 500;
const N = 1203; // more than two pages
const store = new Map<string, any>();
for (let k = 0; k < N; k++) {
  const t: TokenRecord = {
    id: `at-${k}`, device: `agent-${k}`, label: "t", scope: "account", owner: "u-many",
    created: new Date(Date.UTC(2026, 0, 1, 0, 0, k)).toISOString(), expires: "2099-01-01T00:00:00Z", secretHash: "x",
  };
  store.set(t.id, tokenToBasic(t));
}
let port = 0;
const fake = Bun.serve({
  port: 0,
  async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url);
    if (req.method === "POST") {
      const b: any = await req.json();
      for (const e of b.entry) if (e.resource.resourceType === "Basic") store.set(e.resource.id, e.resource);
      return Response.json({ resourceType: "Bundle", type: "transaction-response" });
    }
    if (u.pathname.endsWith("/Basic") || u.searchParams.has("_getpages")) {
      const off = Number(u.searchParams.get("_getpagesoffset") ?? 0);
      const all = [...store.values()].filter((b) => b.author?.reference === "Practitioner/u-many");
      const link: any[] = off + PAGE < all.length ? [{ relation: "next", url: `http://localhost:${port}/fhir?_getpages=abc&_getpagesoffset=${off + PAGE}&_count=${PAGE}` }] : [];
      return Response.json({ resourceType: "Bundle", type: "searchset", link, entry: all.slice(off, off + PAGE).map((resource) => ({ resource })) });
    }
    if (u.pathname.includes("/Provenance")) return Response.json({ resourceType: "Bundle", total: 0 });
    return new Response("not found", { status: 404 });
  },
});
port = fake.port!;
afterAll(() => fake.stop(true));

const upstream = `http://localhost:${fake.port}/fhir`;
const auth = agentAuth({
  upstream, pepper: "p", deny: (s, m) => Object.assign(new Error(m), { status: s }),
  read: async (path) => { const r = await fetch(`${upstream}/${path}`); return r.ok ? r.json() : undefined; },
  resolveForm: async () => undefined, practitionerName: async () => "Many",
});
const call = (method: string, path: string) => auth.route(new Request(`http://x/auth/agent-tokens${path}`, { method }), "u-many");

test("the token list and Revoke all cover every page of an account's tokens", async () => {
  const list: any = await (await call("GET", "")).json();
  expect(list.tokens.length).toBe(N);
  const r: any = await (await call("POST", "/revoke-all")).json();
  expect(r.revoked).toBe(N);
  expect([...store.values()].every((b) => JSON.stringify(b).includes("revoked") || false)).toBe(true);
  const after: any = await (await call("GET", "")).json();
  expect(after.tokens.filter((t: any) => t.state === "active").length).toBe(0);
}, 60_000);
