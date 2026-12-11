// bun test src/connectathon
// The round-trip tests read the extracted Confluence data in data/connectathon/ (gitignored, so
// they are skipped where it is absent). The $validate test needs the test HAPI server
// (CONNECTATHON_FHIR, default http://localhost:8090/fhir) and is skipped when it is down.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { buildItems, responseFrom, stateFromResponse } from "../forms/model";
import { checkForm } from "../forms/tree";
import { exampleParticipation } from "./examples";
import { emptyTrack, eventFromResponse, eventResponse, participantFromResponse, realRoles, splitFirstSentence, trackFromResponse, trackResponse, type Track } from "./model";
import { eventPageQuestionnaire, participationQuestionnaire, PP, trackPageQuestionnaire } from "./questionnaires";
import { eventFromSource, smartImagingEvent, smartImagingTrack, trackFromSource } from "./source";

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

// ---------- forms ----------
describe("questionnaires", () => {
  const t: Track = { ...emptyTrack("Example track"), roles: [{ name: "Client" }, { name: "Server" }, { name: "Client" }], scenarios: [{ name: "Read a patient", roles: [], steps: [] }, { name: "Search", roles: [], steps: [] }] };

  test("every generated form passes the builder's checks", () => {
    for (const q of [eventPageQuestionnaire(["e"]), trackPageQuestionnaire(templates.trackTemplate, ["e"]), participationQuestionnaire("trk", t)]) {
      expect({ id: q.id, problems: checkForm(q) }).toEqual({ id: q.id, problems: [] });
      expect(q.url).toBe(`https://jirafhir.exe.xyz/fhir/Questionnaire/${q.id}`);
    }
  });

  test("participation choices are the track's roles and scenarios, with unique stable codes", () => {
    const q = participationQuestionnaire("trk", t);
    const roles = q.item!.find((i) => i.linkId === PP.roles)!;
    expect(roles.type).toBe("choice");
    expect(roles.answerOption!.map((o) => o.valueCoding!.code)).toEqual(["client", "server", "client-2"]);
    expect(q.useContext![0].valueReference.reference).toBe("Group/trk");
    // no roles yet -> free text
    const q2 = participationQuestionnaire("trk", emptyTrack("Empty"));
    expect(q2.item!.find((i) => i.linkId === PP.roles)!.type).toBe("string");
  });

  test.skipIf(!hasData)("track page has every template field", () => {
    const q = trackPageQuestionnaire(templates.trackTemplate);
    const ids = new Set<string>();
    const walk = (is: any[] = []) => is.forEach((i) => { ids.add(i.linkId); walk(i.item); });
    walk(q.item);
    const templateIds = templates.trackTemplate.fields.map((f: any) => f.linkId === "kickoff" ? "kickoff" : f.linkId);
    for (const id of templateIds) expect(ids.has(id)).toBe(true);
    for (const id of ["kickoff.date", "kickoff.link", "kickoff.recording", "leads.name", "leads.email", "leads.org", "scenarios.steps.successCriteria", "roles.status"]) expect(ids.has(id)).toBe(true);
  });

  test.skipIf(!up || !hasData)("HAPI $validate accepts every generated form", async () => {
    const forms = [eventPageQuestionnaire(), trackPageQuestionnaire(templates.trackTemplate), participationQuestionnaire("trk", t)];
    for (const q of forms) {
      const { useContext: _u, ...body } = q; // the test Group may not exist on the server
      const oo: any = await (await fetch(`${BASE}/Questionnaire/$validate`, { method: "POST", headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" }, body: JSON.stringify(body) })).json();
      const errors = (oo.issue || []).filter((i: any) => i.severity === "error" || i.severity === "fatal");
      expect({ id: q.id, errors: errors.map((i: any) => i.diagnostics) }).toEqual({ id: q.id, errors: [] });
    }
  }, 30000);
});

// ---------- mapping ----------
describe.skipIf(!hasData)("mapping round trips", () => {
  const qTrack = trackPageQuestionnaire(templates.trackTemplate);
  const qEvent = eventPageQuestionnaire();

  test("every Connectathon 44 track page: Track -> response -> Track, and through the fill engine", () => {
    for (const x of tracksJson.tracks) {
      const t = trackFromSource(x, templates);
      const qr = trackResponse(qTrack, t, "g");
      expect(trackFromResponse(qr)).toEqual(t);
      // The form UI reads a response into its fill state and writes it back unchanged.
      expect(buildItems(qTrack, stateFromResponse(qTrack, qr))).toEqual(qr.item!);
    }
  });

  test("SMART Imaging track and both event pages round-trip", () => {
    const t = smartImagingTrack(smart);
    expect(trackFromResponse(trackResponse(qTrack, t, "g"))).toEqual(t);
    expect(t.roles.length).toBe(8);
    expect(t.roles.every((r) => r.status === "proposed")).toBe(true);
    for (const e of [eventFromSource(eventJson), smartImagingEvent(smart)]) expect(eventFromResponse(eventResponse(qEvent, e, "g"))).toEqual(e);
  });
});

// ---------- the track page's template rows ----------
describe.skipIf(!hasData)("Connectathon 44 track pages", () => {
  const qTrack = trackPageQuestionnaire(templates.trackTemplate);
  const tracks = tracksJson.tracks.map((x: any) => ({ id: x.confluencePageId as string, t: trackFromResponse(trackResponse(qTrack, trackFromSource(x, templates), "g")) }));
  test("26 tracks", () => expect(tracks.length).toBe(26));
  test("placeholder roles do not count as roles", () => {
    const ohia = tracks.find((x: any) => x.id === "498539107")!.t;
    expect(ohia.roles.length).toBe(1);
    expect(realRoles(ohia).length).toBe(0);
  });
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
  const t = smartImagingTrack(smart);
  const qP = participationQuestionnaire("sia", t);
  const parts = exampleParticipation().map((e) => participantFromResponse({ ...responseFrom(qP, e.values), id: e.id, authored: e.authored, author: { reference: `Practitioner/${e.author}` } }));
  test("4 example systems whose roles resolve to the form's options", () => {
    expect(parts.length).toBe(4);
    expect(parts.every((p) => p.example)).toBe(true);
    for (const p of parts) for (const c of p.roles) expect(c.code).toBeTruthy();
    expect(new Set(parts.map((p) => p.org)).size).toBe(3);
  });
});
