// Is a rest-hook endpoint's host a public internet address? The host is resolved and every
// address it resolves to is checked, so names that point inside (localtest.me -> 127.0.0.1) and
// address spellings a name check misses ([::ffff:127.0.0.1], [::]) are refused too. Checked when
// a Subscription is stored and again before each delivery, which narrows (but does not close) the
// window for a name that changes what it resolves to in between.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const V4_PRIVATE: [number, number][] = [
  [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8], [0xa9fe0000, 16], [0xac100000, 12],
  [0xc0000000, 24], [0xc0000200, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24], [0xcb007100, 24], [0xe0000000, 3],
];
function v4(ip: string): number | undefined {
  const p = ip.split(".").map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0 : undefined;
}
const v4Private = (n: number) => V4_PRIVATE.some(([net, bits]) => (n >>> (32 - bits)) === (net >>> (32 - bits)));

/** The eight 16-bit groups of an IPv6 address (with an embedded dotted IPv4 tail), or undefined. */
function v6(ip: string): number[] | undefined {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) { const n = v4(tail[1]); if (n == null) return; s = s.slice(0, -tail[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`; }
  const [head, rest] = s.split("::");
  if (s.split("::").length > 2) return;
  const a = head ? head.split(":") : [], b = rest != null && rest !== "" ? rest.split(":") : [];
  const fill = rest != null ? 8 - a.length - b.length : 0;
  const g = [...a, ...Array(Math.max(0, fill)).fill("0"), ...b].map((x) => parseInt(x, 16));
  return g.length === 8 && g.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? g : undefined;
}

/** Loopback, private, link-local, shared (CGNAT), multicast, reserved, or not an address: not public. */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) { const n = v4(ip); return n == null || v4Private(n); }
  if (kind !== 6) return true;
  const g = v6(ip);
  if (!g) return true;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  // An IPv4 address inside IPv6: mapped (::ffff:a.b.c.d), compatible (::a.b.c.d), NAT64 (64:ff9b::a.b.c.d).
  const embedded = (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) || (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0));
  if (embedded) return v4Private(((g[6] << 16) | g[7]) >>> 0);
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  return false;
}

/** Why `host` is not a public address (it, or one of the addresses it resolves to), or undefined. */
export async function privateHostRefusal(host: string, resolve = (h: string) => lookup(h, { all: true, verbatim: true })): Promise<string | undefined> {
  const h = host.replace(/^\[|\]$/g, "");
  let addrs: string[];
  if (isIP(h)) addrs = [h];
  else {
    try { addrs = (await resolve(h)).map((a) => a.address); } catch { return `${host} does not resolve`; }
    if (!addrs.length) return `${host} does not resolve`;
  }
  const bad = addrs.find(isPrivateAddress);
  return bad ? `${host} is not a public address (${bad})` : undefined;
}
