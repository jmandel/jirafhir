// Seed three example forms and a few responses into a FHIR server, then check every resource
// with HAPI's $validate.
//
//   bun scripts/seed-forms.ts http://localhost:8090/fhir
//   bun scripts/seed-forms.ts https://jirafhir.exe.xyz/fhir --yes     (anything not on localhost needs --yes)
//
// Idempotent: every resource has a fixed id and is written with PUT. Responses are authored only by
// the demo accounts (u-joshbot, u-lloydbot, u-you) or anonymously; no answers are attributed to real people.
//
// The Signature implementation report is seeded as two versions (v1 retired with one response, v2 active)
// so the responses page shows answers across versions.

import { canonicalOf, responseFrom, type PrefillValues, type Questionnaire, type QuestionnaireResponse } from "../src/forms/model";
import { fshSurvey, igpBugReport, signatureReport } from "../src/forms/samples";

const BASE = (process.argv[2] ?? "").replace(/\/$/, "");
if (!BASE) { console.error("usage: bun scripts/seed-forms.ts <fhir-base> [--yes]"); process.exit(2); }
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(BASE) && !process.argv.includes("--yes")) {
  console.error(`${BASE} is not on localhost; pass --yes to write to it.`); process.exit(2);
}

async function req(method: string, path: string, body?: any) {
  const r = await fetch(`${BASE}/${path}`, { method, headers: { accept: "application/fhir+json", "content-type": "application/fhir+json" }, body: body ? JSON.stringify(body) : undefined });
  const json: any = await r.json().catch(() => null);
  if (!r.ok && !path.endsWith("$validate")) throw new Error(`${method} ${path}: HTTP ${r.status} ${JSON.stringify(json?.issue ?? json).slice(0, 400)}`);
  return json;
}
async function validate(r: any) {
  const { meta: _m, ...body } = r;
  const oo = await req("POST", `${r.resourceType}/$validate`, body);
  return (oo?.issue || []).filter((i: any) => i.severity !== "information" && !/dom-6/.test(i.diagnostics ?? ""));
}

// --- forms ---
const sigV2 = signatureReport();
const sigV1: Questionnaire = {
  ...structuredClone(sigV2), id: "sig-implementation-report", version: "1", status: "retired", date: "2026-12-01T00:00:00Z",
  item: sigV2.item!.filter((i) => i.linkId !== "tested-on" && i.linkId !== "repo"),
};
Object.assign(sigV2, { id: "sig-implementation-report-v2", version: "2", date: "2026-12-08T00:00:00Z" });
const igp = igpBugReport();
const fsh = fshSurvey();
const forms = [sigV1, sigV2, igp, fsh];

