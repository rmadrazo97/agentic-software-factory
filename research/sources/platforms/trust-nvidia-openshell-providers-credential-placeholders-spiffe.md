# NVIDIA OpenShell (now CNCF Sandbox): README, Governance, Maintainers, Providers overview and Provider profiles (credential placeholders, endpoint binding, refresh, SPIFFE token grants), gateway configuration (SPIFFE), telemetry reports + CNCF donation note

> **Source record**
> - **ID:** S-309
> - **Author / org:** NVIDIA (originator); maintainers from NVIDIA and Red Hat (per `MAINTAINERS.md`); donated to the Cloud Native Computing Foundation
> - **Type:** platform/repository (open-source repo and its docs)
> - **Date:** project tags start 2026-03-13; v0.1.0 tagged 2026-09-25; CNCF donation note dated 2026-11-09; repository last commit 2026-11-27
> - **URL:** https://github.com/NVIDIA/OpenShell (moving to https://github.com/ai-openshell/openshell); files `README.md`, `LICENSE`, `GOVERNANCE.md`, `MAINTAINERS.md`, `docs/how-it-works/providers/overview.mdx`, `docs/how-it-works/providers/profiles.mdx`, `docs/how-it-works/gateways/configuration.mdx` (SPIFFE section), `docs/how-it-works/gateways/authentication.mdx` (part), `providers/github-app.yaml`, `telemetry/2026-08-10.md`; donation note https://nvidia.github.io/OpenShell-Research/dev-notes/posts/2026-11-09-donated-openshell-to-cncf/ ; 1Password integration page https://www.1password.dev/environments/nvidia-openshell
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README, governance, maintainers, providers overview and the github-app profile read in full; the profiles page (1,400 lines), gateway configuration and authentication read in the relevant sections; policy, prover and sandbox docs not read; the CNCF donation note read only through a WebFetch summary
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (repo is Apache-2.0; notes plus short quotes kept)

## Summary
OpenShell is an Apache-2.0 runtime for fleets of autonomous agents: each agent runs in a sandbox (Docker, Podman, Kubernetes or VM driver), kernel controls confine files and syscalls, and every network connection goes through a policy check at a gateway-controlled proxy. Credentials are first-class **providers**: the sandbox sees only **placeholders** in its environment variables, and the proxy substitutes the real value only for the hosts, ports and paths bound in the provider's **profile**. Requests that carry a placeholder anywhere else get a 403 `credential_endpoint_mismatch` and a detection event. Profiles can also declare **gateway-managed refresh**: OAuth2 client-credentials, refresh tokens, Google service-account JWTs, and **GitHub App installation tokens** (max 1 h, scoped to listed repository IDs and permissions, with the app private key kept at the gateway). It also supports dynamic grants that use the sandbox's **SPIFFE JWT-SVID** as an OAuth2 client assertion. NVIDIA donated the project to the CNCF as a **Sandbox** project (note dated 2026-11-09), and 1Password ships an integration that hands secrets to an OpenShell gateway for a fixed TTL.

## Detailed notes

### Model (README)
- Two controls: kernel-level enforcement of files, syscalls and network per sandbox; **formally verified policy changes**: a "prover" flags policy changes that would grant risky new access (a new host with credentials, a new API method) so they wait for human review.
- "Agents never see real credentials; OpenShell adds them only to requests bound for approved endpoints."
- Components: gateway (control plane), supervisor, sandbox; SDKs in Python, TypeScript, Go, Rust; Helm chart for Kubernetes (the CNI must enforce `NetworkPolicy`).

### Providers and profiles
- A **profile** (YAML) defines credentials (env var names, placement such as bearer header, basic, header, query or path), **endpoints** (host, port, protocol, `access: read-only|read-write`, enforcement), allowed **binaries** inside the sandbox, and optional refresh. A **provider** instance stores the values separately; profiles never contain secrets. New gateways start with an empty profile catalog; example profiles in `providers/` include anthropic, openai, claude-code, codex, copilot, cursor, github, github-app, aws, google-cloud, pypi.
- **Endpoint binding:** a static credential resolves only at its profile's endpoints; mismatches give HTTP 403 and an OCSF detection event that omits values and placeholders. Attaching a provider fails if a current policy rule allows *uninspected* traffic to a credentialed endpoint (unless `allow_uninspected_credentials: true`).
- **Refresh strategies:** `static`, `external`, `oauth2_refresh_token`, `oauth2_client_credentials`, `google_service_account_jwt`, plus `github_app_installation`. Rotation keeps one stable opaque placeholder, so long-running processes pick up new tokens without restart, and reconfiguring refresh starts a new "authorization epoch" that revokes old placeholders.
- **GitHub App profile:** installation token "short-lived", `refresh_before: 300s`, `max_lifetime: 3600s`, requires explicit `repository_ids` (1–500) and a `permissions` object; "The gateway keeps the app key and sends the signed JWT to GitHub." The sample profile is read-only ("Writes and push stay denied").
- A profile can store a **user OIDC token "for gateway-side token exchange only"**, a hook for on-behalf-of exchanges that never reach the sandbox.
- Credential retrieval RPC (`GetProviderCredentials`) exists only for mTLS **operators**; it returns access tokens, never refresh tokens or signing keys; ordinary users and OIDC admins cannot call it.
- Roadmap items (not current behaviour): binary-scoped injection, credential verification on create, automatic scope extraction, automatic prover at sandbox start, OCSF refresh telemetry.

