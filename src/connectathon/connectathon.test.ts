// bun test src/connectathon
// The readiness and round-trip tests read the extracted Confluence data in data/connectathon/
// (gitignored, so they are skipped where it is absent). The $validate test needs the test HAPI
// server (CONNECTATHON_FHIR, default http://localhost:8090/fhir) and is skipped when it is down.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { buildItems, responseFrom, stateFromResponse, type Questionnaire, type QuestionnaireResponse } from "../forms/model";
import { checkForm } from "../forms/tree";
import { exampleParticipation, exampleResults, EXAMPLE_SCENARIO, EXAMPLE_SYSTEM } from "./examples";
import {
  fmm2Check, latestResults, missingFmm2Fields, normalizeOrg, parseCoverage, participantFromResponse, reportOutPrefill, resolveResults,
  resultFromResponse, resultsMatrix, roster, scenarioOutcomes, type Participant, type Result,
} from "./fmm";
import { emptyTrack, eventDates, eventFromResponse, eventResponse, trackFromResponse, trackResponse, type Track } from "./model";
import {
  eventPageQuestionnaire, fmm2LinkIds, participationQuestionnaire, PP, reportOutQuestionnaire, resultQuestionnaire, RO, RP, trackPageQuestionnaire,
} from "./questionnaires";
import { readiness, realRoles, realScenarios, scenarioHasCriteria, staleFindings } from "./readiness";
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
    for (const q of [eventPageQuestionnaire(["e"]), trackPageQuestionnaire(templates.trackTemplate, ["e"]), reportOutQuestionnaire(templates.reportOutTemplate, ["e"]), participationQuestionnaire("trk", t), resultQuestionnaire("trk", t)]) {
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
    const r = resultQuestionnaire("trk", t);
    expect(r.item!.find((i) => i.linkId === RP.scenario)!.answerOption!.map((o) => o.valueCoding!.display)).toEqual(["Read a patient", "Search"]);
  });

  test.skipIf(!hasData)("track page has every template field; report-out marks every FMM 2 field", () => {
    const q = trackPageQuestionnaire(templates.trackTemplate);
    const ids = new Set<string>();
    const walk = (is: any[] = []) => is.forEach((i) => { ids.add(i.linkId); walk(i.item); });
    walk(q.item);
    const templateIds = templates.trackTemplate.fields.map((f: any) => f.linkId === "kickoff" ? "kickoff" : f.linkId);
    for (const id of templateIds) expect(ids.has(id)).toBe(true);
    for (const id of ["kickoff.date", "kickoff.link", "kickoff.recording", "leads.name", "leads.email", "leads.org", "scenarios.steps.successCriteria", "roles.status"]) expect(ids.has(id)).toBe(true);

    const ro = reportOutQuestionnaire(templates.reportOutTemplate);
    const fmm = new Set(fmm2LinkIds(ro));
    const fmmTemplate = templates.reportOutTemplate.fields.filter((f: any) => f.fmm2).map((f: any) => f.linkId);
    for (const id of fmmTemplate) expect([...fmm].some((x) => x === id || x.startsWith(`${id}.`))).toBe(true);
    expect(fmm.has(RO.coverage)).toBe(true);
    expect(fmm.has(RO.track)).toBe(false);
    // sections 1, 3-10; no section 2
    expect(ro.item!.map((i) => i.linkId)).toEqual(["header", "history", "s1", "s3", "s4", "s5", "s6-section", "s7", "s8-section", "s9-section", "s10"]);
  });

  test.skipIf(!up || !hasData)("HAPI $validate accepts every generated form", async () => {
    const forms = [eventPageQuestionnaire(), trackPageQuestionnaire(templates.trackTemplate), reportOutQuestionnaire(templates.reportOutTemplate), participationQuestionnaire("trk", t), resultQuestionnaire("trk", t)];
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

  test("event key dates", () => {
    const ev = eventDates(eventFromSource(eventJson));
    expect(ev).toEqual({ number: 44, start: "2027-01-12", end: "2027-01-14", proposalsDue: "2026-11-06", kickoffWindow: { start: "2026-12-08", end: "2026-12-18" }, titlePrefix: "2027-01" });
  });
});

