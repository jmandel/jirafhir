// Example sign-ups and results for the SMART Imaging Access track, so the roster, the results
// matrix and the FMM 2 check have something to show before the event. They are authored only by
// the demo accounts (u-joshbot, u-lloydbot, u-you), every system and organization name says
// "Example", and every response answers "Example data" = yes.
//
// What they demonstrate:
//  - 4 systems from 3 organizations; lloydbot's two systems share an organization (and codebase),
//    so they count once: 3 independent systems.
//  - "Patient access" interoperated: the Demo User app passed with joshbot's server and with
//    lloydbot's server, so 3 independent systems passed it.
//  - "Discovery" passed with 2 independent systems only (lloydbot's server failed).
//  - "Backend Services retrieval" passed twice, but both passes involve lloydbot's affiliated pair,
//    so only 2 independent systems: not yet interoperated.
//  - "Study-level access restriction" is partial; the remaining scenarios are not tested.

import type { PrefillValues } from "../forms/model";
import { PP, RP } from "./questionnaires";

export interface ExampleResponse { id: string; author: "u-joshbot" | "u-lloydbot" | "u-you"; authored: string; values: PrefillValues }

/** Role and scenario labels as drafted from smart-imaging.json (systemRoles[].role, candidateScenarios.items[].name). */
const ROLE = {
  auth: "Authorization Server", clinical: "Clinical FHIR Server", imaging: "Imaging FHIR Server", wado: "DICOMweb (WADO-RS) Server",
  patientApp: "Client app — patient-facing", viewer: "Client app — clinician viewer", backend: "Backend service (pre-authorized)",
};
export const EXAMPLE_SCENARIO = {
  discovery: "Discovery",
  patient: "Patient access (App Launch) — search ImagingStudy by patient, resolve Endpoint, WADO-RS retrieve with the same token",
  backend: "Backend Services retrieval for a referral",
  restriction: "Study-level access restriction enforced on both search and retrieval (released subsets)",
};
export const EXAMPLE_SYSTEM = {
  joshbotServer: "joshbot Example Imaging Server",
  lloydbotServer: "lloydbot Example Imaging Server",
  lloydbotBackend: "lloydbot Example Backend Client",
  youApp: "Demo User Example Patient App",
};

const note = "Example data from a demo account, not a real sign-up.";
export function exampleParticipation(): ExampleResponse[] {
  return [
    {
      id: "sia-example-part-joshbot-server", author: "u-joshbot", authored: "2026-12-11T15:00:00Z", values: {
        [PP.org]: "joshbot Example Org", [PP.system]: EXAMPLE_SYSTEM.joshbotServer, [PP.version]: "0.1-example", [PP.independent]: true,
        [PP.roles]: [ROLE.auth, ROLE.clinical, ROLE.imaging, ROLE.wado],
        [PP.scenarios]: [EXAMPLE_SCENARIO.discovery, EXAMPLE_SCENARIO.patient, EXAMPLE_SCENARIO.backend, EXAMPLE_SCENARIO.restriction],
        [PP.endpoints]: [{ [PP.endpointUrl]: "https://example.org/joshbot/fhir", [PP.endpointKind]: "Clinical + Imaging FHIR base (example)" }, { [PP.endpointUrl]: "https://example.org/joshbot/dicomweb", [PP.endpointKind]: "WADO-RS base (example)" }],
        [PP.contact]: { [PP.contactName]: "joshbot" }, [PP.example]: true, [PP.notes]: note,
      },
    },
    {
      id: "sia-example-part-lloydbot-server", author: "u-lloydbot", authored: "2026-12-11T15:10:00Z", values: {
        [PP.org]: "lloydbot Example Org", [PP.system]: EXAMPLE_SYSTEM.lloydbotServer, [PP.version]: "0.2-example", [PP.independent]: true,
        [PP.roles]: [ROLE.imaging, ROLE.wado], [PP.scenarios]: [EXAMPLE_SCENARIO.discovery, EXAMPLE_SCENARIO.patient, EXAMPLE_SCENARIO.backend],
        [PP.endpoints]: [{ [PP.endpointUrl]: "https://example.org/lloydbot/fhir", [PP.endpointKind]: "Imaging FHIR base (example)" }],
        [PP.contact]: { [PP.contactName]: "lloydbot" }, [PP.example]: true, [PP.notes]: note,
      },
    },
    {
      id: "sia-example-part-lloydbot-backend", author: "u-lloydbot", authored: "2026-12-11T15:12:00Z", values: {
        [PP.org]: "lloydbot Example Org", [PP.system]: EXAMPLE_SYSTEM.lloydbotBackend, [PP.version]: "0.2-example", [PP.independent]: false,
        [PP.affiliation]: [EXAMPLE_SYSTEM.lloydbotServer],
        [PP.roles]: [ROLE.backend], [PP.scenarios]: [EXAMPLE_SCENARIO.backend],
        [PP.contact]: { [PP.contactName]: "lloydbot" }, [PP.example]: true, [PP.notes]: `${note} Shares its codebase with ${EXAMPLE_SYSTEM.lloydbotServer}.`,
      },
    },
    {
      id: "sia-example-part-you-app", author: "u-you", authored: "2026-12-11T15:20:00Z", values: {
        [PP.org]: "Demo User Example Org", [PP.system]: EXAMPLE_SYSTEM.youApp, [PP.version]: "1.0-example", [PP.independent]: true,
        [PP.roles]: [ROLE.patientApp], [PP.scenarios]: [EXAMPLE_SCENARIO.discovery, EXAMPLE_SCENARIO.patient, EXAMPLE_SCENARIO.restriction],
        [PP.contact]: { [PP.contactName]: "Demo User" }, [PP.example]: true, [PP.notes]: note,
      },
    },
  ];
}

