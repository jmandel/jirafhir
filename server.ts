// JiraFHIR server: serves the SPA, proxies /fhir to the FHIR server, and signs
// users in with GitHub. All application data lives in the FHIR server.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import index from "./index.html";
import { EXT } from "./src/model";

const PORT = Number(process.env.PORT ?? 8000);
const UPSTREAM = process.env.FHIR_UPSTREAM ?? "http://localhost:8080/fhir";
const PUBLIC_URL = process.env.PUBLIC_URL ?? "https://jirafhir.exe.xyz";
const GH_ID = process.env.GITHUB_CLIENT_ID;
const GH_SECRET = process.env.GITHUB_CLIENT_SECRET;
const SECRET = process.env.SESSION_SECRET ?? randomBytes(32).toString("hex");
const githubEnabled = Boolean(GH_ID && GH_SECRET);

// Resource types the app may write; everything else is read-only through the proxy.
const WRITABLE = new Set(["Task", "Communication", "Basic"]);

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

// Stamp the acting user onto what is written, so history and comments can be trusted.
function stamp(resource: any, who: string, method: string) {
  if (resource?.resourceType === "Task") {
    resource.extension = (resource.extension || []).filter((e: any) => e.url !== EXT.modifiedBy);
    resource.extension.push({ url: EXT.modifiedBy, valueReference: { reference: `Practitioner/${who}` } });
  }
  if (resource?.resourceType === "Communication") {
    resource.sender = { reference: `Practitioner/${who}` };
    // New comments get the server's clock, so they can't be backdated; edits keep the original time.
    if (method === "POST") resource.sent = new Date().toISOString();
  }
}
function writeAllowed(method: string, path: string, body: any): boolean {
  const type = path.split(/[/?]/)[0];
  if (type === "" && method === "POST") {
    if (body?.resourceType !== "Bundle" || !["transaction", "batch"].includes(body.type)) return false;
    return (body.entry || []).every((e: any) => {
      const t = (e.request?.url ?? "").split(/[/?]/)[0];
      return WRITABLE.has(t) && (!e.resource || e.resource.resourceType === t);
    });
  }
  if (!WRITABLE.has(type)) return false;
  if (method === "DELETE" && path.includes("?")) return false; // no conditional mass deletes
  return !body || body.resourceType === type;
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
  for (const h of ["accept", "content-type", "if-match", "if-none-exist", "prefer", "cache-control"]) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  let body: string | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const text = await req.text();
    const json = text ? JSON.parse(text) : undefined;
    // Creating an account needs no identity; it's how you get one.
    if (req.method === "POST" && path.replace(/\?.*/, "") === "Practitioner") {
      const p = sanitizePractitioner(json);
      if (!p) return Response.json(outcome("invalid", "A new account needs a name"), { status: 400 });
      headers.set("content-type", "application/fhir+json");
      const r = await fetch(`${UPSTREAM}/Practitioner`, { method: "POST", headers, body: JSON.stringify(p) });
      const created = await r.text();
      return new Response(created.replaceAll(UPSTREAM, `${PUBLIC_URL}/fhir`), { status: r.status, headers: { "content-type": "application/fhir+json", "access-control-allow-origin": "*" } });
    }
    const who = await actor(req);
    if (!who) return Response.json(outcome("login", "Choose an account (X-JiraFHIR-Acting-As: <Practitioner id>) before making changes"), { status: 401 });
    if (!writeAllowed(req.method, path, json)) return Response.json(outcome("forbidden", "This FHIR interaction is read-only in JiraFHIR"), { status: 403 });
    if (json?.resourceType === "Bundle") for (const e of json.entry || []) stamp(e.resource, who, e.request?.method ?? "");
    else stamp(json, who, req.method);
    body = json ? JSON.stringify(json) : undefined;
  }
  const r = await fetch(`${UPSTREAM}/${path}`, { method: req.method, headers, body });
  // Rewrite absolute links so paging and Location headers point back through this proxy.
  const out = new Headers();
  for (const h of ["content-type", "etag", "last-modified", "location", "content-location"]) {
    const v = r.headers.get(h);
    if (v) out.set(h, v.replace(UPSTREAM, `${PUBLIC_URL}/fhir`));
  }
  out.set("access-control-allow-origin", "*");
  out.set("access-control-expose-headers", "etag, location, content-location, last-modified");
  const text = await r.text();
  return new Response(text.replaceAll(UPSTREAM, `${PUBLIC_URL}/fhir`), { status: r.status, headers: out });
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
