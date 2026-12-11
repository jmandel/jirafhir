# JiraFHIR: a Jira clone on a plain FHIR server

https://jirafhir.exe.xyz · FHIR API at https://jirafhir.exe.xyz/fhir

## Architecture

- **Storage:** an unmodified HAPI FHIR JPA server (R4, Postgres) is the only datastore. There is no application database.
- **Bun server (~250 lines):** serves the React app and proxies `/fhir` to HAPI. It adds three things FHIR doesn't have:
  - **Write allowlist:** only Task, Communication and Basic can be written, plus creating a Practitioner account.
  - **Identity stamping:** whoever you're acting as (`X-JiraFHIR-Acting-As`) is written into `Task` modified-by and `Communication.sender`.
  - **Link rewriting:** absolute URLs in responses are rewritten so paging links point back through the proxy.
- **Browser:** all reads and writes are FHIR REST calls. The in-app FHIR traffic inspector (key `i`) shows each one.

Current data: 266 Tasks, 412 Communications, 100 Practitioners, 3 projects, 8 sprints, 10 saved filters, 11 custom SearchParameters.

## Resource mappings

| Jira concept | FHIR | Detail |
|---|---|---|
| Issue | `Task` | One resource per issue (table below) |
| Comment | `Communication` | `partOf` → Task, `sender` → Practitioner, `sent`, `payload[0].contentString` (Markdown), `recipient` → each @-mentioned Practitioner |
| User / account | `Practitioner` | `name.text`, optional GitHub login (extension + identifier) and avatar in `photo`. Anyone can pick or create one; no passwords |
| Project | `Basic` (code `project`) | `identifier` = project key; extensions for name, description, lead, colour, source, issue counter |
| Sprint | `Basic` (code `sprint`) | `subject` → project; extensions for state (future/active/closed), period, goal |
| Saved filter | `Basic` (code `filter`) | `code.text` = name, `author` → Practitioner, extension holds the JQL text |
| Activity / history | `Task/_history` | Versions diffed in the browser ("X changed Status: To Do → In Progress") |
| Burndown | `Task/_history?_since=<sprint start>` | Type-level history replayed day by day |

**Issue → Task**

| Field | Element |
|---|---|
| Key (SIG-23) | `identifier` (issue-key system) |
| Project | `groupIdentifier` |
| Summary | `description` |
| Description | `note[0].text` (Markdown) |
| Status column | `businessStatus` (Backlog, To Do, In Progress, In Review, Done), mirrored into `status` (draft, ready, in-progress, completed) |
| Type | `code` (epic, story, task, bug, improvement, sub-task) |
| Priority | `priority`: stat, asap, urgent, routine shown as Highest, High, Medium, Low |
| Assignee / reporter | `owner` / `requester` → Practitioner |
| Epic or parent | `partOf` → Task |
| Created / updated / resolved / due | `authoredOn` / `lastModified` / `executionPeriod.end` / `restriction.period.end` |
| Sprint, labels, story points, rank, links (blocks, relates, duplicates), last editor | extensions |

A link is stored once, as an `issue-link` extension on the issue it was made from. The other issue finds it with `Task?link-target=Task/{id}` and shows the inverse ("blocks" ↔ "is blocked by", "duplicates" ↔ "is duplicated by"). Removing it from either side edits the Task that stores it, and deleting an issue removes the links to it in the same transaction.

**Custom SearchParameters** (`scripts/search-params.ts`, created over REST before loading data):
- `Task.sprint`, `Task.label`, `Task.summary` and `Task.text` (`description` plus `note`)
- `Task.link-target` (inward links), `Task.due` (`restriction.period.end`), `Task.rank`
- `Task.priority-order` and `Task.status-order`: numbers computed with FHIRPath `iif()`, because token sorts are alphabetical (`asap` < `routine` < `stat` < `urgent`)
- `Basic.sprint-state`, `Basic.project-key`

## FHIR features doing the work

- **Search:**
  - token, reference and string searches, with `:contains`, `:not` and `:missing`
  - forward chaining: `sprint:Basic.sprint-state=active` ("open sprints") and `part-of:Task.identifier=SIG-1` (JQL `parent = SIG-1`, resolved by the server)
  - reverse chaining: `_has:Communication:part-of:sender=…` (JQL `commenter = x`) and `_has:Communication:part-of:recipient=…` (JQL `mentioned = x`)
  - `_include` and `_revinclude`
  - `_summary=count` for counts
  - `_lastUpdated=gt…` polled every 7 s for the live board
- **JQL:**
  - A query using only AND compiles to ordinary search parameters (OR within one field becomes a comma list).
  - `NOT` is pushed down onto the clauses, and the query is expanded into an OR of AND-only branches. Each branch is an ordinary search; the branches run in parallel, the browser unions their ids, and one `Task?_id=…&_sort=…` search sorts, counts and pages the result. The compiled view lists every search.
  - Only a query with more than eight branches falls back to a single `_filter` search.
  - The compiled URL is shown under the query box.
