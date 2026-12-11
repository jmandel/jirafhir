// Moves a server's data from one canonical base to another, e.g. https://jirafhir.exe.xyz/fhir to
// https://stoke.exe.xyz/fhir: every CodeSystem, extension, identifier system and canonical URL in
// the data lives under the base (src/model.ts NS), so all of them move.
//
//   bun scripts/rename-namespace.ts <hapi-base> --from <old base> --to <new base> --compose "<docker compose args>" [--dry-run]
//   e.g. bun scripts/rename-namespace.ts http://localhost:8080/fhir --from https://jirafhir.exe.xyz/fhir \
//          --to https://stoke.exe.xyz/fhir --compose "-f deploy/docker-compose.yml" --dry-run
//
// The text is rewritten in Postgres, in every stored version, not by PUTting new versions through
// HAPI. A PUT would give every resource a new version with meta.lastUpdated = now, so `updated`
// searches and sorts, "changed since you last looked" and the history ("X changed Labels, Sprint…",
// read by parsing old versions with the new URLs) would all be wrong. Rewritten in place, every
// version reads as if it had always used the new base, and nothing looks changed.
//
// Steps (nothing is written with --dry-run; it reports what would change):
//  1. Count, through HAPI, the current resources of every type the server has that contain an old
//     string, per type.
//  2. In one Postgres transaction, replace the strings in every resource version (hfj_res_ver) and
//     in HAPI's terminology tables (code system URLs, concept displays; value set rows are dropped
//     and rebuilt by the reindex).
//  3. Restart HAPI, so it reloads the SearchParameters (their expressions name extension URLs).
//  4. Delete StructureDefinition/jql (saved filters now use the query extension; conformance.ts
//     publishes StructureDefinition/query).
//  5. $reindex every resource and wait: search indexes (identifier systems, codes, extension
//     values, canonical links) are rebuilt from the rewritten text.
//  6. Check: no current resource contains an old string and no search index row names the old host.
// Then run conformance.ts against the server. Re-running finds nothing to change.
//
// Strings replaced, in this order:
//   <old base> -> <new base>; then the old host -> the new host anywhere else (page links,
//   URL-encoded search URLs, urn-free hosts in prose); "<new base>/StructureDefinition/jql"" ->
//   ".../query""; "JiraFHIR" -> "Stoke" (publisher, descriptions, channel and source names).
// Encrypted Subscription headers are keyed by SESSION_SECRET and contain no URLs; they are untouched.

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const HAPI = (args[0] ?? "").replace(/\/$/, "");
const FROM = opt("--from")?.replace(/\/$/, "");
const TO = opt("--to")?.replace(/\/$/, "");
const COMPOSE = opt("--compose");
const DRY = args.includes("--dry-run");
if (!HAPI || HAPI.startsWith("--") || !FROM || !TO || !COMPOSE) {
  console.error('usage: bun scripts/rename-namespace.ts <hapi-base> --from <old base> --to <new base> --compose "<docker compose args>" [--dry-run]');
  process.exit(2);
}
if (/\.exe\.xyz/.test(HAPI)) throw new Error("Give HAPI itself (e.g. http://localhost:8080/fhir), not the public proxy");

const fromHost = new URL(FROM).host, toHost = new URL(TO).host;
const PAIRS: [string, string][] = [
  [FROM, TO],
  ...(fromHost !== toHost ? [[fromHost, toHost] as [string, string]] : []),
  [`${TO}/StructureDefinition/jql"`, `${TO}/StructureDefinition/query"`],
  ["JiraFHIR", "Stoke"],
];
/** What marks a resource as not yet migrated. */
const OLD = [fromHost, `${FROM}/`, "/StructureDefinition/jql\"", "JiraFHIR"];
const rewrite = (s: string) => PAIRS.reduce((t, [a, b]) => t.split(a).join(b), s);

