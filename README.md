# <img src="src/logo.svg" width="32" height="32" alt=""> Stoke

A workspace that lives in FHIR. Spaces hold issues (on boards and backlogs, with sprints), forms, wiki pages and Connectathon events and tracks, with live presence and scoped tokens for agents. The only datastore is an unmodified FHIR R4 server (HAPI FHIR JPA): issues are `Task`s, comments are `Communication`s, people are `Practitioner`s, spaces are `Group`s, forms are `Questionnaire`s with `QuestionnaireResponse`s, wiki pages are `Composition`s, and sprints and saved filters are `Basic` resources (see [docs/workspace-design.md](docs/workspace-design.md)).

**Live:** https://stoke.exe.xyz · **FHIR API:** https://stoke.exe.xyz/fhir · **How it works:** [docs/fhir-design.md](docs/fhir-design.md) (also at [/about](https://stoke.exe.xyz/about))

![Board](docs/screenshot-board.png)

## Features

- Space-first navigation: each space (`/s/<KEY>`) has an overview, an Issues section (board, backlog, list), Forms, and reports. Old `/p/<KEY>/…` links redirect
- Forms: a builder (sections, show-if conditions, help text, versions once a form has answers), a fill page that works as a public link (anonymous answers on public forms), response tables and summaries with CSV export, and `$validate`. A bug-report form can create an issue from each response, linked both ways; "Ask someone to fill this" creates a form request that shows on the board and in their Inbox and closes when they submit
- Board with drag and drop, backlog with sprints and epics, an issue list, and reports (burndown from `Task/_history`)
- Issue view with Markdown descriptions and comments, `SIG-23` / `#123` / `@person` references, links, sub-tasks and history. **View as FHIR** (in every page's ⋯ menu) opens the resource on the FHIR page with where every field lives and Validate
- Every object page has one header row: who else is here, Edit (where editing is a separate page), **Agent ▾** (one click copies an onboarding prompt with a scoped token) and ⋯ (View as FHIR, Copy link, History, Delete)
- **Query language** (`project = SIG AND type = Bug ORDER BY priority`), with typeahead, compiled to FHIR search. OR runs as parallel plain searches merged in the browser, and every compiled URL is shown under the query
- Issue navigator with sortable columns (`_sort`), a column chooser, and CSV or FHIR Bundle export
- Live updates (polling `Task/_history?_since`, which also catches deletes), optimistic concurrency (`If-Match`), and transactions for bulk moves
- Open read/write: pick or create an account (a `Practitioner`). There are no passwords. Optional GitHub OAuth sign-in

![An issue viewed as FHIR](docs/screenshot-fhir-view.png)

## Layout

- `server.ts`: Bun server that serves the React SPA and proxies `/fhir` to HAPI (a browser opening `/fhir` itself as a page gets the app's FHIR page). Writes are limited to Task, Communication, Basic, Group, Questionnaire and QuestionnaireResponse (plus creating a Practitioner), follow per-type ownership rules, are stamped with the acting user, and are recorded as `Provenance`. Submitting a response also closes the form request it answers and, for a bug-report form, creates the issue, in the same transaction.
- `src/model.ts`: the issue ↔ FHIR mapping.
- `src/kinds.tsx`: the kind registry (issues and spaces; forms and responses register in `src/forms/kinds.tsx`). `src/views/kit/` holds the building blocks it drives: the shared header row (`PageHeader.tsx`), the detail layout, comments and history on any resource, links to any resource, and a list view.
- `src/app.tsx`: the shell. Top bar: logo, Inbox, Search, Create and the account menu (FHIR, How it works, Agent tokens, Keyboard shortcuts, Live updates); a "Reconnecting…" / "Offline" notice appears only while the live stream is down.
- `src/views/FhirPage.tsx`: `/fhir` (old `/fhir-console` redirects). Query: any read, with a JSON explorer, paging, headers and curl, plus Validate and the field table for a resource of a known kind. Traffic: every FHIR request the tab has made.
- `src/agent/`: the Agent menu, onboarding prompts, agent tokens and `/llms.txt` (docs/agent-pivots.md).
- `src/forms/`: the forms engine (`model.ts`, `api.ts`, `Builder.tsx`, `Fill.tsx`, `Responses.tsx`, `ResponseView.tsx`, `summary.ts`, `extract.ts`), form requests (`requests.ts`) and the Forms pages (`pages.tsx`: `/s/<KEY>/forms`, `/forms/<id>`, `/forms/<id>/fill`, `/responses/<id>`).
- `src/connectathon/`: Connectathon event and track spaces (event and track pages as wiki pages, sign-ups; docs/connectathon-design.md).
- `src/wiki/`: wiki pages (Composition): model and Markdown ↔ sections, drafts and publishing, the CodeMirror editor, the page screens.
- `src/query.ts`, `src/querySuggest.ts`: the query compiler and typeahead.
- `src/markdown.tsx`: rendering with issue references and mentions.
- `scripts/`:
  - `fetch-sources.sh`: re-fetches the raw inputs into `data/raw`.
  - `import.ts`: creates the custom SearchParameters (`search-params.ts`) and loads data.
  - `conformance.ts`: publishes the CodeSystems, ValueSets, extension StructureDefinitions and the `issue` Task profile. Safe to re-run.
  - `test-proxy.ts`: checks the proxy's write rules against a running server. It writes test data, so use a disposable copy.
  - `migrate-links.ts`: one-off for an existing server: adds the newer SearchParameters, drops mirrored link copies and runs `$reindex`.
  - `migrate-spaces.ts`: one-off for an existing server: turns the Basic projects into Groups (same ids, members from who took part), points sprints at them, deletes the Basics and widens the `link-target` SearchParameter. Re-running it changes nothing.
  - `migrate-resolution.ts`: one-off for an existing server: sets "Won't do" and "Duplicate" resolutions from GitHub's close reasons.
  - `enrich.ts`: replies, workflow moves, links, sub-tasks and saved filters, written through the API as each actor.
  - `backfill-mentions.ts`: fills `Communication.recipient` from @mentions in existing comments.
  - `import-connectathon.ts`: imports Connectathon 44 and the SMART Imaging Access event from `data/connectathon/` (gitignored) straight to HAPI; re-running changes nothing.
  - `migrate-pages.ts`: one-off for an existing server: turns the Connectathon track and event page responses (with any edits made in the app) into wiki pages, then deletes the responses, the Event page and Track page forms and their Provenance (`--dry-run` first). Re-running changes nothing.
  - `rename-namespace.ts`: one-off for an existing server: moves every resource from one canonical base to another (`--from https://jirafhir.exe.xyz/fhir --to https://stoke.exe.xyz/fhir`), SearchParameters first, then `$reindex` (`--dry-run` first).
  - `seed-forms.ts`: three example forms (one in two versions) and ten responses from the demo accounts. It writes straight to HAPI with fixed ids (the proxy would stamp the caller as author), so run it against the FHIR server itself; re-running changes nothing.
- `deploy/`: Docker Compose file for HAPI + Postgres, and the systemd unit for the Bun server.

## Run it

```sh
docker compose -f deploy/docker-compose.yml up -d     # HAPI on localhost:8080 (give it a minute)
bun install
scripts/fetch-sources.sh                              # needs an authenticated gh CLI
bun scripts/import.ts http://localhost:8080/fhir
bun scripts/conformance.ts http://localhost:8080/fhir
bun scripts/seed-forms.ts http://localhost:8080/fhir   # optional: example forms and responses
PUBLIC_URL=http://localhost:8000 bun server.ts        # http://localhost:8000
bun scripts/enrich.ts http://localhost:8000/fhir      # optional second pass, through the app's API
```

Environment: `FHIR_UPSTREAM` (default `http://localhost:8080/fhir`), `PUBLIC_URL`, `PORT` (8000). Optional: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `SESSION_SECRET` for GitHub sign-in (OAuth callback `<PUBLIC_URL>/auth/callback`).

## Data

- **SIG:** a review of the FHIR R6 [Digital Signatures](https://build.fhir.org/signatures.html) page.
  - Agents wrote the findings from the spec text, not from HL7's tracker: joshbot files them (`data/sig-findings.json`), lloydbot nitpicks (`data/sig-lloydbot.json`), and joshbot follows up (`data/sig-followups.json`).
  - These are demo content, not HL7 ballot comments.
- **IGP / SUSHI:** recent issues and comments from the [HL7/fhir-ig-publisher](https://github.com/HL7/fhir-ig-publisher) and [FHIR/sushi](https://github.com/FHIR/sushi) GitHub trackers. Issue numbers match GitHub.

## License

MIT
