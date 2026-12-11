// Example sign-ups for the SMART Imaging Access track, so the participants list has something to
// show before the event. They are authored only by the demo accounts (u-joshbot, u-lloydbot, u-you),
// every system and organization name says "Example", and every response answers "Example data" = yes.

import type { PrefillValues } from "../forms/model";
import { PP } from "./questionnaires";

export interface ExampleResponse { id: string; author: "u-joshbot" | "u-lloydbot" | "u-you"; authored: string; values: PrefillValues }

/** Role and scenario labels as drafted from smart-imaging.json (systemRoles[].role, candidateScenarios.items[].name). */
const ROLE = {
  auth: "Authorization Server", clinical: "Clinical FHIR Server", imaging: "Imaging FHIR Server", wado: "DICOMweb (WADO-RS) Server",
  patientApp: "Client app — patient-facing", viewer: "Client app — clinician viewer", backend: "Backend service (pre-authorized)",
};
const EXAMPLE_SCENARIO = {
  discovery: "Discovery",
  patient: "Patient access (App Launch) — search ImagingStudy by patient, resolve Endpoint, WADO-RS retrieve with the same token",
  backend: "Backend Services retrieval for a referral",
  restriction: "Study-level access restriction enforced on both search and retrieval (released subsets)",
};
const EXAMPLE_SYSTEM = {
  joshbotServer: "jmandel-bot Example Imaging Server",
  lloydbotServer: "lloydbot Example Imaging Server",
  lloydbotBackend: "lloydbot Example Backend Client",
  youApp: "Demo User Example Patient App",
};

const note = "Example data from a demo account, not a real sign-up.";
export function exampleParticipation(): ExampleResponse[] {
  return [
    {
      id: "sia-example-part-joshbot-server", author: "u-joshbot", authored: "2026-12-11T15:00:00Z", values: {
        [PP.org]: "jmandel-bot Example Org", [PP.system]: EXAMPLE_SYSTEM.joshbotServer, [PP.version]: "0.1-example",
        [PP.roles]: [ROLE.auth, ROLE.clinical, ROLE.imaging, ROLE.wado],
        [PP.scenarios]: [EXAMPLE_SCENARIO.discovery, EXAMPLE_SCENARIO.patient, EXAMPLE_SCENARIO.backend, EXAMPLE_SCENARIO.restriction],
        [PP.endpoints]: [{ [PP.endpointUrl]: "https://example.org/jmandel-bot/fhir", [PP.endpointKind]: "Clinical + Imaging FHIR base (example)" }, { [PP.endpointUrl]: "https://example.org/jmandel-bot/dicomweb", [PP.endpointKind]: "WADO-RS base (example)" }],
        [PP.contact]: { [PP.contactName]: "jmandel-bot" }, [PP.example]: true, [PP.notes]: note,
      },
    },
    {
      id: "sia-example-part-lloydbot-server", author: "u-lloydbot", authored: "2026-12-11T15:10:00Z", values: {
        [PP.org]: "lloydbot Example Org", [PP.system]: EXAMPLE_SYSTEM.lloydbotServer, [PP.version]: "0.2-example",
        [PP.roles]: [ROLE.imaging, ROLE.wado], [PP.scenarios]: [EXAMPLE_SCENARIO.discovery, EXAMPLE_SCENARIO.patient, EXAMPLE_SCENARIO.backend],
        [PP.endpoints]: [{ [PP.endpointUrl]: "https://example.org/lloydbot/fhir", [PP.endpointKind]: "Imaging FHIR base (example)" }],
        [PP.contact]: { [PP.contactName]: "lloydbot" }, [PP.example]: true, [PP.notes]: note,
      },
    },
    {
      id: "sia-example-part-lloydbot-backend", author: "u-lloydbot", authored: "2026-12-11T15:12:00Z", values: {
        [PP.org]: "lloydbot Example Org", [PP.system]: EXAMPLE_SYSTEM.lloydbotBackend, [PP.version]: "0.2-example",
        [PP.roles]: [ROLE.backend], [PP.scenarios]: [EXAMPLE_SCENARIO.backend],
        [PP.contact]: { [PP.contactName]: "lloydbot" }, [PP.example]: true, [PP.notes]: `${note} Shares its codebase with ${EXAMPLE_SYSTEM.lloydbotServer}.`,
      },
    },
    {
      id: "sia-example-part-you-app", author: "u-you", authored: "2026-12-11T15:20:00Z", values: {
        [PP.org]: "Demo User Example Org", [PP.system]: EXAMPLE_SYSTEM.youApp, [PP.version]: "1.0-example",
        [PP.roles]: [ROLE.patientApp], [PP.scenarios]: [EXAMPLE_SCENARIO.discovery, EXAMPLE_SCENARIO.patient, EXAMPLE_SCENARIO.restriction],
        [PP.contact]: { [PP.contactName]: "Demo User" }, [PP.example]: true, [PP.notes]: note,
      },
    },
  ];
}
