# Agent2Agent (A2A) Protocol Specification v1.0.x: §7 Authentication and Authorization (incl. In-Task Authorization), §8.4 Agent Card Signing, §13 Security Considerations + "Enterprise Implementation of A2A" topic page

> **Source record**
> - **ID:** S-306
> - **Author / org:** A2A Project (Linux Foundation; contributed by Google), Technical Steering Committee
> - **Type:** platform/repository (open protocol specification)
> - **Date:** v1.0.0 released 2026-03-12; v1.0.1 2026-05-26 (CHANGELOG); roadmap page "last updated Sep 15, 2026"
> - **URL:** https://a2a-protocol.org/latest/specification/ (source: https://github.com/a2aproject/A2A, files `docs/specification.md`, `docs/topics/enterprise-ready.md`, `docs/topics/agent-discovery.md`, `docs/roadmap.md`, `CHANGELOG.md`; shallow clone of `main`, last commit 2026-11-29)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for spec §7, §8 (8.1–8.4), §13 and the enterprise-ready page; the agent-discovery page and roadmap read in part; the rest of the 3,600-line spec (data model, bindings) skimmed only
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (the repository is Apache-2.0, so quoting more would be allowed; we keep notes plus short quotes)

## Summary
A2A is the open protocol for one agent (client) to call another agent (server) over HTTP/JSON-RPC, gRPC or REST. Its security stance is deliberately conventional: agents are treated as ordinary enterprise web applications, identity is carried at the transport layer (TLS + HTTP auth headers), never inside A2A payloads, and the server declares its accepted schemes (API key, HTTP auth, OAuth 2.0, OpenID Connect, mutual TLS) in its **Agent Card**. v1.0 adds two things relevant to agent-to-agent trust: **Agent Cards may be signed** with JWS over an RFC 8785 canonical form, and a task can pause in **`TASK_STATE_AUTH_REQUIRED`** so the callee can ask its caller (and, by chaining, the caller's caller) to obtain an extra credential or a human approval. The spec is explicit that authorization semantics, scope and revocation of such in-task credentials are **not** defined by the protocol.

## Detailed notes

### §7 Authentication and Authorization
- **Principle:** "Identity information is handled at the protocol layer, not within A2A semantics." The enterprise page says payloads "don't carry user or client identity information directly".
- **7.1/7.2 Transport:** production MUST use HTTPS/TLS (TLS 1.3+ recommended in the spec; the enterprise page says 1.2 or higher). Clients SHOULD verify the server's TLS certificate against trusted CAs.
- **7.3 Client authentication:** (1) discover required schemes in the Agent Card's `securitySchemes`; (2) obtain credentials **out of band** (OAuth flow, key distribution); (3) send them in headers/metadata on every request.
- **7.4 Server:** MUST authenticate every request; on failure 401 with `WWW-Authenticate`, 403 when authenticated but not permitted (enterprise page).
- **7.5 Authorization** is implementation-specific and MAY consider the requested skill, actions within tasks, data-access policy, OAuth scopes. The enterprise page adds **skill-based authorization** (OAuth scopes granting some skills but not others), action-level checks before touching backends ("the agent acts as a gatekeeper"), and least privilege.
- **Security schemes in v1.0:** API key, HTTP auth, OAuth2, OpenID Connect, mutual TLS. v1.0 removed the OAuth implicit and password flows and added device code and PKCE (CHANGELOG #1303).

### §7.6 In-Task Authorization (secondary credentials, human approval)
- Use cases named: the agent needs an OAuth token to call an API or another agent; the agent needs **human approval before a destructive action**.
- Agent MUST track the work as a Task, move it to `TASK_STATE_AUTH_REQUIRED`, and explain what is needed in the status message. Credentials are received **out of band** by default; the agent may resume as soon as it has them.
- The client may answer (negotiate/correct/reject), ask another human, agent or service, or fulfil it directly. If the client is itself an A2A agent it may set its own task to `AUTH_REQUIRED`, forming a **chain of tasks** back to a human.
- 7.6.3: in-band credential passing (via extension) would expose credentials to every agent in the chain; if used, credentials SHOULD be **bound to the originating agent** and SHOULD be encrypted so only it can read them.
- 7.6.4: the state transition is **not itself an authorization**; scope, representation, validity and revocation are left to the implementation, issuer or an extension; an approval MUST NOT be assumed to cover later messages on the task.

### §8 Agent Card and §8.4 Agent Card Signing
- Every A2A server MUST publish an Agent Card (identity, capabilities, skills, auth requirements), discoverable at `/.well-known/agent-card.json`, via registries/catalogs, or by direct configuration. An **extended Agent Card** (more skills, org-specific config) is served only to authenticated clients (§13.3) and SHOULD NOT contain internal URLs or credentials.
- Signing is **optional** ("MAY"): JWS (RFC 7515) over the card canonicalized with JCS (RFC 8785), excluding the `signatures` field and default-valued fields. Protected header MUST include `alg`, `typ` (SHOULD be "JOSE") and `kid`; MAY include `jku` (JWKS URL).
- Verification: get the key by `kid`/`jku` or from a **trusted key store**, re-canonicalize, verify. Clients SHOULD verify at least one signature before trusting a card; MUST NOT use expired/revoked keys; multiple signatures allow key rotation.
- The spec does not define who vouches for the signing key (no PKI, registry trust framework or attestation format); the discovery page lists "access controls and trust frameworks" only as registry considerations.

### §13 Security considerations (selected)
- Every operation MUST be authorization-scoped to the caller (List/Get Task must not leak other callers' tasks; checks before any DB query).
- Push notifications: webhook calls carry credentials; agents SHOULD reject private IP ranges/localhost to prevent SSRF; receivers MUST validate authenticity; use unique single-purpose tokens per webhook config.
- Credentials MUST be treated as secrets, rotated, revocable; log auth failures; propagate W3C trace context and audit task creation, state changes and agent actions (enterprise page).

### Maturity
- v1.0.0 (March 2026) was a large breaking release; v1.0.1 bug fixes (May 2026). Six SDKs (Python, Go, JS, Java, .NET, Rust), an Inspector and a TCK. Near-term roadmap (Sep 2026) is v1.1, bidirectional streaming, an A2A CLI for coding harnesses, and elicitation/human-in-the-loop; no roadmap item on delegation or agent identity was found in the roadmap page.

## Key quotes
1. "Identity information is handled at the protocol layer, not within A2A semantics." (§7)
2. "Agent Cards **MAY** be digitally signed using JSON Web Signature (JWS) as defined in RFC 7515 to ensure authenticity and integrity." (§8.4)
3. "Agents MUST NOT treat the `TASK_STATE_AUTH_REQUIRED` state transition, by itself, as authorization for any particular operation." (§7.6.4)
4. "Credentials SHOULD be bound to the agent which originated the request, such that only this agent is able to use the credentials." (§7.6.3)
5. "This enables forming a chain of Tasks in `TASK_STATE_AUTH_REQUIRED`." (§7.6.2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Agent-to-agent trust needs a standard identity for agents (Q26 brief, sub-problem 3) | A2A gives a signed, discoverable *description* of an agent and reuses OAuth/OIDC/mTLS for authentication; it does not define agent identity, delegation chains or who vouches for card keys | ⚠️ partially covered: identity is delegated to existing web standards |

## Relevance to our framework
Informs Governance & security, the MCP/CLI/chat doors (ADR-0003) and any future "factory as an A2A agent" door.
- **(a) Identity and attribution:** follow A2A's split: identity at the transport (mTLS or OAuth/OIDC bearer), never in the message body. Propagate W3C trace context so a chain of agent calls can be attributed end to end in our run log.
- **(b) Short-lived credentials:** nothing new here; A2A defers to OAuth 2.0 (client credentials, device code, PKCE). Use client-credentials tokens per calling agent with skill-scoped OAuth scopes ("skill-based authorization").
- **(c) On-behalf-of and consent:** `TASK_STATE_AUTH_REQUIRED` maps directly onto our "Needs you" digest (F-003): an agent that hits a missing credential or a destructive step parks the task and the request bubbles up the chain to the accountable human. Adopt the spec's rule that an approval is scoped to the specific operation and never implies approval of later steps.
- **(d) Agent-to-agent trust:** if the factory publishes or consumes A2A agents, sign Agent Cards (JWS/JCS) and verify against a **pinned trusted key store** per client, not just `jku` fetched from the same host. Treat unsigned cards and remote agent output as untrusted data.
- **(e) Secrets out of context:** never pass credentials in-band through an agent chain; if unavoidable, bind and encrypt them to the originating agent as §7.6.3 recommends.
- **Standards status:** v1.0 under Linux Foundation governance; card signing and in-task auth are new and optional, so expect thin implementation support; delegation (OBO) semantics are explicitly out of scope and must come from OAuth token exchange or our own policy.
