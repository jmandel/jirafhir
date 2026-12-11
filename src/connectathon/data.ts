// Loading connectathon data for the screens: an event with its tracks, or one track with its page
// and sign-ups. Everything is read through the app's FHIR client (the proxy, logged in the inspector).
//
// Reads per screen:
//   track: QuestionnaireResponse?subject=Group/<track>  (page and sign-ups in one search)
//          Questionnaire?url=<track page>,<participation>
//   event: QuestionnaireResponse?subject=Group/<t1>,Group/<t2>,…  (every track's responses)
//          plus the event page and its form
import { useCallback, useEffect, useState } from "react";
import { searchAll } from "../fhir";
import type { Space } from "../model";
import { useStore } from "../store";
import type { Questionnaire, QuestionnaireResponse } from "../forms/model";
import { eventFromResponse, eventOfTrack, importSourceOf, participantFromResponse, spaceKindOf, trackFromResponse, emptyTrack, type EventPage, type ImportSource, type Participant, type Track } from "./model";
import { Q_URL, participationUrl } from "./questionnaires";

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

/** Everything the screens compute for one track. */
export interface TrackData {
  group: any; track: Track; page?: QuestionnaireResponse; source?: ImportSource;
  participationQrs: QuestionnaireResponse[]; participants: Participant[];
}
export function computeTrack(group: any, qrs: QuestionnaireResponse[]): TrackData {
  const page = pick(qrs, Q_URL.trackPage);
  const participationQrs = qrs.filter((q) => urlOf(q.questionnaire) === participationUrl(group.id) && live(q)).sort(latestFirst);
  return {
    group, track: page ? trackFromResponse(page) : emptyTrack(group.name ?? group.id), page, source: importSourceOf(page) ?? importSourceOf(group),
    participationQrs, participants: participationQrs.map(participantFromResponse),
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
  event?: Space; eventPage?: EventPage;
  forms: { page?: Questionnaire; participation?: Questionnaire };
}
export function useTrack(space?: Space) {
  const spaces = useStore((s) => s.spaces);
  const event = eventSpaceOf(spaces, space);
  return useLoader<TrackBundle>(space?.id, async () => {
    const g = space!.raw;
    const urls = [Q_URL.trackPage, participationUrl(g.id)];
    const [qrs, forms, ev] = await Promise.all([
      searchAll(`QuestionnaireResponse?subject=Group/${g.id}&_count=500`, true),
      searchAll(`Questionnaire?url=${urls.map(encodeURIComponent).join(",")}&_count=50`, true),
      loadEventPage(event?.id),
    ]);
    return {
      ...computeTrack(g, qrs), event, eventPage: ev.eventPage,
      forms: { page: latestVersion(forms, urls[0]), participation: latestVersion(forms, urls[1]) },
    };
  });
}

// ---------- an event ----------
export interface EventBundle {
  eventPage?: EventPage; eventPageQr?: QuestionnaireResponse; eventPageForm?: Questionnaire;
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
    return {
      ...ev,
      tracks: tracks.map((t) => ({ space: t, data: computeTrack(t.raw, qrs.filter((q) => q.subject?.reference === `Group/${t.id}`)) })),
    };
  });
}
