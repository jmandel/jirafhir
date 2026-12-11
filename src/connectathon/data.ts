// Loading connectathon data for the screens (src/connectathon/views/*): an event with its tracks,
// or one track with its page, sign-ups, results and report-out. Everything is read through the app's
// FHIR client (the proxy, logged in the inspector) and computed with the pure modules
// (model.ts, readiness.ts, fmm.ts).
//
// Reads per screen:
//   track: QuestionnaireResponse?subject=Group/<track>  (page, sign-ups, results, report-out in one search)
//          Questionnaire?url=<track page>,<participation>,<result>,<report-out>
//          QuestionnaireResponse?questionnaire=<event page>&subject=Group/<event>
//   event: QuestionnaireResponse?subject=Group/<t1>,Group/<t2>,…  (every track's responses)
//          plus the event page and its form
import { useCallback, useEffect, useState } from "react";
import { searchAll } from "../fhir";
import type { Space } from "../model";
import { localDay, useStore } from "../store";
import type { Questionnaire, QuestionnaireResponse } from "../forms/model";
import { eventDates, eventFromResponse, eventOfTrack, importSourceOf, spaceKindOf, trackFromResponse, emptyTrack, type EventDates, type EventPage, type ImportSource, type Track } from "./model";
import { Q_URL, participationUrl, resultUrl } from "./questionnaires";
import { readiness, readinessScore, type Check } from "./readiness";
import { fmm2Check, participantFromResponse, resolveResults, resultFromResponse, roster, scenarioOutcomes, type Fmm2Check, type Participant, type Result, type Roster, type ScenarioOutcome } from "./fmm";

// ---------- spaces ----------
export const kindOfSpace = (s?: Space) => spaceKindOf(s?.raw);
/** The event space a track space belongs to. */
export const eventSpaceOf = (spaces: Space[], track?: Space) => {
  const id = track ? eventOfTrack(track.raw) : undefined;
  return id ? spaces.find((s) => s.id === id) : undefined;
};
/** An event's track spaces, by name. */
export const tracksOfEvent = (spaces: Space[], event?: Space) =>
  event ? spaces.filter((s) => kindOfSpace(s) === "track" && eventOfTrack(s.raw) === event.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
export function useSpaceKind(key?: string) {
  return useStore((s) => kindOfSpace(s.spaces.find((x) => x.key === key)));
}

// ---------- responses ----------
const live = (qr: QuestionnaireResponse) => qr.status !== "entered-in-error" && qr.status !== "stopped";
const urlOf = (canonical?: string) => (canonical ?? "").split("|")[0];
const latestFirst = (a: QuestionnaireResponse, b: QuestionnaireResponse) => (b.authored ?? "").localeCompare(a.authored ?? "");
/** The newest live response to `url` among `qrs`. */
const pick = (qrs: QuestionnaireResponse[], url: string) => qrs.filter((q) => urlOf(q.questionnaire) === url && live(q)).sort(latestFirst)[0];
const latestVersion = (qs: Questionnaire[], url: string) =>
  qs.filter((q) => q.url === url).sort((a, b) => (parseInt(b.version ?? "1", 10) || 1) - (parseInt(a.version ?? "1", 10) || 1))[0];

/** Report-out state for the dashboard and the track's Report-out page. */
export type ReportStatus = "none" | "draft" | "submitted";
const reportStatus = (qr?: QuestionnaireResponse): ReportStatus => (!qr ? "none" : qr.status === "in-progress" ? "draft" : "submitted");

/** Everything the screens compute for one track. */
export interface TrackData {
  group: any; track: Track; page?: QuestionnaireResponse; source?: ImportSource;
  checks: Check[]; score: number;
  participationQrs: QuestionnaireResponse[]; resultQrs: QuestionnaireResponse[];
  participants: Participant[]; results: Result[]; roster: Roster; outcomes: ScenarioOutcome[]; fmm: Fmm2Check;
  report?: QuestionnaireResponse; reportStatus: ReportStatus;
}
export function computeTrack(group: any, qrs: QuestionnaireResponse[], ev: EventDates, asOf: string): TrackData {
  const page = pick(qrs, Q_URL.trackPage);
  const track = page ? trackFromResponse(page) : emptyTrack(group.name ?? group.id);
  const participationQrs = qrs.filter((q) => urlOf(q.questionnaire) === participationUrl(group.id) && live(q)).sort(latestFirst);
  const resultQrs = qrs.filter((q) => urlOf(q.questionnaire) === resultUrl(group.id) && live(q)).sort(latestFirst);
  const participants = participationQrs.map(participantFromResponse);
  const r = roster(track, participants);
  const results = resolveResults(resultQrs.map(resultFromResponse), r.participants);
  const outcomes = scenarioOutcomes(track, r, results);
  const report = pick(qrs, Q_URL.reportOut);
  const checks = readiness(track, ev, asOf);
  return {
    group, track, page, source: importSourceOf(page) ?? importSourceOf(group), checks, score: readinessScore(checks),
    participationQrs, resultQrs, participants, results, roster: r, outcomes, fmm: fmm2Check(r, outcomes, report),
    report, reportStatus: reportStatus(report),
  };
}

/** A small loader: data, error and a reload that keeps showing the old data meanwhile. */
function useLoader<T>(key: string | undefined, load: () => Promise<T>) {
  const [state, setState] = useState<{ key?: string; data?: T; error?: string }>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!key) return;
    let on = true;
    load().then((data) => on && setState({ key, data }), (e) => on && setState((s) => ({ ...s, key, error: String(e?.message ?? e) })));
    return () => { on = false; };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state.key === key ? state.data : undefined, error: state.key === key ? state.error : undefined, reload };
}

