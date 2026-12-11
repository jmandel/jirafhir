// Images on the proxy (docs/security-model.md, "Images"): the write rule for Binary, the
// upload rate limit, and serving an image's bytes. server.ts wires these in.
//  - POST Binary only, one at a time (never in a transaction, never conditional): contentType one
//    of IMAGE_TYPES, and the decoded bytes must really be that type (magic numbers); at most
//    MAX_IMAGE_BYTES decoded; securityContext = an existing resource the image belongs to.
//    The stored Binary is rebuilt from those three fields; nothing else from the body is kept.
//  - Binaries are immutable: no PUT, no PATCH. The uploader may delete one within a day of the
//    upload (undo); after that only the sweeper (src/binary/sweep.ts) deletes them.
//  - GET Binary/<id> (or its _history/<v>) asking for anything but FHIR is answered with the raw
//    bytes, under headers that keep a browser from treating them as anything but an image.
import { IMAGE_CONTEXT_TYPES, MAX_IMAGE_BYTES, base64Size, isBase64, isImageType, sniffImage } from "./model";
import { isDraft, isPageResource } from "../wiki/model";
import { isTokenBasic } from "../agent/model";

type Deny = (status: number, message: string, code?: string) => Error;
interface Deps {
  upstream: string;
  deny: Deny;
  /** A read from the FHIR server (undefined when not found). */
  read: (path: string) => Promise<any>;
}
/** The proxy's view of one write (server.ts `Write`). */
interface BinaryWrite { method: "POST" | "PUT" | "DELETE"; type: string; id?: string; resource?: any; current?: any; ifNoneExist?: string; patch?: unknown }

/** The uploader may delete an image this long after uploading it. */
export const UNDO_MS = 24 * 3600_000;
/** Uploads per principal: a burst, then one every REFILL_MS. */
const BURST = 30, REFILL_MS = 6_000;

