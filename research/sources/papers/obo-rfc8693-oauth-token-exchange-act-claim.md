# OAuth 2.0 Token Exchange (RFC 8693)

> **Source record**
> - **ID:** S-300
> - **Author / org:** M. Jones, A. Nadalin (Microsoft), B. Campbell (Ping Identity, ed.), J. Bradley (Yubico), C. Mortimore (Visa); IETF OAuth Working Group
> - **Type:** paper (IETF RFC, Standards Track)
> - **Date:** January 2020
> - **URL:** https://www.rfc-editor.org/rfc/rfc8693 (read as https://www.rfc-editor.org/rfc/rfc8693.txt)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for §1–2, §4 (claims), §5–6 (security, privacy); IANA and reference sections skimmed
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (IETF Trust; code components would be BSD, none copied)

## Summary
RFC 8693 turns an OAuth authorization server into a **Security Token Service**: a client presents a `subject_token` (whom the request is for) and optionally an `actor_token` (who is acting) and gets back a new token, typically narrower in audience and scope, for a downstream service. It defines the two semantics that matter for agents: **impersonation** (the actor becomes indistinguishable from the subject) and **delegation** (the actor keeps its own identity and acts *for* the subject). Delegation is expressed with the JWT **`act` (actor) claim**, which can nest to record a delegation chain, and the **`may_act`** claim, which states in advance who is allowed to act for a subject. It is the standard building block that the MCP enterprise extension (S-299), workload-identity systems and the agent drafts (S-301) build on.

## Detailed notes

### §1 Introduction
- STS pattern ported from WS-Trust to plain HTTP + JSON. An OAuth **resource server can itself act as the client** of a token exchange, trading the token it received for one suitable for a backend call, "more narrowly scoped for the downstream service".
- Deliberately thin: the token formats, trust model and whether tokens are signed, encrypted or proof-of-possession are left to profiles and deployment policy.

### §1.1 Delegation vs impersonation
- Use case: service A calls backend C on behalf of user B.
- **Impersonation:** A receives a credential that still identifies B; to any recipient, A *is* B within the granted rights. Can be limited in scope, time or to one use.
- **Delegation:** A keeps its own identity; it is explicit that A acts representing B ("In a sense, A is an agent for B").
- A **composite token** carries both the subject and the actor. In the request, `subject_token` = the party on whose behalf; `actor_token` = the party receiving delegated rights. Whether a composite token is issued is up to AS policy.

### §2 Request and response
- Grant type `urn:ietf:params:oauth:grant-type:token-exchange` at the token endpoint.
- Parameters: `resource` (absolute URI of the target), `audience` (logical name of the target), `scope`, `requested_token_type`, `subject_token` + type (required), `actor_token` + type (optional).
- Requested rights are the **Cartesian product** of all scopes at all targets, so clients should keep requests narrow; ASes can refuse with `invalid_target`.
- **Client authentication matters:** without it, a stolen token can be laundered through the STS into other tokens by anyone holding it; with it, the STS can check which entities may impersonate or receive delegations.
- The exchange is a one-time event: output tokens are not tightly linked to input tokens, and revocation propagation is implementation-specific, not part of the protocol.

### §4 JWT claims
- **`act` (actor):** a JSON object identifying the current actor (e.g. `sub`, possibly with `iss`). Non-identity claims (`exp`, `aud`) inside `act` are meaningless.
- **Nested `act`:** the outermost is the current actor; nested ones are prior actors (least recent deepest), forming a history trail. Example: user `sub`, current actor service16, prior actor service77.
- **Access control rule:** consumers MUST consider only top-level claims and the *current* actor; prior actors are informational only.
- **`scope`** and **`client_id`** claims are also defined for JWTs.
- **`may_act`:** a claim in (for example) the subject token naming who is authorized to become the actor; the AS uses it to decide whether a delegation or impersonation request is allowed.

### §5–6 Security and privacy
- Delegation and impersonation both open abuse potential; mitigate with the `scope` claim and short token lifetimes.
- Tokens must travel over TLS; encrypt to the recipient if the client must not see the content; minimise data, possibly using pseudonymous subjects.

## Key quotes
1. "When principal A impersonates principal B, A is given all the rights that B has within some defined rights context and is indistinguishable from B in that context." (§1.1)
2. "In a sense, A is an agent for B." (§1.1, on delegation)
3. "Prior actors identified by any nested \"act\" claims are informational only and are not to be considered in access control decisions." (§4.1)
4. "Note that omitting client authentication allows for a compromised token to be leveraged via an STS into other tokens by anyone possessing the compromised token." (§2.1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-004: runs "act as the person who asked"; Codex runs tasks as the requester (S-121) | RFC 8693 distinguishes *impersonation* (agent indistinguishable from the user) from *delegation* (agent keeps its own identity, recorded in `act`). "Acting as" the requester is impersonation unless the actor is recorded | ⚠️ our wording implies impersonation; delegation is the safer reading |
| F-001 principle 7: "an author identity separate from the reviewer identity" | Delegation semantics let the token carry both the human subject and the agent actor, so author (agent for user X) and reviewer can be told apart at every service | ✅ supports, with a concrete mechanism |

## Relevance to our framework
**Standards status:** IETF Proposed Standard since 2020, widely implemented by identity providers and cloud STSs; the `act` chain semantics are stable, but cross-domain chaining profiles that build on it are still drafts (see S-299, S-301).
- **(a) Agent identity and attribution:** use **delegation, not impersonation.** Every token a factory run uses should carry the human as `sub` and the run's agent identity as `act.sub` (e.g. `factory/<tenant>/run/<id>` or the agent workload identity). Audit then answers "agent X for user Y" natively, which is exactly the "distinguish agent from human" requirement.
- **(b) Issuing and scoping short-lived credentials:** make the factory's credential broker an RFC 8693 STS: the run presents the user's grant (`subject_token`) plus its workload identity (`actor_token`) and receives a short-lived token for one `resource`/`audience` with only the scopes the step needs. Require client authentication at the STS, per §2.1.
- **(c) OBO and consent:** record consent as **`may_act`**: when a user links their account (F-004 identity link) the factory stores that the factory agent may act for them, within named permission levels (Ship/Build/Propose, F-005). The STS refuses exchanges not covered by `may_act`.
- **(d) Agent-to-agent trust:** when a lead agent hands work to a sub-agent or another service, re-exchange the token so the nested `act` chain records the path, but authorise only on the user and the *current* actor (§4.1). Never forward the incoming token (also an MCP rule, S-299).
- **(e) Secrets out of model context:** token exchange happens in the broker/transport, never in the prompt; the model sees at most an opaque handle. Short lifetimes and narrow audience bound the damage if a token leaks into context or logs.
