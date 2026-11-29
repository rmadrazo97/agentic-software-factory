# SPIFFE and SPIRE: workload identity (SVIDs) and its use for AI agents

> **Source record**
> - **ID:** S-292
> - **Author / org:** SPIFFE project (CNCF); plus Red Hat Emerging Technologies (Kagenti blog post) and HashiCorp (David Mills, blog post)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** SPIFFE/SPIRE docs current at retrieval; Red Hat post 2026-06-10; HashiCorp post 2026-04-30
> - **URL:** https://spiffe.io/docs/latest/spiffe-about/spiffe-concepts/ (+ https://spiffe.io/docs/latest/spire-about/spire-concepts/, https://next.redhat.com/2026/06/10/wiring-zero-trust-identity-for-ai-agents-spiffe-token-exchange-and-kagenti/, https://www.hashicorp.com/blog/spiffe-securing-the-identity-of-agentic-ai-and-non-human-actors, https://www.cncf.io/projects/spire/, https://github.com/spiffe/spire ADOPTERS.md and tags)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (SPIFFE concepts page read in full; SPIRE concepts, Red Hat and HashiCorp posts read via fetch summaries with quotes checked against downloaded HTML where marked; SPIFFE federation and default SVID TTLs not covered by the pages read)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (spiffe.io docs and SPIRE code are Apache-2.0; blog posts copyrighted)

## Summary
SPIFFE is the CNCF-graduated standard for workload identity: a URI identifier (`spiffe://trust-domain/path`) plus a short-lived, automatically rotated identity document (X.509-SVID or JWT-SVID) delivered through a local Workload API, so no bootstrap secret has to be deployed with the workload. SPIRE is its reference implementation: a server (signing authority) and per-node agents that attest nodes (cloud instance documents, Kubernetes SA tokens, join tokens) and workloads (Unix, Kubernetes, Docker selectors) before issuing SVIDs. In 2026 vendors and Red Hat use it as the "what is this agent" layer, with OAuth token exchange on top for "on whose behalf". It is the de-facto base the IETF AIMS draft (S-291), Google Cloud Agent Identity (S-297) and Teleport (S-295) all build on.

## Detailed notes

### SPIFFE concepts (spiffe.io)
- **SPIFFE ID:** URI `spiffe://<trust domain>/<workload identifier>`; trust domain = root of trust; separate domains recommended for different security practices (e.g. staging vs production).
- **SVID:** carries exactly one SPIFFE ID; signed by an authority in the trust domain. X.509-SVID preferred; JWT-SVID only where an L7 proxy/load balancer sits in between, because JWTs can be replayed.
- **Workload API:** the caller needs no prior identity or token, so no authentication secret is deployed with the app. Returns SPIFFE ID, private key, short-lived cert and trust bundles (X.509), or token + bundles (JWT).
- **Trust bundle:** CA roots (X.509) or public keys (JWT); rotates often; fetched from the Workload API.
- **Rotation:** all keys/certs are short-lived and rotated automatically; workloads fetch new ones before expiry. The page gives no concrete lifetimes.

### SPIRE concepts
- **Server:** signing authority for a trust domain; stores registration entries and keys; pluggable node attestors, datastore (SQLite default; MySQL/Postgres), key manager, upstream authority (or self-signed CA).
- **Agent:** on each node; caches SVIDs, serves the Workload API, attests calling workloads.
- **Node attestation:** proof such as cloud instance identity document, join token, or Kubernetes Service Account token, validated by the server.
- **Workload attestation:** agent identifies the caller by PID and queries kernel/kubelet; selectors (Unix UID/GID/path; Kubernetes SA/namespace; Docker) are matched against **registration entries** that map a SPIFFE ID to required selectors.