// ---------- HAPI and Postgres ----------
async function fhir(method: string, path: string, body?: any, extra: Record<string, string> = {}) {
  const r = await fetch(path.startsWith("http") ? path : `${HAPI}/${path}`, {
    method,
    headers: { accept: "application/fhir+json", "cache-control": "no-cache", ...(body ? { "content-type": "application/fhir+json" } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok && !(method === "DELETE" && r.status === 404)) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 500)}`);
  return t ? JSON.parse(t) : null;
}
const compose = COMPOSE.split(/\s+/).filter(Boolean);
async function psql(sql: string): Promise<string[][]> {
  const p = Bun.spawn(["docker", "compose", ...compose, "exec", "-T", "db", "psql", "-U", "hapi", "-d", "hapi", "-v", "ON_ERROR_STOP=1", "-At", "-F", "\t"], { stdin: new Blob([sql]), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code) throw new Error(`psql failed (${code}): ${err}`);
  return out.split("\n").filter((l) => l && !/^(BEGIN|COMMIT|UPDATE \d+|DELETE \d+)$/.test(l)).map((l) => l.split("\t"));
}
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const sqlRewrite = (col: string) => PAIRS.reduce((e, [a, b]) => `replace(${e}, ${lit(a)}, ${lit(b)})`, col);
const sqlHasOld = (col: string) => `(${OLD.map((o) => `strpos(${col}, ${lit(o)}) > 0`).join(" OR ")})`;

/** Every resource type HAPI supports that has at least one current resource. */
async function typesPresent(): Promise<{ type: string; count: number }[]> {
  const cs = await fhir("GET", "metadata");
  const types: string[] = cs.rest[0].resource.map((r: any) => r.type);
  const counts = await Promise.all(types.map(async (type) => ({ type, count: (await fhir("GET", `${type}?_summary=count`)).total as number })));
  return counts.filter((c) => c.count > 0);
}
/** Per type: current resources, and how many still contain an old string. */
async function scan() {
  const out: { type: string; count: number; old: number }[] = [];
  for (const { type, count } of await typesPresent()) {
    let old = 0, n = 0;
    let b = await fhir("GET", `${type}?_count=500`);
    for (;;) {
      for (const e of b.entry ?? []) { n++; const s = JSON.stringify(e.resource); if (OLD.some((o) => s.includes(o))) old++; }
      const next = b.link?.find((l: any) => l.relation === "next")?.url;
      if (!next) break;
      b = await fhir("GET", next);
    }
    out.push({ type, count: n, old });
  }
  return out;
}
const table = (rows: (string | number)[][]) => rows.map((r) => r.map((c, i) => (i ? String(c).padStart(11) : String(c).padEnd(24))).join("")).join("\n");
const t0 = Date.now();
const secs = (t: number) => `${((Date.now() - t) / 1000).toFixed(1)} s`;

// ---------- 1. what would change ----------
console.log(`${DRY ? "Dry run: " : ""}${FROM} -> ${TO} on ${HAPI}`);
const before = await scan();
const versions = await psql(`
  SELECT v.res_type, count(*) FILTER (WHERE v.res_ver = r.res_ver), count(*) FILTER (WHERE v.res_ver <> r.res_ver)
  FROM hfj_res_ver v JOIN hfj_resource r ON r.res_id = v.res_id
  WHERE v.res_text_vc IS NOT NULL AND ${sqlHasOld("v.res_text_vc")} GROUP BY 1 ORDER BY 1;`);
const vByType = new Map(versions.map(([t, cur, hist]) => [t, { cur: +cur, hist: +hist }]));
console.log("\nCurrent resources with an old string (via HAPI), and stored versions to rewrite (Postgres):");
console.log(table([["type", "current", "with old", "current v", "older v"], ...before.map((b) => [b.type, b.count, b.old, vByType.get(b.type)?.cur ?? 0, vByType.get(b.type)?.hist ?? 0])]));
const lob = await psql(`SELECT count(*) FROM hfj_res_ver WHERE res_text_vc IS NULL AND res_text IS NOT NULL;`);
if (+lob[0][0]) throw new Error(`${lob[0][0]} versions are stored as large objects (res_text), which this script does not rewrite`);
// Code system rows are renamed in place. Value set rows are dropped instead and rebuilt by the
// reindex: HAPI keeps two rows per value set URL here (versions "1.0.0" and a generated one), and
// reindexing a ValueSet that still has them fails ("Query did not return a unique result").
const TERM: [string, string][] = [["trm_codesystem", "code_system_uri"], ["trm_concept", "display"], ["trm_concept_map", "url"], ["trm_concept_map_group", "source_url"], ["trm_concept_map_group", "target_url"]];
const OLD_VS = `SELECT pid FROM trm_valueset WHERE ${sqlHasOld("url")}`;
const termCounts = await psql([...TERM.map(([t, c]) => `SELECT ${lit(`${t}.${c} renamed`)}, count(*) FROM ${t} WHERE ${sqlHasOld(c)};`), `SELECT 'trm_valueset rows dropped', count(*) FROM (${OLD_VS}) x;`].join("\n"));
console.log(`Terminology: ${termCounts.map(([k, n]) => `${k} ${n}`).join(", ")}`);
if (DRY) {
  const sample = await psql(`SELECT res_type, res_text_vc FROM hfj_res_ver WHERE ${sqlHasOld("res_text_vc")} AND res_type = 'SearchParameter' LIMIT 1;`);
  if (sample[0]) console.log(`\nExample (${sample[0][0]}):\n  before: ${sample[0][1].slice(0, 400)}\n  after:  ${rewrite(sample[0][1]).slice(0, 400)}`);
  console.log("\nDry run: nothing written.");
  process.exit(0);
}

// ---------- 2. rewrite in Postgres ----------
let t = Date.now();
await psql(`BEGIN;
UPDATE hfj_res_ver SET res_text_vc = ${sqlRewrite("res_text_vc")} WHERE res_text_vc IS NOT NULL AND ${sqlHasOld("res_text_vc")};
${TERM.map(([tb, c]) => `UPDATE ${tb} SET ${c} = ${sqlRewrite(c)} WHERE ${sqlHasOld(c)};`).join("\n")}
DELETE FROM trm_valueset_c_designation WHERE valueset_pid IN (${OLD_VS});
DELETE FROM trm_valueset_concept WHERE valueset_pid IN (${OLD_VS});
DELETE FROM trm_valueset WHERE pid IN (${OLD_VS});
COMMIT;`);
const left = await psql(`SELECT count(*) FROM hfj_res_ver WHERE res_text_vc IS NOT NULL AND ${sqlHasOld("res_text_vc")};`);
console.log(`\nRewrote ${versions.reduce((n, [, c, h]) => n + +c + +h, 0)} versions and the terminology rows in ${secs(t)}; ${left[0][0]} versions still hold an old string`);

// ---------- 3. restart HAPI ----------
t = Date.now();
const restart = Bun.spawn(["docker", "compose", ...compose, "restart", "hapi"], { stdout: "inherit", stderr: "inherit" });
if (await restart.exited) throw new Error("docker compose restart hapi failed");
for (let i = 0; ; i++) {
  try { await fhir("GET", "metadata?_summary=true"); break; } catch {}
  if (i > 100) throw new Error("HAPI did not come back within 5 minutes");
  await Bun.sleep(3000);
}
console.log(`HAPI restarted in ${secs(t)}`);

// ---------- 4. the saved-filter extension is now "query" ----------
await fhir("DELETE", "StructureDefinition/jql");

// ---------- 5. reindex ----------
t = Date.now();
const job = await fhir("POST", "$reindex", { resourceType: "Parameters", parameter: [] }, { prefer: "respond-async" });
const statusUrl = job.issue?.map((x: any) => x.diagnostics).join(" ").match(/\$hapi\.fhir\.reindex-status\?_jobId=[\w-]+/)?.[0];
if (!statusUrl) throw new Error(`$reindex did not return a job: ${JSON.stringify(job).slice(0, 500)}`);
console.log(`$reindex started (${statusUrl})`);
const staleIndex = () => psql(`
  SELECT (SELECT count(*) FROM hfj_spidx_token WHERE strpos(sp_system, ${lit(fromHost)}) > 0)
       + (SELECT count(*) FROM hfj_spidx_uri WHERE strpos(sp_uri, ${lit(fromHost)}) > 0)
       + (SELECT count(*) FROM hfj_res_link WHERE strpos(coalesce(target_resource_url, ''), ${lit(fromHost)}) > 0 OR strpos(src_path, ${lit(fromHost)}) > 0);`).then((r) => +r[0][0]);
for (let i = 0; ; i++) {
  // In progress: an OperationOutcome; finished: a batch-response Bundle holding the report.
  const st = await fhir("GET", statusUrl);
  const status: string = (st?.issue ?? st?.entry?.[0]?.response?.outcome?.issue)?.[0]?.diagnostics ?? "";
  const stale = await staleIndex();
  console.log(`  ${secs(t)}: ${status.split("\n").filter((l) => /status|Duration|Changed|Records/i.test(l)).join("; ").slice(0, 200)} · ${stale} index rows still name ${fromHost}`);
  if (/fail|error/i.test(status) && !/progress/i.test(status)) throw new Error(`$reindex failed: ${status}`);
  if (!/progress|not yet started|queued/i.test(status) && stale === 0) break;
  if (i > 180) throw new Error("$reindex did not finish within 30 minutes; check the HAPI logs");
  await Bun.sleep(10000);
}
console.log(`$reindex done in ${secs(t)}`);

// ---------- 6. check ----------
const after = await scan();
const bad = after.filter((a) => a.old);
console.log(`\nAfter: ${after.reduce((n, a) => n + a.count, 0)} current resources, ${bad.length ? bad.map((b) => `${b.type} ${b.old}`).join(", ") : "none"} with an old string`);
if (bad.length) process.exit(1);
console.log(`Done in ${secs(t0)}. Next: bun scripts/conformance.ts ${HAPI}`);
