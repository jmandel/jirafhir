# JiraFHIR: a Jira clone on a plain FHIR server

https://jirafhir.exe.xyz · FHIR API at https://jirafhir.exe.xyz/fhir

## Architecture

- **Storage:** an unmodified HAPI FHIR JPA server (R4, Postgres) is the only datastore. There is no application database.
- **Bun server (~370 lines):** serves the React app and proxies `/fhir` to HAPI. It adds four things FHIR doesn't have:
  - **Write rules:** only Task, Communication, Basic and Group can be written, plus creating a Practitioner account. Each write addresses one resource by id (`POST Type`, `PUT Type/id`, `DELETE Type/id`), with no conditional or bulk URLs, and every entry of a transaction Bundle is held to the same rules:
    - Tasks are open to everyone.
    - Only a comment's sender may edit or delete it. The exception is deleting the resource a comment is on, which takes its comments with it.
    - Sprints are open to everyone, and saved filters only to their author.
    - Spaces (Groups) can't be created or deleted. An update may bump the issue counter by one, or add and remove members (open to everyone for now); nothing else may change.
  - **Identity stamping:** whoever you're acting as (`X-JiraFHIR-Acting-As`) is written into `Task` modified-by, `Communication.sender` and a saved filter's `author`.
  - **Provenance:** every write is sent to HAPI as one transaction that also creates a `Provenance` per created or updated resource (below). Clients can't write Provenance themselves.
  - **Link rewriting:** absolute URLs in responses are rewritten so paging links point back through the proxy.
- **Browser:** all reads and writes are FHIR REST calls. The in-app FHIR traffic inspector (key `i`) shows each one.

Current data: 266 Tasks, 412 Communications, 100 Practitioners, 3 spaces, 8 sprints, 10 saved filters, 12 custom SearchParameters, and 30 conformance resources (CodeSystems, ValueSets and StructureDefinitions).

## Resource mappings