### Use for AI agents: Red Hat Kagenti demo (2026-06-10)
- Stack: SPIRE issues X.509-SVIDs to services for mTLS (1-hour TTL in the demo); Keycloak issues user OIDC tokens and hosts the RFC 8693 token-exchange endpoint; an Envoy-based sidecar ("AuthBridge") intercepts calls to the agent and does the exchange; OPA (Rego) maps agent names to capability sets.
- Exchanged JWT: `sub` = the agent, nested `act` = the user (alice). mTLS proves *which service*; JWT proves *on whose behalf*; verified independently.
- Agent code stays "auth-unaware": it never performs the token exchange. Agent names are not permissions; unmapped agents have zero capabilities. Effective permission = intersection of user's and agent's rights.
- Maturity: Emerging Technologies work, not part of supported products. (Note: at retrieval the `kagenti/kagenti` GitHub repo resolves to an umbrella project renamed "Rossoctl"; see S-298.)

### Use for AI agents: HashiCorp (2026-04-30)
- Argues human-centric, static-credential identity does not fit agents; SPIFFE gives each agent a verifiable non-human identity, mTLS, cross-domain federation and ephemeral rotating credentials.
- Vault Enterprise 1.21 added a SPIFFE auth method (Vault issues X.509-SVIDs to Vault-authenticated workloads); Vault 2.0 adds a SPIFFE secrets engine minting JWT-SVIDs. These are Enterprise features.

### Adoption evidence (checked 2026-11-29)
- **Foundation:** SPIFFE and SPIRE both accepted to CNCF 2018-03-29, Incubating 2020-06-22, **Graduated 2022-08-23** (cncf.io project pages).
- **License:** Apache-2.0 (spiffe/spire LICENSE).
- **Production users (self-listed in SPIRE ADOPTERS.md, end users and vendors):** includes Anthem, Bloomberg, ByteDance, GitHub, Netflix, Pinterest, Square, Twilio, Uber, Unity; vendors include Amazon, Anthropic, Arm, Cisco, Google, HashiCorp, HPE, IBM, Intel, SAP, VMware. Ecosystem integrations listed: Consul, Dapr, cert-manager csi-driver-spiffe, Athenz, App Mesh, containerd, others. (Self-reported list; not independently verified.)
- **Release cadence (git tags):** v1.16.0 on 2026-11-05; v1.15.3–v1.15.5 and v1.14.8–v1.14.9 patch releases Aug–Oct 2026 (two supported minor lines patched in parallel).

## Key quotes
- "A SPIFFE ID is a string that uniquely and specifically identifies a workload." (SPIFFE concepts)
- "all private keys (and corresponding certificates) are short lived, rotated frequently and automatically." (SPIFFE concepts)
- "it is advised to use X.509-SVIDs whenever possible." (SPIFFE concepts, on JWT replay risk)
- "the name is a convention for humans, not a permission grant." (Red Hat Kagenti post)
- "SPIFFE IDs are tied to workloads, not people." (HashiCorp post)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q26 brief: SPIFFE/SPIRE (SVIDs) as candidate for agent identity | Graduated CNCF project, Apache-2.0, broad self-listed production use; already used for agents in Red Hat and HashiCorp designs | ✅ confirmed |
| S-259: Docker sandboxes keep secrets on the host | Consistent: SPIFFE Workload API delivers identity without deploying secrets with the workload | ✅ consistent |

## Relevance to our framework
- **(a) Identity and attribution:** use SPIFFE IDs as the factory's agent identifier, e.g. `spiffe://<client>.factory/run/<run-id>/agent/<role>`; issue per sandbox via SPIRE workload attestation (K8s SA + pod labels or Docker selectors). Distinct ID per run makes audit attribution exact.
- **(b) Short-lived credentials:** X.509-SVIDs with automatic rotation are the primary credential; exchange them (OIDC federation, Vault, token exchange) for GitHub/cloud/DB credentials.
- **(c) OBO and consent:** SPIFFE alone carries no delegation; pair with OAuth token exchange (Keycloak in the Red Hat design) to put the requester in `act`/`sub`.
- **(d) Agent-to-agent:** mTLS between SVIDs inside a trust domain; SPIFFE federation for cross-client/cross-environment trust (spec not read here).
- **(e) Secrets out of context:** the Workload API plus a sidecar keeps keys out of the agent process and the model; the agent stays "auth-unaware".
- **Maturity:** SPIFFE/SPIRE are graduated and production-proven; the agent-specific patterns on top (Kagenti, Vault SPIFFE engine) are 2026-vintage and either Enterprise-only or not product-supported.
