// bun test src/forms
import { describe, expect, test } from "bun:test";
import { checkMapping, extractIssue, readMapping } from "./extract";
import { buildItems, prefillState, responseFrom, stateFromResponse, validateState, answersByLinkId, type FillState } from "./model";
import { fshSurvey, igpBugReport, signatureReport } from "./samples";
import { columnsFor, histogram, rowsFor, summarize, toCsv } from "./summary";
import { checkForm, duplicateItem, moveItem, removeItem, renameLinkId } from "./tree";

describe("extract", () => {
  const q = igpBugReport();
  const qr = responseFrom(q, {
    summary: "Fragment link checker | reports false positives",
    kind: "build-fails", area: ["rendering", "packages"], version: "1.8.5",
    steps: "1. Build the IG\n2. Open qa.html", actual: "Broken link errors", blocking: true, deadline: "2027-01-05",
  });

  test("mapping round-trips and checks clean", () => {
    const m = readMapping(q)!;
    expect(m.space).toBe("IGP");
    expect(m.fields.map((f) => f.target)).toEqual(["summary", "description", "type", "priority", "labels"]);
    expect(checkMapping(q, m)).toEqual([]);
  });

  test("response -> issue fields", () => {
    const i = extractIssue(q, qr)!;
    expect(i.project).toBe("IGP");
    expect(i.summary).toBe("Fragment link checker | reports false positives");
    expect(i.type).toBe("bug");
    expect(i.priority).toBe("asap");
    expect(i.labels).toEqual(["from-form", "rendering", "packages"]);
    expect(i.description).toStartWith("Reported against IG Publisher 1.8.5.\n\n**Steps to reproduce**\n\n1. Build the IG\n2. Open qa.html");
    expect(i.description).toContain("| Question | Answer |");
    expect(i.description).toContain("| One-line summary | Fragment link checker \\| reports false positives |");
    expect(i.description).toContain("| Steps to reproduce | 1. Build the IG<br>2. Open qa.html |");
    expect(i.description).toContain("| Area | Rendering, Packages |");
  });

  test("unmapped answer falls back to default priority; no mapping -> undefined", () => {
    const i = extractIssue(q, responseFrom(q, { summary: "x", kind: "slow", version: "1", steps: "s" }))!;
    expect(i.priority).toBe("routine");
    expect(extractIssue(fshSurvey(), responseFrom(fshSurvey(), {}))).toBeUndefined();
  });

  test("checkMapping reports a missing question", () => {
    const m = readMapping(q)!;
    expect(checkMapping(q, { ...m, fields: [...m.fields, { target: "summary", linkId: "nope" }] })).toContain("Summary uses question “nope”, which is not in the form");
  });
});

describe("fill state", () => {
  const q = signatureReport();
  test("hidden answers are removed (enableWhen)", () => {
    const s = prefillState(q, { system: { "system-name": "sigtool", role: "both" }, example: { "tried-example": true, "example-result": "no", "example-problem": "Bad kid" } });
    expect(answersByLinkId({ resourceType: "QuestionnaireResponse", status: "completed", item: buildItems(q, s) }).get("example-problem")).toEqual([{ valueString: "Bad kid" }]);
    // Turn the trigger off: the dependent answers disappear from the response.
    const off: FillState = { ...s, answers: { ...s.answers, "example#0/tried-example": [{ valueBoolean: false }] } };
    const m = answersByLinkId({ resourceType: "QuestionnaireResponse", status: "completed", item: buildItems(q, off) });
    expect(m.has("example-result")).toBe(false);
    expect(m.has("example-problem")).toBe(false);
  });

  test("enableBehavior any + required only when shown", () => {
    const base = { system: { "system-name": "x", role: "sign" } };
    expect(validateState(q, prefillState(q, base)).map((e) => e.linkId)).toEqual([]);
    const errs = validateState(q, prefillState(q, { ...base, example: { "tried-example": true, "example-result": "unclear" } }));
    expect(errs.map((e) => e.linkId)).toEqual(["example-problem"]);
  });

  test("repeating groups prefill, build and read back", () => {
    const qr = responseFrom(q, { system: { "system-name": "x", role: "verify" }, test: [{ "test-resource": "Bundle", "test-outcome": "pass" }, { "test-resource": "Provenance", "test-outcome": "Failed" }] });
    const tests = qr.item!.filter((i) => i.linkId === "test");
    expect(tests.length).toBe(2);
    expect(tests[1].item!.find((i) => i.linkId === "test-outcome")!.answer![0].valueCoding.code).toBe("fail"); // matched by label
    const back = stateFromResponse(q, qr);
    expect(back.groups["test"]).toBe(2);
    expect(back.answers["test#1/test-resource"]).toEqual([{ valueString: "Provenance" }]);
    expect(buildItems(q, back)).toEqual(qr.item!);
  });

  test("required + type errors", () => {
    const s = fshSurvey();
    const errs = validateState(s, prefillState(s, { "years-fhir": 2.5 as any }));
    expect(errs.map((e) => e.linkId).sort()).toEqual(["ease", "frequency", "recommend"].sort());
  });
});

