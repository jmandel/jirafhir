# Live events and presence: design

Status: presence design decided Dec 2026; not built. Shared editing beyond advisory awareness is under discussion.

## Change events (explored, not decided)

- **Source:** the proxy publishes an event after every successful write. It already knows what changed, who did it, whether it was "via agent", and the new version. One server-side reader of Provenance / `_history?_since` backstops writes that bypass the proxy (admin scripts).
- **Standards face:** topic-based Subscriptions (R4 backport IG), with topics for site, space, object and domain (form response submitted, decision decided, result recorded, track readiness changed). Subscriptions are stored in HAPI and matched by the proxy.
- **Channel:** a custom SSE channel. Each frame carries a standard notification Bundle; heartbeats use `heartbeatPeriod`. `Last-Event-ID` maps to event numbers, with `$events` to catch up.
- **Multiplexing:** one stream per tab or agent carries several Subscriptions, plus named non-FHIR event types (`event: presence`).
- **Auth:** browsers read the stream with `fetch()` and an Authorization header. If `EventSource` is used, a short-lived single-use binding token goes in the URL, as FHIR's websocket channel does.
- **Clients:** ping + refetch, skipping their own writes; polling remains the fallback.

## Presence (decided)

- **Events only:**
  - Presence never changes server state and is never written to HAPI.
  - FHIR resources are only the envelope.
  - No REST query is needed. If one is ever added, it is virtual: assembled from the live events and clearly not stored.
- **Envelope:** a FHIR message `Bundle` (`type = message`).
  - `MessageHeader.eventCoding` comes from a presence CodeSystem: `presence.viewing`, `presence.editing`, `presence.idle`, `presence.left`.
  - `source` is the client or agent instance, plus a timestamp.
  - `focus` points at the payload.
  - Payload resources use `urn:uuid` fullUrls, so they exist only in the message.
- **Payload:** a `Parameters` resource with:
  - `who`: a Practitioner reference, and for agents also the agent Device id and label
  - `subject`: what is being viewed or edited
  - `session`: a random id per tab or agent instance
  - `state` and `ttl`
  - optional `section`, e.g. a form item or "description"
- **Client → server:** `POST /fhir/$process-message`.
  - The proxy resolves the principal with the normal identity layer (picked account, GitHub, or a token whose scope covers the subject).
  - It stamps the true `who`, so presence cannot be forged.
  - It fans the message out and never forwards it to HAPI.
  - Anyone with an account or token may broadcast.
- **Server → clients:** `event: presence` on the multiplexed stream, sent to subscribers whose space or object filter matches the subject. Heartbeats repeat the message. Receivers expire entries after `ttl`; "left" is sent when possible.
- **Late joiners:** the proxy keeps an in-memory **replay buffer** of each subject's latest unexpired presence messages and replays it when a stream connects. This is transport memory, not FHIR state, and it is lost on restart without harm.
- **Visibility:** anyone viewing can see presence, the same as reads. Agents appear "via agent".
- **Editing awareness:** advisory events ("Demo User is editing the description") and a warning before saving over someone's in-progress edit. If-Match still blocks stale saves. Richer shared editing: see below (open).