async function loadEventPage(eventId?: string) {
  if (!eventId) return {};
  const [qrs, forms] = await Promise.all([
    searchAll(`QuestionnaireResponse?questionnaire=${encodeURIComponent(Q_URL.eventPage)}&subject=Group/${eventId}&_count=10`, true),
    searchAll(`Questionnaire?url=${encodeURIComponent(Q_URL.eventPage)}`, true),
  ]);
  const page: QuestionnaireResponse | undefined = qrs.filter(live).sort(latestFirst)[0];
  return { eventPageQr: page, eventPageForm: latestVersion(forms, Q_URL.eventPage), eventPage: page ? eventFromResponse(page) : undefined };
}

// ---------- one track ----------
export interface TrackBundle extends TrackData {
  event?: Space; eventPage?: EventPage; evDates: EventDates;
  forms: { page?: Questionnaire; participation?: Questionnaire; result?: Questionnaire; reportOut?: Questionnaire };
}
export function useTrack(space?: Space) {
  const spaces = useStore((s) => s.spaces);
  const event = eventSpaceOf(spaces, space);
  return useLoader<TrackBundle>(space?.id, async () => {
    const g = space!.raw;
    const urls = [Q_URL.trackPage, participationUrl(g.id), resultUrl(g.id), Q_URL.reportOut];
    const [qrs, forms, ev] = await Promise.all([
      searchAll(`QuestionnaireResponse?subject=Group/${g.id}&_count=500`, true),
      searchAll(`Questionnaire?url=${urls.map(encodeURIComponent).join(",")}&_count=50`, true),
      loadEventPage(event?.id),
    ]);
    const evDates = ev.eventPage ? eventDates(ev.eventPage) : {};
    return {
      ...computeTrack(g, qrs, evDates, localDay()), event, eventPage: ev.eventPage, evDates,
      forms: { page: latestVersion(forms, urls[0]), participation: latestVersion(forms, urls[1]), result: latestVersion(forms, urls[2]), reportOut: latestVersion(forms, urls[3]) },
    };
  });
}

// ---------- an event ----------
export interface EventBundle {
  eventPage?: EventPage; eventPageQr?: QuestionnaireResponse; eventPageForm?: Questionnaire; evDates: EventDates;
  tracks: { space: Space; data: TrackData }[];
}
export function useEvent(space?: Space) {
  const spaces = useStore((s) => s.spaces);
  const tracks = tracksOfEvent(spaces, space);
  return useLoader<EventBundle>(space ? `${space.id}:${tracks.length}` : undefined, async () => {
    const [ev, ...chunks] = await Promise.all([
      loadEventPage(space!.id),
      // Every track's responses; subject is an OR list, chunked to keep URLs short.
      ...Array.from({ length: Math.ceil(tracks.length / 15) }, (_, i) =>
        searchAll(`QuestionnaireResponse?subject=${tracks.slice(i * 15, i * 15 + 15).map((t) => `Group/${t.id}`).join(",")}&_count=1000`, true)),
    ]);
    const qrs = (chunks as QuestionnaireResponse[][]).flat();
    const evDates = ev.eventPage ? eventDates(ev.eventPage) : {};
    const asOf = localDay();
    return {
      ...ev, evDates,
      tracks: tracks.map((t) => ({ space: t, data: computeTrack(t.raw, qrs.filter((q) => q.subject?.reference === `Group/${t.id}`), evDates, asOf) })),
    };
  });
}