// ---------- readiness on the imported data ----------
describe.skipIf(!hasData)("readiness on Connectathon 44 (docs/connectathon-research.md)", () => {
  const qTrack = trackPageQuestionnaire(templates.trackTemplate);
  const ev = hasData ? eventDates(eventFromSource(eventJson)) : {};
  // Through the stored form, as the app will see it.
  const tracks = tracksJson.tracks.map((x: any) => ({ id: x.confluencePageId as string, t: trackFromResponse(trackResponse(qTrack, trackFromSource(x, templates), "g")) }));
  const checks = tracks.map(({ id, t }: any) => ({ id, t, c: Object.fromEntries(readiness(t, ev, "2026-12-11").map((c) => [c.id, c])) }));
  const failing = (id: string) => checks.filter((x: any) => !x.c[id].ok).map((x: any) => x.id).sort();
  const count = (id: string) => failing(id).length;

  test("26 tracks", () => expect(tracks.length).toBe(26));
  test("kickoff: 10 of 26 have no date; 3 dated outside Dec 8-18; only 10 give a join link", () => {
    expect(count("kickoff-dated")).toBe(10);
    expect(count("kickoff-in-window") - count("kickoff-dated")).toBe(3);
    expect(failing("kickoff-in-window").filter((id: string) => !failing("kickoff-dated").includes(id))).toEqual(["504662061", "506659213", "515408082"]); // FHIRcast Dec 7, Eye Care Nov 23, FAST Consent 2027
    expect(26 - count("kickoff-link")).toBe(10);
  });
  test("recording: 4 of the 9 tracks whose kickoff fell before Dec 11 have posted one", () => {
    const due = checks.filter((x: any) => x.c["kickoff-recording"].severity !== "info");
    expect(due.length).toBe(9);
    expect(due.filter((x: any) => x.c["kickoff-recording"].ok).length).toBe(4);
  });
  test("roles and scenarios: 8 without roles, 3 without scenarios, 7 without any success criteria, 11 with criteria for every scenario", () => {
    expect(count("roles")).toBe(8);
    expect(failing("scenarios")).toEqual(["498539107", "504660034", "506660238"]); // OHIA, Burden Reduction, ACCESS
    expect(failing("scenarios").filter((id: string) => !failing("roles").includes(id))).toEqual(["504660034", "506660238"]); // roles but no scenarios
    expect(failing("roles").filter((id: string) => !failing("scenarios").includes(id)).length).toBe(7); // scenarios but no roles
    expect(tracks.filter(({ t }: any) => !realScenarios(t).some(scenarioHasCriteria)).length).toBe(7);
    expect(26 - count("success-criteria")).toBe(11);
  });
  test("template help text in 3 (OHIA, CDS Hooks, FHIR Testing)", () => expect(failing("no-template-text")).toEqual(["498539107", "504662051", "510232219"]));
  test("security missing in 15, expected participants in 9, work group in 5, a lead without email in 5", () => {
    expect(count("security")).toBe(15);
    expect(count("expected-participants")).toBe(9);
    expect(count("work-group")).toBe(5);
    expect(count("lead-emails")).toBe(5);
    expect(checks.find((x: any) => x.id === "498539127").c["lead-emails"].detail).toContain("Russ Ott"); // PIQI: no lead emails at all
  });
  test("TBD / to be confirmed / coming soon in 19", () => expect(count("no-tbd")).toBe(19));
  test("stale text: 8 of the research's 9 are detected by rule", () => {
    // Research: OHIA, PICSA, Gravity, Physical Activity, PDex, FAST Security, Clinical Reasoning, SAFR, EOM.
    // Not detected: SAFR, whose only "stale" sign is that its list of previous Connectathons stops at 2025-01
    // (a reviewer's judgement, not a rule that holds for other pages: PDex lists 2026-09 the same way).
    expect(failing("no-stale-text")).toEqual(["498539107", "498539120", "498545236", "498545271", "504660033", "504660281", "504662379", "506660245"]);
  });
  test("every failing check says what it found", () => {
    for (const x of checks) for (const c of Object.values(x.c) as any[]) expect(c.detail.length).toBeGreaterThan(0);
    const fs = checks.find((x: any) => x.id === "504660281").t;
    expect(staleFindings(fs, ev).map((f) => f.evidence)).toContain("kickoff material is from a previous event: “Previous Track Kick off Recording”");
  });
  test("placeholder roles do not count as roles", () => {
    const ohia = tracks.find((x: any) => x.id === "498539107").t;
    expect(ohia.roles.length).toBe(1);
    expect(realRoles(ohia).length).toBe(0);
  });
});

// ---------- roster and FMM 2 (synthetic) ----------
let n = 0;
const P = (org: string, system: string, extra: Partial<Participant> = {}): Participant => ({
  id: `p${++n}`, org, orgKey: normalizeOrg(org), system, affiliations: [], roles: [], scenarios: [], endpoints: [], example: false, status: "completed", independent: true, ...extra,
});
const R = (scenario: string, systems: string[], result: Result["result"], authored = "2027-01-21T10:00:00Z"): Result => ({
  id: `r${++n}`, scenario: { code: scenario, label: scenario }, systems, participants: [], unresolved: [], result, authored, example: false,
});
const track = (...scen: string[]): Track => ({ ...emptyTrack("T"), roles: [{ name: "Client" }, { name: "Server" }], scenarios: scen.map((s) => ({ name: s, roles: [], steps: [] })) });

