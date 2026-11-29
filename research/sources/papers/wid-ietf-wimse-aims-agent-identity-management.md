# AI Identity Management System (draft-ietf-wimse-aims-01)

> **Source record**
> - **ID:** S-291
> - **Author / org:** P. Kasselman (Defakto Security), J. Lombardo (AWS), Y. Rosomakho (Zscaler), B. Campbell (Ping Identity), N. Steele (OpenAI), A. Parecki (Okta); IETF WIMSE working group
> - **Type:** paper (Internet-Draft) (folder: `papers/`)
> - **Date:** 2026-11-02 (revision -01; expires 2027-05-06). Replaces individual draft draft-klrc-aiagent-auth (last revision -03).
> - **URL:** https://datatracker.ietf.org/doc/draft-ietf-wimse-aims/ (text read: https://www.ietf.org/archive/id/draft-ietf-wimse-aims-01.txt)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (sections 1–13 of the plain-text draft; references skimmed)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (IETF Trust legal provisions; we keep paraphrased notes and short quotes)

## Summary
A WIMSE working-group draft (Informational) that composes existing standards into a reference model for agent authentication and authorization, rather than inventing new protocols. It treats an agent as a **workload**: it gets exactly one WIMSE identifier (a SPIFFE ID is the "operationally mature instance"), short-lived cryptographically bound credentials provisioned at runtime after posture assessment, and OAuth 2.0 access tokens for authorization (agent in `client_id`, delegating user in `sub`). It adds transaction tokens for down-scoping inside call chains, identity chaining for cross-domain access, CIBA for human-in-the-loop, Shared Signals (CAEP/RISC) for revocation, and a minimum audit-record schema. It is the closest thing to a standards consensus for our Q26 and is co-authored by AWS, OpenAI, Okta and Ping people. Status: WG document, early (-01), intended status Informational, not an RFC.

## Detailed notes

### §1–2 Purpose and status
- Problem: agent auth efforts are reinventing mechanisms in isolation. Goal: consolidate prior art (IETF, CNCF, OpenID Foundation specs) into one model and identify the gaps for future standards work.

### §4 Agents are workloads
- Agent = workload that loops between an LLM and tools/services/resources until a terminating condition; may act for a user/system or autonomously. A tool can itself be another agent.
- The agent needs an identifier and credentials so tools, LLM, systems and users can authenticate it; if it acts for a user/system, that principal delegates authority and its context is preserved in authorization decisions **and audit trails**.
- Builds on SPIFFE, WIMSE, OAuth and OpenID SSF.

### §5 AIMS stack
- Conceptual layers (not a product): Identifier → Credentials → Provisioning → Authentication → Authorization → Monitoring/Observability/Remediation, with Policy and Compliance spanning all layers.

### §6 Identifier
- MUST be uniquely identified; exactly one WIMSE identifier (URI within a trust domain), MAY be a SPIFFE ID (`spiffe://<trust-domain>/<path>`).
- Identifier lifecycle is separate from credential lifecycle: credentials expire, identifier persists. A retired agent's identifier must never be reassigned, so audit and delegation records stay interpretable.

### §7 Credentials
- Credentials MUST be cryptographically bound to the identifier, SHOULD be short-lived, MUST carry explicit expiry. Formats: WIMSE WIT and WIC (X.509); SPIFFE X.509-SVID, WIT-SVID, JWT-SVID.
- Hardware-backed key storage (TPM, enclaves) improves assurance but is optional.
- Secondary credentials for legacy systems via credential exchange (OAuth Token Exchange, Transaction Tokens, workload identity federation).
- Static API keys are called an antipattern (bearer, not bound, long-lived, hard to rotate).

### §8 Provisioning
- Runtime issuance, renewal, rotation, deprovisioning. Provisioning is the **posture-assessment point** (platform metadata, TEE evidence, supply-chain provenance, etc.) and can change which identifier, credential type, attributes and lifetime are issued.
- Posture at issuance ≠ posture at request time; mitigate by shorter lifetimes or event-driven revocation (§11).
- Deprovisioning at minimum stops renewal; for faster effect the issuer signals relying parties and issuers of derived credentials.
- **The LLM MUST NOT have access to the agent's credentials or tool credentials** (prompt-injection disclosure risk).

### §9 Authentication
- Transport: mTLS with short-lived SPIFFE/WIMSE certs (service meshes); breaks at TLS-terminating intermediaries.
- Application layer: WIMSE Workload Proof Tokens (proof of possession bound to a message, with `aud`, `exp`, `jti`, WIT hash) and HTTP Message Signatures profile. Replay must be mitigated (short lifetime, audience, nonce).
- Long-lived sessions/streams: authorization bounded by credential lifetime; re-validate at expiry; act on revocation signals by terminating or down-scoping.

