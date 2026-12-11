// bun test src/patch.test.ts
import { describe, expect, test } from "bun:test";
import {
  PatchConflict, PatchError, applyFhirPathPatch, applyJsonPatch, applyPatch, deepEqual, extensionParts, fhirPath, fhirPathPatch, fpOp, fpString, prune, ptr,
} from "./patch";

const U = "https://x.test/StructureDefinition";
const task = () => ({
  resourceType: "Task", id: "t1", status: "ready", priority: "routine", description: "Hello",
  extension: [
    { url: `${U}/rank`, valueDecimal: 3 },
    { url: `${U}/label`, valueCoding: { system: "s", code: "a" } },
    { url: `${U}/label`, valueCoding: { system: "s", code: "b" } },
    { url: `${U}/link`, extension: [{ url: "type", valueCode: "blocks" }, { url: "target", valueReference: { reference: "Task/t2" } }] },
    { url: `${U}/link`, extension: [{ url: "type", valueCode: "relates to" }, { url: "target", valueReference: { reference: "Task/t3" } }] },
  ],
  owner: { reference: "Practitioner/a" },
  note: [{ text: "desc" }],
});

describe("JSON Patch", () => {
  test("replace with a passing test", () => {
    const r = applyJsonPatch(task(), [{ op: "test", path: "/priority", value: "routine" }, { op: "replace", path: "/priority", value: "stat" }]);
    expect(r.priority).toBe("stat");
  });
  test("failing test is a conflict naming the path, and nothing changes", () => {
    const t = task();
    let err: any;
    try { applyJsonPatch(t, [{ op: "replace", path: "/description", value: "x" }, { op: "test", path: "/priority", value: "stat" }]); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PatchConflict);
    expect(err.path).toBe("/priority");
    expect(err.actual).toBe("routine");
    expect(t.description).toBe("Hello");
  });
  test("test compares objects structurally, ignoring key order", () => {
    expect(() => applyJsonPatch(task(), [{ op: "test", path: "/extension/1", value: { valueCoding: { code: "a", system: "s" }, url: `${U}/label` } }])).not.toThrow();
  });
  test("test of an absent element fails", () => {
    expect(() => applyJsonPatch(task(), [{ op: "test", path: "/restriction", value: {} }])).toThrow(PatchConflict);
  });
  test("add appends with -, inserts at an index, and sets members", () => {
    const r = applyJsonPatch(task(), [
      { op: "add", path: "/extension/-", value: { url: "z", valueString: "end" } },
      { op: "add", path: "/extension/0", value: { url: "z", valueString: "start" } },
      { op: "add", path: "/restriction", value: { period: { end: "2027-01-01" } } },
    ]);
    expect(r.extension[0].valueString).toBe("start");
    expect(r.extension.at(-1).valueString).toBe("end");
    expect(r.restriction.period.end).toBe("2027-01-01");
  });
  test("remove, move and copy", () => {
    const r = applyJsonPatch(task(), [{ op: "remove", path: "/note" }, { op: "copy", from: "/owner", path: "/requester" }, { op: "move", from: "/extension/0", path: "/extension/-" }]);
    expect(r.note).toBeUndefined();
    expect(r.requester).toEqual({ reference: "Practitioner/a" });
    expect(r.extension.at(-1).url).toBe(`${U}/rank`);
  });
  test("escaped pointers", () => {
    expect(applyJsonPatch({ "a/b": 1, "c~d": 2 }, [{ op: "replace", path: "/a~1b", value: 3 }, { op: "remove", path: "/c~0d" }])).toEqual({ "a/b": 3 });
    expect(ptr("a/b", "c~d", 0)).toBe("/a~1b/c~0d/0");
  });
  test("bad paths and ops are PatchErrors", () => {
    expect(() => applyJsonPatch(task(), [{ op: "replace", path: "/nothing", value: 1 }])).toThrow(PatchError);
    expect(() => applyJsonPatch(task(), [{ op: "remove", path: "/extension/9" }])).toThrow(PatchError);
    expect(() => applyJsonPatch(task(), [{ op: "add", path: "/a/b", value: 1 }])).toThrow(PatchError);
    expect(() => applyJsonPatch(task(), [{ op: "bogus", path: "/x" } as any])).toThrow(PatchError);
    expect(() => applyJsonPatch(task(), [{ op: "replace", path: "", value: {} }])).toThrow(PatchError);
    expect(() => applyJsonPatch(task(), {} as any)).toThrow(PatchError);
  });
  test("prune drops emptied arrays", () => {
    expect(applyPatch({ resourceType: "Task", note: [{ text: "x" }] }, { format: "json-patch", ops: [{ op: "remove", path: "/note/0" }] })).toEqual({ resourceType: "Task" });
    expect(prune({ a: [], b: {}, c: [{}], d: 0, e: "" })).toEqual({ d: 0, e: "" });
  });
});

