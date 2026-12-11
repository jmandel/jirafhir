# Workspace design: issues, forms and calendar on one FHIR server

Status: decided Dec 2026 (space-first navigation; spaces become FHIR `Group`; first round = generalize + Forms; Calendar next round).

## Idea

Stoke becomes a workspace. Issues, forms and (later) calendar events are different **kinds** of object on the same FHIR server. They share one shell, one set of building blocks (comments, history, links, query, views, FHIR view, permissions) and link to each other where it makes sense.

## Shell: space-first

- A **space** (today's project: SIG, IGP, SUSHI) has one sidebar with a section per app:
  - **Issues:** Board, Backlog, List.
  - **Forms:** the space's forms, their responses and form requests.
  - **Calendar:** next round.
  - **Reports.**
- Global, across spaces: **Inbox** (assigned issues, forms to fill, mentions, later meetings), **Search** (one palette and one query language over every kind), FHIR console, How it works.
- URLs: `/s/<KEY>/issues/board`, `/s/<KEY>/forms`, `/s/<KEY>/forms/<id>`, … Old `/p/<KEY>/…` URLs redirect. Issue and form detail pages keep short global URLs (`/browse/SIG-23`, `/forms/<id>`).

## Spaces are FHIR `Group`

- `Group` (`type = practitioner`, `actual = true`) with `identifier` = space key, `name`, and `member.entity` → Practitioner for membership.
- The same extensions as before for description, lead, colour, source and the issue counter.
- Why: `Group` has real membership, and R4 `Questionnaire.useContext.valueReference` may point at a `Group`, so forms belong to a space natively. Tasks keep `groupIdentifier` = space key; sprints keep `subject` → the space (now `Group/…`).
- Migration: `scripts/migrate-spaces.ts` creates each Group with the same id as the old Basic (e.g. `Group/proj-sig`), rewrites references (sprint `subject`, filter references if any), adds members (everyone who reported, was assigned or commented in that space), then deletes the old Basic projects. The proxy rule for the issue counter moves from Basic to Group.

## Kind registry

One entry per kind describes everything the generic components need:

| Field | Issues | Forms | Form responses |
|---|---|---|---|
| resource | Task (issue profile) | Questionnaire | QuestionnaireResponse |
| key / title | identifier issue-key / description | name or id / title | id / questionnaire title + author |
| status | businessStatus columns | draft, active, retired | in-progress, completed, amended |
| people | owner, requester | publisher (Practitioner), contributors | author |
| dates | authoredOn, lastModified, due | date | authored |
| space | groupIdentifier | useContext → Group | via its Questionnaire, or the form request it answers |
| query fields | the query language as today | kind, status, title text, space | form, author, status, authored |

Generic pieces driven by the registry:
- **Comments:** Communication with `partOf` → any resource.
- **History:** `_history` plus Provenance on any resource, and one cross-type activity feed.
- **Links:** the issue-link extension's target widens to Reference(any), searchable through `link-target`.
- **FHIR view:** the same Issue / FHIR toggle, field-to-element table and Validate for every kind.
- **Detail layout:** title, status button, main area by kind, Details panel, then Comments / History / All.
- **Views:** List for any kind; Board for any kind with a status; Gallery for forms.
- **Proxy rules:** each kind declares who may create, edit and delete.

## Forms

- **Builder:** text, long text, number, decimal, date, date-time, boolean, choice (radio, dropdown, checkboxes via `repeats`), open-choice, URL, attachment-less. Also groups (sections), required, `enableWhen` (show-if), help text, item reorder, answer options or a ValueSet, preview, a draft → active → retired lifecycle, and new versions on edit once there are responses.
- **Fill:** renders any R4 Questionnaire, with `enableWhen` / `enableBehavior` and required checks. It saves a QuestionnaireResponse (in-progress drafts, completed on submit). Public fill links are allowed when the form says so; anonymous responses are recorded by the proxy as "Anonymous" with a Provenance.
- **Responses:** a table (one column per question), per-question summaries (counts for choices, a histogram for numbers, a list for text), CSV export, and validation of a response against its form with `$validate`.
- **SDC pieces we implement ourselves** (HAPI has no SDC operations): `$extract` as a client/proxy mapping from a response to a Task, and the Task-based form request.

## Cross-integrations (this round)

1. **Bug-report form → issue:**
   - A form can be set to "create an issue in this space on submit", with a mapping from questions to summary, description, type, priority and labels.
   - The new Task links back to its QuestionnaireResponse; the response links to the Task.
   - The form page shows how many responses became issues.
2. **Ask someone to fill a form:**
   - A Task with code `fill-form`, `input` = the Questionnaire, `owner` = the person, in the space.
   - It shows on the board and in their Inbox. Submitting a response that names that Task moves it to Done. (R4 `QuestionnaireResponse.basedOn` cannot reference a Task, so the response names it in a `form-request` extension.)

Next round: Calendar (Schedule, Slot, Appointment), meetings from issues, due-date and sprint overlays, booking pages with intake forms, custom fields per issue type from a form, sprint retro forms.
