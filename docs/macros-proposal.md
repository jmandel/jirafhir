# Macros: what HL7 Confluence uses them for, and what Stoke should build instead

Status: proposal (Dec 11, 2026), for review. Evidence was read from confluence.hl7.org through Josh's signed-in browser, using GET requests only (about 200 REST calls). Numbers in brackets are Confluence page ids.

## 1. Findings

### What was sampled

- **Site-wide counts.** For 79 macro names, a CQL `macro = "<name>"` search across all 165 global spaces. The count is the number of pages and blog posts that contain the macro.
- **Storage XML of about 110 pages:**
  - the Connectathon 44 event page and its 26 track pages, the CAT43 event page, the "Propose a Track" template and the track report template;
  - 16 space home pages (FHIR, HL7, FHIR-I, Patient Care, CDS, Imaging Integration, TSC, FMG, HL7 Processes, Publishing, Project Proposals, PSS, WGM, FHIR Community Process, Events, EST);
  - 40 process pages: IG proposals and their index, PSS pages, TSC project approval requests, publication requests, TSC and work-group e-votes, decision logs, minutes and agendas (TSC, FMG, FHIR-I, SDC, Patient Care, CDS), a ballot reconciliation page;
  - the page templates of the FMG, FHIR-I, Patient Care, FHIR and HL7 Processes spaces (26 templates).

### Macros, by how much they are used

| Macro (Confluence name) | Pages site-wide | What it does for HL7 people | Example |
|---|---|---|---|
| Jira (`jira`) | 9,022 | Shows one Jira issue as a live chip, or a JQL table. Minutes cite the trackers they discussed; PSS approval queues list every PSS. | FHIR-I minutes [513542178]: 20 single-issue embeds (`key = FHIR-52952`). "Project Scope Statements Approvals in Jira" [37912945]: `jqlQuery = issuetype = "Project Scope Statement"`, `maximumIssues = 1000`, with a column for the sponsoring WG |
| Info/note/tip/warning, panel | 5,859 / 99 / 80 / 56, panel 222 | Callouts; panels are used as coloured boxes for layout | The FHIR home page has 22 panels; FCP home has 21 |
| Page properties (`details`) | 3,748 | Marks a key/value table so that a report can roll it up | Every Connectathon track (26/26). TSC approval requests: Status, Moved-Second, Affirm-Negative-Abstain, Date, Owner, Project Insight ID [453914278] |
| View file (`view-file`) | 3,959 | Shows an attached PDF, PPTX or XLSX inline | 7 of 26 tracks (kickoff decks); FMG minutes |
| Table of contents (`toc`) | 3,017 | Page outline | 25 of 26 tracks; IG proposals; minutes templates |
| Create from template (`create-from-template`) | 2,651 | A "New X" button on an index page | "Propose a Track" on the event page (templateId 92930070); "Create New FHIR IG Proposal" [66928708]; "Create Agenda" [79502438] |
| Status lozenge (`status`, and the third-party `status-handy`) | 515 + 2,304 | A coloured state chip, usually inside page properties | `status-handy Status=Approved` on every TSC approval request |
| Table Filter, Table Plus (third-party: Stiltsoft) | 1,675 / 735 | Sort, filter and export controls around a table, usually around a report or a Jira table | The event page wraps its track report in both [498537691] |
| Children, page tree (`children`, `pagetree`, `pagetreesearch`) | 1,423 / 72 / 13 | Lists child pages; navigation | The HL7 Processes home is a tip and a children list; the IG Proposals index |
| Layout (`section`, `column`) plus native layouts | 749 / 695 | Multi-column pages | Most home pages use 2 to 10 layout sections |
| `widget`, `html`, `iframe` | 755 / 185 / 3 | Embedded video, raw HTML and CSS | The event page carries an `html-bobswift` block whose only job is CSS to widen a report column |
| Content by label, recently updated, blog posts, contributors | 493 / 143 / 22 / 63 | Lists of pages chosen by label or recency | CDS Meeting Index: `label = "meeting-notes" and lastmodified >= now('-1w')` [40742690] |
| Expand, cloak | 450 / 122 | Hidden text | FHIR resource and profile proposal templates have 15 cloaks each |
| Attachments, gallery, multimedia | 408 / 2 / 6 | File lists | |
| Anchor | 390 | Link targets inside a page | "How to Create a PSS in Jira" has 15 [91986240] |
| Task report (`tasks-report-macro`) and inline tasks | 360 report pages; 13,332 pages labelled `meeting-notes` | Action items with an @assignee and a due date, rolled up by label | FMG minutes: "@… will reach out to Mary Ann re: exception request" [513542780] |
| Include, excerpt, excerpt-include | 300 / 256 / 28 | Reusing text from another page | Rare compared with copy-paste (see the pain points) |
| draw.io | 224 | Diagrams | The PSS process pages |
| Page properties report (`detailssummary`) | 169 | Turns the `details` tables of labelled pages into one table | The Connectathon event page; TSC "Decisions" [31689332]; the UK and Canada initiative registries |
| Vote (third-party) | 764 | Named votes with options, voters and comments | TSC e-Vote 2026-12-08 [513542710]: 7 votes on one page; options `abstain / affirmative / negative / refer to telecon` |
| HL7 custom: `stu-publication-request` | 38 | A form plugin. The page body is two placeholders plus the macro; the 31 numbered fields are stored by the plugin | FAST Consent publication request [515407909] |
| Styling: `auibutton`, `roundrect`, `div`, `button-handy`, `content-slider`, `navitabs` | 43 / 122 / 2 / 10 / 1 / 19 | Buttons and boxes on landing pages | The HL7 home page has 19 auibuttons |
| SQL query, calendar, Jira chart, roadmap, livesearch, table excerpt | 61 / 35 / 34 / 11 / 6 / 7 | Rare | |
| Comala workflows, Scroll, ConfiForms | 0 | Not installed (`macro = "workflow"` finds 0 pages) | |

