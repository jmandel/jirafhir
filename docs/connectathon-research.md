# Connectathon research: process, templates and the state of Connectathon 44

Sources: HL7 Confluence pages, imported 2026-12-11. Numbers in brackets are Confluence page ids. The extracted data is in `data/connectathon/`: `event.json`, `tracks.json` (26 tracks), `templates.json` and `smart-imaging.json`. "Inferred" marks anything not stated on a page.

## Lifecycle and the artifact at each stage

| Stage | CAT44 date | What happens | Artifact / tool |
|---|---|---|---|
| Proposal | due Fri Nov 6, 2026 | The lead creates the track page from the "Propose a Track" Confluence template (templateId 92930070). "This will become your track page." | A Confluence child page under the event page [498537691]. The event page's auto-generated track table indexes these pages. |
| Track-lead kickoff | Tue Nov 10, 4 PM ET | The administrator covers track requirements, the scheduling process, the pre-Connectathon survey and Q&A. | A Zoom link on the event page. |
| Touchpoints | Tue Dec 1, Tue Dec 8, Tue Jan 5 (final), all 4 PM ET | Check-ins between the administrator and the track leads. | Zoom links on the event page. |
| Early-bird registration and drop date | Fri Dec 11, 2026 | Early-bird registration closes. A track still scheduled on this date "must proceed". | Registration runs on the HL7 Salesforce portal. Fees are not shown on the event page. |
| Track kickoff calls | Dec 8–18 | Each lead hosts a call using the Google Slides kickoff template, posts its time and link on the track page, and posts the recording afterwards. | The track page and a Zoom or Teams meeting. |
| Participant info session | Wed Dec 16, 12:00 PM ET | One session for all participants. At CAT43 the recording was posted to the event page afterwards [468259447]. | Zoom link on the event page. |
| Participant prep | before the event | Participants register, complete the Pre-Connectathon Survey (SurveyMonkey), read the track page, attend the kickoff, and set up their test environment. | Survey, track page and Zulip. |
| Event | Jan 12–14, 2027, virtual, ET | Testing in breakout sessions and on Zulip. The breakout schedule link is still "TBA". | Breakout schedule (a Google Sheet at CAT43), Zulip, session capture page [510234559]. |
| Report-out | written during or just after the event | The lead writes the "Track Report as an addendum to your Track Page" from the FMG template [474745406]. At CAT43 these were child pages under one results index [491914424]; at CAT42 they were a single PDF [413053479]. | A Confluence page per track. |
| FMM / FMG | after the event | FMG credits FMM 2 when ≥3 independently developed systems interoperated, using about 80% or more of the core elements with semi-realistic data, and the results were reported to and accepted by FMG [474745406]. During the event the lead must "validate whether the FMM 2 objective ... has been met" [75169877]. | The report-out's FMM 2 fields, its section 10 submission link and the lead's attestation. |

What stays the same across events: CAT42 [413053479], CAT43 [468259447] and CAT44 share the page skeleton, the template id, the kickoff slide template and the timing pattern. Proposals are due about 2 months ahead. There is one track-lead kickoff, then 2–3 touchpoints. The drop date coincides with the early-bird cut-off. Track kickoffs fall in a 10-day window ending about 3–4 weeks before the event. The report-out format has changed: a PDF at CAT42, FMG-template pages with FMM 2 fields from CAT43.

## Roles

- **Connectathon Administrator** (Sandy Vance): owns the event page, the key dates, touchpoints, scheduling and the drop decision.
- **Track lead(s)** [75169877, 45974061]:
  - Before the event: writes the proposal (a new one each event, with lessons learned), answers FMG, recruits participants and makes sure they fill in the survey, sets up a Zulip thread and keeps the registered-participant list current "ideally every few days".
  - TestScripts are expected for every scenario (older guidance mentions Touchstone accounts and AEGIS).
  - During the event: runs Zulip, files HL7 Jira tickets, suggests bonus tasks, validates FMM 2 and chooses presenters for the session capture.
  - After the event: writes the report-out.
- **Participant**: a system or organization testing one or more of the track's *system roles*. Registration, the survey and the kickoff call are expected beforehand [498537691].
- **Observer**: listed separately in the report-out ("Observers (not actively testing)").
- **FMG**: reviews proposals and accepts FMM evidence.

## Templates (full field lists in `templates.json`)

