// Roster, results matrix and the FMM 2 check, computed from participation and result responses
// (docs/connectathon-design.md: "Roster", "Results matrix", "Report-out ... FMM 2 check").
//
// FMG credits FMM 2 when at least three independently developed systems interoperated, using about
// 80% or more of the core elements with semi-realistic data, and the results were reported to and
// accepted by FMG (templates.json#reportOutTemplate.fmm2Check). What the data can show is computed
// here (independent systems, who passed which scenario together, scenario coverage); what only the
// lead can state (core-element coverage, realistic data, submission, attestation) is read from the
// report-out response when there is one.
//
// Independence: systems of the same organization (after normalizing the name), or that name each
// other (or each other's organization) as affiliated, form one group and count once. A system that
// says it is not independently developed but names no affiliation is not counted (and is flagged).

import { answersByLinkId, answerText, valueOf, type Answer, type PrefillValues, type Questionnaire, type QuestionnaireResponse } from "../forms/model";
import type { Track } from "./model";
import { PP, RO, RP, fmm2LinkIds, trackOptions } from "./questionnaires";

export type ResultCode = "pass" | "partial" | "fail" | "not-tested";
export interface Choice { code?: string; label: string }
export interface Participant {
  id: string; org: string; orgKey: string; system: string; version?: string; independent?: boolean; affiliations: string[];
  roles: Choice[]; scenarios: Choice[]; endpoints: { url?: string; kind?: string; notes?: string }[];
  contact?: { name?: string; email?: string }; example: boolean; author?: string; authored?: string; status: QuestionnaireResponse["status"];
}
export interface Result {
  id: string; scenario: Choice; systems: string[]; participants: string[]; unresolved: string[]; result: ResultCode;
  notes?: string; recordedBy?: string; testedOn?: string; authored?: string; author?: string; example: boolean;
}

// ---------- reading responses ----------
const first = (m: Map<string, Answer[]>, linkId: string) => m.get(linkId)?.[0];
const text = (m: Map<string, Answer[]>, linkId: string) => { const a = first(m, linkId); return a ? answerText(a) || undefined : undefined; };
const choices = (m: Map<string, Answer[]>, linkId: string): Choice[] =>
  (m.get(linkId) || []).map((a) => (a.valueCoding ? { code: a.valueCoding.code, label: a.valueCoding.display ?? a.valueCoding.code } : { label: answerText(a) })).filter((c) => c.label);
const author = (qr: QuestionnaireResponse) => qr.author?.reference?.replace(/^Practitioner\//, "");

/** Repeating groups by linkId (top level only), each instance's answers flattened. */
function groups(qr: QuestionnaireResponse, linkId: string) {
  return (qr.item || []).filter((i) => i.linkId === linkId).map((g) => answersByLinkId({ resourceType: "QuestionnaireResponse", status: "completed", item: g.item }));
}

export function participantFromResponse(qr: QuestionnaireResponse): Participant {
  const m = answersByLinkId(qr);
  const org = text(m, PP.org) ?? "";
  const contact = groups(qr, PP.contact)[0];
  const indep = first(m, PP.independent);
  return {
    id: qr.id ?? "", org, orgKey: normalizeOrg(org), system: text(m, PP.system) ?? "", version: text(m, PP.version),
    independent: indep ? valueOf(indep) === true : undefined,
    affiliations: (m.get(PP.affiliation) || []).map(answerText).filter(Boolean),
    roles: choices(m, PP.roles), scenarios: choices(m, PP.scenarios),
    endpoints: groups(qr, PP.endpoints).map((g) => ({ url: text(g, PP.endpointUrl), kind: text(g, PP.endpointKind), notes: text(g, PP.endpointNotes) })),
    contact: contact ? { name: text(contact, PP.contactName), email: text(contact, PP.contactEmail) } : undefined,
    example: valueOf(first(m, PP.example) ?? {}) === true, author: author(qr), authored: qr.authored, status: qr.status,
  };
}

export function resultFromResponse(qr: QuestionnaireResponse): Result {
  const m = answersByLinkId(qr);
  const sc = choices(m, RP.scenario)[0] ?? { label: "" };
  const r = first(m, RP.result);
  return {
    id: qr.id ?? "", scenario: sc, systems: (m.get(RP.systems) || []).map((a) => a.valueReference?.reference ?? answerText(a)).filter(Boolean),
    participants: [], unresolved: [], result: ((r?.valueCoding?.code ?? "not-tested") as ResultCode),
    notes: text(m, RP.notes), recordedBy: text(m, RP.recordedBy), testedOn: text(m, RP.testedOn), authored: qr.authored, author: author(qr),
    example: valueOf(first(m, RP.example) ?? {}) === true,
  };
}

// ---------- organizations and independence ----------
const ORG_SUFFIX = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|ag|plc|bv|sa|pty|the)\b/g;
/** "Acme Health, Inc." and "ACME Health" are the same organization. */
export function normalizeOrg(s: string) {
  return s.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").replace(ORG_SUFFIX, " ").replace(/\s+/g, " ").trim();
}
const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export interface IndependenceGroup { id: string; label: string; members: string[]; counts: boolean; note?: string }
export interface Roster {
  participants: Participant[];
  /** The track's role names (columns), plus any role a participant chose that the track doesn't list. */
  roles: string[];
  /** participant id -> role names it plays. */
  plays: Record<string, string[]>;
  /** Distinct organizations (normalized), with how they were written. */
  organizations: { key: string; names: string[]; participants: string[] }[];
  groups: IndependenceGroup[];
  /** participant id -> its independence group id. */
  groupOf: Record<string, string>;
  independentCount: number;
  flags: { participant: string; message: string }[];
}