### Identity (gateway configuration and authentication)
- CLI→gateway auth: mTLS (client cert subject mapped to a user principal) or OIDC; mTLS "operators" are a separate privileged role.
- **SPIFFE:** the gateway can mount a SPIFFE Workload API socket (`spire-agent.sock`) and verify supervisor JWT-SVIDs against SPIFFE bundles; an experimental SPIRE **Broker API** path lets the gateway obtain JWT-SVIDs for each sandbox's stable SPIFFE ID (e.g. `spiffe://example.org/openshell/...`), bound to the attested Sandbox resource. These SVIDs back the "dynamic token grants".

### Adoption evidence (open-source criteria)
- **License:** Apache-2.0. **Foundation:** CNCF **Sandbox** (README: "OpenShell is now part of the CNCF!"; the donation note names Sandbox and gives Incubation as the near-term goal; it says Red Hat, Docker and Canonical engineers joined as maintainers). `MAINTAINERS.md` (as read) lists 14 maintainers: 11 NVIDIA, 3 Red Hat. The project is adopting Cedar (CNCF) as its policy language (per the donation note summary).
- **Release cadence:** 0.x and young: first tags March 2026; v0.1.0 on 2026-09-25, then roughly weekly releases up to v0.1.10 (2026-11-23).
- **Usage (project's own anonymous telemetry, 27 Jul–10 Aug 2026):** 556,389 sandboxes created in two weeks; Kubernetes (245k) and Docker (239k) drivers lead; top provider profiles `custom` (~61k) and `openai` (~51k), then claude, nvidia, github, anthropic, gitlab, opencode, codex, copilot. These are self-reported aggregates, not independently verified.
- **Agent frameworks and integrations:** shipped profiles for Claude Code, Codex, Copilot, Cursor, OpenCode; 1Password Environments can be "connected" to an OpenShell gateway, which takes custody of the secrets for a user-chosen TTL, after which placeholders stop resolving while the sandbox keeps running (1Password docs, beta).
- **Named production users:** none in the pages read.

## Key quotes
1. "Agents never see real credentials; OpenShell adds them only to requests bound for approved endpoints." (README, How It Works)
2. "Static credential endpoint binding prevents a placeholder for one service from resolving on a different policy-allowed service." (profiles.mdx, Understand Static Credential Endpoint Binding)
3. "The gateway keeps the app key and sends the signed JWT to GitHub." (`providers/github-app.yaml`)
4. "Retrieval exports real credential values outside sandbox endpoint enforcement." (providers overview, warning)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001: "Zero-trust egress · ephemeral tokens" and "no egress unless declared" | OpenShell implements policy-checked egress per connection, endpoint-bound credentials and gateway-rotated short-lived tokens (GitHub App ≤1 h) | ✅ confirmed by an OSS implementation |
| docs/runtime: "Secrets are injected at start, never baked into images" | OpenShell injects placeholders at start and substitutes real values at the egress proxy per request | ⚠️ refine: inject placeholders, not secrets |

## Relevance to our framework
The closest open-source match to our Execution plane (F-011) plus Q26 credential handling.
- **(a) Identity and attribution:** each sandbox can get a **SPIFFE ID** (via SPIRE) and the gateway logs credential use and denials as OCSF events. Adopt "one SPIFFE ID per run sandbox" as the agent's workload identity and record it with the requester (F-004).
- **(b) Short-lived, scoped credentials:** gateway-minted GitHub App installation tokens limited to explicit repo IDs and permissions, ≤1 h, refreshed behind a stable placeholder. This is the pattern for repo access; OAuth client-credentials refresh for other APIs.
- **(c) OBO and consent:** policy changes that widen credentialed access are flagged by the prover for human review; this maps to our Propose/Build/Ship approvals (F-005). The "user OIDC token for gateway-side token exchange" field is the hook for acting as the requester, but OBO flows are not documented in depth.
- **(d) Agent-to-agent trust:** not addressed beyond SPIFFE workload identity, which other services can verify (see S-310).
- **(e) Secrets out of context:** placeholders + endpoint binding + mismatch detection + no retrieval for normal users. Adopt as the default.
- **Maturity:** Apache-2.0 and CNCF Sandbox (good governance trajectory) but 0.x, released weekly, with key features experimental (SPIRE Broker API) or on the roadmap. Pin versions and expect churn.