Native storage elements that are not macros: `ac:task-list` (action items), `ri:user` (mentions: 27 on one SDC minutes page), `ac:placeholder` (template prompts: 21 in the track template, 24 in the IG proposal template), `<time>` (date chips).

### What each process runs on

| Process | Where it lives | What carries the workflow |
|---|---|---|
| **Connectathon tracks** | Confluence | `create-from-template` button → `details` on each track → `detailssummary` on the event page, which finds tracks by `label = "connectathon" and parent = currentContent()`. Sign-ups are elsewhere (Salesforce, SurveyMonkey). |
| **FHIR IG proposals** (199 pages) | Confluence, with the PSS in Jira | The template is prose with 24 placeholders and no page properties. **Status is a label** (`fhir-ig-proposal-pending` 33, `-approved` 159, `-retracted`). The index [66928708] is a `create-from-template` button, a `listlabels` cloud and a `children` list: there is no table of status, sponsoring WG or approval date. The approval date and PSS link are prose ("Committee Approval Date: 2026-11-09", "PSS-2803") [506659034]. |
| **PSS** | Jira (issue type "Project Scope Statement") | Confluence only embeds it. The Devices WG review page holds 47 single-issue Jira macros [358258061]. |
| **TSC project approval** | Confluence page per decision, plus Jira | `jira key=PSS-…`, then `details` (Status as `status-handy`, vote tally as text, date), labels `wgdecisions` / `decisions`, and an empty task list. The TSC "Decisions" report rolls them up [31689332]. |
| **e-votes** | Confluence | The third-party `vote` macro, several votes per page, in a "Decisions › 2026 e-Votes" tree. "e-Votes Archive" has an empty body [506662974]. |
| **Publication requests** | Confluence form plugin, plus email | `stu-publication-request` (31 fields: WG approval date and the minutes URL, the management group's approval date and its minutes URL, ballot tallies, the reconciliation spreadsheet URL, …). The rendered form says: "Submission is not automatic upon completion; please notify tscpm@HL7.org when the request is ready for review." The index "Publication Requests" [498543002] is a single link. |
| **Minutes and agendas** | Confluence, with trackers in Jira | One template per group: FHIR-I has 4 minutes templates (FHIR-I, SDC, Workflow, IG Authoring); Patient Care has 4; FMG has 10. They hold an attendance table marked with "x", Jira embeds for the agenda items, a task list with mentions, and the antitrust statement pasted as text. |
| **Decision logs** | Confluence | The Atlassian Decisions blueprint (`details` with Status, Stakeholders, Outcome, Due date, Owner), and the TSC's own variant with different keys. |
| **Ballot reconciliation** | Jira and the ballot desktop spreadsheet | The Confluence pages are only call logistics and the antitrust text, with no macros [515409309]. |

### Pain points, with evidence

1. **Reports fail silently on property keys that differ by a space or by case.** The Connectathon 44 event table has 10 columns, and 5 of them are empty in all 25 rows. Each empty column has a cause on the page:
   - "Track Lead Email(s)": the template's key has a trailing space, `Track Lead Email(s) `, and all 25 track pages copied it.
   - "Track Kick Off Call": the pages say `Track Kick off Call`.
   - "Specification(s) this track uses", "Zoom Link", "Agenda": no track page has these keys. Their nearest key is "Specification Information".

   The same headings are on CAT43 [468259447], so the columns have been empty for at least two events. Nobody gets an error.
2. **Reports select pages by a label that people forget.** The table lists 25 rows for 26 tracks. The missing one, Gravity SDOH [498545236], is the only track page without the `connectathon` label. The template adds the label; whatever path created the Gravity page did not.
3. **Report headings are copied with typos and nonsense:**
   - The CDS Meeting Index asks for `Moved/Second, Affirm/Negative/Abstain, … Owmer`. The TSC decision template writes `Moved-Second`, `Affirm-Negative-Abstain`, `Owner`, and its report still carries a `spaces = HWG` parameter although it sits in the CDS space [40742690].
   - The "Decision log" template in FMG, FHIR-I and the HL7 Board space has `headings = 1,2,3,4,5,6,7,8,9,10` [273943396].
   - The HSS task report points at space `BP` ("Page BluePrints") [79502438].
4. **Page properties swallow whole pages.** On 18 of 26 tracks, the `details` macro wraps 98–100% of the page, so scenario tables and the PIQI rule list become "properties". PIQI's page [498539127] has about 30 extra keys such as `ATTR_ISDATE` and `CONCEPT_HASCODE`. Key spellings also drift: `Track Kick-Off Call`, `Track Kickoff Call`, `SpecificationInformation`, `Zulip streamColor picker` (stray editor text inside the key).
5. **Templates are copies, and the copies drift:**
   - The live track template ("Connectathon Sub-Pages") lacks "Associated Work Group" and "Track Report", but 24 and 21 track pages have them. They come from an older copy.
   - FMG's space holds copies of the TSC templates ("TSC Decision WGM/Weekly", "TSC e-Vote").
   - There are two decision-property schemas (Atlassian's and the TSC's).
   - The IG Proposals index says it lists "proposals … for FHIR profiles": text copied from the profile proposals index.
6. **Status is kept in labels and lozenges that nothing checks.** IG proposal state is a label that someone has to add and remove by hand. A proposal can carry both `pending` and `approved`, or neither, and the index never shows state; it shows a label cloud. Approval status is a hand-set `status-handy` lozenge.
7. **Processes are split across systems, with links copied by hand:**
   - A publication request asks for the WG approval date and the minutes URL "where the Work Group voted" (fields 5–6, 8–9). The FAST Consent request [515407909] leaves all four blank, because the decision lives on a minutes page that the form cannot reference.
   - PSS state is in Jira; the approval decision is a Confluence page; the vote is a `vote` macro on a third page; publication is a plugin form, followed by an email to tscpm@HL7.org.
8. **Action items go stale or are carried forward by hand.** The CDS Meeting Index task report still shows tasks from April 2023 [40742690]. SDC minutes copy open items forward with "(carried forward)" [515408843].
9. **Boilerplate is pasted, not included.** The antitrust statement is pasted as text into the FHIR-I minutes [513542178] and the CARIN ballot reconciliation page [515409309]; no sampled minutes page includes it. Site-wide there are 300 includes but 13,332 meeting-notes pages.
10. **Macros as styling.** The track table needs an `html-bobswift` CSS block to set a column width. Home pages are built from layout sections, panels, `auibutton`s and sliders, and the HL7 home page is 33 kB of storage with 19 buttons, 11 panels and 10 layout sections. These pages can only be edited safely in the storage editor.
11. **Hidden content.** 450 expands and 122 cloaks. The FHIR resource and profile proposal templates have 15 cloaked blocks each.

## 2. Proposal: four building blocks, one model

Confluence has roughly 40 macros because each one is a separate plugin with its own parameters. Most of the jobs above are one of four things:
- show a live list of things;
- state typed facts about this page;
- reuse text from elsewhere;
- mark up prose.

Stoke already has the pieces: the kind registry, the query language, the Facts section, templates with hints, Subscriptions and `link-target`.

The model:
- **The Markdown is the only source.** Every directive is plain text in a section's `section-markdown`, round-trips through the editor and co-editing unchanged, and degrades to readable text in any other Markdown viewer.
- **Resolution happens at render**, in the browser (and in one shared resolver that the proxy and agents can call, see "Agents").
- Only two things are **materialised**, and both are stamped by the proxy on write, like the narrative is today:
  - typed facts as searchable extensions;
  - checklist items assigned to someone, as real Tasks.

### 2.1 Live list: a fenced block named after a kind

````markdown
```issues
space = SIA AND type = Decision AND status != Done ORDER BY key
show key, summary, assignee, status
```

```pages
under this page
show title, Type, Work group, Kickoff, Lead
```

```responses
form = "Participation" AND space = SIA
show author, System, Roles
```
````

- **Syntax:** the info string is a kind from the registry (`issues`, `pages`, `responses`, `forms`, `people`). The body is a Stoke query, plus an optional `show` line of columns.
  - Columns are kind fields (`key`, `status`, `assignee`, `title`, `updated`), facts (2.2) or question texts (responses).
  - Page-relative scopes: `under this page` (children), `in this space`, `from template "Track page"`.
- **Replaces:** `jira` (both forms), `detailssummary`, `children`, `contentbylabel`, `recently-updated`, `tasks-report-macro`, `blog-posts`, `table-filter` and `table-plus`.
- **Storage:** nothing beyond the text. The query language grows from Task-only to every kind in the registry (pages → `Composition?subject=…&parent-page=…`, responses → `QuestionnaireResponse?questionnaire=…`). The site search already crosses kinds, so this is the same compiler with more targets.
- **Render:** the list view the app already has, with dense uniform rows. A thin header shows the count and the compiled FHIR URL, the same as on the query page. Every embed has sort-by-column and CSV export, with no extra macro. With no `show` line, the kind's default columns are used.

  ```
  Open decisions · 4                                   Task?group-identifier=SIA&…
  SIA-14  Which version of the IG is under test        Josh Mandel     To do
  SIA-15  Test data: synthetic DICOM or donated        —               In review
  SIA-16  Who attests FMM evidence                     Brett Marquard  To do
  SIA-17  Zulip stream name                            —               To do
  ```
- **Live:** each embed holds one tab Subscription (`space-activity`, filtered by kind and space) and refetches on events. Several embeds of the same kind share one Subscription.
- **Easier to manage than Confluence:**
  - The editor parses the block as you type. An unknown kind, field, fact or form name is underlined, with the same typeahead as the query bar.
  - A mistyped column is an error you see when you write it, not a column that stays empty for two events.
  - Forms and templates are referenced by name in the text, and the resolver records their ids (2.3), so renaming a form does not break the block.
- **Not covered:** HL7 Jira. A Jira embed needs a server-side integration with HL7's Jira. See section 3.

### 2.2 Facts: typed, defined once in the template, rolled up by any `pages` embed

The template's Facts section declares the keys and their types. Hints already carry instructions, so the type goes in the hint:

```markdown
## Facts
- Type: <!-- choice: Test an IG | Test a resource | Education -->
- Work group: <!-- text -->
- Kickoff: <!-- date-time; within Dec 8–18 -->
- Lead: <!-- people -->
- Status: <!-- status: Proposed | Scheduled | Dropped -->
```

A page made from the template fills in the values:

```markdown
## Facts
- Type: Test an IG
- Work group: Imaging Integration
- Kickoff: 2027-01-05 11:00 ET
- Lead: @jmandel, @bmarquard
- Status: Scheduled
```

- **Types:** text, choice, status (a choice shown as a chip), date and date-time (shown as a date chip: "Jan 5 · in 3 weeks"), people (mentions), link and number. That is the whole list.
- **Storage:**
  - The Markdown is the source.
  - On every write, the proxy parses the Facts section against the page's template (`from-template`) and stamps an extension per fact on the Composition: `page-fact` with `key` (a code derived from the label: `kickoff`) and a typed value (`valueDateTime`, `valueReference` to a Practitioner, `valueCoding`, `valueString`).
  - A custom SearchParameter, `fact` (a token on `key|value`, plus a date variant), makes `Composition?fact=type|test-an-ig` work.
  - Facts that do not parse are kept as text and flagged; they are never dropped.
- **Render:** the header rows Stoke already shows (`cat-facts`), now with chips for status and dates and avatars for people. Rolling them up is just a `pages` embed whose columns are fact labels:

  ```
  Tracks · 27                                         from template "Track page"
  Title                     Type          Lead                Kickoff        Status
  SMART Imaging Access      Test an IG    Josh Mandel         Jan 5 · 3 wk   Scheduled
  FHIRcast                  Test an IG    Celeste Hicks       Dec 7 ✕ window Scheduled
  Gravity SDOH              Test an IG    —                   —              Proposed
  ```

  A date outside the window in its hint is marked in place; this is the readiness check, as data.
- **Live:** the embed refetches on Composition changes in the event's spaces.
- **Easier than Confluence:**
  - **One place defines the keys.** The editor autocompletes the labels after `- ` in Facts, warns on an unknown label ("Track Kick off Call is not a fact of Track page; did you mean Kickoff?"), and checks the value against its type.
  - **Membership comes from structure, not from labels.** `under this page` or `from template` cannot lose Gravity SDOH.
  - **Rename is one action.** Renaming a fact in the template offers "Rename in 27 pages", which is one transaction of PATCHes to their drafts and published versions.
  - Pages sort and filter by fact everywhere (`pages` query: `Status = Scheduled`).
- **What it replaces:**
  - `details`, `detailssummary`, `status` and `status-handy`, and labels used as state (`fhir-ig-proposal-approved` becomes `Status: Approved`).
  - The Kickoff date parsed today from the Links line (`Kickoff Mon D, YYYY`), which is fragile, becomes a typed fact.

### 2.3 Transclusion: show a section of another page

```markdown
![[Antitrust statement]]
![[Track page template#Security and privacy considerations]]
```

- **Syntax:** `![[Page]]` or `![[Page#Section]]`. This is the embed form of the `[[Page]]` links that the wiki design already plans (realtime-design section 6). Typing `[[` autocompletes page titles, and `#` autocompletes their section titles.
- **Storage:**
  - The text stays as typed.
  - On write, the proxy resolves the title to the Composition and the section to its code or position, and records a `link-target` extension (the same extension issue links use), so the reference is by id.
  - On render, the id wins over the title. A renamed page still resolves.
  - Renaming a page offers to rewrite the titles in the pages that link to it, which are found by `link-target`.
- **Render:** the section's published Markdown, inline, with a thin left rule and a small "from Antitrust statement" link. The text is not hidden behind an expander.
- **Live:** it re-renders when the source page is published.
- **Easier than Confluence:** no excerpt markers to place, and section headings are the excerpt boundaries. A broken reference shows as "Missing: Antitrust statement" in the editor and in a space-wide "broken references" list.

### 2.4 Prose marks: standard Markdown, no new syntax

| Job | Syntax | Notes |
|---|---|---|
| Callout (info/note/tip/warning/panel) | GitHub alerts: `> [!NOTE]`, `> [!WARNING]` | Two looks, plain and warning. GitHub's other three (TIP, IMPORTANT, CAUTION) render as one of those two |
| Date chip | an ISO date in text, `2027-01-12` | Rendered as "Jan 12, 2027 · in 4 weeks"; past dates turn grey |
| Status chip | a `status` fact, or an issue key | Issue keys already strike through when Done; no free-floating lozenges |
| Mention | `@login` (exists) | Becomes searchable: the proxy records mentions in pages so they reach the Inbox |
| Checklist → real Tasks | `- [ ] @anne Draft the new FMG charter by 2027-01-07` | See below |
| Table of contents | none | Pages with three or more `##` sections show an outline in the right margin automatically; `toc` is never typed |
| Children / page tree | the sidebar tree (exists), or a `pages under this page` embed | |
| Images | exists (Binary) | |

**Checklists as Tasks.**
- Plain `- [ ]` items stay checkboxes in the text.
- An item that names a person becomes a real Task when the page is published:
  - code `action-item`, `owner` the person, `due` from the date, focus the page;
  - it gets a key, so it shows on that person's Inbox and on the space board.
- The proxy appends the key to the line (`- [ ] @anne Draft the new FMG charter by 2027-01-07 (FMG-41)`).
- From then on, the checkbox renders from the Task's status. Ticking it moves the Task to Done, and closing the Task ticks the box.
- "Carried forward" becomes an `issues` embed in the next minutes: `code = action-item AND space = FMG AND status != Done`. That replaces `tasks-report-macro` and the stale 2023 lists.

### 2.5 Processes: forms, requests and decisions instead of macro stacks

Stoke's existing kinds fit most of the process pages better than any macro could:

| HL7 process | Stoke | Fit |
|---|---|---|
| Publication request (31-field plugin form + email to tscpm) | A **Questionnaire** in the TSC space. Submitting it creates a review **Task** (form request in reverse: assigned to the TSC queue). Fields 5–6 and 8–9 become **references to the WG and FMG Decision Tasks** instead of pasted minutes URLs. The queue is an `issues` embed on the TSC page. | Good. This is the intake-and-queue shape forms already do (the bug report → issue mapping) |
| Approval request page (`details` + `status-handy` + vote tally text) | A **Decision Task** (exists): status = Approved / Not approved, the tally, mover and seconder as fields or facts, a link to the PSS. The TSC "Decisions" report is `issues type = Decision AND space = TSC`. | Good |
| e-Vote (`vote` macro) | A **Vote** form (Questionnaire with one choice question: affirmative / negative / abstain / refer to telecon, plus a comment) attached to the Decision Task; one QuestionnaireResponse per voter, editable until it closes; the tally renders on the decision. | Good, with one gap: who is eligible to vote (the TSC roster) has to be a space Group's membership, and the form must refuse non-members (a proxy rule) |
| IG proposal (prose template, status as labels) | A **page** from an "IG proposal" template (the prose stays prose) with facts: Status, Sponsoring WG, Approval date, PSS, Publishing lead. The index is a `pages from template "IG proposal"` table. | Good for the document and the index; approval itself is a Decision Task that links to it |
| PSS (Jira) | Stays in Jira. Stoke shows PSS keys as links. | Poor until there is a Jira integration (section 3) |
| Minutes | A page template per space (one, not four); attendance as a `people` fact (or a form for a roll call), action items as Tasks, decisions as Decision Tasks linked from the minutes, the antitrust statement as `![[Antitrust statement]]`. | Good |
| Ballot reconciliation | Stays in Jira and the ballot spreadsheet. | Out of scope |

### 2.6 Agents (llms.txt)

- A new `/llms-full.txt?section=pages-syntax` section documents:
  - the four fence kinds and the `show` line;
  - the Facts format and how to read a template's fact types (from its hints);
  - `![[…]]`;
  - GitHub alerts;
  - checklist Tasks.
- **Read:** agents get the Markdown from the Composition, as today. To get resolved content without reimplementing the query language, they call `POST /fhir/Composition/<id>/$render` (proxy-run, the same resolver as the browser). It returns each embed's compiled FHIR search URL and its rows as JSON, and each transclusion's resolved Markdown. Facts are also available directly as `page-fact` extensions, and through `Composition?fact=…`.
- **Write:** agents write Markdown into the draft and publish, as today. On every draft write, the proxy returns an `OperationOutcome` with warnings (unknown fact key, value of the wrong type, broken `[[…]]`, invalid embed query). It does not reject the write, so a person and an agent can fix a draft together.

## 3. What not to build, and why

- **Layout and styling macros** (section/column, panel colours, `div`, `roundrect`, `auibutton`, sliders, tabs, raw `html` and CSS):
  - They account for most of the unmaintainable storage seen above.
  - Stoke pages get one column, and home and landing pages are app screens (the event and track views), not hand-built layouts.
- **`html`, `iframe` and `widget` embeds:** they are a security hole on an open read/write site, and an embed of an arbitrary page cannot be validated. Links are enough. If video is needed later, add an allow-listed host card (YouTube, Zoom recordings).
- **Expand and cloak:** Josh's rule is that nothing is hidden. Long optional content goes on a child page.
- **Excerpt markers, `include` of whole pages:** `![[Page#Section]]` covers both, with sections as the boundaries.
- **A separate status lozenge, `date` or `vote` macro:** these are a typed fact, an ISO date, and a form.
- **Table Filter, Table Plus, table excerpt, pivot, chart:** every embed sorts and exports, and charts belong in reports.
- **`create-from-template` buttons:** "New page" already offers the space's templates, and fixed actions ("Propose a track" on an event) belong in the app, as on the event page.
- **Labels as a general mechanism:** facts and structure (parent, template, space) do the selecting. A free-form label system brings back pain points 2 and 6.
- **recently-updated, contributors, profile pictures, livesearch, page-tree search:** these are history, space membership and the site search, which already exist.
- **Jira embeds (for now):** 9,022 pages show that HL7 needs this, but it is an integration project (auth, CORS, rate limits, HL7 Jira's custom fields) and not a markup feature. Until then, keys like `PSS-2803` and `FHIR-52952` auto-link to jira.hl7.org. Revisit if Stoke is used beyond Connectathon.
- **view-file for PDFs and slides:** this is a real gap (3,959 pages; kickoff decks), but it is the planned attachments work (DocumentReference + Binary), not a macro. When it exists, a dropped PDF shows as a file row with a preview link.
- **Calendar:** that is the Calendar round (the kickoff call as an `Appointment`).

## 4. Phased plan

### Phase 1: lists, facts and the event table (about 2 weeks for one agent, then review)

| Piece | Size |
|---|---|
| Query language over pages and responses (compiler targets, typeahead fields, tests) | M (3–4 d) |
| Fenced embeds: the parser, the shared resolver, the list renderer with `show` columns, sort and CSV, one Subscription per kind, editor underline and typeahead inside fences | M (3–4 d) |
| Typed facts: hint types in the template, a parser and validator shared by the editor and the proxy, the `page-fact` stamp, the `fact` SearchParameter in `conformance.ts`, a backfill script, header chips | M (3 d) |
| Connectathon: the Track page template gains typed facts (Type, Work group, Kickoff, Lead, Status); the import fills them; the event page's track list becomes a `pages` embed on the event page | S (1–2 d) |
| GitHub alerts, date chips, the automatic outline | S (1 d) |
| llms.txt section; `$render` | S (1 d) |

What this replaces: the Connectathon report table, Jira-style issue lists, children lists and status lozenges, which are the most-used jobs after the Jira embed.

### Phase 2: reuse and action items (about 1.5 weeks)

- `![[Page#Section]]`, with `link-target` resolution, rename rewrites and a broken-references list (M).
- Checklist items with `@person` become Tasks, with two-way ticking (M).
- Fact rename across pages, and the template-update offer (S–M).

### Phase 3: processes (about 2 weeks, after Phase 1 is in use)

- Vote form on Decision Tasks, with a roster rule (M).
- Publication-request-style intake form → review Task queue, with references to decision Tasks (M).
- IG proposal template with facts (S).
- Attachments (DocumentReference) for decks and PDFs (M, already deferred).

### Decisions for Josh

1. **Fences named after kinds, or one generic directive?**
   - Embeds could be written as ```` ```issues ```` / ```` ```pages ```` fences (proposed: plain, they degrade to readable code elsewhere, and need no new parser) or as one directive form such as `::: embed issues …` (remark-directive style, which also allows inline directives later).
   - Fences keep the syntax to things people already know. The cost is no inline embeds; inline jobs (chips, mentions) are covered by plain text instead.
2. **Materialise facts on the Composition, or parse them at render only?**
   - Proposed: the proxy stamps a `page-fact` extension per fact plus a `fact` SearchParameter. Facts are then searchable by any FHIR client and agent, and roll-ups across spaces are one search.
   - Render-only parsing needs no conformance change, but a roll-up must fetch every page, and agents must parse Markdown.
   - Stamping follows the narrative precedent (the proxy derives it on every write).
3. **Should assigned checklist items become real Tasks?**
   - Proposed: yes, for `- [ ] @person …` lines on publish, with the key written back into the line. Action items then reach the Inbox and the board, and "carried forward" becomes a query.
   - The cost: publishing a page creates issues in the space, and the page text gains keys. The alternative is checkboxes stay text, with a page-local list only.
4. **Where do fact types live?**
   - Proposed: in the template's hint comments (`<!-- date -->`), so a template is still one Markdown page and editing it in the wiki editor changes the schema.
   - The alternative is a separate Questionnaire as the fact schema. That is more formal and reuses the form builder, but the schema then lives somewhere other than the page people edit.
5. **Process scope:** should Stoke take on TSC-style decisions, votes and publication requests (Phase 3) at all, or stay with Connectathon pages? The fit is good (section 2.5), but it widens Stoke from running a Connectathon to running HL7 governance, and parts of those processes stay in Jira.

### Decided (Dec 2026)
Josh had no preference, so the recommendations stand: fenced blocks named by kind; facts stamped by the proxy as `page-fact` extensions with a `fact` SearchParameter; checklist lines naming a person become action-item Tasks on publish; build Phases 1 and 2 now and decide on Phase 3 (governance processes) once they are in use.