describe("roster and FMM 2", () => {
  test("organization names normalize", () => {
    expect(normalizeOrg("Acme Health, Inc.")).toBe(normalizeOrg("ACME Health"));
    expect(normalizeOrg("Smith & Co (US)")).toBe("smith and");
  });

  test("three independent systems passing one scenario interoperate", () => {
    const ps = [P("A Corp", "A"), P("B LLC", "B"), P("C", "C")];
    const r = roster(track("read"), ps);
    expect(r.independentCount).toBe(3);
    const rs = resolveResults([R("read", ["A", "B"], "pass"), R("read", ["A", "C"], "pass")], ps);
    const o = scenarioOutcomes(track("read"), r, rs);
    expect(o[0].interoperated).toBe(true);
    expect(o[0].status).toBe("interoperated");
    const f = fmm2Check(r, o);
    expect(f.verdict).toBe("interoperated");
    expect(f.criteria.find((c) => c.id === "interoperated")!.ok).toBe(true);
    expect(f.criteria.find((c) => c.id === "attestation")!.ok).toBe(false);
  });

  test("same organization and declared affiliation count once", () => {
    const ps = [P("A Corp", "A1"), P("a corp.", "A2"), P("B", "B1"), P("C", "C1", { independent: false, affiliations: ["B1"] })];
    const r = roster(track("read"), ps);
    expect(r.independentCount).toBe(2);
    expect(r.groups.map((g) => g.members.length).sort()).toEqual([2, 2]);
    expect(r.flags.some((f) => /counted once/.test(f.message))).toBe(true);
    const o = scenarioOutcomes(track("read"), r, resolveResults([R("read", ["A1", "B1"], "pass"), R("read", ["A2", "C1"], "pass")], ps));
    expect(o[0].passing.length).toBe(4);
    expect(o[0].passingGroups.length).toBe(2);
    expect(o[0].interoperated).toBe(false);
  });

  test("a system that is not independent and names no affiliation is not counted", () => {
    const ps = [P("A", "A"), P("B", "B"), P("C", "C", { independent: false })];
    const r = roster(track("read"), ps);
    expect(r.independentCount).toBe(2);
    expect(r.flags[0].message).toContain("not counted");
    const o = scenarioOutcomes(track("read"), r, resolveResults([R("read", ["A", "B"], "pass"), R("read", ["B", "C"], "pass")], ps));
    expect(o[0].interoperated).toBe(false);
    expect(fmm2Check(r, o).verdict).toBe("not-met");
  });

  test("the latest result for the same combination wins; unknown systems are reported", () => {
    const ps = [P("A", "A"), P("B", "B"), P("C", "C")];
    const rs = resolveResults([R("read", ["A", "B"], "fail", "2027-01-21T10:00:00Z"), R("read", ["B", "A"], "pass", "2027-01-21T11:00:00Z"), R("read", ["A", "Zed"], "pass")], ps);
    expect(rs[2].unresolved).toEqual(["Zed"]);
    const latest = latestResults(rs);
    expect(latest.length).toBe(2);
    expect(latest.find((x) => x.unresolved.length === 0)!.result).toBe("pass");
    const r = roster(track("read", "search"), ps);
    const o = scenarioOutcomes(track("read", "search"), r, rs);
    expect(o.map((x) => x.status)).toEqual(["passed", "not-tested"]);
    const m = resultsMatrix(track("read", "search"), r, rs);
    expect(m.cells.filter((c) => c.result === "pass").length).toBe(1);
  });

  test("coverage parsing and a fully met check", () => {
    expect(parseCoverage("about 85%")).toBe(0.85);
    expect(parseCoverage("17 of 20")).toBe(0.85);
    expect(parseCoverage("most")).toBeUndefined();
    const ps = [P("A", "A"), P("B", "B"), P("C", "C")];
    const r = roster(track("read"), ps);
    const o = scenarioOutcomes(track("read"), r, resolveResults([R("read", ["A", "B", "C"], "pass")], ps));
    const q = reportOutQuestionnaire(templates.reportOutTemplate ?? {});
    const report = responseFrom(q, {
      s4: { [RO.coverage]: "85%", [RO.realisticData]: true, [RO.realisticDetail]: "Synthetic patients with real-world study sizes" },
      s10: { [RO.submit]: true, [RO.submitLink]: "https://example.org/fmg/1", [RO.attestation]: { [RO.attestConfirm]: true, [RO.attestName]: "A Lead", [RO.attestDate]: "2027-01-22" } },
    });
    const f = fmm2Check(r, o, report);
    expect(f.reasons).toEqual([]);
    expect(f.verdict).toBe("met");
  });

  test("FMM 2 fields are required only when a target FMM is 2 or higher", () => {
    const q = reportOutQuestionnaire(templates.reportOutTemplate ?? {});
    const none = missingFmm2Fields(q, responseFrom(q, {}));
    expect(none.required).toBe(false);
    const two = missingFmm2Fields(q, responseFrom(q, { s1: { [RO.artifacts]: [{ [`${RO.artifacts}.artifact`]: "IG", [`${RO.artifacts}.targetFmm`]: 2 }] } }));
    expect(two.required).toBe(true);
    if (hasData) expect(two.missing).toContain(RO.count);
  });
});