describe("FHIRPath subset", () => {
  test("member access, where, extension(), choice types, indexers", () => {
    const t = task();
    expect(fhirPath(t, "Task.priority")).toEqual(["routine"]);
    expect(fhirPath(t, `Task.extension.where(url = '${U}/rank').value`)).toEqual([3]);
    expect(fhirPath(t, `Task.extension('${U}/label').valueCoding.code`)).toEqual(["a", "b"]);
    expect(fhirPath(t, `Task.extension.where(url = '${U}/label' and valueCoding.code = 'b').valueCoding.code`)).toEqual(["b"]);
    expect(fhirPath(t, `Task.extension.where(url = '${U}/link' and extension.where(url = 'target').valueReference.reference = 'Task/t3').extension.where(url='type').value`)).toEqual(["relates to"]);
    expect(fhirPath(t, "Task.extension[1].valueCoding.code")).toEqual(["a"]);
    expect(fhirPath(t, "Task.extension.first().value")).toEqual([3]);
    expect(fhirPath(t, "Task.note.exists()")).toEqual([true]);
    expect(fhirPath(t, "Task.restriction.empty()")).toEqual([true]);
    expect(fhirPath(t, `Task.extension.where(url != '${U}/rank' or url = 'q').url`).length).toBe(4);
    expect(fhirPath(t, "Task.extension.where((url = 'q').not())").length).toBe(5);
  });
  test("unsupported FHIRPath is refused", () => {
    expect(() => fhirPath(task(), "Task.extension.select(url)")).toThrow(PatchError);
    expect(() => fhirPath(task(), "Task.priority + 1")).toThrow(PatchError);
    expect(() => fhirPath(task(), "Task.extension.where(url = 'x'")).toThrow(PatchError);
  });
  test("string literals escape quotes", () => {
    expect(fhirPath({ resourceType: "Task", description: "it's" }, `Task.where(description = ${fpString("it's")}).description`)).toEqual(["it's"]);
  });
});

