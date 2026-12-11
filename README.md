# JiraFHIR

A Jira-style tracker whose only datastore is a FHIR R4 server (HAPI FHIR JPA on Postgres).
Live at https://jirafhir.exe.xyz, with the FHIR API at https://jirafhir.exe.xyz/fhir.

- `server.ts`: Bun server. Serves the React SPA, proxies `/fhir` to HAPI (reads open; writes limited to Task, Communication and Basic and stamped with the signed-in user), and handles GitHub OAuth.
- `src/model.ts`: Jira ↔ FHIR mapping (Task, Basic, Practitioner, Communication; see the FHIR console page in the app).
- `src/jql.ts`: JQL subset → FHIR search; OR and parentheses compile to `_filter`. `src/jqlSuggest.ts`: typeahead.
- `scripts/import.ts`: creates the custom SearchParameters and loads the data. Usage: `bun scripts/import.ts http://localhost:8080/fhir`.
- `scripts/enrich.ts`: second pass through the public API as each actor. Adds joshbot's replies and resulting status moves, links, sub-tasks, due dates and estimates, the closed sprint (from real close dates), and saved filters (`data/sig-followups.json`). Runs once.

## Data
- SIG: review findings on build.fhir.org/signatures.html (`data/sig-findings.json`, filed by joshbot) with lloydbot follow-ups (`data/sig-lloydbot.json`). Both were written by review agents from the spec text, not copied from Jira.
- IGP / SUSHI: issues and comments from the HL7/fhir-ig-publisher and FHIR/sushi GitHub trackers (`gh issue list … --json`, saved under `data/raw/`, which is not committed).

## Deploy (exe.dev VM `jirafhir`)
HAPI and Postgres run from `~/fhir/docker-compose.yml`. The app runs under the systemd unit `jirafhir` (port 8000, secrets in `~/.jirafhir.env`).
`rsync -az --exclude node_modules --exclude data/raw ./ jirafhir.exe.xyz:app/ && ssh jirafhir.exe.xyz 'sudo systemctl restart jirafhir'`

Accounts: anyone can read; to write, pick or create an account (a Practitioner) in the UI. The browser sends `X-JiraFHIR-Acting-As: <Practitioner id>`, and API clients can send it too. There are no passwords. Optional GitHub sign-in: set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `~/.jirafhir.env` (callback `https://jirafhir.exe.xyz/auth/callback`).
