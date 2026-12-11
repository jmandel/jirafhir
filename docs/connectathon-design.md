# Connectathon in the workspace: design

Status: approved Dec 2026. Decisions: track pages are form-backed (QuestionnaireResponse); sign-ups are QuestionnaireResponses (no Device/Organization); demo sign-ups use joshbot, lloydbot and Demo User systems in the SMART Imaging track, clearly marked as examples. Simplified in December 2026 to the screens below.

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

## What the workspace does now (simplified Dec 2026)

The first build had a tracks dashboard, readiness checks, a results matrix, a report-out form and an FMM 2 check. It was too much to start with: those were removed (code, forms and data; `scripts/cleanup-connectathon.ts` deletes the forms and responses from a server). They can come back once the basic pages are in use.

| Screen | Shows | FHIR |
|---|---|---|
| Event page (`/s/<EVENT>`) | Title, dates, format, the Confluence page; the next key date, with all key dates behind a disclosure; a searchable track list (leads, kickoff date, number of sign-ups) | `Group` (kind event); its page is a `QuestionnaireResponse` (subject = the event Group) to the **Event page** Questionnaire |
| Track page (`/s/<TRACK>`) | Summary, leads, links (spec, Zulip, kickoff, Confluence), the description, roles, scenarios (steps behind "Details"), prerequisites, call for participants; Sign up; a link to open decisions | track `Group` (extension `part-of-event` → event Group; leads are `member`s with role lead, as `Practitioner`s); the page is a `QuestionnaireResponse` to the **Track page** Questionnaire built from `templates.json`. A shared page: any account may amend it |
| Participants (`/s/<TRACK>/participants`) | Signed-up systems: name, organization, roles; "example" marked; your own sign-ups can be edited or withdrawn | one **Participation** Questionnaire per track (roles and scenarios as choices); each sign-up is a `QuestionnaireResponse` (subject = track Group, author = Practitioner) |
| Open questions | Decision issues, found with `type = Decision` | `Task` with issue type `decision` |

Inside an event, the sidebar lists only the event and its tracks. Not in scope: calendar, writing back to Confluence, registration and fees.

## Data import (`scripts/import-connectathon.ts`)

- **Connectathon 44:**
  - The event Group, with key dates (and their Zoom links) on its page.
  - 26 track Groups, each with its page response holding every template field as written (emails, Zoom links and passcodes, as approved).
  - Leads as Practitioners.
  - A participation Questionnaire per track.
  - Excluded: the API keys shown on PIQI's page and the test-server client secret on the Track Support page (these are credentials, not track content).
- **SMART Imaging Access (candidate, January 21):**
  - An event Group with one track.
  - Its page drafted from the IG and call notes. The 8 derived roles are marked "proposed".
  - The participation form, and four example sign-ups from joshbot, lloydbot and Demo User systems, each marked "example".
  - Decision items D1–D10 with their evidence and stated/inferred labels.
  - The 3 open GitHub issues (#13, #22, #23) and the December 17 proposals as issues in the track space, linked to their sources.
- Every imported record carries its Confluence page id or URL and the import date.

## Next (decided Dec 11)

Track and event pages move from form responses to wiki pages (`Composition`, subject = the track or event Group, Markdown sections). Roles and scenarios become coded sections, so sign-up choices are still generated from them. Leads stay Group members. The track template becomes a page template. The kickoff call becomes an `Appointment` in the Calendar round. Sign-up stays a form.
