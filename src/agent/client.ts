// The browser's side of agent tokens: calls to /auth/agent-tokens as the current account, and
// a clipboard write that works when the text is still being produced (a token being minted).
import { getState } from "../store";

export interface TokenView {
  id: string; label: string; scope: string; owner: string; device: string;
  created: string; expires: string; lastUsed?: string; revoked?: string;
  state: "active" | "expired" | "revoked"; writes?: number;
}
export interface MintedToken extends TokenView { token: string }

async function call<T>(method: string, path: string, body?: any): Promise<T> {
  const me = getState().me;
  const r = await fetch(`/auth/agent-tokens${path}`, {
    method,
    headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...(me ? { "x-jirafhir-acting-as": me } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error ?? `HTTP ${r.status}`);
  return json as T;
}

export const listTokens = () => call<{ tokens: TokenView[] }>("GET", "").then((x) => x.tokens);
export const createToken = (x: { label: string; scope: string; expiresInDays: number }) => call<MintedToken>("POST", "", x);
export const revokeToken = (id: string) => call<TokenView>("POST", `/${encodeURIComponent(id)}/revoke`);
export const revokeAllTokens = () => call<{ revoked: number }>("POST", "/revoke-all");

/**
 * Copy text that may still be on its way (a prompt waiting for its token). ClipboardItem with a
 * promise keeps the click's user activation in Safari; elsewhere the text is written once ready.
 */
export async function copyText(text: string | Promise<string>): Promise<void> {
  if (typeof text !== "string" && typeof ClipboardItem !== "undefined" && (navigator.clipboard as any)?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
      return;
    } catch (e) {
      // A failed mint must surface as that error, not as a clipboard error.
      await text;
      if (!(e instanceof DOMException)) throw e;
    }
  }
  await navigator.clipboard.writeText(await text);
}