### §10 Authorization
- Mission: agent receives a natural-language mission; translating it into concrete authorization requirements is a planning step (out of scope).
- OAuth 2.0 is the delegation framework. JWT access token carries agent identity in `client_id` and delegated user/system in `sub`.
- Policy-based systems: token is one input (with identity, resource/action, delegated context, posture, environment); OpenID AuthZEN for external PDPs; sender-constrained tokens (mTLS-bound or DPoP).
- Grants: user delegation via Authorization Code (phishing-resistant user auth; agent authenticates with its workload credential, never a static client secret; OAuth client auth via JWT, mTLS or OAuth-SPIFFE). Own authority via Client Credentials or JWT Authorization Grant.
- Transaction tokens: exchange the access token at a service boundary for a short-lived, down-scoped, transaction-bound token; scope can never exceed the token presented.
- Cross-domain: OAuth Identity and Authorization Chaining; Identity Assertion JWT Authorization Grant for enterprise SSO cases.
- Human in the loop: AS may require explicit user confirmation, via CIBA; local UI confirmation (e.g. MCP elicitation) **is not authorization** and must be bound to an AS-issued grant. Notes CIBA doesn't map well to mid-execution confirmation (gap).
- Tools must use token exchange downstream; forwarding the agent's token is an anti-pattern.
- Privacy: minimum scopes, log token IDs/hashes not tokens, down-scoped tokens across services.
- Discovery: AS metadata, Protected Resource Metadata, Client ID Metadata Documents, or DCR.

### §11 Monitoring and remediation
- Observability is a security control. Shared Signals Framework (CAEP, RISC, Workload Identity Security Events) for revocation/risk; recipients MUST stop using revoked tokens without undue delay.
- Audit MUST be durable and tamper-evident; minimum fields: authenticated agent identifier, delegated subject, resource/tool, action and decision, timestamp + correlation ID, posture/risk state, remediation events. Operators SHOULD be able to reconstruct the full execution chain.

### §12–13 Policy and compliance
- Policy format out of scope; any versioned, reviewable policy-as-code is fine. Compliance = auditing evidence against that policy.

## Key quotes
- "Static API keys are an antipattern for agent identity." (§7)
- "The Large Language Model MUST NOT have access to an agent's credentials or to credentials that may be needed to access tools and services." (§8)
- "the agent MUST NOT treat local UI confirmation alone as sufficient authorization." (§10.8)
- "It is an anti-pattern for Tools to forward access tokens it received from the Agent to Services or Resources." (§10.9)
- "Observability is therefore a security control, not solely an operational feature." (§11)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q26 brief: identify which agent took an action with workload identity and short-lived certs, not static keys | Agent MUST have one WIMSE/SPIFFE identifier; credentials short-lived, bound; static API keys an antipattern | ✅ confirmed |
| Q26 brief: per-tool auto-approval is not enough for permissioning | Local UI confirmation is not authorization; must be bound to an AS-issued grant (CIBA/step-up) | ✅ confirmed (and sharpened) |
| F-004 "runs act as the requester" | AIMS keeps agent and requester distinct: agent in `client_id`, user in `sub`; both recorded in audit | ⚠️ differs (act *for* the requester, not *as* the requester) |

## Relevance to our framework
- **(a) Identity and attribution:** give every factory run (or each agent role per run) its own SPIFFE-style identifier in a factory trust domain, never reused; record agent ID + requester + tool + decision + correlation ID in tamper-evident audit (adopt §11's field list verbatim as our audit schema).
- **(b) Short-lived credentials:** primary credential = short-lived SVID issued after posture checks (sandbox image digest, policy version from the protected branch); everything else (GitHub, cloud, DB) via exchange of that credential. No static keys.
- **(c) OBO and consent:** use OAuth delegation with requester in `sub` and agent in `client_id`/`act`; our Ship/Build/Propose approvals should become AS-issued grants (CIBA-style step-up), not chat-UI clicks. Weeks-long work needs refresh tied to revocation signals (SSF/CAEP), not long tokens.
- **(d) Agent-to-agent:** mTLS between SVIDs plus transaction tokens for downstream hops; never forward tokens.
- **(e) Secrets out of context:** normative: the LLM never sees credentials; inject at a sidecar/proxy.
- **Maturity:** IETF WG draft -01 (Nov 2026), Informational; many referenced pieces (WIT/WPT, transaction tokens, identity chaining) are themselves drafts. Use as the architecture reference, not as a compliance standard yet.
