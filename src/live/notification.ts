// R4 backport notification Bundles and SubscriptionStatus Parameters (Subscriptions R4 Backport IG:
// backport-subscription-notification-r4, backport-subscription-status-r4). Pure; the proxy builds
// them and the browser client reads them.
import { BP } from "./topics";

export type NotificationType = "handshake" | "heartbeat" | "event-notification" | "query-status" | "query-event";
export interface NotifiedEvent {
  /** Event number (the bus number; also the SSE id). */
  n: number;
  at: string;
  /** The changed resource, versioned when known: "Task/x/_history/3". */
  focus?: string;
  /** Full content: the resource itself (full-resource), or only the reference (id-only). */
  resource?: any;
  /** "DELETE" for a delete, else "PUT"/"POST". */
  method?: "POST" | "PUT" | "DELETE";
  additional?: string[];
}
export interface StatusInput {
  base: string; // e.g. https://jirafhir.exe.xyz/fhir
  subscription: string; // id
  topic?: string;
  status: string;
  type: NotificationType;
  eventsSinceStart?: number;
  events?: NotifiedEvent[];
  error?: string[];
}

export function statusParameters(x: StatusInput): any {
  const p: any[] = [
    { name: "subscription", valueReference: { reference: `${x.base}/Subscription/${x.subscription}` } },
    ...(x.topic ? [{ name: "topic", valueCanonical: x.topic }] : []),
    { name: "status", valueCode: x.status },
    { name: "type", valueCode: x.type },
    ...(x.eventsSinceStart != null ? [{ name: "events-since-subscription-start", valueString: String(x.eventsSinceStart) }] : []),
    ...(x.events || []).map((e) => ({
      name: "notification-event",
      part: [
        { name: "event-number", valueString: String(e.n) },
        { name: "timestamp", valueInstant: e.at },
        ...(e.focus ? [{ name: "focus", valueReference: { reference: e.focus.startsWith("http") ? e.focus : `${x.base}/${e.focus}` } }] : []),
        ...(e.additional || []).map((a) => ({ name: "additional-context", valueReference: { reference: a.startsWith("http") ? a : `${x.base}/${a}` } })),
      ],
    })),
    ...(x.error || []).map((text) => ({ name: "error", valueCodeableConcept: { text } })),
  ];
  return { resourceType: "Parameters", id: crypto.randomUUID(), meta: { profile: [BP.statusProfile] }, parameter: p };
}

/** A notification Bundle (type history): the status first, then one entry per event focus. */
export function notificationBundle(x: StatusInput & { content?: "empty" | "id-only" | "full-resource" }): any {
  const status = statusParameters(x);
  const entries: any[] = [];
  if (x.content !== "empty") {
    for (const e of x.events || []) {
      if (!e.focus) continue;
      const plain = e.focus.replace(/\/_history\/.*$/, "");
      entries.push({
        fullUrl: `${x.base}/${plain}`,
        ...(x.content === "full-resource" && e.resource ? { resource: e.resource } : {}),
        request: { method: e.method ?? "PUT", url: plain },
        response: { status: e.method === "DELETE" ? "204" : e.method === "POST" ? "201" : "200" },
      });
    }
  }
  return {
    resourceType: "Bundle", id: crypto.randomUUID(), meta: { profile: [BP.notificationProfile] },
    type: "history", timestamp: new Date().toISOString(),
    entry: [
      { fullUrl: `urn:uuid:${status.id}`, resource: status, request: { method: "GET", url: `${x.base}/Subscription/${x.subscription}/$status` }, response: { status: "200" } },
      ...entries,
    ],
  };
}

/** Read a notification Bundle (browser side): the subscription id, type, events and their foci. */
export function readNotification(b: any): { subscription?: string; topic?: string; type?: string; events: { n: number; focus?: string }[] } {
  const params = b?.entry?.[0]?.resource?.parameter || [];
  const get = (name: string) => params.find((p: any) => p.name === name);
  return {
    subscription: get("subscription")?.valueReference?.reference?.split("/Subscription/")[1],
    topic: get("topic")?.valueCanonical,
    type: get("type")?.valueCode,
    events: params.filter((p: any) => p.name === "notification-event").map((p: any) => ({
      n: Number(p.part?.find((x: any) => x.name === "event-number")?.valueString),
      focus: p.part?.find((x: any) => x.name === "focus")?.valueReference?.reference?.replace(/^.*?\/fhir\//, ""),
    })),
  };
}