const R = (id: string, author: ExampleResponse["author"], authored: string, scenario: string, systems: string[], result: string, notes: string, by: string): ExampleResponse => ({
  id, author, authored, values: { [RP.scenario]: scenario, [RP.systems]: systems, [RP.result]: result, [RP.notes]: `${notes} (Example result.)`, [RP.recordedBy]: by, [RP.testedOn]: authored.slice(0, 10), [RP.example]: true },
});
export function exampleResults(): ExampleResponse[] {
  const S = EXAMPLE_SYSTEM, C = EXAMPLE_SCENARIO;
  return [
    R("sia-example-result-1", "u-you", "2026-12-11T16:00:00Z", C.discovery, [S.youApp, S.joshbotServer], "pass", "App found the imaging endpoints from .well-known/smart-configuration.", "Demo User"),
    R("sia-example-result-2", "u-you", "2026-12-11T16:10:00Z", C.discovery, [S.youApp, S.lloydbotServer], "fail", "smart-configuration has no associated_endpoints and no imaging endpoint was configured.", "Demo User"),
    R("sia-example-result-3", "u-you", "2026-12-11T16:20:00Z", C.patient, [S.youApp, S.joshbotServer], "pass", "ImagingStudy search by patient, Endpoint resolved, WADO-RS retrieve with the same token.", "Demo User"),
    R("sia-example-result-4", "u-lloydbot", "2026-12-11T16:30:00Z", C.patient, [S.youApp, S.lloydbotServer], "pass", "Same flow against lloydbot's server.", "lloydbot"),
    R("sia-example-result-5", "u-joshbot", "2026-12-11T16:40:00Z", C.backend, [S.lloydbotBackend, S.joshbotServer], "pass", "client_credentials token accepted by both the FHIR and WADO-RS endpoints.", "joshbot"),
    R("sia-example-result-6", "u-lloydbot", "2026-12-11T16:50:00Z", C.backend, [S.lloydbotBackend, S.lloydbotServer], "pass", "Same flow between lloydbot's own client and server (affiliated: counts once).", "lloydbot"),
    R("sia-example-result-7", "u-joshbot", "2026-12-11T17:00:00Z", C.restriction, [S.youApp, S.joshbotServer], "partial", "Search hid the withheld study, but a direct WADO-RS retrieve of it succeeded.", "joshbot"),
  ];
}