describe("FHIRPath Patch", () => {
  const P = (...ops: any[]) => fhirPathPatch(ops);
  test("replace a choice value inside a where()-filtered extension", () => {
    const r = applyFhirPathPatch(task(), P(fpOp("replace", `Task.extension.where(url = '${U}/rank').value`, { value: ["Decimal", 7.5] })));
    expect(r.extension[0]).toEqual({ url: `${U}/rank`, valueDecimal: 7.5 });
  });
  test("replace changes a choice element's type", () => {
    const r = applyFhirPathPatch(task(), P(fpOp("replace", `Task.extension.where(url = '${U}/rank').value`, { value: ["String", "x"] })));
    expect(r.extension[0]).toEqual({ url: `${U}/rank`, valueString: "x" });
  });
  test("add a label (parts) and a nested link extension", () => {
    const link = { url: `${U}/link`, extension: [{ url: "type", valueCode: "duplicates" }, { url: "target", valueReference: { reference: "Task/t9" } }] };
    const r = applyFhirPathPatch(task(), P(
      fpOp("add", "Task", { name: "extension", parts: extensionParts({ url: `${U}/label`, valueCoding: { system: "s", code: "c" } }) }),
      fpOp("add", "Task", { name: "extension", parts: extensionParts(link) }),
    ));
    expect(r.extension.at(-2)).toEqual({ url: `${U}/label`, valueCoding: { system: "s", code: "c" } });
    expect(r.extension.at(-1)).toEqual(link);
  });
  test("delete a label and a link by value; deleting nothing is a no-op", () => {
    const r = applyFhirPathPatch(task(), P(
      fpOp("delete", `Task.extension.where(url = '${U}/label' and valueCoding.code = 'a')`),
      fpOp("delete", `Task.extension.where(url = '${U}/link' and extension.where(url = 'target').valueReference.reference = 'Task/t2')`),
      fpOp("delete", `Task.extension.where(url = '${U}/label' and valueCoding.code = 'zzz')`),
    ));
    expect(r.extension.map((e: any) => e.valueCoding?.code ?? e.extension?.[1]?.valueReference?.reference ?? e.url)).toEqual([`${U}/rank`, "b", "Task/t3"]);
  });
  test("delete matching several elements is refused", () => {
    expect(() => applyFhirPathPatch(task(), P(fpOp("delete", `Task.extension.where(url = '${U}/label')`)))).toThrow(PatchError);
  });
  test("add a single element, and to a repeating element that is absent", () => {
    const r = applyFhirPathPatch({ resourceType: "Task", id: "x" }, P(
      fpOp("add", "Task", { name: "owner", value: ["Reference", { reference: "Practitioner/b" }] }),
      fpOp("add", "Task", { name: "note", parts: [{ name: "text", valueMarkdown: "hi" }] }),
      fpOp("add", "Task", { name: "code", value: ["CodeableConcept", { text: "bug" }] }),
    ));
    expect(r.owner).toEqual({ reference: "Practitioner/b" });
    expect(r.note).toEqual([{ text: "hi" }]);
    expect(r.code).toEqual({ text: "bug" });
  });
  test("add over an existing single element is refused", () => {
    expect(() => applyFhirPathPatch(task(), P(fpOp("add", "Task", { name: "owner", value: ["Reference", { reference: "Practitioner/b" }] })))).toThrow(PatchError);
  });
  test("insert and move", () => {
    const r = applyFhirPathPatch(task(), P(fpOp("insert", "Task.note", { index: 0, parts: [{ name: "text", valueMarkdown: "first" }] }), fpOp("move", "Task.note", { index: undefined }) && fpOp("insert", "Task.extension", { index: 5, parts: extensionParts({ url: "z", valueString: "end" }) })));
    expect(r.note.map((n: any) => n.text)).toEqual(["first", "desc"]);
    expect(r.extension[5]).toEqual({ url: "z", valueString: "end" });
    const m = applyFhirPathPatch(task(), { resourceType: "Parameters", parameter: [{ name: "operation", part: [{ name: "type", valueCode: "move" }, { name: "path", valueString: "Task.extension" }, { name: "source", valueInteger: 0 }, { name: "destination", valueInteger: 4 }] }] });
    expect(m.extension[4].url).toBe(`${U}/rank`);
  });
  test("replace a top-level primitive", () => {
    expect(applyFhirPathPatch(task(), P(fpOp("replace", "Task.priority", { value: ["Code", "stat"] }))).priority).toBe("stat");
  });
  test("malformed patches are refused", () => {
    expect(() => applyFhirPathPatch(task(), { resourceType: "Bundle" })).toThrow(PatchError);
    expect(() => applyFhirPathPatch(task(), P({ name: "operation", part: [{ name: "type", valueCode: "frob" }, { name: "path", valueString: "Task" }] }))).toThrow(PatchError);
    expect(() => applyFhirPathPatch(task(), P(fpOp("replace", "Task.priority")))).toThrow(PatchError);
    expect(() => applyFhirPathPatch(task(), P(fpOp("replace", "Task.restriction", { value: ["String", "x"] })))).toThrow(PatchError);
  });
  test("the input is not mutated", () => {
    const t = task();
    applyFhirPathPatch(t, P(fpOp("delete", "Task.note")));
    expect(t.note).toBeDefined();
    expect(deepEqual(t, task())).toBe(true);
  });
});

describe("object machinery is not an element", () => {
  // `/__proto__/x` once walked into Object.prototype and changed every object in the server.
  test("JSON Patch paths through __proto__, constructor or prototype are refused", () => {
    for (const path of ["/__proto__/polluted", "/constructor/prototype/polluted", "/meta/__proto__/polluted", "/__proto__"]) {
      expect(() => applyJsonPatch(task(), [{ op: "add", path, value: "yes" }])).toThrow(PatchError);
    }
    expect(() => applyJsonPatch(task(), [{ op: "remove", path: "/__proto__/hasOwnProperty" }])).toThrow(PatchError);
    expect(() => applyJsonPatch(task(), [{ op: "copy", from: "/__proto__", path: "/x" }])).toThrow(PatchError);
    expect(({} as any).polluted).toBeUndefined();
    expect(typeof Object.prototype.hasOwnProperty).toBe("function");
  });
  test("an inherited name is not a parent to walk into", () => {
    expect(() => applyJsonPatch(task(), [{ op: "add", path: "/toString/x", value: 1 }])).toThrow(PatchError);
    expect((Object.prototype.toString as any).x).toBeUndefined();
  });
  test("FHIRPath Patch names and paths with them are refused", () => {
    const P = (...ops: any[]) => fhirPathPatch(ops);
    expect(() => applyFhirPathPatch(task(), P(fpOp("add", "Task", { name: "__proto__", value: ["String", "x"] })))).toThrow(PatchError);
    expect(() => applyFhirPathPatch(task(), P(fpOp("replace", "Task.constructor", { value: ["String", "x"] })))).toThrow(PatchError);
    expect(() => applyFhirPathPatch(task(), P(fpOp("add", "Task", { name: "x", parts: [{ name: "__proto__", valueString: "y" }] })))).toThrow(PatchError);
    expect(({} as any).y).toBeUndefined();
  });
});
