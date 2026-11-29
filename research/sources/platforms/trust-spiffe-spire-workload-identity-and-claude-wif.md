# SPIFFE and SPIRE (CNCF graduated): READMEs and ADOPTERS + Anthropic's "Use WIF with SPIFFE" (authenticating SPIRE workloads to the Claude API with JWT-SVIDs)

> **Source record**
> - **ID:** S-310
> - **Author / org:** SPIFFE project (CNCF); Anthropic (Claude Platform docs)
> - **Type:** platform/repository (standards repo + reference implementation + vendor docs)
> - **Date:** unknown per page; SPIRE `v1.16.0` tagged 2026-11-05; Anthropic page undated (current as retrieved)
> - **URL:** https://github.com/spiffe/spiffe (`README.md`); https://github.com/spiffe/spire (`README.md`, `ADOPTERS.md`, `LICENSE`, tags); https://platform.claude.com/docs/en/manage-claude/wif-providers/spiffe (read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ READMEs, ADOPTERS and the Anthropic page read in full (code blocks skimmed); 🟡 the SPIFFE standards documents themselves (SPIFFE-ID, JWT-SVID, X509-SVID) were not read
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (SPIFFE/SPIRE are Apache-2.0; Anthropic docs are copyrighted)

## Summary
SPIFFE is the CNCF standard for **workload identity**: every workload gets a URI identity (`spiffe://<trust-domain>/<path>`) carried in a short-lived, verifiable document (SVID) as an X.509 certificate or a JWT, fetched from a local **Workload API**. SPIRE, the reference implementation, performs **node and workload attestation** (proves which pod, VM or process is asking before issuing an identity), rotates keys, and federates across trust domains. Both are CNCF **graduated**, Apache-2.0, with a long adopter list (GitHub, Netflix, Uber, Bloomberg, ByteDance and others as end users; Amazon, Google, IBM, HashiCorp and Anthropic among vendors building on it). Anthropic's Claude API accepts SPIRE-issued **JWT-SVIDs via Workload Identity Federation**, so an agent workload can call the model API with **no static API key**: SPIRE issues a 5-minute JWT-SVID, Anthropic exchanges it for a short-lived access token under a federation rule matched on the SPIFFE ID. It is the standards-based answer to sub-problem 1 (which agent did this) that other tools in this batch already build on: OpenShell (S-309) and gitsign (S-312).

## Detailed notes

### SPIFFE (standards) and SPIRE (implementation)
- SPIFFE defines: SPIFFE IDs (URIs), SVIDs (X.509 or JWT), the Workload API, and trust domains/bundles (federation).
- SPIRE adds: node and workload attestation; a signing framework issuing and renewing SVIDs; a registration API mapping selectors (e.g. Kubernetes namespace + service account, `unix:uid`) to SPIFFE IDs; key/cert rotation for mTLS; access to secret stores, databases, meshes and cloud providers; federation across administrative boundaries.
- Security: third-party audit by Cure53 (February 2021) and two CNCF security assessments (2018, 2020) (SPIRE README).
- Distribution: release binaries plus container images for `spire-server`, `spire-agent`, `oidc-discovery-provider`.

### Anthropic WIF with SPIFFE (selected)
- Anthropic federates with any SPIFFE implementation that emits OIDC-compatible JWT-SVIDs (not X.509-SVIDs). The **SPIRE OIDC Discovery Provider** publishes `/.well-known/openid-configuration` and the JWKS for the trust domain, so a JWT-SVID validates like any OIDC token; alternatively the JWKS can be registered inline (no public endpoint needed), kept current with SPIRE's BundlePublisher plugin.
- Required claims: `sub` = SPIFFE ID, `aud` = `https://api.anthropic.com`, plus `iss` and `iat`. SPIRE's default JWT-SVID lifetime is **5 minutes**; Anthropic rejects identity tokens whose lifetime exceeds the issuer's configured maximum.
- **Federation rule** matches `sub` (exact or trailing-`*` prefix, or a CEL condition) and audience, and maps to an Anthropic **service account**; the rule sets the lifetime of the exchanged access token, which the SDK refreshes automatically.
- Delivery to the app: **spiffe-helper** sidecar writes the JWT-SVID to a memory-backed volume (so the bearer token never reaches node disk) and the SDK reads `ANTHROPIC_IDENTITY_TOKEN_FILE`; or the app passes a token provider that calls the Workload API directly (Python and Go have mature clients).
- Scoping advice: pin rules to one full SPIFFE ID where possible; always require audience; **one rule and service account per namespace** rather than widening a rule; one federation issuer per trust domain.

