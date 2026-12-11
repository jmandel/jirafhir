// JiraFHIR server: serves the SPA, proxies /fhir to the FHIR server, and signs
// users in with GitHub. All application data lives in the FHIR server.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import index from "./index.html";
import { CS_KIND, EXT } from "./src/model";

const PORT = Number(process.env.PORT ?? 8000);
const UPSTREAM = process.env.FHIR_UPSTREAM ?? "http://localhost:8080/fhir";
const PUBLIC_URL = process.env.PUBLIC_URL ?? "https://jirafhir.exe.xyz";
const GH_ID = process.env.GITHUB_CLIENT_ID;
const GH_SECRET = process.env.GITHUB_CLIENT_SECRET;
const SECRET = process.env.SESSION_SECRET ?? randomBytes(32).toString("hex");
const githubEnabled = Boolean(GH_ID && GH_SECRET);


interface Session { login: string; practitioner: string; name: string; avatar?: string }

const sign = (v: string) => createHmac("sha256", SECRET).update(v).digest("base64url");
function makeCookie(s: Session) {
  const v = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + 30 * 864e5 })).toString("base64url");
  return `jf_session=${v}.${sign(v)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`;
}
function readCookie(req: Request, name: string) {
  return req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(name + "="))?.slice(name.length + 1);
}
function session(req: Request): Session | undefined {
  const raw = readCookie(req, "jf_session");
  if (!raw) return;
  const [v, mac] = raw.split(".");
  const want = sign(v);
  if (!mac || mac.length !== want.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return;
  const s = JSON.parse(Buffer.from(v, "base64url").toString());
  if (s.exp < Date.now()) return;
  return s;
}

/** Who is writing: the GitHub session if GitHub sign-in is configured, else the user picked in the UI. */
/**
 * Who is writing. A GitHub session wins when present; otherwise anyone may act as any
 * existing Practitioner they picked in the UI (sent as X-JiraFHIR-Acting-As). No passwords.
 */
const knownPractitioners = new Set<string>();
async function actor(req: Request): Promise<string | undefined> {
  const gh = githubEnabled ? session(req)?.practitioner : undefined;
  if (gh) return gh;
  const id = req.headers.get("x-jirafhir-acting-as");
  if (!id || !/^[A-Za-z0-9.-]{1,64}$/.test(id)) return;
  if (knownPractitioners.has(id)) return id;
  const r = await fetch(`${UPSTREAM}/Practitioner/${id}?_elements=id`, { headers: { accept: "application/fhir+json" } });
  if (!r.ok) return;
  knownPractitioners.add(id);
  return id;
}

/** New accounts: keep only a display name and an optional GitHub login (for the avatar). */
function sanitizePractitioner(body: any) {
  const name = String(body?.name?.[0]?.text ?? "").trim().slice(0, 80);
  const login = String(body?.extension?.find((e: any) => e.url === EXT.githubLogin)?.valueString ?? "").trim().replace(/^@/, "");
  if (!name) return;
  const okLogin = /^[A-Za-z0-9-]{1,39}$/.test(login) ? login : "";
  return {
    resourceType: "Practitioner", active: true, name: [{ text: name }],
    ...(okLogin ? {
      extension: [{ url: EXT.githubLogin, valueString: okLogin }],
      identifier: [{ system: "https://github.com", value: okLogin }],
      photo: [{ contentType: "image/png", url: `https://avatars.githubusercontent.com/${okLogin}?s=96` }],
    } : {}),
  };
}

const practitionerId = (login: string) => "gh-" + login.toLowerCase().replace(/[^a-z0-9-]/g, "-");

async function upstream(method: string, path: string, body?: any) {
  const r = await fetch(`${UPSTREAM}/${path}`, {
    method,
    headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r.ok ? r.json() : undefined;
}

// ---------- writes ----------
// Every write is checked against a few explicit rules, stamped with the acting user, and
// sent to the FHIR server as one transaction that also records a Provenance per change.
//  - Only the types in RULES can be written, one resource at a time by id: POST Type,
//    PUT Type/id, DELETE Type/id. No conditional or bulk URLs, and the same rules apply to
//    each entry of a transaction Bundle.
//  - Tasks: anyone may create, edit and delete them.
//  - Communications (comments, on any resource): only the sender may edit or delete one,
//    except that deleting the resource a comment is on deletes it in the same transaction.
//  - Basic: sprints are open to everyone; saved filters only to their author.
//  - Group (spaces): no creates or deletes. An update may either bump the issue counter by
//    one, or add and remove members (open to everyone for now); nothing else may change.
//  - Provenance is written only by this proxy, with the acting user as the agent.
// A new kind (forms, responses...) adds its resource type and rule to RULES.
interface Write { method: "POST" | "PUT" | "DELETE"; type: string; id?: string; resource?: any; ifMatch?: string; ifNoneExist?: string; fullUrl?: string; current?: any }
class Denied extends Error { constructor(public status: number, message: string, public code = "forbidden") { super(message); } }

const AUTO_VERSION = "http://hapifhir.io/fhir/StructureDefinition/auto-version-references-at-path";
const kindOf = (b: any) => b?.code?.coding?.find((c: any) => c.system === CS_KIND)?.code as string | undefined;
const refId = (ref: string | undefined, type: string) => (ref?.startsWith(`${type}/`) ? ref.slice(type.length + 1).split("/")[0] : undefined);

/** "Task" or "Task/abc"; anything else (queries, operations, _history, absolute URLs) is refused. */
function parseUrl(method: string, url: string): Pick<Write, "type" | "id"> {
  const m = /^([A-Z][A-Za-z]+)(?:\/([A-Za-z0-9.-]{1,64}))?$/.exec(url);
  if (!m) throw new Denied(403, url.includes("?") ? `Conditional and bulk requests (${method} ${url}) are not allowed; address one resource by id` : `${method} ${url} is not allowed in JiraFHIR`);
  if (method === "POST" ? m[2] : !m[2]) throw new Denied(403, method === "POST" ? `POST ${url} is not allowed; POST to ${m[1]} to create` : `${method} needs a resource id: ${m[1]}/<id>`);
  return { type: m[1], id: m[2] };
}

async function current(w: Write) {
  if (w.method === "POST") return undefined;
  const r = await fetch(`${UPSTREAM}/${w.type}/${w.id}`, { headers: { accept: "application/fhir+json" } });
  return r.ok ? r.json() : undefined;
}

/** A space Group minus its issue counter and members, with keys sorted, so two versions can be compared. */
function groupSettings(g: any): string {
  const { meta: _m, text: _t, id: _i, member: _mem, quantity: _q, ...rest } = g;
  rest.extension = (rest.extension || []).filter((e: any) => e.url !== EXT.issueCounter);
  const sort = (v: any): any => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  return JSON.stringify(sort(rest));
}
const counterOf = (g: any) => g?.extension?.find((e: any) => e.url === EXT.issueCounter)?.valueInteger ?? 0;
const membersOf = (g: any) => JSON.stringify((g?.member || []).map((m: any) => m.entity?.reference ?? "").sort());

type Rule = (w: Write, who: string, all: Write[]) => void;
/** The write rule for each writable resource type (see the list above). */
const RULES: Record<string, Rule> = {
  Task(w, who) {
    const r = w.resource;
    if (r) {
      r.extension = (r.extension || []).filter((e: any) => e.url !== EXT.modifiedBy);
      r.extension.push({ url: EXT.modifiedBy, valueReference: { reference: `Practitioner/${who}` } });
    }
  },
  Communication(w, who, all) {
    const r = w.resource, cur = w.current;
    const sender = refId(cur?.sender?.reference, "Practitioner");
    if (cur && sender !== who) {
      // Deleting a resource takes its comments with it, whoever wrote them.
      const about = cur.partOf?.[0]?.reference as string | undefined;
      const targetDeleted = w.method === "DELETE" && about && all.some((x) => x.method === "DELETE" && `${x.type}/${x.id}` === about);
      if (!targetDeleted) throw new Denied(403, `Only the author of a comment can ${w.method === "DELETE" ? "delete" : "edit"} it (Communication/${w.id} was sent by ${sender ?? "nobody"})`);
    }
    if (r) r.sender = { reference: `Practitioner/${who}` };
    // New comments get the server's clock, so they can't be backdated; edits keep the original time.
    if (r && w.method === "POST") r.sent = new Date().toISOString();
    if (r && w.method === "PUT" && cur?.sent) r.sent = cur.sent;
  },
  Basic(w, who) {
    const r = w.resource, cur = w.current;
    const kinds = new Set([kindOf(r), kindOf(cur)].filter(Boolean));
    if (kinds.has("filter")) {
      if (kinds.size > 1) throw new Denied(403, "A saved filter cannot become another kind of Basic");
      const author = refId(cur?.author?.reference, "Practitioner");
      if (cur && author !== who) throw new Denied(403, `Only the owner of a saved filter can change it (it belongs to ${author ?? "nobody"})`);
      if (r) r.author = { reference: `Practitioner/${who}` };
    } else if (!(kinds.size === 1 && kinds.has("sprint"))) {
      throw new Denied(403, `Basic resources must be a sprint or a saved filter (code ${CS_KIND}|sprint or |filter)`);
    }
  },
  Group(w) {
    const r = w.resource, cur = w.current;
    const same = w.method === "PUT" && cur && r.type === cur.type && groupSettings(r) === groupSettings(cur);
    const bump = same && counterOf(r) === counterOf(cur) + 1 && membersOf(r) === membersOf(cur);
    const members = same && counterOf(r) === counterOf(cur);
    if (!bump && !members) throw new Denied(403, "Spaces are read-only, apart from bumping the issue counter by one or changing the members");
    if ((r.member || []).some((m: any) => !/^Practitioner\/[^/]+$/.test(m.entity?.reference ?? "") || Object.keys(m).some((k) => k !== "entity"))) throw new Denied(403, "A space's members are Practitioner references, nothing else");
  },
};

/** Apply the rules above to one write (throws Denied), and stamp the acting user onto it. */
function check(w: Write, who: string, all: Write[]) {
  const rule = RULES[w.type];
  if (!rule) throw new Denied(403, `${w.type} is read-only in JiraFHIR (writable: ${Object.keys(RULES).join(", ")})`);
  if (w.method !== "DELETE") {
    if (w.resource?.resourceType !== w.type) throw new Denied(400, `${w.method} ${w.type} needs a ${w.type} resource in the body`, "invalid");
    if (w.method === "PUT" && w.resource.id !== w.id) throw new Denied(400, `Resource id ${w.resource.id ?? "(missing)"} does not match ${w.type}/${w.id}`, "invalid");
  }
  const cur = w.current;
  // A stale If-Match is a conflict (as HAPI would answer it), whatever the other rules say.
  const v = w.ifMatch?.match(/^W\/"(.*)"$/)?.[1] ?? w.ifMatch;
  if (v && cur && cur.meta?.versionId !== v) throw new Denied(409, `${w.type}/${w.id} has changed: version ${cur.meta?.versionId} is current, not ${v}`, "conflict");
  rule(w, who, all);
}

function provenance(target: string, activity: "CREATE" | "UPDATE", who: string) {
  return {
    resourceType: "Provenance",
    // HAPI rewrites target to the exact version this transaction writes, e.g. Task/x/_history/7.
    meta: { extension: [{ url: AUTO_VERSION, valueString: "target" }] },
    target: [{ reference: target }],
    recorded: new Date().toISOString(),
    activity: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-DataOperation", code: activity, display: activity === "CREATE" ? "create" : "revise" }] },
    agent: [{
      type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type", code: "author", display: "Author" }] },
      who: { reference: `Practitioner/${who}` },
    }],
  };
}

/** Check the writes and turn them into one transaction Bundle, with a Provenance for each create or update. */
async function buildTransaction(writes: Write[], who: string) {
  await Promise.all(writes.map(async (w) => { w.current = await current(w); }));
  for (const w of writes) check(w, who, writes);
  const entry: any[] = writes.map((w) => ({
    ...(w.fullUrl ? { fullUrl: w.fullUrl } : {}),
    ...(w.resource ? { resource: w.resource } : {}),
    request: {
      method: w.method, url: w.id ? `${w.type}/${w.id}` : w.type,
      ...(w.ifMatch ? { ifMatch: w.ifMatch } : {}), ...(w.ifNoneExist ? { ifNoneExist: w.ifNoneExist } : {}),
    },
  }));
  for (const [k, w] of writes.entries()) {
    if (w.method === "DELETE") {
      // HAPI won't delete a resource that is still referenced, so its Provenance goes with it.
      const b = await fetch(`${UPSTREAM}/Provenance?target=${w.type}/${w.id}&_elements=id&_count=1000`, { headers: { accept: "application/fhir+json" } }).then((r) => r.json());
      for (const e of b.entry || []) entry.push({ request: { method: "DELETE", url: `Provenance/${e.resource.id}` } });
      continue;
    }
    if (w.method === "POST") entry[k].fullUrl ??= `urn:uuid:${crypto.randomUUID()}`;
    const target = w.method === "POST" ? entry[k].fullUrl : `${w.type}/${w.id}`;
    entry.push({ resource: provenance(target, w.current ? "UPDATE" : "CREATE", who), request: { method: "POST", url: "Provenance" } });
  }
  return { resourceType: "Bundle", type: "transaction", entry };
}

/** A write from the browser: a single POST/PUT/DELETE or a transaction Bundle. */
async function write(req: Request, path: string, json: any, who: string): Promise<Response> {
  const single = path !== "";
  let writes: Write[];
  if (!single) {
    if (req.method !== "POST" || json?.resourceType !== "Bundle") throw new Denied(403, `${req.method} to the server base is not allowed`);
    if (json.type !== "transaction") throw new Denied(400, "Only transaction Bundles are accepted", "invalid");
    writes = (json.entry || []).map((e: any) => {
      const method = e.request?.method;
      if (!["POST", "PUT", "DELETE"].includes(method)) throw new Denied(403, `Transaction entries must be POST, PUT or DELETE (got ${method ?? "none"})`);
      return { method, ...parseUrl(method, e.request.url ?? ""), resource: e.resource, ifMatch: e.request.ifMatch, ifNoneExist: e.request.ifNoneExist, fullUrl: e.fullUrl };
    });
  } else {
    if (!["POST", "PUT", "DELETE"].includes(req.method)) throw new Denied(405, `${req.method} is not supported`);
    const method = req.method as Write["method"];
    writes = [{ method, ...parseUrl(method, path), resource: json, ifMatch: req.headers.get("if-match") ?? undefined, ifNoneExist: req.headers.get("if-none-exist") ?? undefined }];
  }
  const tx = await buildTransaction(writes, who);
  const r = await fetch(UPSTREAM, {
    method: "POST",
    headers: { "content-type": "application/fhir+json", accept: "application/fhir+json", prefer: single ? "return=representation" : req.headers.get("prefer") ?? "return=minimal" },
    body: JSON.stringify(tx),
  });
  const res = await r.json();
  const headers = new Headers({ "content-type": "application/fhir+json" });
  if (!r.ok) return fhirResponse(res, r.status, headers);
  if (!single) {
    res.entry = res.entry?.slice(0, writes.length); // the caller's entries, in order; the Provenance stays on the server
    return fhirResponse(res, 200, headers);
  }
  // Answer a single write the way a plain POST/PUT/DELETE would be answered.
  const e = res.entry[0];
  if (e.response?.location) headers.set("location", `${UPSTREAM}/${e.response.location}`);
  if (e.response?.etag) headers.set("etag", e.response.etag.startsWith("W/") ? e.response.etag : `W/"${e.response.etag}"`);
  if (e.response?.lastModified) headers.set("last-modified", new Date(e.response.lastModified).toUTCString());
  const body = e.resource ?? e.response?.outcome ?? null;
  const status = parseInt(e.response?.status) || 200;
  return fhirResponse(body, status === 204 && body ? 200 : status, headers);
}

/** Send a FHIR response to the browser, with server URLs rewritten to point back through this proxy. */
function fhirResponse(body: any, status: number, headers = new Headers()) {
  const out = new Headers();
  headers.forEach((v, k) => out.set(k, v.replace(UPSTREAM, `${PUBLIC_URL}/fhir`)));
  out.set("access-control-allow-origin", "*");
  out.set("access-control-expose-headers", "etag, location, content-location, last-modified");
  const text = body == null ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text.replaceAll(UPSTREAM, `${PUBLIC_URL}/fhir`), { status, headers: out });
}

async function proxy(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
      "access-control-allow-headers": "accept, content-type, if-match, if-none-exist, prefer, cache-control, x-jirafhir-acting-as",
      "access-control-expose-headers": "etag, location, content-location, last-modified",
      "access-control-max-age": "86400",
    } });
  }
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/fhir\/?/, "") + url.search;
  const headers = new Headers();
  for (const h of ["accept", "content-type", "prefer", "cache-control"]) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  let body: string | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const text = await req.text();
    let json: any;
    try { json = text ? JSON.parse(text) : undefined; } catch {
      return fhirResponse(outcome("structure", "The request body is not valid JSON"), 400, new Headers({ "content-type": "application/fhir+json" }));
    }
    // $validate only reads, so anyone may ask whether a resource conforms (POST Task/$validate?profile=…).
    if (req.method === "POST" && /^[A-Z][A-Za-z]+(\/[A-Za-z0-9.-]{1,64})?\/\$validate(\?|$)/.test(path)) body = text;
    // Creating an account needs no identity; it's how you get one.
    else if (req.method === "POST" && path === "Practitioner") {
      const p = sanitizePractitioner(json);
      if (!p) return Response.json(outcome("invalid", "A new account needs a name"), { status: 400 });
      headers.set("content-type", "application/fhir+json");
      const r = await fetch(`${UPSTREAM}/Practitioner`, { method: "POST", headers, body: JSON.stringify(p) });
      return fhirResponse(await r.text(), r.status, new Headers({ "content-type": "application/fhir+json" }));
    } else {
      const who = await actor(req);
      if (!who) return Response.json(outcome("login", "Choose an account (X-JiraFHIR-Acting-As: <Practitioner id>) before making changes"), { status: 401 });
      try {
        return await write(req, path, json, who);
      } catch (e) {
        if (e instanceof Denied) return fhirResponse(outcome(e.code, e.message), e.status, new Headers({ "content-type": "application/fhir+json" }));
        throw e;
      }
    }
  }
  const r = await fetch(`${UPSTREAM}/${path}`, { method: req.method, headers, body });
  const out = new Headers();
  for (const h of ["content-type", "etag", "last-modified", "location", "content-location"]) {
    const v = r.headers.get(h);
    if (v) out.set(h, v);
  }
  return fhirResponse(await r.text(), r.status, out);
}