export function roster(track: Pick<Track, "roles">, participants: Participant[]): Roster {
  const ps = participants.filter((p) => p.status !== "entered-in-error" && p.status !== "stopped");
  // union-find over participants
  const parent = new Map(ps.map((p) => [p.id, p.id]));
  const find = (x: string): string => { while (parent.get(x) !== x) x = parent.get(x)!; return x; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const why = new Map<string, string[]>();
  const note = (id: string, s: string) => why.set(find(id), [...(why.get(find(id)) || []), s]);
  for (const a of ps) for (const b of ps) {
    if (a.id >= b.id) continue;
    if (a.orgKey && a.orgKey === b.orgKey) { union(a.id, b.id); note(a.id, `${a.system} and ${b.system} are both from ${a.org}`); }
  }
  for (const a of ps) for (const aff of a.affiliations) {
    const k = normalizeOrg(aff), n = normName(aff);
    for (const b of ps) if (b.id !== a.id && ((k && b.orgKey === k) || (n && normName(b.system) === n))) {
      union(a.id, b.id); note(a.id, `${a.system} is affiliated with ${aff}`);
    }
  }
  const flags: Roster["flags"] = [];
  const byRoot = new Map<string, Participant[]>();
  for (const p of ps) byRoot.set(find(p.id), [...(byRoot.get(find(p.id)) || []), p]);
  const groups: IndependenceGroup[] = [...byRoot.entries()].map(([root, members]) => {
    const notes = [...new Set([...(why.get(root) || []), ...members.flatMap((m) => why.get(m.id) || [])])];
    let counts = true;
    if (members.length === 1 && members[0].independent === false) {
      counts = false;
      flags.push({ participant: members[0].id, message: `${members[0].system} says it is not independently developed but names no affiliated participant; not counted` });
    }
    if (members.length > 1) for (const m of members) if (m.independent) flags.push({ participant: m.id, message: `${m.system} says it is independently developed, but ${notes[0] ?? "it is affiliated with another participant"}; counted once with them` });
    if (members.length === 1 && members[0].independent === undefined) flags.push({ participant: members[0].id, message: `${members[0].system} has not said whether it is independently developed` });
    return { id: root, label: members.map((m) => m.system).join(" + "), members: members.map((m) => m.id), counts, ...(notes.length ? { note: notes.join("; ") } : {}) };
  });
  const groupOf: Record<string, string> = {};
  for (const g of groups) for (const m of g.members) groupOf[m] = g.id;

  const roles = track.roles.map((r) => r.name).filter(Boolean);
  for (const p of ps) for (const r of p.roles) if (!roles.includes(r.label)) roles.push(r.label);
  const orgs = new Map<string, { key: string; names: string[]; participants: string[] }>();
  for (const p of ps) {
    const o = orgs.get(p.orgKey) ?? { key: p.orgKey, names: [], participants: [] };
    if (!o.names.includes(p.org)) o.names.push(p.org);
    o.participants.push(p.id);
    orgs.set(p.orgKey, o);
  }
  return {
    participants: ps, roles, plays: Object.fromEntries(ps.map((p) => [p.id, p.roles.map((r) => r.label)])),
    organizations: [...orgs.values()], groups, groupOf, independentCount: groups.filter((g) => g.counts).length, flags,
  };
}

// ---------- results ----------
/** Resolve each result's system names (or QuestionnaireResponse/<id> references) to participants. */
export function resolveResults(results: Result[], participants: Participant[]): Result[] {
  return results.map((r) => {
    const ids: string[] = [], unresolved: string[] = [];
    for (const s of r.systems) {
      const ref = /^QuestionnaireResponse\/(.+)$/.exec(s)?.[1];
      const p = ref ? participants.find((x) => x.id === ref) : participants.find((x) => normName(x.system) === normName(s)) ?? participants.find((x) => normName(`${x.system} ${x.version ?? ""}`) === normName(s));
      if (p) { if (!ids.includes(p.id)) ids.push(p.id); } else unresolved.push(s);
    }
    return { ...r, participants: ids, unresolved };
  });
}

/** The track's scenarios with the codes the Participation and Result forms use. */
export function trackScenarios(track: Pick<Track, "roles" | "scenarios">): Choice[] {
  return trackOptions(track, "").scenarios.map((o) => ({ code: o.valueCoding.code, label: o.valueCoding.display }));
}
const sameChoice = (a: Choice, b: Choice) => (a.code && b.code ? a.code === b.code : normName(a.label) === normName(b.label));

/** The latest result per (scenario, set of systems): re-testing the same combination replaces the earlier outcome. */
export function latestResults(results: Result[]): Result[] {
  const by = new Map<string, Result>();
  for (const r of [...results].sort((a, b) => (a.authored ?? "").localeCompare(b.authored ?? ""))) {
    by.set(`${r.scenario.code ?? normName(r.scenario.label)}|${[...r.participants, ...r.unresolved.map(normName)].sort().join(",")}`, r);
  }
  return [...by.values()];
}

export interface ScenarioOutcome {
  scenario: Choice; results: Result[];
  /** Participants in a passing result for this scenario. */
  passing: string[];
  /** Independence groups (counted ones) among them. */
  passingGroups: string[];
  interoperated: boolean;
  status: "interoperated" | "passed" | "partial" | "failed" | "not-tested";
}

export function scenarioOutcomes(track: Pick<Track, "roles" | "scenarios">, r: Roster, results: Result[]): ScenarioOutcome[] {
  const latest = latestResults(results);
  const scen = trackScenarios(track);
  for (const x of latest) if (x.scenario.label && !scen.some((s) => sameChoice(s, x.scenario))) scen.push(x.scenario);
  const counted = new Set(r.groups.filter((g) => g.counts).map((g) => g.id));
  return scen.map((s) => {
    const rs = latest.filter((x) => sameChoice(s, x.scenario));
    const passing = [...new Set(rs.filter((x) => x.result === "pass").flatMap((x) => x.participants))];
    const passingGroups = [...new Set(passing.map((p) => r.groupOf[p]).filter((g) => g && counted.has(g)))];
    const interoperated = passingGroups.length >= 3;
    const status: ScenarioOutcome["status"] = interoperated ? "interoperated" : passing.length ? "passed"
      : rs.some((x) => x.result === "partial") ? "partial" : rs.some((x) => x.result === "fail") ? "failed" : "not-tested";
    return { scenario: s, results: rs, passing, passingGroups, interoperated, status };
  });
}

/** Results matrix: per scenario, every pair of participants who signed up for it (or were tested in it), with the latest outcome that involved both. */
export interface PairCell { scenario: Choice; a: string; b: string; result?: ResultCode; resultId?: string; notes?: string }
export function resultsMatrix(track: Pick<Track, "roles" | "scenarios">, r: Roster, results: Result[]): { scenarios: Choice[]; cells: PairCell[] } {
  const latest = [...latestResults(results)].sort((a, b) => (b.authored ?? "").localeCompare(a.authored ?? ""));
  const scenarios = trackScenarios(track);
  const cells: PairCell[] = [];
  for (const s of scenarios) {
    const ids = r.participants.filter((p) => p.scenarios.some((c) => sameChoice(c, s)) || latest.some((x) => sameChoice(x.scenario, s) && x.participants.includes(p.id))).map((p) => p.id);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const hit = latest.find((x) => sameChoice(x.scenario, s) && x.participants.includes(ids[i]) && x.participants.includes(ids[j]));
      cells.push({ scenario: s, a: ids[i], b: ids[j], ...(hit ? { result: hit.result, resultId: hit.id, ...(hit.notes ? { notes: hit.notes } : {}) } : {}) });
    }
  }
  return { scenarios, cells };
}

