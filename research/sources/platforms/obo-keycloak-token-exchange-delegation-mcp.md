# Keycloak: Configuring and using token exchange (incl. Token Exchange Delegation), Integrating with Model Context Protocol (MCP), and release notes 26.5–26.8

> **Source record**
> - **ID:** S-301
> - **Author / org:** Keycloak project (CNCF; keycloak.org)
> - **Type:** platform/repository (official documentation + release notes + repository metadata)
> - **Date:** docs for release 26.8.2 (default version on keycloak.org on retrieval); release notes 26.5.0–26.8.0
> - **URL:** https://www.keycloak.org/securing-apps/token-exchange (+ https://www.keycloak.org/securing-apps/mcp-authz-server, https://www.keycloak.org/docs/latest/release_notes/index.html, https://github.com/keycloak/keycloak: `LICENSE.txt`, `ADOPTERS.md`, git tags; CNCF status from https://github.com/cncf/landscape `landscape.yml`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the token-exchange guide's standard-exchange, delegation and comparison sections and for the MCP guide's compliance tables and audience-binding setup; release notes read for the 26.5–26.8 agent/MCP items only; the legacy (V1) token-exchange sections were skimmed
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (docs; Keycloak code is Apache-2.0)

## Summary
Keycloak, the most widely used open-source identity provider in the CNCF, now ships the two primitives an agent factory needs for on-behalf-of access: **standard RFC 8693 token exchange** (supported since 26.2, downscoping by audience and scope, DPoP-bound if wanted) and **Token Exchange Delegation** (preview in 26.8), which implements RFC 8693's **`may_act` / `act` claims** with explicit **user consent**, **admin-controlled permission** (which actors may act for which users) and **audit events** — and the docs name "an AI agent" as the target use case. It also documents itself as an **authorization server for MCP**, with experimental support for the newer MCP revisions' resource indicators (RFC 8707) and Client ID Metadata Documents, and partial experimental support for receiving ID-JAG assertions (the MCP enterprise extension, S-299). Several of these pieces are still preview or experimental, which is the main caveat.

## Detailed notes

### Project facts (adoption evidence)
- **License:** Apache-2.0 (`LICENSE.txt`).
- **Foundation:** CNCF **Incubating** (accepted and incubating 2023-04-10, per the CNCF landscape file).
- **Production users:** `ADOPTERS.md` lists public references from the Keycloak community survey, including Accenture, Capgemini, CERN, Hewlett-Packard Enterprise, Hitachi, Okta, UnitedHealthcare, Wayfair, Bundesagentur für Arbeit and Stacklok, among about 55 names.
- **Release cadence (git tags):** 26.8.0 (2026-10-01), 26.8.1 (2026-10-13), 26.8.2 (2026-11-05), with parallel patch lines 26.6.x and 26.4.x (e.g. 26.6.9 and 26.4.18 on 2026-11-04) and nightly builds; Red Hat ships a supported build (`-redhat` tags).

### Standard token exchange (V2, supported)
- Implements RFC 8693 for **internal-internal exchange**: a client exchanges a Keycloak token issued to another client in the same realm for a token issued to itself. Requester must be in the subject token's audience; integrates with client policies.
- `audience` can take several values and narrows the token to only those audiences (downscoping); `scope` requests the requester's optional scopes.
- Allowed output: access token (default), refresh token, ID token. Public clients cannot exchange.
- **Sender-constrained tokens (DPoP, mTLS) supported.**
- **Revocation:** no revocation chain for exchanged *access* tokens (admins must keep them short-lived); revoking the subject token does revoke exchanged *refresh* tokens and their downstream chain.
- **Not yet supported:** the RFC 8693 `resource` parameter; subject impersonation in V2. Legacy V1 (deprecated preview) covers external-token and impersonation cases.

