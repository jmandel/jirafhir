import { describe, expect, test } from "bun:test";
import { embedsOf, mentionsOf, namedInEmbed, pageLinksOf, renameRefs, sectionText, splitBlocks, transclusionsOf } from "./model";
import { parseWhen, parseWindow, propSchema, readProps, typeProp, propExtension, propsOf, didYouMean, renamePropLabel } from "./properties";
import { actionItems, assignIds, checklistItems, tickInMarkdown, actionExtension, actionsOf } from "./checklist";
import { resolveEmbed, resultCsv, type IO, type ResolveCtx } from "./resolve";
import { stampPage } from "./stamp";
import { compileQuery, parseQuery } from "../query";
import { pageComposition, markdownToSections } from "../wiki/model";
import { renderBlocks } from "./render";

const users = [{ id: "u-anne", name: "Anne Example", login: "anne" }, { id: "u-bob", name: "Bob Builder", login: "bob" }];
const person = (h: string) => users.find((u) => u.login === h.replace(/^@/, "") || u.name.toLowerCase() === h.toLowerCase())?.id;

describe("blocks: parsing", () => {
  const md = [
    "Intro with @anne and [[Other page#Scope]].",
    "",
    "```pages",
    "from template \"Track page\"",
    "Status = Scheduled",
    "ORDER BY Kickoff DESC",
    "show title, Leads, Kickoff",
    "```",
    "",
    "![[Antitrust statement]]",
    "",
    "```js",
    "![[not a transclusion]] @nobody",
    "```",
    "",
    "```issues",
    "space = SIA AND form = \"Bug report\"",
    "```",
  ].join("\n");
  test("live lists: kind, query lines ANDed, ORDER BY, show line with offsets", () => {
    const es = embedsOf(md);
    expect(es.map((e) => e.kind)).toEqual(["pages", "issues"]);
    expect(es[0].query).toBe(`(from template "Track page") AND (Status = Scheduled)`);
    expect(es[0].order).toBe("ORDER BY Kickoff DESC");
    expect(es[0].show).toEqual(["title", "Leads", "Kickoff"]);
    for (const s of es[0].showSpans!) expect(md.slice(s.from, s.to)).toBe(s.name);
    expect(md.slice(es[0].bodyFrom, es[0].bodyTo)).toBe(es[0].body);
  });
  test("transclusions only on their own line, never inside other code", () => {
    expect(transclusionsOf(md).map((t) => t.ref)).toEqual(["Antitrust statement"]);
    expect(splitBlocks(md).map((b) => b.type)).toEqual(["md", "embed", "md", "transclude", "md", "embed"]);
  });
  test("links, mentions and names outside code", () => {
    expect(pageLinksOf(md)).toEqual([{ ref: "Other page#Scope", page: "Other page", section: "Scope" }]);
    expect(mentionsOf(md)).toEqual(["anne"]);
    expect(namedInEmbed(embedsOf(md)[0])).toEqual([{ kind: "template", name: "Track page" }]);
    expect(namedInEmbed(embedsOf(md)[1])).toEqual([{ kind: "form", name: "Bug report" }]);
  });
  test("renaming a page rewrites its references, sections kept", () => {
    expect(renameRefs("See [[Old#A]] and ![[old]] but not [[Older]].", "Old", "New")).toBe("See [[New#A]] and ![[New]] but not [[Older]].");
  });
  test("a section by title, sub-sections included", () => {
    const secs = markdownToSections("Intro\n\n## Roles\n\nText\n\n### Client\n\nDoes things\n\n## Scope\n\nWide");
    expect(sectionText(secs, "scope")).toBe("Wide");
    expect(sectionText(secs, "Roles")).toBe("Text\n\n### Client\n\nDoes things");
    expect(sectionText(secs, "Client")).toBe("Does things");
    expect(sectionText(secs, "Nope")).toBeUndefined();
  });
});

describe("the query language: page scopes", () => {
  test("scopes parse as clauses", () => {
    expect(parseQuery(`under this page AND in this space AND from template "Track page"`).root).toEqual({ kind: "and", items: [
      { kind: "clause", field: "under", op: "=", values: ["this page"] },
      { kind: "clause", field: "space", op: "=", values: ["this space"] },
      { kind: "clause", field: "template", op: "=", values: ["Track page"] },
    ] });
  });
  test("issues: `in this space` is the page's space; page scopes are refused", () => {
    const ctx = { me: "u-me", thisSpace: "sia", userByName: (s: string) => s, sprintByName: (s: string) => s, issueIdByKey: () => undefined };
    expect(compileQuery("in this space AND status != Done", ctx).query).toContain("group-identifier=SIA");
    expect(() => compileQuery("under this page", ctx)).toThrow(/pages list/);
    expect(() => compileQuery("in this space", { ...ctx, thisSpace: undefined })).toThrow(/page in a space/);
  });
});

