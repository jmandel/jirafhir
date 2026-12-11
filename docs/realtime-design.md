# Next round: live events, subscriptions, presence, co-editing (and a path to wiki pages)

Status: decided Dec 2026: build phases A–D this round. Decisions: **stored Subscriptions everywhere** (browser tabs too); **Markdown source editor** (CodeMirror-style with live preview, also for the future wiki); first co-editing target was the shared Connectathon form pages; **changed Dec 11: those pages become wiki pages (Composition), and co-editing targets wiki pages first** (section 6 is pulled forward). Builds on `docs/live-events-design.md` (presence decisions) and `docs/security-model.md`.

## Principles

1. **FHIR resources are the record. Events carry the motion between saves.** Nothing ephemeral is written to HAPI.
2. **Durable drafts only where FHIR already models drafts:**
   - QuestionnaireResponse `in-progress`
   - Composition `preliminary`
   - an explicit draft resource for wiki pages
3. **Every byte in or out goes through the proxy's security layer.** The identity layer is open and pluggable; everything below it is real (principal, token scope, write rules, Provenance).
4. **A standards face for everything external:**
   - topic-based Subscriptions for change events
   - FHIR messaging (`$process-message`) for client-originated events
   - JSON Patch / FHIRPath Patch for field edits
5. **One mechanism per concern, shared by every kind** (issues, forms, Connectathon pages, future wiki pages), driven by the kind registry.

## 1. The event bus (inside the proxy)

- **In-process publish/subscribe.** There is one app server, so no broker is needed; the design keeps a seam for Redis or Postgres NOTIFY later.
- **Event sources:**
  - **Committed writes.** Emitted after each successful proxy transaction: type, id, new version, space, principal, auth method, via-agent, and the fields changed when known.
  - **Backstop reader.** A single server-side poll of `Provenance?recorded=gt…` and `_history?_since` catches writes that bypassed the proxy (admin scripts), so streams are complete.
  - **Client messages.** Presence and co-editing updates arrive through `$process-message`.
  - **Computed events.** For example "track readiness changed" or "FMM 2 verdict changed": recomputed when their inputs change, and emitted only on a real change.
- **Every event gets a monotonically increasing number per stream.** A bounded **replay buffer** (e.g. last 10 minutes, or N events per topic/subject) serves `Last-Event-ID` resume and `$events` catch-up. If a resume falls outside the buffer, the client gets a `gap` event and does a full refetch.

## 2. Subscriptions (topic-based, R4 backport)

- **Topics** are published as conformance resources by `scripts/conformance.ts`. In R4 the backport represents topics with cross-version Basic resources; verify the IG's exact shape when building. Topics:

| Topic | Trigger | Filters (`canFilterBy`) |
|---|---|---|
| `site-activity` | any committed write | kind |
| `space-activity` | writes in a space | space, kind |
| `object-activity` | writes to one resource and its comments/responses | focus |
| `issue-changed` | Task create/update/delete | space, type, assignee, status |
| `comment-posted` | Communication create | focus, space, mentioned |
| `form-response-submitted` | QR completed/amended | form, space |
| `form-request-completed` | fill-form Task → Done | owner, space |
| `decision-decided` | decision Task → Done | space |
| `connectathon-result-recorded` | result QR created | track |
| `readiness-changed` | computed | event, track |
| `presence` | client message | subject, space |
| `doc-update` | client message (co-editing) | doc |

- **Two kinds of subscribers:**
  - **Durable Subscriptions**, for agents and servers. A `Subscription` stored in HAPI, created through the proxy:
    - The owner is the principal. A token's scope limits which topics and filters it may subscribe to, and there's a per-principal cap.
    - Channels: `rest-hook` (the proxy POSTs notification Bundles to an HTTPS endpoint, with retries) or our custom `sse` channel.
    - `$status` and `$events` are supported.
  - **Browser tabs also use stored Subscriptions** (decided).
    - Each tab creates a `Subscription` through the proxy, with channel `sse`, its topics and filters, and a short `end` (about 15 minutes from now). The proxy renews `end` while the tab's stream is connected; the tab deletes the Subscription when it leaves.
    - A sweeper deletes ended or long-disconnected Subscriptions.
    - Visitors without an account may create them too: owned by "anonymous", capped per IP, and limited to read-visible topics.
    - Uniform and inspectable: `GET /fhir/Subscription?status=active` shows who is listening to what.
- **The SSE channel:**
  - `GET /fhir/$stream?topic=…&filter=…`, or `?subscription=<id>,<id>` for durable ones.
  - Auth via the `Authorization` header (browsers read it with `fetch()`). For `EventSource`, a short-lived single-use binding token is obtained like `$get-ws-binding-token`.
  - Frames are named events:
    - `fhir-notification`: an R4-backport notification Bundle (SubscriptionStatus as Parameters) with id-only content by default
    - `presence`: a message Bundle
    - `doc-update`: a message Bundle
    - `heartbeat`
    - `gap`
- **Clients** refetch what they show (skipping their own writes), with a polling fallback when the stream is down.

