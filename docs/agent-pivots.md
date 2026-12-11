# Agent pivots: handing site objects to an LLM agent

Status: decided Dec 2026.

## Goal

From any object on the site, one control hands it to an agent: the agent gets a precise prompt, the FHIR URLs, the exact requests and a scoped token. Its writes come back visibly marked as agent-made. A site-wide `/llms.txt` explains everything an agent needs.

## Visual language

- One **agent icon** (a distinct glyph used only for this), always top right of an object's header, next to the existing Issue | FHIR toggle and in the same orange FHIR accent. The FHIR view and the agent menu read as one family: ways to step outside the UI.
- The icon opens a **menu**:
  - **Copy prompt** (first)
  - Copy token
  - Copy curl
  - Open the relevant `/llms.txt` section
- On desktop, **Copy prompt** first shows an **editable preview**. It shows the prompt text, the token's scope and lifetime, and Copy. On phones, it copies directly and toasts what it contains.
- **Where it appears:**
  - forms, form responses and issues, including decisions and form requests
  - spaces, and Connectathon events and tracks
  - search results (the compiled FHIR query)
  - the FHIR console (the current request)
  - the How it works page

## Prompt structure (same skeleton everywhere)

1. **Goal**, phrased for the object, e.g. "Fill in the form '…' using the context I give you".
2. **Pointers:** the object's FHIR URL, `/llms.txt` and the relevant section.
3. **Exact requests:** method, URL, headers and a body skeleton built from the real resource (e.g. an empty QuestionnaireResponse for this form version with every linkId). No invented example values.
4. **Rules that apply:** If-Match for updates, who may edit, what the server stamps, and limits (e.g. anonymous only on public forms).
5. **Auth:** `Authorization: Bearer <token>` with its scope.
6. **How to verify:** re-read, `$validate`, or check the link or issue that should appear.

Per object:
- **Form:** fill from the user's context.
  - The prompt includes the Questionnaire URL and version, plus required items and enableWhen conditions in plain words.
  - The agent must run `$validate`, **show the user the answers and submit only after the user confirms**.
  - It gets the submission URL, and the response is linked to a form request when there is one.
- **Issue:** read the Task, its comments and links. Post progress as a Communication, update status with If-Match, and add links.
- **Space / track:** summarize or triage, using FHIR searches for its issues, forms, decisions and readiness.
- **Search result:** "here is this query as FHIR; for each result do …", with the JQL and the compiled FHIR URL.
- **Connectathon track:** sign up, record results, draft the report-out (FMM 2 fields), using the track's forms.

## Tokens

- **What they are:** stored records, not just signatures, so they can be listed and revoked.
  - Each is a `Basic` resource with code `agent-token`. It holds the owner (Practitioner), a label, the scope, created, expires, last used and revoked.
  - The secret is never stored; only a hash.
  - The bearer string is `jft_<id>.<secret>`.
- **Default lifetime: 1 year.** The user can pick a shorter one.
- **Scopes,** enforced by the proxy on every request that uses the token:
  - `form:<Questionnaire url>`: create and amend your own responses to that form, plus `$validate`.
  - `issue:<Task id>`: update that Task (If-Match), create and update your own Communications on it, add links from it.
  - `space:<Group id>`: the writes an account could make, limited to resources in that space.
  - `account`: everything the account could do (explicit opt-in in the preview).
- Reads stay open, as they are without a token.
- A token's actor is its owner. Tokens can't create more tokens or change Basic `agent-token` records.
- **Token manager** (`/settings/agent-tokens`):
  - lists your tokens: label, scope, created, expires, last used, writes made
  - revoke a token
  - "Revoke all"

## Attribution: "via agent"

- A write made with a token gets a Provenance whose agents are:
  - the user as `author`
  - a `Device` representing the token (the label, e.g. "Claude in VS Code") as `performer`, with `onBehalfOf` the user
- History, comments, the activity feed and live-update toasts show "Demo User via agent (Claude in VS Code)".

## /llms.txt

- **`/llms.txt` (short):**
  - what JiraFHIR is
  - the FHIR endpoint, and what can be read and written
  - auth (acting-as header; tokens)
  - links to the full guide and the How it works page
- **`/llms-full.txt`:**
  - the architecture
  - mapping tables (from the kind registry)
  - write rules (from the proxy RULES table)
  - the custom SearchParameters
  - conformance resources and the profile
  - JQL → FHIR
  - forms: filling, validation, requests, form → issue
  - Connectathon model and workflows
  - curl recipes
  - known HAPI limits (from `docs/fhir-design.md`)

  Generated at request time from code and data where possible, so it can't drift.
- Linked from the site footer, How it works, every copied prompt, and the CapabilityStatement (`implementation.url` / documentation).

## Implementation (where things are)

- `src/agent/AgentMenu.tsx`: `<AgentMenu target={…} />` (icon, menu, desktop preview), `<ViaAgent via={…} />`, `AgentIcon`. It re-exports the target builders, so a page needs one import and one line, e.g. `<AgentMenu target={spaceTarget({ group, key, name, kindLabel: "Connectathon track", forms })} />`.
- `src/agent/targets.ts`: `formTarget`, `responseTarget`, `issueTarget` / `issueTargetFor` (form requests and decisions), `spaceTarget` (spaces, Connectathon events and tracks), `searchTarget`, `consoleTarget`, `aboutTarget`. Each gives the prompt builder, the scopes narrowest first, the curl and the `/llms-full.txt` section.
- `src/agent/prompts.ts`: the prompt builders (pure, unit-tested in `prompts.test.ts`).
- `src/agent/TokensPage.tsx`: `/settings/agent-tokens`. `src/agent/client.ts`: the `/auth/agent-tokens` calls.
- `src/agent/server.ts`, `src/agent/model.ts`, `src/agent/llms.ts`: tokens, scope checks and Provenance on the proxy; the shared vocabulary; `/llms.txt` and `/llms-full.txt`.