- **Concurrency:**
  - Every edit is a `PUT` with `If-Match: W/"version"`. On a 412 the app re-reads, re-applies its change and retries.
  - Issue keys come from a counter on the project's Basic resource, bumped under `If-Match`. `If-None-Exist` on the key guards against duplicates.
- **Transactions:**
  - Completing a sprint moves every open issue in one Bundle, each entry with `ifMatch`.
  - Deleting an issue removes the Task and its Communications together.
- **History:** server versioning provides the audit trail and the activity feed with no extra code on the server.

## Rich text

**Where text lives**
- Descriptions are Markdown in `Task.note[0].text`. `Annotation.text` is FHIR's `markdown` type, so this is a true fit.
- Comments are Markdown in `Communication.payload.contentString`. In R4 that's a plain `string`, so other FHIR clients see raw Markdown with no type telling them so.
- Summaries (`Task.description`) are plain text.

**What renders**
- GitHub-flavoured Markdown: headings, emphasis, strikethrough, lists, task lists, tables, code blocks, quotes, autolinks, images by URL, and sanitized inline HTML such as `<details>` and `<kbd>`.
- Tracker references:
  - Issue keys (`SIG-23`) become live links that open the issue, struck through when Done.
  - In GitHub-imported projects, `#123` resolves to that project's issue, or to GitHub if it wasn't imported. Full GitHub issue URLs are rewritten to the imported issue when its project is loaded in the browser.
  - `@login` becomes a mention.
- Editors have Write/Preview tabs, a toolbar, and `#` / `@` autocomplete.

**Limits**
- References in prose are text, not FHIR `Reference`s. Only the explicit issue links (extension) and mentions (`Communication.recipient`) are machine-readable, and descriptions have no recipient equivalent, so mentions there aren't searchable.
- There are no attachments. Images must be external URLs, although `Attachment` / `DocumentReference` / `Binary` would fit.
- Task-list checkboxes are read-only. There's no syntax highlighting, and Jira wiki markup and emoji shortcodes aren't supported.

## How it worked

**Fit well**
- `Task` maps onto a Jira issue closely. Status, owner, requester, partOf, priority, code and groupIdentifier cover most of what a board needs, and most fields are searchable out of the box.
- Versioning, `If-Match` and transactions gave concurrency safety, atomic bulk moves and full history essentially free.
- Chaining, `_has` and `_filter` made a credible JQL possible with no query engine of our own. Typical searches take 0.1–0.2 s.
- Extensions plus custom SearchParameters filled the gaps (sprint, label, summary text) without changing the server.

**Friction**
- **`Basic` as a catch-all:** projects, sprints and filters have no real FHIR home, so they're `Basic` resources whose meaning lives entirely in extensions.
- **Missing search parameters in R4:** there are none for `Task.description` or `Communication.about`. Summary search needed a custom parameter, and comments use `partOf` rather than the semantically better `about`.
- **Only four priority codes:** `Task.priority` can't represent Jira's five levels.
- **HAPI merges `meta.tag` on update,** so a removed label would stick. Labels moved to an extension.
- **`_filter` limits on HAPI:**
  - It has no `not(…)` and doesn't handle chaining, `_has`, `:missing`, `_lastUpdated` or `identifier`. Those clauses can only appear ANDed at the top level of a query.
  - It is slow: on ~270 Tasks an OR of two plain clauses took 0.6–1.6 s and an OR of ANDs 9–10 s, where each branch as a plain search takes 10–20 ms. JQL therefore runs OR as parallel plain searches (above).
- **HAPI defaults that needed changing:**
  - Search results are cached for 60 s, which made the board stale until caching was disabled.
  - Referential integrity blocks deleting a Task that comments still reference, hence the transaction delete.
- **Server-assigned timestamps:** imported data can't carry real past history, so the burndown starts at import time. `Communication.sent` is client-set, which preserved GitHub timestamps but also allows backdating.
- **No server-side aggregation:** reports are computed in the browser from search results.
- **Rank isn't searchable or sortable without another custom parameter.** JQL `ORDER BY rank` now uses one; the backlog still orders client-side.
- **Adding a SearchParameter to a loaded server needs `$reindex`:** HAPI indexes a resource only when it is written, and a no-op PUT doesn't count. The reindex job ran at about 1–2 resources a second.
- **Authorization isn't FHIR's job:** the write allowlist and author stamping live in the proxy.

**Verdict:** a plain FHIR server was enough to build an interactive multi-user tracker: board, backlog, sprints, search, history, comments and concurrent editing. The friction was in modelling non-clinical concepts (everything ended up in `Basic` plus extensions) and in the gaps and performance of HAPI's `_filter`, not in core REST behaviour.