### Adoption evidence (open-source criteria)
- **License:** Apache-2.0 (both repos). **Foundation:** CNCF **graduated** (both SPIFFE and SPIRE READMEs).
- **Production users (ADOPTERS.md "End users"):** Anthem, Bloomberg, ByteDance, Duke Energy, GitHub, Netflix, Niantic, Pinterest, Square, Twilio, Uber, Unity Technologies, Z Lab. Vendors building on it include Amazon, Anthropic, Arm, Cisco, Google, HashiCorp, HPE, IBM, Intel, SAP, VMware. Ecosystem integrations listed include Envoy, Consul, Dapr, Docker, cert-manager and others. Case studies include AWS App Mesh mTLS, Square (mTLS for Lambdas), Uber (scheduler integration), and Google standardising on SPIFFE across Google Cloud.
- **Release cadence (SPIRE tags):** 19 releases dated 2026, with two supported minor lines patched in parallel (1.13.x/1.14.x, then 1.14.x/1.15.x); `v1.16.0` on 2026-11-05.
- **Agent frameworks:** none of the main agent frameworks were found to integrate SPIFFE directly in the pages read; agent *runtimes* do: OpenShell uses SPIRE for per-sandbox JWT-SVIDs and dynamic token grants (S-309); gitsign accepts a `spiffe` OIDC token provider (S-312); Anthropic's API accepts JWT-SVIDs.

## Key quotes
1. "SPIRE is a graduated project of the Cloud Native Computing Foundation (CNCF)." (SPIRE README)
2. "Anthropic federates with any SPIFFE implementation that emits OIDC-compatible JWT-SVIDs." (Anthropic, intro)
3. "SPIRE's built-in default is 5 minutes, which is short enough to require continuous rotation" (Anthropic, Verify the JWT issuer)
4. "Create a separate rule and Anthropic service account for each namespace rather than widening one rule." (Anthropic, Scope your rule)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q26 brief: identify agents by "workload identity, short-lived certs, not static keys" | SPIFFE/SPIRE is the graduated standard for exactly this, and at least one model provider (Anthropic) accepts its tokens in place of API keys | ✅ confirmed |
| S-121 / S-109 (Codex identity, Cursor service account): vendor-specific agent identities | SPIFFE offers a vendor-neutral identity that can be federated into vendors that support OIDC WIF | ➕ new: a neutral layer under vendor identities |

## Relevance to our framework
- **(a) Identity and attribution:** give every run sandbox (or every agent role) its own SPIFFE ID, e.g. `spiffe://<client>.factory/run/<run-id>/agent/<role>`, attested by SPIRE from the pod/VM. Log that ID with the requester (F-004) on every action. This makes "which agent did it" a cryptographic fact rather than a log label.
- **(b) Short-lived credentials:** 5-minute JWT-SVIDs exchanged per relying party (model API, cloud IAM via OIDC federation, OpenBao JWT auth, GitHub via a broker) replace static keys; scope by narrow federation rules.
- **(c) OBO and consent:** SPIFFE identifies the *workload*, not the human; combine it with a separate delegation/consent record (S-308 pattern, or OAuth token exchange) for on-behalf-of.
- **(d) Agent-to-agent trust:** mTLS with X.509-SVIDs and trust-domain federation is the mature way to authenticate one agent service to another; it fits A2A's "identity at the transport" stance (S-306).
- **(e) Secrets out of context:** a JWT-SVID is still a bearer token; keep it in a memory volume readable by a sidecar/proxy, not by the agent process, or let the egress proxy fetch it (OpenShell pattern).
- **Maturity:** the most mature, most widely adopted open-source option in this batch (graduated, audited, big-company users). Operational cost (SPIRE server, agents, OIDC discovery) is the main downside for small client installs.
