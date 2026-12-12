// Gives existing issues, pages and forms the narrative that carries their whole text (src/narrative.ts,
// docs/fhir-design.md "Full-text search"), so `_text` finds words in issue descriptions, page bodies and
// form descriptions written before the proxy stamped it. New writes get it from the proxy.
//
//   bun scripts/backfill-narratives.ts <hapi-base> --compose "<docker compose args>" [--dry-run]
//   e.g. bun scripts/backfill-narratives.ts http://localhost:8080/fhir --compose "-f deploy/docker-compose.yml" --dry-run
//
// The narrative is written into the current version in Postgres (hfj_res_ver), not PUT through HAPI.
// A PUT would make a new version with meta.lastUpdated = now for every issue and page, so `updated`
// sorts, "changed since you last looked" and the history would all show a change nobody made (as in
// scripts/rename-namespace.ts). Then a $reindex of Task, Composition and Questionnaire rebuilds the
// full-text index from the stored text. Only Resource.text changes; older versions keep theirs.
//
// Steps (nothing is written with --dry-run):
//  1. Read every current Task, Composition and Questionnaire through HAPI; list those whose text is
//     not the narrative the proxy would write now.
//  2. In one Postgres transaction, set `text` in each one's current version (jsonb_set).
//  3. Check through HAPI that each now reads back with the new narrative.
//  4. $reindex those types and wait.
// Re-running finds nothing to change. The app's read cache may serve an old search answer for up to
// its TTL; restart the app afterwards to drop it at once.
import { stampNarrative } from "../src/narrative";
import { withNarrative } from "../src/wiki/model";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const HAPI = (args[0] ?? "").replace(/\/$/, "");
const COMPOSE = opt("--compose");
const DRY = args.includes("--dry-run");
if (!HAPI || HAPI.startsWith("--") || !COMPOSE) {
  console.error('usage: bun scripts/backfill-narratives.ts <hapi-base> --compose "<docker compose args>" [--dry-run]');
  process.exit(2);
}
if (/\.exe\.xyz/.test(HAPI)) throw new Error("Give HAPI itself (e.g. http://localhost:8080/fhir), not the public proxy");
const TYPES = ["Task", "Composition", "Questionnaire"];

async function fhir(method: string, path: string, body?: any, extra: Record<string, string> = {}) {
  const r = await fetch(path.startsWith("http") ? path : `${HAPI}/${path}`, {
    method,
    headers: { accept: "application/fhir+json", "cache-control": "no-cache", ...(body ? { "content-type": "application/fhir+json" } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 500)}`);
  return t ? JSON.parse(t) : null;
}
async function all(type: string) {
  const out: any[] = [];
  for (let b = await fhir("GET", `${type}?_count=500`); b; ) {
    out.push(...(b.entry || []).map((e: any) => e.resource));
    const next = b.link?.find((l: any) => l.relation === "next")?.url;
    b = next ? await fhir("GET", next) : null;
  }
  return out;
}
const compose = COMPOSE.split(/\s+/).filter(Boolean);
async function psql(sql: string): Promise<string> {
  const p = Bun.spawn(["docker", "compose", ...compose, "exec", "-T", "db", "psql", "-U", "hapi", "-d", "hapi", "-v", "ON_ERROR_STOP=1", "-At"], { stdin: new Blob([sql]), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code) throw new Error(`psql failed (${code}): ${err}`);
  return out;
}
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const narrativeFor = (r: any) => (r.resourceType === "Composition" ? withNarrative(r) : stampNarrative(structuredClone(r))).text;

// ---------- 1. what changes ----------
const changes: { type: string; id: string; text: any }[] = [];
for (const type of TYPES) {
  const rs = await all(type);
  const todo = rs.map((r) => ({ type, id: r.id as string, text: narrativeFor(r), old: r.text })).filter((x) => JSON.stringify(x.text) !== JSON.stringify(x.old));
  console.log(`${type}: ${rs.length} current, ${todo.length} need the narrative`);
  changes.push(...todo);
}
if (!changes.length) { console.log("Nothing to change."); process.exit(0); }
if (DRY) { console.log(`dry run: nothing written (${changes.length} resources would change)`); process.exit(0); }

// ---------- 2. write the current versions ----------
const updates = changes.map((c) => `UPDATE hfj_res_ver v SET res_text_vc = jsonb_set(v.res_text_vc::jsonb, '{text}', ${lit(JSON.stringify(c.text))}::jsonb)::text
  FROM hfj_resource r WHERE v.res_id = r.res_id AND v.res_ver = r.res_ver AND r.res_type = ${lit(c.type)} AND r.fhir_id = ${lit(c.id)} AND r.res_deleted_at IS NULL AND v.res_text_vc IS NOT NULL;`);
const out = await psql(`BEGIN;\n${updates.join("\n")}\nCOMMIT;\n`);
const rows = out.split("\n").filter((l) => /^UPDATE \d+$/.test(l)).map((l) => +l.split(" ")[1]);
const missed = changes.filter((_, i) => rows[i] !== 1);
console.log(`Postgres: ${rows.filter((n) => n === 1).length} current versions updated${missed.length ? `; not updated (stored another way?): ${missed.map((c) => `${c.type}/${c.id}`).join(", ")}` : ""}`);

// ---------- 3. read back ----------
let bad = 0;
for (const c of changes) if (JSON.stringify((await fhir("GET", `${c.type}/${c.id}`)).text) !== JSON.stringify(c.text)) bad++;
if (bad) throw new Error(`${bad} resources do not read back with the new narrative`);
console.log("Read back through HAPI: all carry the new narrative");

// ---------- 4. reindex ----------
const t = Date.now();
const job = await fhir("POST", "$reindex", { resourceType: "Parameters", parameter: TYPES.map((ty) => ({ name: "url", valueString: `${ty}?` })) }, { prefer: "respond-async" });
const statusUrl = JSON.stringify(job).match(/\$hapi\.fhir\.reindex-status\?_jobId=[\w-]+/)?.[0];
if (!statusUrl) throw new Error(`$reindex did not return a job: ${JSON.stringify(job).slice(0, 500)}`);
console.log(`$reindex started (${statusUrl})`);
for (let i = 0; ; i++) {
  const st = await fhir("GET", statusUrl);
  const status: string = (st?.issue ?? st?.entry?.[0]?.response?.outcome?.issue)?.[0]?.diagnostics ?? "";
  if (/fail|error/i.test(status) && !/progress/i.test(status)) throw new Error(`$reindex failed: ${status}`);
  if (!/progress|not yet started|queued/i.test(status)) { console.log(status.split("\n").filter((l) => /Duration|Changed|Resource/i.test(l)).join("; ")); break; }
  if (i > 180) throw new Error("$reindex did not finish within 30 minutes; check the HAPI logs");
  await Bun.sleep(10000);
}
console.log(`$reindex done in ${Math.round((Date.now() - t) / 1000)} s`);
