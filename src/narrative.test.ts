import { describe, expect, test } from "bun:test";
import { narrativeOf, questionnaireNarrative, stampNarrative, taskNarrative } from "./narrative";

describe("narratives carry the searchable text", () => {
  test("an issue: summary and every paragraph of the description, escaped", () => {
    const n = taskNarrative({ description: "Fix <b>it</b>", note: [{ text: "First & only.\n\n<script>alert(1)</script>\n\n<!-- hint -->Deep word" }] });
    expect(n.status).toBe("generated");
    expect(n.div).toBe('<div xmlns="http://www.w3.org/1999/xhtml"><p>Fix &lt;b&gt;it&lt;/b&gt;</p><p>First &amp; only.</p><p>&lt;script&gt;alert(1)&lt;/script&gt;</p><p>Deep word</p></div>');
  });
  test("never empty, and control characters are dropped", () => {
    expect(narrativeOf([[0, "  "]], "X").div).toContain("<p>X</p>");
    expect(narrativeOf([[0, "a\u0001b"]]).div).toContain("<p>ab</p>");
    expect(taskNarrative({ identifier: [{ value: "SIA-1" }] }).div).toContain("<p>SIA-1</p>");
  });
  test("a form: title and description", () => {
    expect(questionnaireNarrative({ title: "Sign-up", description: "Tell us\n\nwho" }).div).toContain("<h1>Sign-up</h1><p>Tell us</p><p>who</p>");
  });
  test("stampNarrative touches only Tasks and Questionnaires", () => {
    expect((stampNarrative({ resourceType: "Task", description: "x" }) as any).text.div).toContain("<p>x</p>");
    expect((stampNarrative({ resourceType: "Communication" }) as any).text).toBeUndefined();
    expect(stampNarrative(undefined)).toBeUndefined();
  });
});