export function binaryProxy(d: Deps) {
  /** Who uploaded a Binary: the author of its create Provenance. */
  async function uploader(id: string): Promise<string | undefined> {
    const b = await d.read(`Provenance?target=Binary/${id}&_count=20`);
    const p = (b?.entry || []).map((e: any) => e.resource).find((p: any) => p.activity?.coding?.some((c: any) => c.code === "CREATE")) ?? b?.entry?.[0]?.resource;
    const author = p?.agent?.find((a: any) => a.type?.coding?.some((c: any) => c.code === "author"));
    return author?.who?.reference?.replace(/^Practitioner\//, "");
  }

  /** The write rule for Binary (see the top of this file). Rewrites w.resource to what is stored. */
  async function rule(w: BinaryWrite, who: string | undefined) {
    const name = `Binary${w.id ? `/${w.id}` : ""}`;
    if (w.method === "PUT") throw d.deny(403, `Images are immutable: upload a new one (POST Binary) instead of changing ${name}${w.patch ? " (PATCH)" : ""}`);
    if (w.method === "DELETE") {
      const cur = w.current;
      if (!cur) return; // nothing there: HAPI answers as for any delete
      const by = await uploader(w.id!);
      if (!by || by !== who) throw d.deny(403, `Only the person who uploaded ${name} (${by ?? "nobody"}) can delete it; unused images are removed automatically`);
      const age = Date.now() - Date.parse(cur.meta?.lastUpdated ?? 0);
      if (!(age < UNDO_MS)) throw d.deny(403, `${name} was uploaded more than a day ago; it can't be deleted now (unused images are removed automatically)`);
      return;
    }
    if (w.ifNoneExist) throw d.deny(403, "Conditional create (If-None-Exist) is not allowed for Binary");
    const r = w.resource;
    const type = String(r.contentType ?? "");
    if (!isImageType(type)) throw d.deny(415, `Binary.contentType must be one of image/png, image/jpeg, image/gif, image/webp (got ${type || "none"})`, "not-supported");
    const data = typeof r.data === "string" ? r.data : "";
    if (!data || !isBase64(data)) throw d.deny(400, "Binary.data must be the image, base64-encoded", "invalid");
    const size = base64Size(data);
    if (size > MAX_IMAGE_BYTES) throw d.deny(413, `Images are limited to ${MAX_IMAGE_BYTES} bytes (this one is ${size})`, "too-costly");
    const sniffed = sniffImage(Buffer.from(data.slice(0, 32), "base64"));
    if (sniffed !== type) throw d.deny(415, `Binary.data is ${sniffed ? `a ${sniffed}` : "not an image of an accepted type"}, not ${type}`, "not-supported");
    const ref = String(r.securityContext?.reference ?? "");
    const m = /^([A-Za-z]+)\/([A-Za-z0-9.-]{1,64})$/.exec(ref);
    if (!m || !(IMAGE_CONTEXT_TYPES as readonly string[]).includes(m[1])) {
      throw d.deny(422, `Binary.securityContext must name what the image belongs to: ${IMAGE_CONTEXT_TYPES.map((t) => `${t}/<id>`).join(", ")} (got ${ref || "none"})`, "invalid");
    }
    const target = await d.read(ref);
    if (!target) throw d.deny(422, `Binary.securityContext: ${ref} does not exist`, "invalid");
    if (m[1] === "Composition" && (!isPageResource(target) || isDraft(target))) throw d.deny(422, `Binary.securityContext: an image on a wiki page belongs to the page (Composition/<page id>), not ${isDraft(target) ? "its draft" : ref}`, "invalid");
    if (m[1] === "Basic" && isTokenBasic(target)) throw d.deny(422, "Binary.securityContext: not an agent-token record", "invalid");
    w.resource = { resourceType: "Binary", contentType: type, securityContext: { reference: ref }, data };
  }

  /** Uploads per principal (key: token id, else account): a burst, then one every few seconds. */
  const buckets = new Map<string, { n: number; at: number }>();
  function take(key: string, now = Date.now()): boolean {
    const b = buckets.get(key) ?? { n: BURST, at: now };
    b.n = Math.min(BURST, b.n + (now - b.at) / REFILL_MS);
    b.at = now;
    buckets.set(key, b);
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (now - v.at > BURST * REFILL_MS) buckets.delete(k);
    if (b.n < 1) return false;
    b.n -= 1;
    return true;
  }

  /**
   * GET or HEAD Binary/<id>[/_history/<v>] asking for anything but FHIR (an <img>, a browser tab):
   * the raw bytes with the stored image type. Undefined for anything else (FHIR JSON or XML
   * asked for, a search), which the proxy answers as usual.
   */
  async function serve(req: Request, path: string): Promise<Response | undefined> {
    const m = /^Binary\/([A-Za-z0-9.-]{1,64})(\/_history\/([A-Za-z0-9.-]{1,64}))?(\?.*)?$/.exec(path);
    if (!m || (req.method !== "GET" && req.method !== "HEAD")) return;
    const accept = req.headers.get("accept") ?? "";
    if (/(^|[?&])_format=/.test(m[4] ?? "") || /application\/(fhir\+)?json|application\/fhir\+xml/.test(accept)) return;
    const r = await fetch(`${d.upstream}/Binary/${m[1]}${m[2] ?? ""}`, { headers: { accept: "application/fhir+json" } });
    if (!r.ok) return new Response(r.status === 404 || r.status === 410 ? "Not found" : "Could not read the image", { status: r.status === 410 ? 404 : r.status, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" } });
    const b = await r.json();
    const bytes = Buffer.from(typeof b.data === "string" ? b.data : "", "base64");
    // Only a real image of an accepted type is shown as one; anything else (none should exist) downloads.
    const image = isImageType(b.contentType) && sniffImage(bytes) === b.contentType;
    const etag = `W/"${b.meta?.versionId ?? "1"}"`;
    const headers = new Headers({
      "content-type": image ? b.contentType : "application/octet-stream",
      "content-length": String(bytes.length),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self' data:; sandbox",
      "content-disposition": image ? "inline" : "attachment",
      "cache-control": "public, max-age=31536000, immutable",
      "access-control-allow-origin": "*",
      etag,
    });
    if (b.meta?.lastUpdated) headers.set("last-modified", new Date(b.meta.lastUpdated).toUTCString());
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(req.method === "HEAD" ? null : bytes, { status: 200, headers });
  }

  /** After a delete: expunge the image's versions, so its bytes leave the database (best effort). */
  function expunge(id: string) {
    fetch(`${d.upstream}/Binary/${id}/$expunge`, {
      method: "POST", headers: { "content-type": "application/fhir+json", accept: "application/fhir+json" },
      body: JSON.stringify({ resourceType: "Parameters", parameter: [{ name: "expungeDeletedResources", valueBoolean: true }, { name: "expungePreviousVersions", valueBoolean: true }] }),
    }).catch(() => {});
  }

  return { rule, take, serve, expunge };
}

/**
 * Request bodies held in memory at once, across all requests. A request takes its share as it
 * reads (Content-Length up front when given) and gives it back when it has been answered, so a
 * flood of large bodies (many concurrent 7 MB uploads) is refused with 503 instead of the server
 * buffering them all.
 */
export function bodyBudget(limit: number) {
  let used = 0;
  return {
    lease() {
      let held = 0;
      return {
        take(n: number): boolean { if (used + n > limit) return false; used += n; held += n; return true; },
        release() { used -= held; held = 0; },
      };
    },
    used: () => used,
  };
}
export type BodyLease = ReturnType<ReturnType<typeof bodyBudget>["lease"]>;

/**
 * Read a request body: "too-large" once it passes `max` bytes, "busy" when the shared budget
 * (`lease`) has no room for it. Checked on Content-Length first, then while reading, so an
 * oversize body is never held in memory whole.
 */
export async function readLimited(req: Request, max: number, lease?: BodyLease): Promise<{ text: string } | { refused: "too-large" | "busy" }> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > max) return { refused: "too-large" };
  if (!req.body) return { text: "" };
  if (lease && declared > 0 && !lease.take(declared)) return { refused: "busy" };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => {}); return { refused: "too-large" }; }
    if (lease && n > declared && !lease.take(Math.min(value.length, n - declared))) { await reader.cancel().catch(() => {}); return { refused: "busy" }; }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString("utf8") };
}