- **Track page** has 17 fields: Short/Long Description, Type, Track Report link, Associated Work Group, Related Tracks, Call for participants, Prerequisites, Lead(s), Lead Email(s) (a separate field), Specification Information, Expected Participants, Zulip stream and Track Kick off Call. Then a Testing Scenario section with **System Roles** (Role N Name and description) and **Scenarios** (Action / Precondition / Success Criteria / Bonus point / TestScript(s)), followed by Security and Privacy Considerations.
  - The live template could not be read. Field labels come from the filled pages, and the help text from an older copy [79510863].
- **Report-out** (FMG [474745406]): a header, then a Testing History table per artifact (published versions and running Connectathon tallies), then sections:
  - **1** Artifacts and versions: new, updated or unchanged; current and target FMM; coverage %.
  - **3** Participants: a table of system, organization, role(s), scenarios and "independently developed?", plus the count of independent systems and any affiliation.
  - **4** Scope covered, scenarios executed, % of core elements, out of scope, realistic data.
  - **5** "Did ≥3 independently developed systems interoperate?", what success meant, per-scenario outcomes, partial evidence.
  - **6** Achievements.
  - **7** Issues and HL7 Jira tickets.
  - **8** Links.
  - **9** Next steps.
  - **10** FMG submission (yes/no and link) and the lead's attestation.
  - FMM 2 fields are marked as such. The template has no section 2.

## Pain points visible in the pages

**Track pages: 26 tracks, read Dec 11, which is the drop date and partway through the kickoff window.**

Kickoff calls:
- **10 of 26** give no kickoff date: the field is empty or "TBD". Among them are SAFR [506658946], ACCESS [506660238] and EOM [506660245].
- **3** give a date outside the Dec 8–18 window:
  - Eye Care: Nov 23 [506659213].
  - FHIRcast: Dec 7 [504662061].
  - FAST Consent: "December 11, **2027**" [515408082].
- **Only 10 of 26** give a join link or joining instructions.
- **4** of the 9 tracks whose kickoff fell before Dec 11 have posted a recording.
- Clinical Reasoning links the **September** deck "Kickoff-2026-09-01.pptx" [504662379].
- US Quality Core's "Slides:" link points to a Zoom meeting [498545196].

Roles, scenarios and success criteria:
- **8 of 26** list no system roles.
- **3** list no scenarios: OHIA, which has only the empty template [498539107]; Burden Reduction, whose scenario table has only the example row [504660034]; and ACCESS, which defers to an external manual.
- Of these, **2** list roles but no scenarios: Burden Reduction and ACCESS.
- **7** list scenarios but no roles.
- **7 of 26** have no success criteria anywhere:
  - the 3 above with no scenarios;
  - PICSA, PDex, PACIO and FAST Consent, which have scenarios but no criteria (FAST Consent has 13 scenarios and none has criteria).
- **Only 11** give success criteria for every scenario.
- **3** still contain template help text: OHIA, CDS Hooks [504662051] and FHIR Testing [510232219].

Other fields:
- **15 of 26** have no Security and Privacy section.
- **9 of 26** list no expected participants (empty, "TBD" or only a head-count).
- **5** have no work group.
- **19 of 26** have at least one TBD / "to be confirmed" / "coming soon" field. FHIR-I [498545261] has "links coming soon", a "TODO: Gino" note, and 7 of its 10 scenarios are titles only.
- **9** contain stale content from earlier events:
  - "2026 - 01 Physical Activity" [498545271] carries a 2026 title under the 2027 parent and refers to participating "in person" at a virtual event. Its body has no dates, so it cannot be confirmed as a copy of the Jan 2026 page.
  - Gravity SDOH [498545236] says screening is "anticipated January 2024".
  - PICSA's Zulip topic is "Connectathon 43" [498539120].
  - OHIA marks items "out of scope for Connectathon 43".
  - EOM gives an "October 2026" target date that has already passed.
- In total `tracks.json` records **178 gaps**. The "Track Report" field is empty on 23 pages, which is expected before the event.

Lead contacts:
- PIQI [498539127] lists no lead emails at all.
- **5 tracks** have at least one lead without an email.
- Names and emails sit in separate fields, so pairing them is guesswork. An OHIA email has no domain ("ryan.lee"). An ACCESS lead's name is spelled "Conner" but the email has "connor".

**Event index table.** The auto-generated table on [498537691] has **25 rows for 26 tracks**: Gravity SDOH is missing. Five of its 10 columns are empty in every row: Lead Email(s), Specification(s), Kick Off Call, Zoom Link and Agenda. The same five columns are empty on CAT42 and CAT43 as well. The likely cause is that the column labels do not match the track-page labels, for example "Track Kick off Call" vs "Track Kick Off Call" (inferred). Five quick links on the event page have no target: Break Out Schedule ("link TBA"), Attendees, Feedback Survey, Track Report, and the breakout-session sign-up.

