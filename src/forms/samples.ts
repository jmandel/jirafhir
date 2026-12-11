// Three example forms (used by scripts/seed-forms.ts and the forms tests), one per demo space.
import { NS } from "../model";
import { mappingExtension } from "./extract";
import { EXT_FORM, computerName, withSpace, type AnswerOption, type QItem, type Questionnaire } from "./model";

let system = "";
const opts = (...xs: [string, string][]): AnswerOption[] => xs.map(([code, display]) => ({ valueCoding: { system, code, display } }));
const help = (linkId: string, text: string): QItem => ({ linkId: `${linkId}-help`, type: "display", text });

/** Option codes use the form's own system; set it before building the items. */
const begin = (id: string) => { system = `${NS}/Questionnaire/${id}/answers`; };
function form(id: string, title: string, space: string, description: string, item: QItem[], extra: Partial<Questionnaire> = {}): Questionnaire {
  return withSpace({
    resourceType: "Questionnaire", id, url: `${NS}/Questionnaire/${id}`, version: "1", name: computerName(title), title,
    status: "active", date: "2026-12-11T00:00:00Z", publisher: "joshbot", description, item,
    extension: [{ url: EXT_FORM.owner, valueReference: { reference: "Practitioner/u-joshbot" } }],
    ...extra,
  }, space);
}

/** proj-sig: what an implementer tried against the Digital Signatures page. Shows enableWhen and a repeating section. */
export function signatureReport(): Questionnaire {
  begin("sig-implementation-report");
  return form("sig-implementation-report", "Signature implementation report", "proj-sig",
    "Tell us what you built or tested against the R6 [Digital Signatures](https://build.fhir.org/signatures.html) page. One report per system; you can come back and amend it.",
    [
      {
        linkId: "system", type: "group", text: "Your system", item: [
          { linkId: "system-name", type: "string", text: "System or library name", required: true },
          { linkId: "organization", type: "string", text: "Organization" },
          { linkId: "role", type: "choice", text: "What does it do with signatures?", required: true, answerOption: opts(["sign", "Creates signatures"], ["verify", "Verifies signatures"], ["both", "Both"]) },
          { linkId: "formats", type: "choice", text: "Signature formats", repeats: true, answerOption: opts(["jws", "JWS (JSON)"], ["xmldsig", "XML DSig"]) },
          { linkId: "canonicalization", type: "open-choice", text: "Canonicalization used before signing", answerOption: opts(["jcs", "RFC 8785 (JCS)"], ["fhir-json", "FHIR canonical JSON"], ["none", "None (signs bytes as sent)"]) },
        ],
      },
      {
        linkId: "example", type: "group", text: "The spec's example signature", item: [
          { linkId: "tried-example", type: "boolean", text: "Did you try to verify the example signature on the page?", item: [help("tried-example", "The Bundle example with a JWS in Bundle.signature.")] },
          { linkId: "example-result", type: "choice", text: "Did it verify?", enableWhen: [{ question: "tried-example", operator: "=", answerBoolean: true }], answerOption: opts(["yes", "Yes"], ["no", "No"], ["unclear", "Couldn't tell"]) },
          { linkId: "example-problem", type: "text", text: "What went wrong?", required: true, enableWhen: [{ question: "example-result", operator: "=", answerCoding: { code: "no" } }, { question: "example-result", operator: "=", answerCoding: { code: "unclear" } }], enableBehavior: "any" },
        ],
      },
      {
        linkId: "test", type: "group", text: "Test signature", repeats: true, item: [
          { linkId: "test-resource", type: "string", text: "Resource type signed" },
          { linkId: "test-outcome", type: "choice", text: "Outcome", answerOption: opts(["pass", "Verified"], ["fail", "Failed"], ["partial", "Verified with workarounds"]) },
          { linkId: "test-notes", type: "text", text: "Notes" },
        ],
      },
      { linkId: "readiness", type: "integer", text: "How ready is the page for Normative, from 1 (not at all) to 5 (ready)?", item: [help("readiness", "Your overall impression after implementing.")] },
      { linkId: "tested-on", type: "date", text: "Date of testing" },
      { linkId: "repo", type: "url", text: "Link to code or test results" },
      { linkId: "comments", type: "text", text: "Anything else the editors should know" },
    ]);
}

