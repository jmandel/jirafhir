import { expect, test } from "bun:test";
import { SYNTAX, llmsPagesSyntax } from "./syntax";
import { EMBED_KINDS, splitBlocks } from "./model";
import { PROP_TYPES } from "./properties";
import { LIST_KINDS } from "./resolve";

const help = JSON.stringify(SYNTAX);
const agents = llmsPagesSyntax("https://stoke.test/fhir");

test("every list kind, with its fields and columns, is in the help page and the agents' section", () => {
  for (const k of EMBED_KINDS) {
    expect(help).toContain(`\`${k}\``);
    expect(agents).toContain(`\`${k}\``);
    for (const c of LIST_KINDS[k].columns) { expect(help).toContain(c.id); expect(agents).toContain(c.id); }
    for (const f of LIST_KINDS[k].fields) { expect(help).toContain(f.name); expect(agents).toContain(f.name); }
  }
});

test("every property type is in both", () => {
  for (const t of PROP_TYPES) { expect(help).toContain(`\`${t}\``); expect(agents).toContain(`\`${t}\``); }
});

test("every list example parses as the block it shows", () => {
  for (const s of SYNTAX) for (const i of s.items) if (i.example?.startsWith("```")) expect(splitBlocks(i.example).some((b) => b.type === "embed")).toBe(true);
});