**Report-outs (sample of 5 CAT43 reports: Imaging [491914469], Clinical Reasoning [491914443], PCT [491914450], NDH [491914462], Questionnaires [491914476]).**
- **0 of 5** complete every FMM 2 field.
- **0 of 5** fill in "% of core elements".
- **0 of 5** give an FMG submission link.
- **1 of 5** has a signed attestation.
- The independent-system count was written as "2", "15?", "#", "# 2" and "#".
- **Only PCT** answers "Yes" to ≥3 systems interoperating, but it leaves the count field as "#". This is the closest any of them comes to FMM evidence.
- **Imaging** answers "No", with 2 systems, so it lacks FMM evidence. It also says "Connectathon Number 1" and "2nd" for the same artifact, which the template's own contradictory help text invites.
- The participant tables already hold the information needed for the count. The summary fields were simply not derived from them.

**Practices on individual track pages (not systematic).**
- Burden Reduction keeps a participant roster of about 35 organizations and a separate Track Support page listing endpoints and credentials [453909615]. That page also shows a test-server client secret publicly.
- Only **3 of 26** track pages have a participant sign-up or roster.
- Tools named on track pages:
  - TestScripts: 9 tracks.
  - Touchstone: 6.
  - Postman: 5.
  - Inferno: 3 (including the US Quality Core test kit).
  - Reference implementations: several, e.g. the NDH RI server and the Gravity RIs.

**SMART Imaging Access** (see `smart-imaging.json`):
- A standalone virtual event is a candidate for Thu Jan 21, 2027: 10:00–12:00 and 13:00–14:00 ET, proposed by Brett Marquard, "details to be circulated" [513540505].
- It cannot join CAT44: proposals closed Nov 6 and the drop date was Dec 11 (inferred).
- The ballot is requested to open Feb 19, 2027. The request was approved by TSC 10-0-2 [515408777, 506665404], and scope is to lock around Feb 20 [515408544].
- The IG proposal requires documented testing across ≥3 independent implementations before ballot [506659034].
- Three issues are open (#13, #22, #23). Their proposals go to the Dec 17 call.
- Not yet decided: lead, registration, Zoom/Zulip, kickoff, test servers and data, scenarios, the version under test, and the plan for FMM evidence.

## Implications for tooling (mapped to the approved areas)

1. **Landing pages and event/track spaces**
   - An event space holds the key-date timeline (every row in `event.json`) with join links, and every link is checked so a link-less "quick link" or "TBA" is flagged.
   - Track spaces are generated from structured track data. The index is then built from the same records, so it cannot drop a track or lose columns.
   - The SMART Imaging standalone event uses the same shape: an event space with one track.
2. **Participation forms and roster**
   - Make the track page a Questionnaire built from `templates.json#trackTemplate`. Leads become a repeating group of name, email and org, which removes the pairing problem.
   - Add a participant registration form per track (system, org, role(s), scenarios) that feeds a roster. Today only 3 of 26 pages have one, and the lead's Zulip roster duty is manual.
   - Handling test-server credentials outside public pages is a separate need (speculative).
3. **Results matrix and report-out with the FMM 2 check**
   - A roster × scenario matrix recorded during the event can pre-fill report-out sections 3–5.
   - The FMM 2 check then counts independent systems (distinct org and codebase, with an affiliation flag) and whether ≥3 interoperated per scenario, from data rather than free text.
   - Required FMM 2 fields are enforced only when the target FMM is 2 or higher. This addresses "#", "15?", blank coverage and missing attestations.
   - Whether FMG would accept the evidence from a standalone event is not stated (decision D10).
4. **Readiness checklist, decision items and dashboard**
   - Each check in `tracks.json` becomes a readiness rule: kickoff dated, in window and linked; recording posted after the date; roles ≥1; scenarios ≥1 with success criteria; security stated; no TBD, template text or previous-event text; work group; expected participants.
   - A dashboard across the 26 tracks shows these per track, as counted above.
   - Decision items are first-class objects. The SMART Imaging D1–D10 in `smart-imaging.json` are the first set. CAT44 examples are FAST Consent's "2027" kickoff date and the Physical Activity title.

Not covered (could not be accessed or not attempted): the live track template (templateId 92930070), the registration portal (fees), the kickoff slide template (Google Slides), the CAT42 PDF report, and any FMG FMM decision records. No page found explains how FMG records acceptance.
