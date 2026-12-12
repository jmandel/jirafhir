import { expect, test } from "bun:test";
import { compileQuery, runCompiled } from "./query";

const ctx = { me: "u-me", userByName: (s: string) => s, sprintByName: (s: string) => s, issueIdByKey: (k: string) => k.toLowerCase() };

test("text ~ is full-text search on the issue's narrative (_text); summary ~ stays a substring search", () => {
  expect(decodeURIComponent(compileQuery(`text ~ "kickoff call"`, ctx).query)).toBe("Task?_text=kickoff call&_sort=-_lastUpdated");
  expect(compileQuery(`summary ~ kick`, ctx).query).toBe("Task?summary:contains=kick&_sort=-_lastUpdated");
});

test("text ~ inside OR runs as its own branch (it has no _filter form)", () => {
  const c = compileQuery(`project = SIA OR text ~ "DICOMweb"`, ctx);
  expect(c.branches).toEqual(["Task?group-identifier=SIA", "Task?_text=DICOMweb"]);
  expect(c.fallback).toBeUndefined();
});

test("OR: the branches' ids are merged by one search sent as POST Task/_search, however many there are", async () => {
  const c = compileQuery(`project = SIA OR type = Bug ORDER BY key`, ctx);
  const ids = Array.from({ length: 600 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  const posted: [string, string][] = [];
  const r = await runCompiled(c, {
    get: async () => { throw new Error("no GET for the merge"); },
    all: async (p) => (p.includes("SIA") ? ids.slice(0, 400) : ids.slice(300)).map((id) => ({ id })),
    search: async (type, params) => { posted.push([type, params]); return { resourceType: "Bundle", total: 600 }; },
  });
  expect(r.merged).toBe(600);
  expect(r.fellBack).toBeUndefined();
  expect(posted[0][0]).toBe("Task");
  expect(new URLSearchParams(posted[0][1]).get("_id")!.split(",").length).toBe(600);
  expect(new URLSearchParams(posted[0][1]).get("_count")).toBe("50");
});