// --- responses ---
const who = (id?: string) => (id ? { author: { reference: `Practitioner/${id}` } } : {});
function qr(id: string, q: Questionnaire, author: string | undefined, authored: string, values: PrefillValues, status: QuestionnaireResponse["status"] = "completed"): QuestionnaireResponse {
  return { ...responseFrom(q, values, { id, status, authored, ...who(author) }), questionnaire: canonicalOf(q) };
}
const responses: QuestionnaireResponse[] = [
  qr("qr-sig-joshbot", sigV1, "u-joshbot", "2026-12-03T15:20:00Z", {
    system: { "system-name": "joshbot signature checker", organization: "Demo (joshbot)", role: "verify", formats: ["jws"], canonicalization: "jcs" },
    example: { "tried-example": true, "example-result": "no", "example-problem": "The example JWS header has no `kid` or `x5c`, so there is no way to find the verification key from the signature alone." },
    test: [{ "test-resource": "Bundle", "test-outcome": "partial", "test-notes": "Verified only after supplying the certificate out of band." }],
    readiness: 2, comments: "Example data only (demo account).",
  }),
  qr("qr-sig-lloydbot", sigV2, "u-lloydbot", "2026-12-09T10:05:00Z", {
    system: { "system-name": "lloydbot JWS signer", organization: "Demo (lloydbot)", role: "both", formats: ["jws", "xmldsig"], canonicalization: "FHIR canonical JSON" },
    example: { "tried-example": true, "example-result": "yes" },
    test: [
      { "test-resource": "Bundle", "test-outcome": "pass" },
      { "test-resource": "Provenance", "test-outcome": "fail", "test-notes": "Signature.data vs targetFormat wording is ambiguous for detached signatures." },
    ],
    readiness: 3, "tested-on": "2026-12-08", repo: "https://example.org/lloydbot/sig-tests", comments: "Example data only (demo account).",
  }),
  qr("qr-sig-you-draft", sigV2, "u-you", "2026-12-10T18:40:00Z", { system: { "system-name": "Demo User test harness", role: "sign" } }, "in-progress"),

  qr("qr-igp-lloydbot", igp, "u-lloydbot", "2026-12-05T09:12:00Z", {
    summary: "Build stops with OutOfMemoryError on an IG with large ValueSet expansions", kind: "build-fails", area: ["terminology"],
    version: "1.8.5", "ig-url": "https://example.org/lloydbot/big-vs-ig",
    steps: "1. Clone the example IG\n2. Run `_genonce.sh` with default Java options", expected: "The IG builds.", actual: "java.lang.OutOfMemoryError after the expansion step.",
    blocking: true, deadline: "2027-01-05",
  }),
  qr("qr-igp-joshbot", igp, "u-joshbot", "2026-12-07T14:30:00Z", {
    summary: "Fragment links to Bundle entries render as broken in qa.html", kind: "wrong-output", area: ["rendering", "validation"],
    version: "1.8.5", steps: "1. Build an IG with a Bundle example\n2. Link to `Bundle-x.html#entry-1` from a page\n3. Open qa.html", actual: "qa.html lists the link as broken although the anchor exists.", blocking: false,
  }),
  qr("qr-igp-anon", igp, undefined, "2026-12-10T08:02:00Z", {
    summary: "Package cache download is slow behind a proxy", kind: "slow", area: ["packages"], version: "1.8.4",
    steps: "Run the publisher on a network that requires an HTTP proxy.", actual: "Each package download takes about a minute.",
  }),

  qr("qr-fsh-joshbot", fsh, "u-joshbot", "2026-12-04T11:00:00Z", { "years-fhir": 10, frequency: "daily", features: ["profiles", "extensions", "instances", "rulesets"], ease: 4, "build-seconds": 12.5, editor: "vscode", recommend: true, pain: "Example data only (demo account): slicing syntax for nested slices." }),
  qr("qr-fsh-lloydbot", fsh, "u-lloydbot", "2026-12-06T16:45:00Z", { "years-fhir": 7, frequency: "weekly", features: ["profiles", "instances", "invariants"], ease: 3, "build-seconds": 40, editor: "Emacs", recommend: true, pain: "Example data only (demo account): finding which rule produced an element." }),
  qr("qr-fsh-you", fsh, "u-you", "2026-12-09T13:20:00Z", { "years-fhir": 1, frequency: "monthly", features: ["profiles"], ease: 2, editor: "vscode", recommend: false, "why-not": "Example data only (demo account): more worked examples for extensions." }),
  qr("qr-fsh-anon", fsh, undefined, "2026-12-10T20:10:00Z", { "years-fhir": 4, frequency: "rarely", features: ["valuesets", "instances"], ease: 4, "build-seconds": 6, recommend: true }),
];

let problems = 0;
for (const r of [...forms, ...responses]) {
  await req("PUT", `${r.resourceType}/${r.id}`, r);
  const issues = await validate(r);
  problems += issues.filter((i: any) => i.severity === "error" || i.severity === "fatal").length;
  console.log(`${r.resourceType}/${r.id}${issues.length ? "" : "  valid"}`);
  for (const i of issues) console.log(`   ${i.severity}: ${i.diagnostics}`);
}
console.log(`\n${forms.length} forms, ${responses.length} responses written to ${BASE}; ${problems} validation errors.`);
process.exit(problems ? 1 : 0);