### Token Exchange Delegation (preview in 26.8, disabled by default)
- Enabled with `--features=token-exchange-delegation,parameterized-scopes`.
- The guide contrasts impersonation (the calendar service "cannot tell whether Alice or the app made a booking") with delegation ("the calendar app, acting for Alice"). Handing the user's own token to an agent is impersonation in effect, with **no audience control, no scope restriction, no audit trail and no user consent**.
- Two actor types via parameterized scopes: **admin delegation** `delegation:user:<username>` and **client delegation** `delegation:client:<client_id>` — the latter for "Application, such as an AI agent, acts on behalf of a user".
- Flow for client delegation: the user's login requests `scope=openid delegation:client:actor-app`; Keycloak checks the actor client exists, is confidential, has a service account and token exchange enabled, and that its service account holds the **`delegate` permission for this user in Fine-Grained Admin Permissions V2**; the user sees a **consent screen**; the user's token then carries `may_act` {`sub`, `client_id`} and the actor is added to `aud`. The actor exchanges it and gets a token with `sub` = user and **`act`** = actor, issued in a transient session (**access token only, no refresh token**), with audience and scopes taken from the **actor client's** configuration, not the user's.
- Delegation consent is **never stored permanently**: the user approves on every login session. Delegation scopes always require consent. Without a matching FGAP V2 permission the scope is silently dropped (login still succeeds).
- Permissions can target all users or members of specific groups.
- 26.8 release notes add: client delegation never grants Admin API access ("a leaked delegation token cannot escalate privileges"); **delegation audit events include the client identity**; standard exchange rejects subject tokens carrying delegation claims (no bypass); a **client-policy executor can restrict `may_act`** per client. 26.7 introduced it as experimental.

### Keycloak as MCP authorization server
- MCP guide (26.5+) maps each MCP revision's AS requirements to Keycloak: OAuth 2.1, RFC 8414, RFC 9207, DCR supported; **RFC 8707 resource indicators** and **Client ID Metadata Documents** experimental (`--features=resource-indicators`, `--features=cimd`).
- Conformance: MCP 2025-03-26 supported; 2025-06-18, 2025-11-25 and 2026-07-28 **experimental**.
- Without the resource-indicator feature, audience binding is done with optional client scopes carrying an Audience mapper to the MCP server URL.
- 26.7 notes: integration docs for Claude Code and VS Code as MCP clients (both via CIMD with PKCE); **AuthZEN Evaluation API** as a vendor-neutral PDP (experimental); **ID-JAG** receiving-side only (experimental, full flow not supported).

## Key quotes
1. "Keycloak implements delegation, through the may_act and act claims." (Token exchange → Token exchange delegation)
2. "The delegation consent is never stored permanently, so the user approves the delegation on every login session." (Enabling delegation)
3. "The act claim allows resource servers to identify both who the data belongs to (the subject, via the sub claim) and who is actually making the request (the actor client, via the act claim)." (Client delegation)
4. "Keycloak Token exchange does not yet have support for the resource parameter." (Standard token exchange)
5. "Applications such as AI agents and automation tools need limited, consent-based access to act on behalf of a user without requiring administrator privileges or exposing sensitive credentials." (Release notes 26.8.0)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-004: runs act as the requester via an identity link | Keycloak's delegation gives a standard, auditable form: token `sub` = user, `act` = factory client, after user consent and admin permission | ✅ implementable with OSS today (preview) |
| F-001 principle 7: scoped short-lived credentials | Exchanged tokens are narrowed by audience/scope, can be DPoP-bound; delegated tokens are access-only with no refresh | ✅ supported |
| ADR-0003: remote MCP door with OAuth | Keycloak documents itself as an MCP AS; current MCP revisions are experimental in Keycloak | ⚠️ works, but newest-revision MUSTs (RFC 8707, CIMD) are behind feature flags |

## Relevance to our framework
**Maturity:** RFC 8693 exchange is supported (GA); delegation is preview (since 26.8, Oct 2026); MCP 2026-07-28 conformance, CIMD, RFC 8707 and ID-JAG are experimental. Expect breaking changes in those areas over the next releases.
- **(a) Agent identity and attribution:** register each factory deployment (or each agent class) as a **confidential Keycloak client with a service account**; the delegated token's `act.client_id` is the agent and `sub` the human. Audit events record the client identity. This is the OSS implementation of S-300's delegation model.
- **(b) Short-lived, scoped credentials:** use standard token exchange per downstream target with `audience` downscoping; keep access tokens short because exchanged access tokens are not revoked in a chain; consider DPoP binding for tokens that leave the sandbox broker.
- **(c) OBO and consent:** use `delegation:client:<factory>` at account linking (F-004) so the user explicitly consents and an admin grants `delegate` per group (map our Ship/Build/Propose levels to groups). Caveat for weeks-long runs: consent is per login session and delegated tokens have no refresh token, so the factory needs either a long-lived user session or a re-consent path (e.g. CIBA-style asynchronous approval) — a design gap to resolve.
- **(d) Agent-to-agent trust:** sub-agents should be separate clients that re-exchange the token; standard exchange refuses subject tokens that already carry delegation claims, which prevents chaining around the consent step.
- **(e) Secrets out of model context:** client secrets and tokens stay in the broker (or use signed-JWT client auth); the agent process never sees the user's original token, only the narrowed delegated one.
