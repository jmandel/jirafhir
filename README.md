# JiraFHIR

A Jira-style issue tracker whose only datastore is an unmodified FHIR R4 server (HAPI FHIR JPA). Issues are `Task`s, comments are `Communication`s, people are `Practitioner`s, spaces (Jira's projects) are `Group`s, and sprints and saved filters are `Basic` resources. It is becoming a workspace with more kinds of object than issues (forms next; see [docs/workspace-design.md](docs/workspace-design.md)).

**Live:** https://jirafhir.exe.xyz · **FHIR API:** https://jirafhir.exe.xyz/fhir · **How it works:** [docs/fhir-design.md](docs/fhir-design.md) (also at [/about](https://jirafhir.exe.xyz/about))

![Board](docs/screenshot-board.png)

## Features

- Space-first navigation: each space (`/s/<KEY>`) has an overview, an Issues section (board, backlog, list), a slot for Forms, and reports. Old `/p/<KEY>/…` links redirect
- Board with drag and drop, backlog with sprints and epics, an issue list, and reports (burndown from `Task/_history`)
- Issue view with Markdown descriptions and comments, `SIG-23` / `#123` / `@person` references, links, sub-tasks and history, plus a **FHIR view** showing where every field lives
- **JQL**, with typeahead, compiled to FHIR search. OR runs as parallel plain searches merged in the browser, and every compiled URL is shown under the query
- Issue navigator with sortable columns (`_sort`), a column chooser, and CSV or FHIR Bundle export
- Live updates (polling `Task/_history?_since`, which also catches deletes), optimistic concurrency (`If-Match`), and transactions for bulk moves
- Open read/write: pick or create an account (a `Practitioner`). There are no passwords. Optional GitHub OAuth sign-in

![FHIR view of an issue](docs/screenshot-fhir-view.png)

## Layout

- `server.ts`: Bun server that serves the React SPA and proxies `/fhir` to HAPI. Writes are limited to Task, Communication, Basic and Group (plus creating a Practitioner), follow per-type ownership rules, are stamped with the acting user, and are recorded as `Provenance`.
- `src/model.ts`: the Jira ↔ FHIR mapping.
- `src/kinds.tsx`: the kind registry (issues and spaces now; forms and responses plug in). `src/views/kit/` holds the building blocks it drives: detail layout with the FHIR view, comments and history on any resource, links to any resource, and a list view.
- `src/jql.ts`, `src/jqlSuggest.ts`: the JQL compiler and typeahead.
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
- `deploy/`: Docker Compose file for HAPI + Postgres, and the systemd unit for the Bun server.

## Run it

```sh
docker compose -f deploy/docker-compose.yml up -d     # HAPI on localhost:8080 (give it a minute)
bun install
scripts/fetch-sources.sh                              # needs an authenticated gh CLI
bun scripts/import.ts http://localhost:8080/fhir
bun scripts/conformance.ts http://localhost:8080/fhir
PUBLIC_URL=http://localhost:8000 bun server.ts        # http://localhost:8000
bun scripts/enrich.ts http://localhost:8000/fhir      # optional second pass, through the app's API
```

Environment: `FHIR_UPSTREAM` (default `http://localhost:8080/fhir`), `PUBLIC_URL`, `PORT` (8000). Optional: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `SESSION_SECRET` for GitHub sign-in (OAuth callback `<PUBLIC_URL>/auth/callback`).

## Data

- **SIG:** a review of the FHIR R6 [Digital Signatures](https://build.fhir.org/signatures.html) page.
  - Agents wrote the findings from the spec text, not from Jira: joshbot files them (`data/sig-findings.json`), lloydbot nitpicks (`data/sig-lloydbot.json`), and joshbot follows up (`data/sig-followups.json`).
  - These are demo content, not HL7 ballot comments.
- **IGP / SUSHI:** recent issues and comments from the [HL7/fhir-ig-publisher](https://github.com/HL7/fhir-ig-publisher) and [FHIR/sushi](https://github.com/FHIR/sushi) GitHub trackers. Issue numbers match GitHub.

## License

MIT