// ---------- the FMM 2 check ----------
export interface Criterion { id: string; label: string; ok: boolean; detail: string; source: "results" | "report-out" }
export interface Fmm2Check {
  /** met: every criterion holds. interoperated: the results show >= 3 independent systems passing a scenario, report-out items are pending. not-met: they don't (yet). */
  verdict: "met" | "interoperated" | "not-met";
  criteria: Criterion[];
  reasons: string[];
  /** The scenario with the most independent passing systems. */
  best?: ScenarioOutcome;
}

/** "85%", "about 80 percent", "17 of 20" -> 0.85 / 0.8 / 0.85. */
export function parseCoverage(s?: string): number | undefined {
  if (!s) return undefined;
  const of = /(\d+(?:\.\d+)?)\s*(?:of|\/)\s*(\d+(?:\.\d+)?)/.exec(s);
  if (of && Number(of[2]) > 0) return Number(of[1]) / Number(of[2]);
  const pct = /(\d+(?:\.\d+)?)\s*(?:%|percent)/i.exec(s);
  return pct ? Number(pct[1]) / 100 : undefined;
}

export function fmm2Check(r: Roster, outcomes: ScenarioOutcome[], reportOut?: QuestionnaireResponse): Fmm2Check {
  const m = reportOut ? answersByLinkId(reportOut) : new Map<string, Answer[]>();
  const yes = (id: string) => valueOf(first(m, id) ?? {}) === true;
  const best = [...outcomes].sort((a, b) => b.passingGroups.length - a.passingGroups.length)[0];
  const interop = outcomes.filter((o) => o.interoperated);
  const withPass = outcomes.filter((o) => o.passing.length > 0);
  const cov = parseCoverage(text(m, RO.coverage));
  const label = (g: string) => r.groups.find((x) => x.id === g)?.label ?? g;
  const criteria: Criterion[] = [
    {
      id: "independent-systems", label: "At least three independently developed systems took part", ok: r.independentCount >= 3, source: "results",
      detail: `${r.independentCount} independent of ${r.participants.length} system${r.participants.length === 1 ? "" : "s"}` + (r.groups.some((g) => g.members.length > 1) ? ` (${r.groups.filter((g) => g.members.length > 1).map((g) => g.label).join("; ")} counted once)` : ""),
    },
    {
      id: "interoperated", label: "At least three independent systems passed the same scenario", ok: interop.length > 0, source: "results",
      detail: interop.length ? interop.map((o) => `${o.scenario.label}: ${o.passingGroups.map(label).join(", ")}`).join("; ")
        : best?.passingGroups.length ? `best so far: ${best.scenario.label} with ${best.passingGroups.length} (${best.passingGroups.map(label).join(", ")})` : "no passing results yet",
    },
    {
      id: "scenario-coverage", label: "Most scenarios passed by at least one combination", ok: outcomes.length > 0 && withPass.length / outcomes.length >= 0.8, source: "results",
      detail: `${withPass.length} of ${outcomes.length} scenarios have a pass; ${interop.length} with three or more independent systems`,
    },
    {
      id: "core-coverage", label: "About 80% or more of the core data elements exercised", ok: cov != null && cov >= 0.8, source: "report-out",
      detail: cov != null ? `report-out says ${text(m, RO.coverage)}` : "not stated in the report-out (s4 coverage)",
    },
    {
      id: "realistic-data", label: "Semi-realistic data and scenarios", ok: yes(RO.realisticData), source: "report-out",
      detail: first(m, RO.realisticData) ? (yes(RO.realisticData) ? text(m, RO.realisticDetail) ?? "yes" : "report-out says no") : "not stated in the report-out (s4)",
    },
    {
      id: "submitted", label: "Results submitted to FMG", ok: yes(RO.submit) && Boolean(text(m, RO.submitLink)), source: "report-out",
      detail: yes(RO.submit) ? (text(m, RO.submitLink) ? `submitted: ${text(m, RO.submitLink)}` : "marked as submitted, with no link") : "not submitted (s10)",
    },
    {
      id: "attestation", label: "Track lead attestation signed", ok: yes(RO.attestConfirm) && Boolean(text(m, RO.attestName)) && Boolean(text(m, RO.attestDate)), source: "report-out",
      detail: yes(RO.attestConfirm) ? `${text(m, RO.attestName) ?? "no name"}, ${text(m, RO.attestDate) ?? "no date"}` : "not signed (s10)",
    },
  ];
  const failing = criteria.filter((c) => !c.ok);
  const dataOk = criteria.filter((c) => c.source === "results" && c.id !== "scenario-coverage").every((c) => c.ok);
  return { verdict: !failing.length ? "met" : dataOk ? "interoperated" : "not-met", criteria, reasons: failing.map((c) => `${c.label}: ${c.detail}`), ...(best ? { best } : {}) };
}

