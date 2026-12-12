import { expect, test } from "bun:test";
import { compileQuery } from "./query";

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