const outcome = (code: string, text: string) => ({ resourceType: "OperationOutcome", issue: [{ severity: "error", code, diagnostics: text }] });

async function githubCallback(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "";
  const [nonce, ret] = state.split("|");
  if (!nonce || readCookie(req, "jf_state") !== nonce) return new Response("Login expired, please try again", { status: 400 });
  const tok = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: GH_ID, client_secret: GH_SECRET, code: url.searchParams.get("code") }),
  }).then((r) => r.json());
  if (!tok.access_token) return new Response("GitHub login failed", { status: 400 });
  const gh = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${tok.access_token}`, "user-agent": "jirafhir" } }).then((r) => r.json());
  const id = practitionerId(gh.login);
  // Imported GitHub users already exist as Practitioners; first-time users get one.
  const existing = await upstream("GET", `Practitioner/${id}`);
  await upstream("PUT", `Practitioner/${id}`, {
    ...(existing ?? {}),
    resourceType: "Practitioner", id, active: true,
    extension: [{ url: EXT.githubLogin, valueString: gh.login }],
    identifier: [{ system: "https://github.com", value: gh.login }],
    name: [{ text: gh.name || gh.login }],
    photo: [{ contentType: "image/png", url: `https://avatars.githubusercontent.com/${gh.login}?s=96` }],
  });
  const s: Session = { login: gh.login, practitioner: id, name: gh.name || gh.login, avatar: gh.avatar_url };
  const headers = new Headers({ location: ret?.startsWith("/") ? ret : "/" });
  headers.append("set-cookie", makeCookie(s));
  headers.append("set-cookie", "jf_state=; Path=/; Max-Age=0");
  return new Response(null, { status: 302, headers });
}