describe("page properties", () => {
  const schema = propSchema([
    "- Type: <!-- choice: Test an IG | Education -->",
    "- Kickoff: <!-- date-time; within Dec 8–18, 2026 -->",
    "- Leads: <!-- people -->",
    "- Size: <!-- number -->",
    "- Spec: <!-- link -->",
    "- Notes:",
  ].join("\n"));
  test("a template declares keys and types in hints (no hint: text)", () => {
    expect(schema.map((d) => [d.key, d.type])).toEqual([["type", "choice"], ["kickoff", "date-time"], ["leads", "people"], ["size", "number"], ["spec", "link"], ["notes", "text"]]);
    expect(schema[1].within).toEqual({ start: "2026-12-08", end: "2026-12-18" });
    expect(parseWindow("2026-12-08 – 2026-12-18")).toEqual({ start: "2026-12-08", end: "2026-12-18" });
    expect(parseWindow("Dec 28 – Jan 3, 2027")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  });
  test("values are typed; what does not fit is kept as text and flagged", () => {
    const md = ["- Type: test an ig", "- Kickoff: 2026-12-09 12:00 PM ET", "- Leads: @anne, Bob Builder", "- Size: twelve", "- Spec: [IG](https://example.org/ig)", "- Track Kick off: Dec 9", "- Notes: anything"].join("\n");
    const { values, unknown } = readProps(md, schema, { person });
    const by = Object.fromEntries(values.map((v) => [v.key, v]));
    expect(by.type).toMatchObject({ ok: true, choice: "Test an IG", index: ["test-an-ig"] });
    expect(by.kickoff).toMatchObject({ ok: true, date: "2026-12-09T12:00:00-05:00", index: ["2026-12-09"] });
    expect(by.leads).toMatchObject({ ok: true, people: ["u-anne", "u-bob"] });
    expect(by.size).toMatchObject({ ok: false, problem: "Not a number", text: "twelve" });
    expect(by.spec.link).toEqual({ label: "IG", url: "https://example.org/ig" });
    expect(unknown).toEqual([{ label: "Track Kick off", line: 5, suggestion: "Kickoff" }]);
  });
  test("no template: any keys, plain text (a line's own hint may type it)", () => {
    const { values, unknown } = readProps("- Room: B12\n- When: 2027-01-05 <!-- date -->", undefined, { person });
    expect(unknown).toEqual([]);
    expect(values.map((v) => [v.key, v.type, v.ok])).toEqual([["room", "text", true], ["when", "date", true]]);
  });
  test("dates outside the window and times without a zone are soft warnings", () => {
    expect(typeProp(schema[1], "2026-12-20")).toMatchObject({ ok: true, warning: true, problem: "Outside 2026-12-08 – 2026-12-18" });
    expect(typeProp(schema[1], "2026-12-09 15:00")).toMatchObject({ ok: true, warning: true, date: "2026-12-09" });
    expect(parseWhen("Dec 7, 2026, 3:00 pm CST")?.dateTime).toBe("2026-12-07T15:00:00-06:00");
    expect(parseWhen("2026-07-01 09:30 ET")?.dateTime).toBe("2026-07-01T09:30:00-04:00");
    expect(parseWhen("tomorrow")).toBeUndefined();
  });
  test("stored as extensions and read back", () => {
    const vs = readProps("- Type: Education\n- Size: 3\n- Leads: @anne", schema, { person }).values;
    const back = propsOf({ extension: vs.map(propExtension) });
    expect(back.map((v) => [v.key, v.choice ?? v.number ?? v.people])).toEqual([["type", "Education"], ["size", 3], ["leads", ["u-anne"]]]);
    expect(propExtension(vs[0]).extension.find((x: any) => x.url === "index").valueCoding).toEqual({ system: "https://stoke.exe.xyz/fhir/property/type", code: "education" });
  });
  test("did you mean, and renaming a key keeps the values", () => {
    expect(didYouMean("Kick-off", ["Type", "Kickoff"])).toBe("Kickoff");
    expect(didYouMean("Venue", ["Type", "Kickoff"])).toBeUndefined();
    expect(renamePropLabel("- Kick off: 2026-12-09\n- Type: x", "Kick off", "Kickoff")).toBe("- Kickoff: 2026-12-09\n- Type: x");
  });
});

describe("action items", () => {
  const md = "- [ ] @anne Draft the charter by 2027-01-07\n- [x] @bob Book the room\n- [ ] nobody's\n```\n- [ ] @anne in code\n```";
  test("lines naming a person; plain checkboxes stay plain", () => {
    expect(checklistItems(md, person).length).toBe(3);
    expect(actionItems(md, person).map((i) => [i.owner, i.due, i.done])).toEqual([["u-anne", "2027-01-07", false], ["u-bob", undefined, true]]);
  });
  test("ids stay stable across edits: same text, else nearly the same text by the same owner", () => {
    let n = 0;
    const first = assignIds(actionItems(md, person), [], () => `id${++n}`);
    expect(first.map((x) => x.id)).toEqual(["id1", "id2"]);
    const edited = "- [x] @bob Book the room\n- [ ] @anne Draft the new charter by 2027-01-07\n- [ ] @anne Something new";
    const second = assignIds(actionItems(edited, person), first, () => `id${++n}`);
    expect(second.map((x) => [x.id, x.done])).toEqual([["id2", true], ["id1", false], ["id3", false]]);
  });
  test("stored and read back, with the owner+state index token", () => {
    const x = { id: "a", text: "@anne Draft", owner: "u-anne", done: false };
    expect(actionsOf({ extension: [actionExtension(x)] })).toEqual([{ ...x, due: undefined }]);
    expect(actionExtension(x).extension.at(-1).valueCoding).toEqual({ system: "https://stoke.exe.xyz/fhir/Practitioner/u-anne", code: "false" });
  });
  test("ticking edits that one line only", () => {
    expect(tickInMarkdown(md, "@bob Book the room", false)).toBe(md.replace("- [x] @bob", "- [ ] @bob"));
    expect(tickInMarkdown(md, "@anne in code", true)).toBeUndefined();
  });
});

describe("stamping", () => {
  test("properties, action items, references and mentions come from the Markdown", () => {
    const c = pageComposition({ id: "p1", title: "Minutes", space: "g1", author: "u-anne", sections: markdownToSections("Hi @bob\n\n## Properties\n\n- Status: Draft\n\n## Actions\n\n- [ ] @anne Send notes by 2027-01-02\n\n![[Antitrust statement]]") });
    const s = stampPage(c, { person, links: [{ type: "transcludes", target: "Composition/at", text: "Antitrust statement" }], newId: () => "x1" });
    const urls = s.extension.map((e: any) => e.url.split("/").pop());
    expect(urls).toEqual(["page-property", "action-item", "issue-link", "page-mention", "page-mention"]);
    expect(propsOf(s)[0]).toMatchObject({ key: "status", text: "Draft" });
    expect(actionsOf(s)[0]).toMatchObject({ id: "x1", owner: "u-anne", due: "2027-01-02", done: false });
    // Re-stamping the stamped page keeps the item's id and replaces (not adds to) what was derived.
    const again = stampPage(s, { person, links: [], prev: s, newId: () => "other" });
    expect(actionsOf(again)[0].id).toBe("x1");
    expect(again.extension.filter((e: any) => e.url.endsWith("/issue-link")).length).toBe(0);
  });
});

// ---------- the resolver against a fake server ----------
const page = (id: string, title: string, space: string, md: string, extra: any = {}) => {
  const c = pageComposition({ id, title, space, author: "u-anne", sections: markdownToSections(md), ...extra });
  return stampPage({ ...c, meta: { versionId: "1", lastUpdated: "2026-12-10T00:00:00Z" } }, { person, links: [], newId: () => `${id}-item` });
};
const tracks = [
  page("t1", "SMART Imaging", "g-sia", "## Properties\n\n- Kickoff: 2027-01-05\n- Leads: @anne\n- Status: Scheduled", { fromTemplate: "Composition/tpl/_history/2" }),
  page("t2", "FHIRcast", "g-fc", "## Properties\n\n- Kickoff: 2026-12-07\n- Leads: @bob\n- Status: Proposed\n\n## Notes\n\n- [ ] @anne Chase the IG by 2026-12-20", { fromTemplate: "Composition/tpl/_history/1" }),
  page("t3", "Other", "g-sia", "Nothing"),
];
function fakeIO(log: string[]): IO {
  return {
    async get(path: string) {
      log.push(path);
      const q = new URLSearchParams(path.split("?")[1] ?? "");
      if (path.startsWith("Composition?")) {
        let xs = tracks;
        const tpl = q.get("from-template:below");
        if (tpl) xs = xs.filter((c) => (c.extension || []).some((e: any) => e.url.endsWith("/from-template") && e.valueUri.startsWith(tpl)));
        const ao = q.get("action-owner-done");
        if (ao) xs = xs.filter((c) => actionsOf(c).some((a) => ao.split(",").includes(`https://stoke.exe.xyz/fhir/Practitioner/${a.owner}|${a.done}`)));
        if (q.get("type")?.includes("wiki-template")) return { entry: [{ resource: { id: "tpl", title: "Track page", subject: { reference: "Group/g-ev" } } }] };
        return { entry: xs.map((resource) => ({ resource })) };
      }
      return { entry: [] };
    },
  };
}
const ctx: ResolveCtx = { page: { id: "ev", space: "g-ev" }, spaces: [{ id: "g-sia", key: "SIA", name: "SMART Imaging" }, { id: "g-fc", key: "FC", name: "FHIRcast" }, { id: "g-ev", key: "EV", name: "Event" }], users, me: "u-anne" };
const embed = (md: string) => embedsOf(md)[0];

describe("live lists: the resolver", () => {
  test("pages from a template, columns are page properties, one search", async () => {
    const log: string[] = [];
    const r = await resolveEmbed(embed('```pages\nfrom template "Track page"\nshow title, Leads, Kickoff\n```'), ctx, fakeIO(log));
    expect(r.error).toBeUndefined();
    expect(r.rows.map((x) => x.cells.title.text)).toEqual(["FHIRcast", "SMART Imaging"]);
    expect(r.rows.map((x) => x.cells["property:leads"].text)).toEqual(["@bob", "@anne"]); // undeclared: plain text
    expect(log.filter((l) => l.startsWith("Composition?type=")).length).toBe(2); // the template's name, then the pages
    expect(r.searches[0]).toContain("from-template:below=Composition/tpl/_history/");
    expect(resultCsv(r)).toBe("Title,Leads,Kickoff\nFHIRcast,@bob,2026-12-07\nSMART Imaging,@anne,2027-01-05\n");
  });
  test("conditions on properties, OR and ORDER BY are checked on each row", async () => {
    const r = await resolveEmbed(embed("```pages\nStatus = Scheduled OR Kickoff < 2026-12-31\nORDER BY Kickoff DESC\nshow title\n```"), ctx, fakeIO([]));
    expect(r.rows.map((x) => x.cells.title.text)).toEqual(["SMART Imaging", "FHIRcast"]);
    const n = await resolveEmbed(embed("```pages\nin this space\n```"), { ...ctx, page: { id: "x", space: "g-sia" } }, fakeIO([]));
    expect(n.searches[0]).toContain("subject=Group/g-sia");
  });
  test("actions: owner and done narrow together; rows are items with their page", async () => {
    const r = await resolveEmbed(embed("```actions\nowner = me AND done = false\n```"), ctx, fakeIO([]));
    expect(r.searches[0]).toContain("action-owner-done=https://stoke.exe.xyz/fhir/Practitioner/u-anne|false");
    expect(r.rows.map((x) => [x.cells.item.text, x.cells.owner.text, x.cells.due.text, x.cells.page.text])).toEqual([["Chase the IG", "Anne Example", "2026-12-20", "FHIRcast"]]);
  });
  test("mistakes come back as errors and notes, never thrown", async () => {
    expect((await resolveEmbed(embed("```forms\ncolour = red\n```"), ctx, fakeIO([]))).error).toMatch(/Unknown field “colour”/);
    expect((await resolveEmbed(embed("```pages\nunder this page AND space = NOPE\n```"), ctx, fakeIO([]))).error).toBe("No space “NOPE”");
    expect((await resolveEmbed(embed("```issues\nshow key, colour\n```"), ctx, { get: async () => ({ entry: [] }) })).notes[0]).toMatch(/Unknown column “colour”/);
  });
  test("a whole page: lists and transclusions resolved together", async () => {
    const io: IO = { async get(p) { if (p.startsWith("Composition?title:exact")) return { entry: [{ resource: page("at", "Antitrust statement", "g-ev", "## Scope\n\nBe nice.") }] }; return fakeIO([]).get(p); } };
    const out = await renderBlocks('```pages\nfrom template "Track page"\n```\n\n![[Antitrust statement#Scope]]\n\n![[Nowhere]]', { id: "ev", subject: { reference: "Group/g-ev" } }, ctx, io);
    expect(out.embeds[0].result.rows.length).toBe(2);
    expect(out.transclusions.map((t) => t.markdown ?? t.missing)).toEqual(["Be nice.", "No page “Nowhere”"]);
  });
});