/** proj-igp: a bug report that creates an issue in the IGP space on submit (extract mapping). */
export function igpBugReport(): Questionnaire {
  begin("igp-bug-report");
  const q = form("igp-bug-report", "IG Publisher bug report", "proj-igp",
    "Report a problem with the FHIR IG Publisher. Each submitted report becomes an issue in the **IGP** space.",
    [
      { linkId: "summary", type: "string", text: "One-line summary", required: true, maxLength: 200 },
      { linkId: "kind", type: "choice", text: "What kind of problem?", required: true, answerOption: opts(["build-fails", "The build fails or crashes"], ["wrong-output", "Wrong or broken output"], ["validation", "Wrong validation message"], ["slow", "Slow or uses too much memory"], ["other", "Something else"]) },
      { linkId: "area", type: "choice", text: "Area", repeats: true, answerOption: opts(["rendering", "Rendering"], ["validation", "Validation"], ["terminology", "Terminology"], ["packages", "Packages"], ["templates", "Templates"]) },
      { linkId: "version", type: "string", text: "IG Publisher version", required: true, item: [help("version", "Printed at the top of the build log, e.g. 1.8.5.")] },
      { linkId: "ig-url", type: "url", text: "Link to the IG source (GitHub repo or CI build)" },
      { linkId: "steps", type: "text", text: "Steps to reproduce", required: true },
      { linkId: "expected", type: "text", text: "What did you expect?" },
      { linkId: "actual", type: "text", text: "What happened instead?" },
      { linkId: "blocking", type: "boolean", text: "Is this blocking a ballot or publication?" },
      { linkId: "deadline", type: "date", text: "Deadline", enableWhen: [{ question: "blocking", operator: "=", answerBoolean: true }] },
    ],
    { extension: [{ url: EXT_FORM.owner, valueReference: { reference: "Practitioner/u-joshbot" } }, { url: EXT_FORM.public, valueBoolean: true }] });
  q.extension!.push(mappingExtension({
    space: "IGP",
    fields: [
      { target: "summary", linkId: "summary" },
      { target: "description", template: "Reported against IG Publisher {version}.\n\n**Steps to reproduce**\n\n{steps}" },
      { target: "type", value: "bug" },
      { target: "priority", linkId: "kind", map: [{ from: "build-fails", to: "asap" }, { from: "wrong-output", to: "urgent" }, { from: "validation", to: "urgent" }, { from: "slow", to: "routine" }, { from: "other", to: "routine" }] },
      { target: "labels", linkId: "area" },
    ],
    labels: ["from-form"],
    appendAnswers: true,
  }));
  return q;
}

/** proj-sushi: a short usability survey with numbers, dates, several-answer choices and a follow-up. */
export function fshSurvey(): Questionnaire {
  begin("fsh-usability-survey");
  return form("fsh-usability-survey", "FSH usability survey", "proj-sushi",
    "Five minutes on how you use FHIR Shorthand and SUSHI. Answers are shown to the SUSHI maintainers as a summary.",
    [
      { linkId: "years-fhir", type: "integer", text: "Years working with FHIR" },
      { linkId: "frequency", type: "choice", text: "How often do you run SUSHI?", required: true, answerOption: opts(["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["rarely", "Rarely"]) },
      { linkId: "features", type: "choice", text: "Which FSH features do you use?", repeats: true, answerOption: opts(["profiles", "Profiles"], ["extensions", "Extensions"], ["instances", "Instances"], ["valuesets", "ValueSets and CodeSystems"], ["rulesets", "RuleSets"], ["logical", "Logical models"], ["mappings", "Mappings"], ["invariants", "Invariants"]) },
      { linkId: "ease", type: "integer", text: "How easy is FSH to read, from 1 (hard) to 5 (easy)?", required: true },
      { linkId: "build-seconds", type: "decimal", text: "Typical SUSHI run time for your biggest project (seconds)" },
      { linkId: "editor", type: "open-choice", text: "Editor", answerOption: opts(["vscode", "VS Code with the FSH extension"], ["vim", "Vim / Neovim"], ["other-ide", "Another IDE"]) },
      { linkId: "recommend", type: "boolean", text: "Would you recommend FSH to a new IG author?", required: true },
      { linkId: "why-not", type: "text", text: "What would need to change first?", enableWhen: [{ question: "recommend", operator: "=", answerBoolean: false }] },
      { linkId: "pain", type: "text", text: "Biggest pain point" },
    ]);
}

export const SAMPLE_FORMS = () => [signatureReport(), igpBugReport(), fshSurvey()];
