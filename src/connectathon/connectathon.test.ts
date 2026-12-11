// bun test src/connectathon
// The round-trip tests read the extracted Confluence data in data/connectathon/ (gitignored, so
// they are skipped where it is absent). The $validate test needs the test HAPI server
// (CONNECTATHON_FHIR, default http://localhost:8090/fhir) and is skipped when it is down.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { responseFrom } from "../forms/model";
import { checkForm } from "../forms/tree";
import { compositionToPage, entryNames, markdownToSections, pageComposition, sectionOf, sectionsToMarkdown, stripHints, type Page, type Section } from "../wiki/model";
import { exampleParticipation } from "./examples";
import { participantFromResponse, splitFirstSentence, type Track } from "./model";
import { participationQuestionnaire, PP } from "./questionnaires";
import { eventSections, keyDatesOf, kickoffOf, participationFromPage, trackPageView, trackSections, trackTemplateSections } from "./pages";
import { eventFromSource, smartImagingTrack, trackFromSource } from "./source";

// ---------- data ----------
function findData(): string | undefined {
  for (let d = dirname(new URL(import.meta.url).pathname); d !== "/"; d = dirname(d)) if (existsSync(join(d, "data/connectathon/tracks.json"))) return join(d, "data/connectathon");
}
const DATA = process.env.CONNECTATHON_DATA ?? findData();
const load = (f: string) => JSON.parse(readFileSync(join(DATA!, f), "utf8"));
const hasData = Boolean(DATA && existsSync(join(DATA, "tracks.json")));
const templates = hasData ? load("templates.json") : {};
const tracksJson = hasData ? load("tracks.json") : { tracks: [] };
const eventJson = hasData ? load("event.json") : {};
const smart = hasData ? load("smart-imaging.json") : {};

const BASE = process.env.CONNECTATHON_FHIR ?? "http://localhost:8090/fhir";
const up = await fetch(`${BASE}/metadata?_summary=true`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok).catch(() => false);

