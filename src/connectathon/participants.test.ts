import { expect, test } from "bun:test";
import { groupPeople } from "./model";

const p = (id: string, author: string, org: string, system: string) => ({ id, author, org, system, roles: [], example: false, status: "completed" as const });

test("one entry per person; people sharing an organization are grouped; sorted by organization", () => {
  const names: Record<string, string> = { a: "Ann", b: "Bo", c: "Cy" };
  const rows = groupPeople([p("1", "b", "Zeta", "Z1"), p("2", "a", "Acme", "A1"), p("3", "a", "Acme", "A2"), p("4", "c", "acme ", "C1")], (id) => names[id ?? ""] ?? "");
  expect(rows.length).toBe(2);
  expect(rows[0]).toMatchObject({ kind: "org", org: "Acme" });
  if (rows[0].kind !== "org") throw new Error();
  expect(rows[0].people.map((x) => [x.author, x.systems.map((s) => s.system)])).toEqual([["a", ["A1", "A2"]], ["c", ["C1"]]]);
  expect(rows[1]).toMatchObject({ kind: "person", person: { author: "b", org: "Zeta" } });
});
