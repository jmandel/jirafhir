// The Connectathon sign-up form, generated as a plain R4 Questionnaire (docs/connectathon-design.md):
// one Participation form per track, with that track's roles and scenarios (the ### entries under
// Roles and Scenarios on its page, src/connectathon/pages.ts) as choices. The import writes it, and
// the proxy rewrites it when the track page is published with other roles or scenarios.
//
// Pure. Canonical URLs are stable (no random ids), so the import can PUT them again and responses keep
// resolving. Answer option codes are stable slugs, so $validate can check answers across versions.

import { NS } from "../model";
import { computerName, slug, withHelp, USAGE_CONTEXT_TYPE, SPACE_CONTEXT_CODE, type AnswerOption, type QItem, type Questionnaire } from "../forms/model";

export const CAT_EXT = {
  /** On a Questionnaire: what it is in the connectathon model (valueCode: participation). */
  formRole: `${NS}/StructureDefinition/connectathon-form`,
};
export type FormRole = "participation";
/** Per-track forms: ids are the track Group id plus a suffix (e.g. cat44-pct-participation). */
export const participationId = (trackGroupId: string) => `${trackGroupId}-participation`.slice(0, 64);
export const participationUrl = (trackGroupId: string) => `${NS}/Questionnaire/${participationId(trackGroupId)}`;

export const FORM_DATE = "2026-12-11T00:00:00Z";

// ---------- small builders ----------
type Opts = Partial<QItem> & { help?: string | null };
function item(linkId: string, text: string, type: QItem["type"], o: Opts = {}): QItem {
  const { help, ...rest } = o;
  const i: QItem = { linkId, text, type, ...rest };
  return help ? withHelp(i, help) : i;
}
const group = (linkId: string, text: string, items: QItem[], o: Opts = {}) => item(linkId, text, "group", { ...o, item: [...(o.item || []), ...items] });

/** A stable option code for a free-text label (role or scenario name), unique within `taken`. */
export function optionCode(label: string, taken: Set<string>): string {
  const base = slug(label, 40) || "option";
  let code = base, n = 2;
  while (taken.has(code)) code = `${base}-${n++}`;
  taken.add(code);
  return code;
}

function form(id: string, title: string, role: FormRole, description: string, item: QItem[], spaces: string[]): Questionnaire {
  return {
    resourceType: "Questionnaire", id, url: `${NS}/Questionnaire/${id}`, version: "1", name: computerName(title), title,
    status: "active", date: FORM_DATE, publisher: "JiraFHIR Connectathon import", description,
    extension: [{ url: CAT_EXT.formRole, valueCode: role }],
    useContext: spaces.map((g) => ({ code: { system: USAGE_CONTEXT_TYPE, code: SPACE_CONTEXT_CODE }, valueReference: { reference: `Group/${g}` } })),
    item,
  };
}
export const formRoleOf = (q: Questionnaire) => q.extension?.find((e: any) => e.url === CAT_EXT.formRole)?.valueCode as FormRole | undefined;

// ---------- participation (per track) ----------
export const PP = {
  org: "org", system: "system", version: "version",
  roles: "roles", scenarios: "scenarios",
  endpoints: "endpoints", endpointUrl: "endpoints.url", endpointKind: "endpoints.kind", endpointNotes: "endpoints.notes",
  contact: "contact", contactName: "contact.name", contactEmail: "contact.email",
  example: "example", notes: "notes",
} as const;

/** Answer options for a track's roles and scenarios; codes are stable slugs of the names. */
export function trackOptions(roles: string[], scenarios: string[], system: string) {
  const options = (names: string[]) => {
    const taken = new Set<string>();
    return names.map((n) => n.trim()).filter(Boolean).map((n) => ({ valueCoding: { system, code: optionCode(n, taken), display: n } }));
  };
  return { roles: options(roles), scenarios: options(scenarios) };
}

/** The sign-up form for one track: choices are that track's roles and scenarios (free text if it has none yet). */
export function participationQuestionnaire(trackGroupId: string, title: string, roles: string[], scenarios: string[]): Questionnaire {
  const url = participationUrl(trackGroupId);
  const o = trackOptions(roles, scenarios, `${url}/answers`);
  const choice = (linkId: string, text: string, options: AnswerOption[], help: string) =>
    options.length ? item(linkId, text, "choice", { repeats: true, answerOption: options, help }) : item(linkId, text, "string", { repeats: true, help: `${help} (The track has not listed any yet.)` });
  return form(participationId(trackGroupId), `${title}: participation`, "participation",
    `Sign up a system for the ${title} track. One response per system; the track's participants list is made from these.`,
    [
      item(PP.org, "Organization", "string", { required: true, help: "The company or group that develops the system." }),
      item(PP.system, "System / product name", "string", { required: true }),
      item(PP.version, "Version", "string"),
      choice(PP.roles, "Roles this system plays", o.roles, "Pick every system role you will test."),
      choice(PP.scenarios, "Scenarios you plan to test", o.scenarios, "Pick the scenarios you will try."),
      group(PP.endpoints, "Endpoints", [
        item(PP.endpointUrl, "URL", "url"), item(PP.endpointKind, "What it is", "string", { help: "e.g. FHIR base, authorization server, WADO-RS base" }), item(PP.endpointNotes, "Notes", "string"),
      ], { repeats: true, help: "Do not put credentials here: this form is visible to everyone in the space." }),
      group(PP.contact, "Contact", [item(PP.contactName, "Name", "string"), item(PP.contactEmail, "Email", "string")]),
      item(PP.example, "Example data (not a real sign-up)", "boolean"),
      item(PP.notes, "Notes", "text"),
    ], [trackGroupId]);
}