### As built (stream E1)

- **Topics in R4.** The backport IG 1.1.0 (published) leaves SubscriptionTopic out of scope for R4. Its 1.2.0-ballot build adds an optional form, followed here: a `Basic` with `code` = `http://hl7.org/fhir/fhir-types|SubscriptionTopic` and the R5 elements as cross-version extensions (example `Basic/r4-encounter-complete`; url, version, name, title, date, description and the status modifierExtension use `http://hl7.org/fhir/5.0/StructureDefinition/extension-SubscriptionTopic.*`, while resourceTrigger, canFilterBy and notificationShape use `.../4.3/...`). `scripts/conformance.ts` stores them as `Basic/topic-<code>`; the canonical `…/fhir/SubscriptionTopic/<code>` is answered by the proxy.
- **HAPI's validator** accepts these Subscriptions only with the backport profile and at least one filter of the form `Type?name=value`, and wants a `channel.endpoint` for rest-hook. So every stored filter carries a resource type (`Task?space=SIG`), an unfiltered Subscription stores `name=*`, and sse Subscriptions use `channel.type` rest-hook + `backport-channel-type` sse (the IG's custom-channel pattern) with the `$stream` URL as endpoint.
- **Event numbers** are server-wide and only go up, also across restarts (time-based). They are not consecutive per Subscription, so a lost range is always announced with `gap` rather than inferred from a hole. A Last-Event-ID from before a restart always gets `gap`.
- **Dropped topics:** readiness-changed and connectathon-result-recorded went with the simplified Connectathon pages (readiness checks, results and FMM 2 were removed). The computed-event hook (`live.computed.register`) stays for the next computed value.
- **Code:** `src/live/topics.ts` (topics, filters, matching), `src/live/notification.ts`, `src/live/server/*` (bus, facts, subscriptions, stream, backstop, computed), `src/live/client.ts` (the browser).

## 3. Presence (decided, see `docs/live-events-design.md`)

- FHIR message Bundle (`MessageHeader` + `Parameters` payload), sent to `POST /fhir/$process-message`, stamped with the true principal, fanned out, never stored.
- Replay buffer for late joiners. Visible to anyone viewing; broadcast by anyone with an account or token.
- `section` and `cursor` parameters feed the co-editing UI (who is in which form section or text range).
- **As built (stream E3):** see `docs/live-events-design.md`, "As built". For E4: send presence with `state` editing, `section` = the doc's path (e.g. `description`, a form linkId, later a Composition section id) and `cursor` = a short string (≤ 1000 chars, e.g. `anchor:head` offsets or a Yjs relative-position encoding); the proxy passes `cursor` through unchanged and receivers read it with `readPresence`. Send cursor updates through the same `$process-message` (they count against the per-principal rate limit of 30 at once then one per 2 s, so throttle cursor moves to about one per second or batch them).

## 4. Writes: field-level, conflict-light

- **Structured fields save immediately, one field at a time (Jira-style).** Status, assignee, priority, labels, links, sprint, due date, single-answer form items.
- **PATCH through the proxy:**
  - Accept **JSON Patch** (with `test` preconditions) and **FHIRPath Patch** (addressed by expression).
  - The proxy reads the current version, applies the patch to compute the result, runs the write rules on the **result**, then forwards with `If-Match` on the version it checked, retrying on a race.
  - HAPI's failed `test` (HTTP 400, HAPI-1272) is mapped to **409 with the field named**.
- **App edits become field intents:**
  - set-like operations (add or remove a label or link) never conflict
  - single-value fields carry a `test` of the value the user saw
- **History gains:** per-field "blame" (last editor from Provenance), a field-level diff between any two versions, "restore this version" (a new version), and "changed since you last looked".

## 5. Co-editing

- **The unit is a "doc": one long-text field of one resource.**
  - Doc id = resource reference + path, e.g. `Task/sig-23#description`, `QuestionnaireResponse/x#item[linkId=4.2]`, and later `Composition/p#section[id=intro]`.
  - The kind registry declares which fields are docs.
- **A CRDT per doc** (Yjs-style):
  - Updates travel as `doc-update` messages (`$process-message` in, the stream out), tagged with the **base version** they started from.
  - Only principals who may write the resource can send updates; the proxy enforces this with the normal rules and token scopes.
  - Cursors and selections ride on presence.
  - The CRDT state itself is never stored: each session seeds from the saved text, and later joiners get saved text + buffered updates since that base.
- **Checkpoints write the record:**
  - **Issue descriptions:** coalesced autosave (on pause, at most one version per ~60 s, and when the last editor leaves). The Provenance on that version lists every contributor in the session, including agents.
  - **Wiki pages** (including Connectathon track and event pages, since Dec 11):
    - The draft is the page's shared draft Composition (`<page id>-draft`), autosaved (src/wiki/draft.ts).
    - **Publish** (`POST Composition/<id>/$publish`) makes it the page's next version. Readers see published versions, with "unpublished changes by …" shown.
