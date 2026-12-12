import { expect, test } from "bun:test";
import { plain, snippet } from "./snippet";

test("plain: link text kept, markup and comments dropped, issue references intact", () => {
  expect(plain("## Links\n\n- [Spec](https://x.org) and **bold** <!-- hint -->\n> quoted `code` smart-imaging#13 snake_case")).toBe("Links Spec and bold quoted code smart-imaging#13 snake_case");
});

test("snippet: around the first query word, case-insensitive; the start when the word is early or absent", () => {
  const long = `${"Intro words here. ".repeat(20)}Then the KICKOFF call happens on Monday. ${"Tail words. ".repeat(20)}`;
  const s = snippet(long, "kickoff");
  expect(s.startsWith("…")).toBe(true);
  expect(s).toContain("KICKOFF call");
  expect(s.length).toBeLessThan(150);
  expect(snippet("Kickoff first", "kickoff")).toBe("Kickoff first");
  expect(snippet(long, "absent").startsWith("Intro words")).toBe(true);
});
