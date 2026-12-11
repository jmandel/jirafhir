// One-off: fill Communication.recipient from @mentions in existing comments.
// Talks to HAPI directly (not the public proxy, which would re-stamp the sender).
// usage: bun scripts/backfill-mentions.ts http://localhost:8080/fhir
import { EXT } from "../src/model";
const FHIR = process.argv[2] ?? "http://localhost:8080/fhir";
const get = async (p: string) => (await fetch(`${FHIR}/${p}`, { headers: { "cache-control": "no-cache" } })).json();
const all = async (p: string) => {
  const out: any[] = [];
  let b = await get(p);
  for (;;) {
    out.push(...(b.entry || []).map((e: any) => e.resource));
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    if (!next) return out;
    b = await (await fetch(next.replace(/^.*?\/fhir\//, `${FHIR}/`))).json();
  }
};
const handles = new Map<string, string>();
for (const p of await all("Practitioner?_count=1000")) {
  const login = p.extension?.find((e: any) => e.url === EXT.githubLogin)?.valueString;
  if (login) handles.set(login.toLowerCase(), p.id);
  const name = p.name?.[0]?.text ?? "";
  if (name && !/\s/.test(name)) handles.set(name.toLowerCase(), p.id);
}
let changed = 0;
for (const c of await all("Communication?_count=1000")) {
  const body = (c.payload?.[0]?.contentString ?? "").replace(/```[\s\S]*?```|`[^`]*`/g, "");
  const ids = new Set<string>();
  for (const m of body.matchAll(/(?:^|[^\w`])@([A-Za-z0-9][\w-]{0,38})/g)) { const id = handles.get(m[1].toLowerCase()); if (id) ids.add(id); }
  const want = [...ids].sort();
  const have = (c.recipient || []).map((r: any) => r.reference.replace("Practitioner/", "")).sort();
  if (!want.length || JSON.stringify(want) === JSON.stringify(have)) continue;
  c.recipient = want.map((id) => ({ reference: `Practitioner/${id}` }));
  const r = await fetch(`${FHIR}/Communication/${c.id}`, { method: "PUT", headers: { "content-type": "application/fhir+json" }, body: JSON.stringify(c) });
  if (!r.ok) throw new Error(`${c.id}: ${r.status} ${await r.text()}`);
  changed++;
}
console.log("communications with mentions backfilled:", changed);