- **External writes during a session** (an agent's PATCH, an API client):
  - The session receives the change event.
  - The text is merged 3-way into the live doc (base → external).
  - Other fields are refreshed.
  - The next checkpoint uses the new base.
- **Crash safety:** a last-leave checkpoint, a local copy in each browser (IndexedDB) offered back on return, and durable drafts for forms. At worst, a few seconds of typing are lost if everyone leaves at once and the server restarts.
- **Editor (decided):** a Markdown source editor (CodeMirror-style) with live preview, bound to the CRDT, storing Markdown. The future wiki uses the same editor.

## 6. Confluence-like wiki pages (built Dec 11, stream W; co-editing is E4)

- **A page is a `Composition`:**
  - `subject` = the space Group, `title`, `author`(s), `date`, `status` (`preliminary` | `final` | `amended`).
  - `section[]` = headings with section text. FHIR narrative is XHTML; the Markdown source goes in an extension so editing round-trips.
  - The page tree is an extension `parent-page` → Composition, plus an `order`.
  - Version history is the Composition's `_history`.
- **Draft and publish:**
  - Readers see the published page.
  - The **shared draft is a separate `preliminary` Composition** carrying a `draft-of` link to the page. Co-editing happens on the draft (section-level docs, section presence).
  - **Publish** copies the draft into the page as a new version, in one transaction with Provenance listing contributors, and resets the draft. This matches Confluence's model (shared draft, publish = version).
- **Wiki features that reuse this round's mechanisms:**
  - section-anchored and text-range comments (Communication + an anchor extension)
  - `[[Page]]` and `SIG-23` links (both directions via `link-target`)
  - live embeds: a JQL issue list, a form, a Connectathon dashboard
  - templates (a page from a template Composition)
  - full-text search (`_text` / custom SearchParameters)
  - restore a version; diff two versions by section
- **Attachments, later:** `DocumentReference` + `Binary`, same proxy rules.
- **Built (stream W, Dec 11):**
  - Model and Markdown ↔ sections: `src/wiki/model.ts`. The editor edits the whole page as one Markdown text (CodeMirror 6, live preview). Text before the first `##` is the summary section (code `summary`); each `## Heading` is a section, coded by its heading text (Links, Description, Roles, Scenarios, Key dates, Details / Track details / Event details; case-insensitive); under Roles and Scenarios each `### Name` is a sub-section (code `role` / `scenario`, title = the name). Elsewhere `###` is plain Markdown in the section. Headings inside code fences are text. `<!-- … -->` are hints: kept in the source, never rendered.
  - Page tree: `parent-page` + `page-order`. Templates are pages of type `wiki-template` in a space; "New page" copies one (`from-template` = Composition/<id>/_history/<n> as a uri). Home pages (category `home`) are the Connectathon event and track landing pages.
  - Draft and publish: one module, `src/wiki/draft.ts` (getDraft, saveDraft with If-Match, publishDraft, discardDraft, useDraft); the proxy's `$publish` writes the page from the draft and deletes the draft in one transaction, with a Provenance naming the publisher and every contributor (the draft's `author[]`). Drafts are separate Compositions at a fixed id, so co-editing (E4) can work on the draft (PATCH works on it) without touching the published page.
- **The kind registry gains `page`.** Comments, history, links, the FHIR view and agent pivots then work for pages unchanged.

## 7. Security additions

- **`$process-message`:**
  - The principal must be able to read the subject (presence) or write it (doc updates).
  - Token scopes apply, as do size and rate limits.
  - Forged `who` is impossible, because the proxy stamps it.
- **Durable Subscriptions:**
  - Owned by their principal; filters limited by token scope.
  - rest-hook endpoints must be HTTPS. A verification handshake happens on create, and failing endpoints are suspended.
- **Streams** are read-only and follow read visibility (open today). Session streams cap topics and filters per connection.
- **PATCH:** the write rules always evaluate the computed result. Conditional or bulk PATCH is refused.
- **All new rules get `test-proxy.ts` checks.** The independent adversarial audit covers this round too.

## 8. Phases

| Phase | Delivers | Visible result |
|---|---|---|
| A | event bus, session SSE streams (ping + refetch), backstop reader, PATCH path and field intents | instant updates everywhere; conflicts only on the same field |
| B | topics, durable Subscriptions (rest-hook + SSE), `$status`/`$events`, llms.txt + agent prompts that subscribe | agents get notified ("tell me when a response arrives") |
| C | presence (messages, replay buffer, avatars per page and section, advisory editing) | see who's here, and who's editing what |
| D | co-editing: shared form pages (draft QR + Publish), then issue descriptions (coalesced checkpoints) | Connectathon leads write a report-out together |
| E (future) | wiki pages on Composition with draft-of, page tree, embeds, anchored comments | Confluence-like pages per space |

Testing:
- Multi-context Playwright: two or three browsers editing the same page, a stream reconnect after a server restart, and an agent PATCH arriving mid-session.
- Proxy tests for every rule.
- Event-number resume tests.