/** FMM 2 questions of a report-out still empty; only required when an artifact's target FMM is 2 or higher. */
export function missingFmm2Fields(q: Questionnaire, qr: QuestionnaireResponse): { required: boolean; missing: string[] } {
  const m = answersByLinkId(qr);
  const targets = (m.get(`${RO.artifacts}.targetFmm`) || []).map((a) => Number(valueOf(a))).filter(Number.isFinite);
  const required = targets.some((t) => t >= 2);
  // Detail and "if fewer than three" questions are conditional; the template's Yes/No carries the evidence.
  const optional = new Set<string>([RO.changedDetail, RO.affiliatedDetail, RO.partial]);
  const missing = fmm2LinkIds(q).filter((id) => !optional.has(id) && !(m.get(id) || []).some((a) => answerText(a) !== ""));
  return { required, missing };
}

// ---------- report-out prefill ----------
/** Independently developed for the report's table: counted, and not merged with another participant. */
const soloCounted = (r: Roster, id: string) => { const g = r.groups.find((x) => x.id === r.groupOf[id]); return Boolean(g && g.counts && g.members.length === 1); };
export interface ReportContext { eventName?: string; trackPageUrl?: string; date?: string; preparedBy?: string }
/** Values for prefillState(reportOutQuestionnaire, ...): header, artifacts, section 3 from the roster, 4-5 from the results. */
export function reportOutPrefill(track: Track, r: Roster, outcomes: ScenarioOutcome[], ctx: ReportContext = {}): PrefillValues {
  const multi = r.groups.filter((g) => g.members.length > 1);
  const uncounted = r.groups.filter((g) => !g.counts);
  const tested = outcomes.filter((o) => o.status !== "not-tested");
  const line = (o: ScenarioOutcome) => {
    const n = o.passingGroups.length;
    const tally = ["pass", "partial", "fail"].map((k) => [k, o.results.filter((x) => x.result === k).length] as const).filter(([, c]) => c).map(([k, c]) => `${c} ${k}`).join(", ");
    return `${o.scenario.label}: ${o.interoperated ? `interoperated (${n} independent systems passed)` : o.status === "passed" ? `passed by ${n} independent system${n === 1 ? "" : "s"}` : o.status}${tally ? ` [${tally}]` : ""}`;
  };
  return {
    header: { [RO.track]: track.title, [RO.event]: ctx.eventName, [RO.preparedBy]: ctx.preparedBy ?? track.leads.map((l) => l.name).join(", "), [RO.date]: ctx.date, [RO.trackPage]: ctx.trackPageUrl },
    s1: {
      [RO.artifacts]: track.specifications.filter((s) => s.url).map((s) => ({ [`${RO.artifacts}.artifact`]: s.label ?? s.url, [`${RO.artifacts}.link`]: s.url })),
    },
    s3: {
      [RO.systems]: r.participants.map((p) => ({
        [RO.sysName]: p.version ? `${p.system} ${p.version}` : p.system, [RO.sysOrg]: p.org, [RO.sysRoles]: p.roles.map((x) => x.label).join(", "),
        [RO.sysScenarios]: outcomes.filter((o) => o.results.some((x) => x.participants.includes(p.id))).map((o) => o.scenario.label).join(", ") || p.scenarios.map((x) => x.label).join(", "),
        [RO.sysIndependent]: soloCounted(r, p.id),
      })),
      [RO.count]: r.independentCount,
      [RO.affiliated]: multi.length > 0 || uncounted.length > 0,
      [RO.affiliatedDetail]: [...multi.map((g) => `${g.label}: ${g.note ?? "affiliated"}; counted once`), ...uncounted.map((g) => `${g.label}: not independently developed; not counted`)].join("\n") || undefined,
    },
    s4: { [RO.scenarios]: tested.map(line).join("\n") || undefined },
    s5: {
      [RO.threeSystems]: outcomes.some((o) => o.interoperated),
      [RO.perScenario]: outcomes.length ? `${outcomes.filter((o) => o.passing.length).length} of ${outcomes.length} scenarios passed by at least one combination; ${outcomes.filter((o) => o.interoperated).length} by three or more independent systems.\n${outcomes.map(line).join("\n")}` : undefined,
    },
  };
}