describe("tree edits", () => {
  const q = signatureReport();
  test("sample forms pass checkForm", () => {
    for (const f of [signatureReport(), igpBugReport(), fshSurvey()]) expect(checkForm(f)).toEqual([]);
  });
  test("delete drops dependent conditions", () => {
    const r = removeItem(q, "tried-example");
    expect(r.droppedConditions).toBe(1);
  });
  test("duplicate gives fresh ids and rewires internal conditions", () => {
    const { q: q2, newId } = duplicateItem(q, "example");
    expect(newId).toBe("example-copy");
    expect(checkForm(q2)).toEqual([]);
  });
  test("rename updates enableWhen", () => {
    const q2 = renameLinkId(q, "example-result", "result");
    expect(checkForm(q2)).toEqual([]);
  });
  test("move", () => {
    const q2 = moveItem(q, "example", -1);
    expect(q2.item!.map((i) => i.linkId).slice(0, 2)).toEqual(["example", "system"]);
  });
});

describe("summary", () => {
  const q = fshSurvey();
  const rows = rowsFor([
    responseFrom(q, { frequency: "weekly", ease: 4, features: ["profiles", "instances"], recommend: true, editor: "Emacs", pain: "Error, \"quoted\"" }, { id: "a" }),
    responseFrom(q, { frequency: "daily", ease: 5, features: ["profiles"], recommend: true }, { id: "b" }),
    responseFrom(q, { frequency: "weekly", ease: 2, recommend: false, "why-not": "Slicing" }, { id: "c" }),
  ]);
  test("choice counts include open answers", () => {
    const s = summarize(q.item!.find((i) => i.linkId === "editor")!, rows) as any;
    expect(s.bars.find((b: any) => b.label === "Emacs")).toEqual({ label: "Emacs", count: 1, other: true });
    const f = summarize(q.item!.find((i) => i.linkId === "frequency")!, rows) as any;
    expect(f.bars.map((b: any) => b.count)).toEqual([1, 2, 0, 0]);
  });
  test("numbers", () => {
    const s = summarize(q.item!.find((i) => i.linkId === "ease")!, rows) as any;
    expect([s.min, s.max, s.median]).toEqual([2, 5, 4]);
    expect(s.bins.map((b: any) => b.count)).toEqual([1, 0, 1, 1]);
  });
  test("csv quotes and escapes", () => {
    const csv = toCsv(columnsFor([q]), rows);
    expect(csv.split("\r\n")[0]).toStartWith("Response,Status,Author,Authored,Form version,Years working with FHIR,");
    expect(csv).toContain('"Error, ""quoted"""');
    expect(csv).toContain("Profiles; Instances");
  });
});

describe("histogram", () => {
  test("integers over a wide range get whole-number bins", () => {
    const bins = histogram([1, 4, 7, 10], true);
    expect(bins.map((b: any) => b.label)).toEqual(["1–4", "5–8", "9–10"]);
    expect(bins.map((b: any) => b.count)).toEqual([2, 1, 1]);
  });
});
