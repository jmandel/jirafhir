// "Show FHIR details": the FHIR overlay (the FHIR ▾ menu in headers, the FHIR page link, the
// compiled query under Search, resource ids and FHIR wording in dialogs) is on by default and can
// be hidden from the account menu. Remembered in this browser as stoke.showFhir ("false" = hidden).
// Everything the app does works with it off; the Agent menu and /llms.txt are not affected.
import React, { useSyncExternalStore } from "react";

const KEY = "stoke.showFhir";
const listeners = new Set<() => void>();
const read = () => { try { return localStorage.getItem(KEY) !== "false"; } catch { return true; } };
let current = typeof localStorage === "undefined" ? true : read();

/** Whether FHIR details are shown (for code outside React, e.g. toasts). */
export const showFhir = () => current;

export function setShowFhir(on: boolean) {
  try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "false"); } catch { /* private mode: this tab only */ }
  current = on;
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  listeners.add(f);
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => { if (e.key === KEY || e.key === null) { current = read(); f(); } };
  addEventListener("storage", onStorage);
  return () => { listeners.delete(f); removeEventListener("storage", onStorage); };
}

export const useShowFhir = () => useSyncExternalStore(subscribe, showFhir, () => true);

/** Renders its children only while FHIR details are shown. */
export function FhirOnly({ children }: { children: React.ReactNode }) {
  return useShowFhir() ? React.createElement(React.Fragment, null, children) : null;
}
