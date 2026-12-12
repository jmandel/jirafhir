# Agent pivots: handing site objects to an LLM agent

Status: decided Dec 2026.

## Goal

From any object on the site, one control hands it to an agent: the agent gets a precise prompt, the FHIR URLs, the exact requests and a scoped token. Its writes come back visibly marked as agent-made. A site-wide `/llms.txt` explains everything an agent needs.

## Visual language

- Every object's header row has a labeled **Agent ▾** button with the agent mark (a robot's head), always second to last, before **FHIR ▾** (`src/views/kit/PageHeader.tsx`). No icon-only control. The same mark marks "via agent" on writes, the Agent tokens page and "llms.txt for agents" in the footer. Agent ▾ stays when FHIR details are hidden.
- The menu:
  - **Copy agent onboarding prompt** (first; one click). It mints a token of the narrowest scope for the page (form, issue or space; a wiki, event or track page uses its space), valid 1 year, labeled "Agent (<page title>)", and copies the complete prompt with the token in it. Toast: "Copied onboarding prompt with a token for <scope> (valid 1 year)" with **Agent tokens**. Without an account it copies the prompt without a token and says to choose an account for write access; a page with no scope of its own (search without a space, the FHIR page, How it works) copies it without a token.
  - **Customize…**: the preview (scope, lifetime, label, subscription channel, presence, editable text), then Create token and copy.
  - Copy token only · Copy curl · Open llms.txt.
  - Keyboard: Enter or Space opens it with the first item focused; ↑ ↓ Home End move; Esc closes.
- **Where it appears:**
  - forms (and the fill page), form responses and issues, including decisions and form requests
  - wiki pages, spaces and their boards, backlog, list and reports, and Connectathon events and tracks
  - search results (the compiled FHIR query)
  - the FHIR page (the current request)
  - the How it works page

## Prompt structure (the onboarding prompt; same skeleton everywhere)

1. **About Stoke:** one paragraph on what it is, then `/llms.txt` and the `/llms-full.txt` section for the object.
2. **This page:** what it is, its FHIR URL(s), related resources (e.g. a track's page Composition), and **Current state** (status, version, sign-ups, leads, open issue count…).
3. **Goal**, phrased for the object, e.g. "Fill in the form '…' using the context I give you".
4. **Access:** the token itself, `Authorization: Bearer <token>`, its scope and what that allows, that anything else is refused (403), attribution and expiry. Without a token: read-only, ask for one before writing.
5. **Requests:** method, URL, headers and a body skeleton built from the real resource (e.g. an empty QuestionnaireResponse for this form version with every linkId). No invented example values.
6. **Rules:** the object's rules (PATCH with `test`, If-Match, who may edit, what the server stamps) and two safety rules on every prompt: validate before writing; show the user what will be sent and wait for their OK before submitting, publishing, deleting or changing anything.
7. **Get told about changes:** the Subscription for the object (the one-click prompt uses the SSE channel) and how to read and delete it; objects without a topic link the subscriptions section.
8. **Verify:** re-read, `$validate`, or check the link or issue that should appear.

Per object:
- **Form:** fill from the user's context.
  - The prompt includes the Questionnaire URL and version, plus required items and enableWhen conditions in plain words.
  - The agent must run `$validate`, **show the user the answers and submit only after the user confirms**.
  - It gets the submission URL, and the response is linked to a form request when there is one.
- **Issue:** read the Task, its comments and links. Post progress as a Communication, update status with If-Match, and add links.
- **Space / track:** summarize or triage, using FHIR searches for its issues, forms, decisions and readiness.
- **Search result:** "here is this query as FHIR; for each result do …", with the query and the compiled FHIR URL.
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
  - what Stoke is
  - the FHIR endpoint, and what can be read and written
  - auth (acting-as header; tokens)
  - links to the full guide and the How it works page
- **`/llms-full.txt`:**
  - the architecture
  - mapping tables (from the kind registry)
  - write rules (from the proxy RULES table)
  - the custom SearchParameters
  - conformance resources and the profile
  - query language → FHIR
  - forms: filling, validation, requests, form → issue
  - Connectathon model and workflows
  - curl recipes
  - known HAPI limits (from `docs/fhir-design.md`)

  Generated at request time from code and data where possible, so it can't drift.
- Linked from the site footer, How it works, every copied prompt, and the CapabilityStatement (`implementation.url` / documentation).

## Implementation (where things are)

- `src/agent/AgentMenu.tsx`: `<AgentMenu target={…} />` (the Agent ▾ menu, one-click onboarding, Customize…), `<ViaAgent via={…} />`. It re-exports the target builders. Pages pass a target to the shared header: `<PageHeader title={…} agent={spaceTarget({ group, key, name, kindLabel: "Connectathon track", page, state, forms })} />`.
- `src/agent/targets.ts`: `formTarget`, `responseTarget`, `issueTarget` / `issueTargetFor` (form requests and decisions), `spaceTarget` (spaces, Connectathon events and tracks), `searchTarget`, `consoleTarget`, `aboutTarget`. Each gives the page title (for the token label), the prompt builder, the scopes narrowest first (each with a name for the toast), the curl and the `/llms-full.txt` section.
- `src/agent/prompts.ts`: the prompt builders (pure, unit-tested in `prompts.test.ts`).
- `src/agent/TokensPage.tsx`: `/settings/agent-tokens`. `src/agent/client.ts`: the `/auth/agent-tokens` calls.
- `src/agent/server.ts`, `src/agent/model.ts`, `src/agent/llms.ts`: tokens, scope checks and Provenance on the proxy; the shared vocabulary; `/llms.txt` and `/llms-full.txt`.