| Jira concept | FHIR | Detail |
|---|---|---|
| Issue | `Task` | One resource per issue (table below) |
| Comment | `Communication` | `partOf` → Task (or any other resource), `sender` → Practitioner, `sent`, `payload[0].contentString` (Markdown), `recipient` → each @-mentioned Practitioner |
| User / account | `Practitioner` | `name.text`, optional GitHub login (extension + identifier) and avatar in `photo`. Anyone can pick or create one; no passwords |
| Space (Jira's project) | `Group` (`type` practitioner, `actual` true) | `identifier` = space key, `name`, `member.entity` → each Practitioner who reported, was assigned or commented there; extensions for description, lead, colour, source, issue counter |
| Sprint | `Basic` (code `sprint`) | `subject` → the space's Group; extensions for state (future/active/closed), period, goal |
| Saved filter | `Basic` (code `filter`) | `code.text` = name, `author` → Practitioner, extension holds the JQL text |
| Activity / history | `Task/_history` | Versions diffed in the browser ("X changed Status: To Do → In Progress") |
| Audit record | `Provenance` | One per write: `target` = the exact version written (`Task/x/_history/7`), `agent.who` = the acting Practitioner, `activity` = CREATE or UPDATE (v3-DataOperation), `recorded` = when |
| Burndown | `Task/_history?_since=<sprint start>` | Type-level history replayed day by day |

**Issue → Task**

| Field | Element |
|---|---|
| Key (SIG-23) | `identifier` (issue-key system) |
| Space | `groupIdentifier` (the space key) |
| Summary | `description` |
| Description | `note[0].text` (Markdown) |
| Status column | `businessStatus` (Backlog, To Do, In Progress, In Review, Done), mirrored into `status` (draft, ready, in-progress, completed) |
| Resolution | A Done issue is `status` = completed (Done) or cancelled (Won't do, Duplicate, Cannot reproduce), with the reason in `statusReason` |
| Type | `code` (epic, story, task, bug, improvement, sub-task) |
| Priority | `priority`: stat, asap, urgent, routine shown as Highest, High, Medium, Low |
| Assignee / reporter | `owner` / `requester` → Practitioner |
| Epic or parent | `partOf` → Task |
| Created / updated / resolved / due | `authoredOn` / `lastModified` / `executionPeriod.end` / `restriction.period.end` |
| Sprint, labels, story points, rank, links (blocks, relates, duplicates), last editor | extensions |

A link is stored once, as an `issue-link` extension on the issue it was made from. Its target is a Reference to any resource: usually another issue, but it may be a space, a form or a response. The other side finds it with `Task?link-target={Type}/{id}` and shows the inverse ("blocks" ↔ "is blocked by", "duplicates" ↔ "is duplicated by"). Removing it from either side edits the Task that stores it, and deleting an issue removes the links to it in the same transaction.

**Conformance resources** (`scripts/conformance.ts`). Every canonical URL in the data resolves on this server: `https://jirafhir.exe.xyz/fhir/StructureDefinition/sprint` is `StructureDefinition/sprint`.
- CodeSystems and ValueSets: `kind` (sprint, filter), `issue-type`, `workflow-column` (with the Task.status each column mirrors), `link-type`, `sprint-state`, and `label`. Labels are free text, so `label` is a `fragment` listing the labels in use when it was published.
- A StructureDefinition for each extension, with its context (Task, Basic, Group or Practitioner), cardinality and value type. `issue-link` is a complex extension with `type` (code, required binding) and `target` (Reference to any resource).
- An `issue` profile on Task: the key slice on `identifier`, a required `groupIdentifier`, required bindings for `businessStatus` and `code`, and the Task extensions as slices.
- The FHIR view of an issue has **Validate** buttons that run `Task/$validate`, against the profile or against base R4, and list the OperationOutcome.

**Custom SearchParameters** (`scripts/search-params.ts`, created over REST before loading data):
- `Task.sprint`, `Task.label`, `Task.summary`, `Task.text` (`description` plus `note`) and `Task.resolution` (`statusReason`)
- `Task.link-target` (inward links, from any resource type), `Task.due` (`restriction.period.end`), `Task.rank`
- `Task.priority-order` and `Task.status-order`: numbers computed with FHIRPath `iif()`, because token sorts are alphabetical (`asap` < `routine` < `stat` < `urgent`)
- `Basic.sprint-state`. Spaces need none: `Group?identifier=…/sid/project-key|SIG` is a standard search.

## FHIR features doing the work

- **Search:**
  - token, reference and string searches, with `:contains`, `:not` and `:missing`
  - forward chaining: `sprint:Basic.sprint-state=active` ("open sprints") and `part-of:Task.identifier=SIG-1` (JQL `parent = SIG-1`, resolved by the server)
  - reverse chaining: `_has:Communication:part-of:sender=…` (JQL `commenter = x`) and `_has:Communication:part-of:recipient=…` (JQL `mentioned = x`)
  - `_include` and `_revinclude`
  - `_summary=count` for counts
  - `Task/_history?_since=…` polled every 7 s for the live board: it returns new versions and deletions alike (a DELETE leaves a version with no resource)
- **JQL:**
  - A query using only AND compiles to ordinary search parameters (OR within one field becomes a comma list).
  - `NOT` is pushed down onto the clauses, and the query is expanded into an OR of AND-only branches. Each branch is an ordinary search; the branches run in parallel, the browser unions their ids, and one `Task?_id=…&_sort=…` search sorts, counts and pages the result. The compiled view lists every search.
  - Only a query with more than eight branches falls back to a single `_filter` search.
  - The compiled URL is shown under the query box.
- **Concurrency:**
  - Every edit is a `PUT` with `If-Match: W/"version"`. On a 412 the app re-reads, re-applies its change and retries.
  - Issue keys come from a counter on the space's Group, bumped under `If-Match` in the same transaction that creates the Task, so a failed create uses up no key. `If-None-Exist` on the key guards against duplicates.
  - HAPI answers a stale `If-Match` with 409 Conflict, not the 412 the spec describes, so the app treats both as "someone else saved first".
- **Transactions:**
  - Completing a sprint moves every open issue in one Bundle, each entry with `ifMatch`.
  - Creating an issue bumps the space's counter and creates the Task in one Bundle.
  - Deleting an issue removes the Task, its Communications and their Provenance together.
- **History and Provenance:** server versioning provides the activity feed. The proxy adds a Provenance to the same transaction as each write. Its `target` is written as `Task/x`, and HAPI's `auto-version-references-at-path` meta extension turns it into the version being written. History works the same for any resource type: the History tab links each version to its Provenance, and `Provenance?target=Task/x` lists them.

## Rich text

**Where text lives**
- Descriptions are Markdown in `Task.note[0].text`. `Annotation.text` is FHIR's `markdown` type, so this is a true fit.
- Comments are Markdown in `Communication.payload.contentString`. In R4 that's a plain `string`, so other FHIR clients see raw Markdown with no type telling them so.
- Summaries (`Task.description`) are plain text.

**What renders**
- GitHub-flavoured Markdown: headings, emphasis, strikethrough, lists, task lists, tables, code blocks, quotes, autolinks, images by URL, and sanitized inline HTML such as `<details>` and `<kbd>`.
- Tracker references:
  - Issue keys (`SIG-23`) become live links that open the issue, struck through when Done.
  - In GitHub-imported spaces, `#123` resolves to that space's issue, or to GitHub if it wasn't imported. Full GitHub issue URLs are rewritten to the imported issue when its space is loaded in the browser.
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
- **`Basic` as a catch-all:** sprints and filters have no real FHIR home, so they're `Basic` resources whose meaning lives entirely in extensions. Projects started that way too; they are now `Group`s (spaces), which gives them real membership and lets an R4 `Questionnaire.useContext` point at one.
- **Missing search parameters in R4:** there are none for `Task.description` or `Communication.about`. Summary search needed a custom parameter, and comments use `partOf` rather than the semantically better `about`.
- **Only four priority codes:** `Task.priority` can't represent Jira's five levels.
- **HAPI merges `meta.tag` on update,** so a removed label would stick. Labels moved to an extension.
- **`_filter` limits on HAPI:**
  - It has no `not(…)` and doesn't handle chaining, `_has`, `:missing`, `_lastUpdated` or `identifier`. Those clauses can only appear ANDed at the top level of a query.
  - It is slow: on ~270 Tasks an OR of two plain clauses took 0.6–1.6 s and an OR of ANDs 9–10 s, where each branch as a plain search takes 10–20 ms. JQL therefore runs OR as parallel plain searches (above).
- **HAPI defaults that needed changing:**
  - Search results are cached for 60 s, which made the board stale until caching was disabled.
  - A plain instance `_history` caches its version count for about a minute, so a re-read right after an edit came back short. The History tab adds `_since`, which is not cached.
  - Referential integrity blocks deleting a Task that comments or Provenance still reference, hence the transaction delete. Deleting an issue therefore deletes its audit records, though the Task's `_history` remains.
- **Server-assigned timestamps:** imported data can't carry real past history, so the burndown starts at import time. `Communication.sent` is client-set, which preserved GitHub timestamps but also allows backdating.
- **No server-side aggregation:** reports are computed in the browser from search results.
- **Rank isn't searchable or sortable without another custom parameter.** JQL `ORDER BY rank` now uses one; the backlog still orders client-side.
- **Adding a SearchParameter to a loaded server needs `$reindex`:** HAPI indexes a resource only when it is written, and a no-op PUT doesn't count. The reindex job ran at about 1–2 resources a second.
- **Authorization isn't FHIR's job:** the write rules and author stamping live in the proxy. The proxy reads the stored resource before each update or delete to check who owns it.
- **Validation of free-text codes:** HAPI doesn't look codes up in a `fragment` CodeSystem, so `$validate` warns about every label.

**Verdict:** a plain FHIR server was enough to build an interactive multi-user tracker: board, backlog, sprints, search, history, comments and concurrent editing. The friction was in modelling non-clinical concepts (much of it ended up in `Basic` plus extensions) and in the gaps and performance of HAPI's `_filter`, not in core REST behaviour.