// ---------- the SMART Imaging example data ----------
describe.skipIf(!hasData)("SMART Imaging example: roster, matrix, FMM 2", () => {
  const t = smartImagingTrack(smart);
  const qP = participationQuestionnaire("sia", t), qR = resultQuestionnaire("sia", t);
  const parts = exampleParticipation().map((e) => participantFromResponse({ ...responseFrom(qP, e.values), id: e.id, authored: e.authored, author: { reference: `Practitioner/${e.author}` } }));
  const results = resolveResults(exampleResults().map((e) => resultFromResponse({ ...responseFrom(qR, e.values), id: e.id, authored: e.authored } as QuestionnaireResponse)), parts);
  const r = roster(t, parts);
  const o = scenarioOutcomes(t, r, results);
  const by = (label: string) => o.find((x) => x.scenario.label === label)!;

  test("example answers match the form's options (roles and scenarios resolve to codes)", () => {
    for (const p of parts) for (const c of [...p.roles, ...p.scenarios]) expect(c.code).toBeTruthy();
    for (const x of results) { expect(x.scenario.code).toBeTruthy(); expect(x.unresolved).toEqual([]); }
  });
  test("roster: 4 systems, 3 organizations, 3 independent", () => {
    expect(r.participants.length).toBe(4);
    expect(r.organizations.length).toBe(3);
    expect(r.independentCount).toBe(3);
    expect(r.roles.length).toBe(8);
  });
  test("scenarios: patient access interoperated; discovery and backend retrieval not yet", () => {
    expect(by(EXAMPLE_SCENARIO.patient).interoperated).toBe(true);
    expect(by(EXAMPLE_SCENARIO.discovery).status).toBe("passed");
    expect(by(EXAMPLE_SCENARIO.discovery).passingGroups.length).toBe(2);
    expect(by(EXAMPLE_SCENARIO.backend).passing.length).toBe(3);
    expect(by(EXAMPLE_SCENARIO.backend).passingGroups.length).toBe(2);
    expect(by(EXAMPLE_SCENARIO.restriction).status).toBe("partial");
    expect(o.filter((x) => x.status === "not-tested").length).toBe(3);
  });
  test("FMM 2: interoperated by the results, report-out items pending", () => {
    const f = fmm2Check(r, o);
    expect(f.verdict).toBe("interoperated");
    expect(f.criteria.filter((c) => !c.ok).map((c) => c.id)).toEqual(["scenario-coverage", "core-coverage", "realistic-data", "submitted", "attestation"]);
  });
  test("report-out prefill fills sections 3-5 from the roster and results", () => {
    const q = reportOutQuestionnaire(templates.reportOutTemplate);
    const values = reportOutPrefill(t, r, o, { eventName: "SMART Imaging Access Virtual Connectathon", date: "2027-01-21" });
    const qr = responseFrom(q, values);
    const s3 = qr.item!.find((i) => i.linkId === "s3")!;
    expect(s3.item!.filter((i) => i.linkId === RO.systems).length).toBe(4);
    expect(s3.item!.find((i) => i.linkId === RO.count)!.answer![0].valueInteger).toBe(3);
    expect(s3.item!.find((i) => i.linkId === RO.affiliated)!.answer![0].valueBoolean).toBe(true);
    const s5 = qr.item!.find((i) => i.linkId === "s5")!;
    expect(s5.item!.find((i) => i.linkId === RO.threeSystems)!.answer![0].valueBoolean).toBe(true);
    const lloydBackend = s3.item!.filter((i) => i.linkId === RO.systems).find((g) => g.item!.some((x) => x.answer?.[0]?.valueString?.startsWith(EXAMPLE_SYSTEM.lloydbotBackend)))!;
    expect(lloydBackend.item!.find((x) => x.linkId === RO.sysIndependent)!.answer![0].valueBoolean).toBe(false);
  });
});
