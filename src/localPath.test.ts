// bun test src/localPath.test.ts
import { expect, test } from "bun:test";
import { localPath } from "./localPath";

test("paths on this site are kept", () => {
  for (const p of ["/", "/browse/SIA-3", "/issues?q=a%20b&x=1", "/wiki/page#section"]) expect(localPath(p)).toBe(p);
});

test("anything that leaves the site goes home instead", () => {
  for (const p of ["//evil.example", "/\\evil.example", "/\\/evil.example", "https://evil.example", "evil.example", "/ /evil", "/a\\b", "", null, undefined]) expect(localPath(p)).toBe("/");
});
