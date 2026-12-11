import { describe, expect, test } from "bun:test";
import * as Y from "yjs";
import { docService, DocError } from "./server/docs";
import { docBundle, docParams, fromBase64 } from "./doc";
import { seedDoc } from "../wiki/coedit";

const DOC = "Composition/p1-draft";
function service() {
  const published: any[] = [];
  const s = docService({
    publish: (m) => published.push(m),
    facts: { cached: async (ref: string) => (ref.startsWith("Practitioner/") ? { name: [{ text: ref.slice(13).toUpperCase() }] } : undefined) } as any,
    mayWrite: async (p, doc) => (p.practitioner === "reader" ? "read only" : doc === DOC ? undefined : "not a draft"),
  });
  s.stop();
  return { s, published };
}
const msg = (code: any, x: any) => JSON.stringify(docBundle({ code, doc: DOC, session: "tab-aaaaaaaa", lineage: "lin-aaaaaaaa", ...x }));
const err = async (p: Promise<any>) => { try { await p; return 0; } catch (e) { return e instanceof DocError ? e.status : -1; } };

describe("doc sessions on the proxy", () => {
  test("the first join seeds the session; a joiner of another lineage gets its state; updates of another lineage are refused", async () => {
    const { s, published } = service();
    const seed = seedDoc("T", "Hello", "lin-aaaaaaaa");
    let r = await s.process(msg("join", { update: seed, state: Y.encodeStateVector(new Y.Doc()) }), { practitioner: "ann" });
    expect(docParams(r).get("fresh")?.valueBoolean).toBe(true);
    // Ann types.
    const a = new Y.Doc(); Y.applyUpdate(a, seed);
    const sv = Y.encodeStateVector(a); a.getText("markdown").insert(5, " world");
    await s.process(msg("update", { update: Y.encodeStateAsUpdate(a, sv) }), { practitioner: "ann" });
    expect(published.at(-1).attrs.doc).toBe(DOC);
    // Bob opens a fresh copy (another lineage): he gets everything.
    r = await s.process(JSON.stringify(docBundle({ code: "join", doc: DOC, session: "tab-bbbbbbbb", lineage: "lin-bbbbbbbb", update: seedDoc("T", "Hello", "lin-bbbbbbbb") })), { practitioner: "bob" });
    const b = new Y.Doc(); Y.applyUpdate(b, fromBase64(docParams(r).get("update").valueBase64Binary));
    expect(b.getText("markdown").toString()).toBe("Hello world");
    expect(docParams(r).get("lineage").valueString).toBe("lin-aaaaaaaa");
    expect(await err(s.process(JSON.stringify(docBundle({ code: "update", doc: DOC, session: "tab-bbbbbbbb", lineage: "lin-bbbbbbbb", update: Y.encodeStateAsUpdate(b) })), { practitioner: "bob" }))).toBe(409);
    expect(s.contributorsOf(DOC)).toEqual(["ann"]);
  });

  test("a rejoin of the same lineage syncs both ways (offline typing reaches the others)", async () => {
    const { s, published } = service();
    const seed = seedDoc("T", "abc", "lin-aaaaaaaa");
    await s.process(msg("join", { update: seed }), { practitioner: "ann" });
    const a = new Y.Doc(); Y.applyUpdate(a, seed);
    a.getText("markdown").insert(3, "def"); // typed while the stream was down
    const before = published.length;
    const r = await s.process(msg("join", { update: Y.encodeStateAsUpdate(a), state: Y.encodeStateVector(a) }), { practitioner: "ann" });
    expect(docParams(r).get("fresh")?.valueBoolean).toBe(false);
    expect(published.length).toBe(before + 1); // the offline typing, passed on
    expect(s.session(DOC)?.text).toBe("abcdef");
  });

  test("permission, shape and cursor names", async () => {
    const { s, published } = service();
    expect(await err(s.process(msg("join", { update: seedDoc("T", "x", "lin-aaaaaaaa") }), {}))).toBe(401);
    expect(await err(s.process(msg("join", { update: seedDoc("T", "x", "lin-aaaaaaaa") }), { practitioner: "reader" }))).toBe(403);
    expect(await err(s.process(msg("update", { update: new Uint8Array([1, 2, 3]) }), { practitioner: "ann" }))).toBe(409); // no session yet
    await s.process(msg("join", { update: seedDoc("T", "x", "lin-aaaaaaaa") }), { practitioner: "ann" });
    expect(await err(s.process(msg("update", { update: new Uint8Array([255, 255, 255, 255, 7]) }), { practitioner: "ann" }))).toBe(422);
    // Awareness claiming another name is stamped with the sender's.
    const { Awareness, encodeAwarenessUpdate } = await import("y-protocols/awareness");
    const aw = new Awareness(new Y.Doc());
    aw.setLocalState({ user: { name: "Not Ann", color: "#123" }, editor: true });
    await s.process(msg("awareness", { update: encodeAwarenessUpdate(aw, [aw.clientID]) }), { practitioner: "ann" });
    const out = new Awareness(new Y.Doc());
    const { applyAwarenessUpdate } = await import("y-protocols/awareness");
    const sent = published.at(-1).data.entry[1].resource.parameter.find((p: any) => p.name === "update").valueBase64Binary;
    applyAwarenessUpdate(out, fromBase64(sent), "remote");
    expect(out.getStates().get(aw.clientID)?.user).toEqual({ name: "ANN", color: "#123", who: "ann" });
    aw.destroy(); out.destroy();
  });

  test("a deleted draft with no one editing drops the session and its contributors", async () => {
    const { s } = service();
    await s.process(msg("join", { update: seedDoc("T", "x", "lin-aaaaaaaa") }), { practitioner: "ann" });
    const { Awareness, encodeAwarenessUpdate, removeAwarenessStates } = await import("y-protocols/awareness");
    const aw = new Awareness(new Y.Doc());
    removeAwarenessStates(aw, [aw.clientID], "leave");
    await s.process(msg("awareness", { update: encodeAwarenessUpdate(aw, [aw.clientID]) }), { practitioner: "ann" }); // left
    s.forget(DOC);
    expect(s.session(DOC)).toBeUndefined();
    aw.destroy();
  });
});