Bun.serve({
  port: PORT,
  development: process.env.NODE_ENV !== "production",
  routes: {
    "/fhir": proxy,
    "/fhir/*": proxy,
    "/auth/me": async (req) => Response.json({ githubEnabled, user: githubEnabled ? session(req) ?? null : null, exeUser: req.headers.get("x-exedev-email"), canWrite: true }),
    "/auth/github": (req) => {
      if (!githubEnabled) return new Response("GitHub sign-in is not configured", { status: 404 });
      const nonce = randomBytes(16).toString("hex");
      const ret = new URL(req.url).searchParams.get("return") ?? "/";
      const u = new URL("https://github.com/login/oauth/authorize");
      u.searchParams.set("client_id", GH_ID!);
      u.searchParams.set("redirect_uri", `${PUBLIC_URL}/auth/callback`);
      u.searchParams.set("scope", "read:user");
      u.searchParams.set("state", `${nonce}|${ret}`);
      return new Response(null, { status: 302, headers: { location: u.toString(), "set-cookie": `jf_state=${nonce}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600` } });
    },
    "/auth/callback": githubCallback,
    "/auth/logout": () => new Response(null, { status: 302, headers: { location: "/", "set-cookie": "jf_session=; Path=/; Max-Age=0" } }),
    "/*": index,
  },
});
console.log(`JiraFHIR on :${PORT} -> ${UPSTREAM} (GitHub sign-in ${githubEnabled ? "on" : "off"})`);
