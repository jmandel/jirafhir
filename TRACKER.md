# Polish round (Dec 2026)

Source: review agenda (26 items, ranked). Item numbers below refer to it.

| Stream | Items | Status |
|---|---|---|
| A: write paths and data correctness | 1 silent write failures, 2 dates one day early, 3 due-date PUT per keystroke, 13 live updates (deletes, sprints, comments), 14 sub-task parenting, 15 readable history, 16 empty/error states, 18 resolution and "Won't do" | in progress |
| B: search and links | 4 two-sided issue links, 6 slow OR-of-AND JQL, 7 shared JQL links, 17 navigator sorting and export, 21 more JQL fields and operators | in progress |
| C: FHIR modelling and server | 8 publish CodeSystem / StructureDefinition / SearchParameter and $validate, 12 single-transaction create with Provenance, 24 FHIR console, 25 proxy authorization | merged. Production step: `bun scripts/conformance.ts http://localhost:8080/fhir` on the VM. It also fixed `saveIssue`, which never sent If-Match |
| D: mobile, keyboard, bulk | 5 phone navigation and issue layout, 9 card action menu and shortcuts, 10 multi-select and bulk edit, 11 dialog focus and Esc, 19 mentions inbox on home, 23 visual polish | merged (23 partial: due-date placeholder left to A) |
| Deferred | 19 watchers and notifications beyond mentions, 20 richer reports, 22 attachments, 26 project creation and settings | not started |

Already done before this round: Save filter dialog (replacing a browser prompt); comment `sent` stamped by the server.

Notes for remaining merges: HAPI next links are `…/fhir?_getpages=` (no slash); the `/^.*?\/fhir\//` pattern in Reports.tsx and Search.tsx breaks paging, so use `/^.*?\/fhir\/?/`. A stale If-Match gets 409 from HAPI, not 412.
