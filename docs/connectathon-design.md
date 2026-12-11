# Connectathon in the workspace: design

Status: approved Dec 2026. Decisions: track pages are form-backed (QuestionnaireResponse); sign-ups **and results are both QuestionnaireResponses** (no Device/Organization/TestScript/TestReport); demo participation uses joshbot, lloydbot and Demo User systems in the SMART Imaging track, clearly marked as examples; scope exactly as below.

Evidence: `docs/connectathon-research.md`; data in `data/connectathon/` (Connectathon 44: 26 tracks, 178 page gaps; SMART Imaging Access candidate event; templates). Builds on the workspace design (spaces are `Group`, forms are `Questionnaire` / `QuestionnaireResponse`).

## What the research says we must fix

- **Inconsistent track pages:**
  - Kickoff calls: 10/26 have no date, and only 10 give a join link.
  - Roles and scenarios: 8 have no system roles, 7 have no success criteria, and 3 still contain template help text.
  - 9 carry stale text from earlier events.
- **A broken event index:** 25 rows for 26 tracks, with 5 of 10 columns empty in every row.
- **No structured participant roster:** only 3/26 pages have one.
- **Free-text report-outs** that can't show FMM 2. None of the 5 sampled report-outs completed the FMM 2 fields, and the system counts read "#", "15?" and "2".
- **SMART Imaging Access needs FMM 2 evidence** (at least three independent systems) from a January 21 standalone event, four weeks before its February 19 ballot.

## Features and FHIR model

| Lifecycle step | Feature | FHIR |
|---|---|---|
| Event setup | **Event space** with a key-date timeline and track index, both generated from records so they can't drift | `Group` (kind event); key dates on the event page |
| Track proposal / page | **Track space** whose landing page *is* the filled track template, editable by leads as a form | track `Group` (extension `part-of-event` → event Group); the page is a `QuestionnaireResponse` (subject = track Group) to the **Track page** Questionnaire built from `templates.json` |
| Leads | Lead cards with name, email and org | `Practitioner` (telecom email); Group `member` with a lead role |
| Scenarios | Scenario list with roles, actions and success criteria | repeating group on the track page response |
| Sign-up | **Participation form** per track: org, system name and version, roles, scenarios, independent codebase or affiliation, endpoints, contact | `Questionnaire` per track (choices generated from that track's roles and scenarios); each sign-up is a `QuestionnaireResponse` (subject = track Group, author = Practitioner) |
| Roster | Roles × systems grid, independence flags, and the count of distinct organizations | computed from the participation responses (organization answers normalized for the independence count) |
| During the event | **Results matrix:** scenario × participant pairs, one click to record pass / fail / partial / not tested, with notes | one `QuestionnaireResponse` per recorded outcome to a track-level **Result** Questionnaire (scenario, participant systems, result, notes); the matrix reads them |
| Report-out | **Report-out form** (the official FMG template) pre-filled from roster and results, with a live **FMM 2 check**: ≥3 independent systems interoperating, coverage, semi-realistic data, attestation | `Questionnaire` from `templates.json`; the response's subject is the track; pre-fill is our client-side `$populate` |
| Readiness | Per-track checklist, computed live from the track page: kickoff dated, in window and linked; recording posted; roles; scenarios with criteria; security; no TBD, template or stale text; expected participants | computed rules over the track page response and key dates. "Create task" turns a failing check into a `Task`. |
| Open questions | **Decision items:** question, options, status (open / decided), decision, rationale, source evidence | issue kind `Task` with type `decision` (boards, comments, history and query all reuse issue features) |
| Oversight | **Event dashboard:** one row per track with readiness score, participants, distinct organizations, results progress, report-out status and FMM 2 projection | computed |

Not in this round: calendar (kickoff and touchpoint events), writing back to Confluence, registration and fees.

## Data import (`scripts/import-connectathon.ts`)

- **Connectathon 44:**
  - The event Group, with key dates (and their Zoom links) on its page.
  - 26 track Groups, each with its page response holding every template field as written (emails, Zoom links and passcodes, as approved).
  - Leads as Practitioners.
  - A participation Questionnaire per track.
  - Excluded: the API keys shown on PIQI's page and the test-server client secret on the Track Support page (these are credentials, not track content).
- **SMART Imaging Access (candidate, January 21):** also example participation and results from joshbot, lloydbot and Demo User systems, each marked "example", so the roster, matrix and FMM 2 check can be demonstrated.
  - An event Group with one track.
  - Its page drafted from the IG and call notes. The 8 derived roles are marked "proposed".
  - The participation form.
  - Decision items D1–D10 with their evidence and stated/inferred labels.
  - The 3 open GitHub issues (#13, #22, #23) and the December 17 proposals as issues in the track space, linked to their sources.
- Every imported record carries its Confluence page id or URL and the import date. Readiness rules flag what the import found: 178 gaps become live check failures, not 178 issues.

## Build order (after workspace streams R and F merge)

1. Event and track spaces, the track page form, and the import (landing pages live, index generated).
2. Participation form and roster.
3. Results matrix (Result Questionnaire responses).
4. Report-out with pre-fill and the FMM 2 check.
5. Readiness rules, decision items and dashboard.