// ---------- the sign-up form ----------
describe("participation form", () => {
  const q = participationQuestionnaire("trk", "Example track", ["Client", "Server", "Client"], ["Read a patient", "Search"]);

  test("passes the builder's checks", () => {
    expect(checkForm(q)).toEqual([]);
    expect(q.url).toBe(`https://jirafhir.exe.xyz/fhir/Questionnaire/${q.id}`);
  });

  test("choices are the track's roles and scenarios, with unique stable codes", () => {
    const roles = q.item!.find((i) => i.linkId === PP.roles)!;
    expect(roles.type).toBe("choice");
    expect(roles.answerOption!.map((o) => o.valueCoding!.code)).toEqual(["client", "server", "client-2"]);
    expect(q.useContext![0].valueReference.reference).toBe("Group/trk");
    // no roles yet -> free text
    const q2 = participationQuestionnaire("trk", "Empty", [], []);
    expect(q2.item!.find((i) => i.linkId === PP.roles)!.type).toBe("string");
  });

  test("from a page: the ### entries under Roles and Scenarios; free text without those headings", () => {
    const md = "Intro\n\n## Roles\n\n### Client\nReads.\n\n### Server\n\n## Scenarios\n\n### Read a patient\n";
    const p = participationFromPage("trk", { title: "T", sections: markdownToSections(md) });
    expect(p.item!.find((i) => i.linkId === PP.roles)!.answerOption!.map((o) => o.valueCoding!.display)).toEqual(["Client", "Server"]);
    expect(p.item!.find((i) => i.linkId === PP.scenarios)!.answerOption!.map((o) => o.valueCoding!.display)).toEqual(["Read a patient"]);
    const none = participationFromPage("trk", { title: "T", sections: markdownToSections("Just text\n\n## Notes\n\nNothing") });
    expect(none.item!.find((i) => i.linkId === PP.roles)!.type).toBe("string");
  });

  test.skipIf(!up)("HAPI $validate accepts it", async () => {
    const { useContext: _u, ...body } = q; // the test Group may not exist on the server
    const oo: any = await (await fetch(`${BASE}/Questionnaire/$validate`, { method: "POST", headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" }, body: JSON.stringify(body) })).json();
    expect((oo.issue || []).filter((i: any) => i.severity === "error" || i.severity === "fatal").map((i: any) => i.diagnostics)).toEqual([]);
  }, 30000);
});

// ---------- pages ----------
describe.skipIf(!hasData)("track and event pages", () => {
  const tracks: { id: string; t: Track; url: string }[] = tracksJson.tracks.map((x: any) => ({ id: x.confluencePageId as string, t: trackFromSource(x, templates), url: x.url as string }));
  const asPage = (sections: Section[]): Page => compositionToPage(pageComposition({ id: "p", title: "T", space: "g", sections }));

  test("26 tracks; every page survives Composition and Markdown round trips", () => {
    expect(tracks.length).toBe(26);
    for (const { t, url } of tracks) {
      const sections = trackSections(t, { confluenceUrl: url });
      const p = asPage(sections);
      const md = sectionsToMarkdown(p.sections);
      expect(sectionsToMarkdown(markdownToSections(md))).toBe(md);
      // The sign-up choices are the role and scenario names.
      expect(entryNames(sectionOf(p, "roles"))).toEqual(t.roles.filter((r) => r.name && !/^Role \d+ Name:?$/.test(r.name)).map((r) => r.name.trim()));
    }
  });

  test("an unfilled template row is a hint, not a role", () => {
    const ohia = tracks.find((x: any) => x.id === "498539107")!;
    const p = asPage(trackSections(ohia.t));
    expect(entryNames(sectionOf(p, "roles"))).toEqual([]);
    expect(sectionOf(p, "roles")!.markdown).toContain("<!--");
    expect(trackPageView(p).roles).toEqual([]);
  });

  test("the view reads summary, links (kickoff date), roles and scenarios", () => {
    const pct = tracks.find((x: any) => x.id === "498545176")!;
    const p = asPage(trackSections(pct.t, { confluenceUrl: pct.url }));
    const v = trackPageView(p);
    expect(v.summary).toBe(pct.t.shortDescription);
    expect(v.links[0]).toMatch(/^\[Spec\]\(/);
    expect(v.links.at(-1)).toBe(`[Confluence page](${pct.url})`);
    expect(kickoffOf(p)).toBe(pct.t.kickoff.date);
    expect(v.roles.map((r) => r.title)).toEqual(pct.t.roles.map((r) => r.name));
    expect(v.scenarios.length).toBe(pct.t.scenarios.length);
    expect(v.details?.markdown).toContain("### Kickoff call");
  });

  test("SMART Imaging: 8 proposed roles", () => {
    const p = asPage(trackSections(smartImagingTrack(smart)));
    expect(entryNames(sectionOf(p, "roles")).length).toBe(8);
    expect(sectionOf(p, "roles")!.sections!.every((r) => r.markdown.includes("<!-- Status: proposed"))).toBe(true);
  });

  test("event key dates: dated items in order, with their Join links", () => {
    const e = eventFromSource(eventJson);
    const ds = keyDatesOf(asPage(eventSections(e)));
    expect(ds.length).toBe(e.keyDates.length);
    expect(ds.filter((d) => d.start).map((d) => d.start)).toEqual(e.keyDates.filter((d) => d.start).map((d) => d.start!.slice(0, 10)).sort());
    expect(ds.filter((d) => /\[Join\]/.test(d.text)).length).toBe(e.keyDates.filter((d) => d.link).length);
  });

  test("the track template has the page's headings and only hints as text", () => {
    const tpl = trackTemplateSections(templates.trackTemplate);
    expect(tpl.filter((s) => s.title).map((s) => s.title)).toEqual(trackSections(tracks[0].t, { confluenceUrl: "https://x" }).filter((s) => s.title).map((s) => s.title));
    expect(stripHints(tpl[0].markdown)).toBe("");
  });

  test.skipIf(!up)("HAPI $validate accepts the pages (no errors)", async () => {
    const pages = [
      ...tracks.slice(0, 5).map(({ t, url }: any) => pageComposition({ title: "T", space: "g", sections: trackSections(t, { confluenceUrl: url }), author: "u-you" })),
      pageComposition({ title: "E", space: "g", sections: eventSections(eventFromSource(eventJson)), author: "u-you" }),
      pageComposition({ title: "Track page", space: "g", type: "wiki-template", sections: trackTemplateSections(templates.trackTemplate), author: "u-you" }),
    ];
    for (const c of pages) {
      const { subject: _s, author: _a, attester: _t, ...body } = c; // the test Group and person may not exist
      const oo: any = await (await fetch(`${BASE}/Composition/$validate`, { method: "POST", headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" }, body: JSON.stringify({ ...body, author: [{ display: "Someone" }] }) })).json();
      expect((oo.issue || []).filter((i: any) => i.severity === "error" || i.severity === "fatal").map((i: any) => i.diagnostics)).toEqual([]);
    }
  }, 60000);
});

// ---------- first sentences ----------
describe("splitFirstSentence", () => {
  test("ends at the first full stop, not after an abbreviation", () => {
    expect(splitFirstSentence("Dr. Patricia Primary recommends an MRI. Eve visits Dr. Curie.")).toEqual(["Dr. Patricia Primary recommends an MRI.", "Eve visits Dr. Curie."]);
    expect(splitFirstSentence("Picks a role, e.g. a client. Then tests.")).toEqual(["Picks a role, e.g. a client.", "Then tests."]);
  });
  test("ends at a line break; text without a stop is one sentence", () => {
    expect(splitFirstSentence("Objectives include:\nTesting forms")).toEqual(["Objectives include:", "Testing forms"]);
    expect(splitFirstSentence("Knowledge of the IG")).toEqual(["Knowledge of the IG", ""]);
    expect(splitFirstSentence(undefined)).toEqual(["", ""]);
  });
});

// ---------- the SMART Imaging example sign-ups ----------
describe.skipIf(!hasData)("SMART Imaging example sign-ups", () => {
  const qP = participationFromPage("sia", { title: "SMART Imaging Access", sections: trackSections(smartImagingTrack(smart)) });
  const parts = exampleParticipation().map((e) => participantFromResponse({ ...responseFrom(qP, e.values), id: e.id, authored: e.authored, author: { reference: `Practitioner/${e.author}` } }));
  test("4 example systems whose roles resolve to the form's options", () => {
    expect(parts.length).toBe(4);
    expect(parts.every((p) => p.example)).toBe(true);
    for (const p of parts) for (const c of p.roles) expect(c.code).toBeTruthy();
    expect(new Set(parts.map((p) => p.org)).size).toBe(3);
  });
});
