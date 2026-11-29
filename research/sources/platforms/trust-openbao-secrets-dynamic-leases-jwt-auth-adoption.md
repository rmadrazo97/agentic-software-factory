# OpenBao (OpenSSF): README, Charter, Governance, Maintainers, Adopters and News pages, and docs on leases, database dynamic secrets and JWT/OIDC auth

> **Source record**
> - **ID:** S-311
> - **Author / org:** OpenBao project (a Series of LF Projects, LLC; OpenSSF sandbox project)
> - **Type:** platform/repository (open-source repo, website content and docs, all in the repo)
> - **Date:** charter adopted 2024-06-13, OpenSSF move 2025-06-05 (charter revision table); latest releases `v2.7.3` / `v2.6.6` tagged 2026-11-19; repository last commit 2026-11-29
> - **URL:** https://github.com/openbao/openbao (`README.md`, `LICENSE`, `CHARTER.md`, `GOVERNANCE.md`, `MAINTAINERS.md`, `website/content/ecosystem/adopters.mdx` + `contents/_adopters.mdx`, `website/content/ecosystem/news.mdx`, `website/content/docs/concepts/lease.mdx`, `docs/secrets/databases/index.mdx`, `docs/auth/jwt/index.mdx`, `blog/2025-03-18-edgex-selects-openbao.md`); site https://openbao.org
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README, adopters and maintainers read in full; charter, governance and news read in part; leases, database secrets and JWT auth docs read in the relevant sections; linked third-party posts (ControlPlane, Warden, Adfinis) not read
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (code is MPL-2.0; notes plus short quotes)

## Summary
OpenBao is the community fork of HashiCorp Vault's last MPL-licensed version, created after HashiCorp moved Vault to the Business Source License (BSL) 1.1 in 2023. It is governed under the Linux Foundation (moved from LF Edge to the **OpenSSF** in May/June 2025 as a sandbox project). It provides what an agent credential broker needs as a back end: encrypted secret storage, **dynamic secrets** (per-request database or cloud credentials generated on demand), **leases** with automatic revocation (including revoking every secret a token created), and **JWT/OIDC auth** that can accept workload identity tokens (OIDC discovery, JWKS or static keys, with bound claims and audiences). Named adopters include GitLab (native secrets for CI/CD, per its FOSDEM 2025 talk), NVIDIA (NVCF), Fermilab, Adfinis and ApeiroRA. OpenBao is not an agent tool by itself: it does not inject credentials at egress. The project's news page shows a growing set of third-party write-ups on agent identity and per-user delegation built on it.

## Detailed notes

### Capabilities relevant to agents (README and docs)
- **Dynamic secrets:** e.g. on request, generate an AWS keypair or a unique database username/password; revoke automatically when the lease ends. The database engine also has **static roles** (rotating a fixed DB user's password); the docs warn not to use static roles for root credentials.
- **Leases:** every secret has a TTL; clients renew via API; revocation can be manual (`bao lease revoke`), automatic at expiry, or **prefix/tree-based**; revoking a token revokes all leases it created. This lets a run's credentials be killed in one call at the end of the run.
- **JWT/OIDC auth:** JWT roles validate tokens against static keys, a JWKS URL or OIDC Discovery; `bound_audiences`, `bound_subject` and `bound_claims` (with glob support) restrict which tokens map to which policy. A SPIFFE JWT-SVID or a CI OIDC token can therefore log in without a stored secret.
- Bao Agent/Proxy (auto-auth and caching daemons) exist but proxy calls *to OpenBao*, not to third-party APIs.
- Secrets engines in core docs: KV, databases, PKI, SSH, transit, TOTP, Kubernetes, LDAP, RabbitMQ, identity; some others (e.g. Consul) live in the separate `openbao-plugins` repo.

### Adoption evidence (open-source criteria)
- **License:** MPL-2.0 (`LICENSE`, inherited from Vault). The README states the community intends to keep it under an OSI-approved licence with open governance. **Contrast:** HashiCorp Vault is under BSL 1.1 since 2023 (project news page and the EdgeX blog: "with Vault moving to a Business Source License (BSL), the EdgeX community wanted to consider an alternative"), which restricts competitive use. A consultancy shipping a factory to clients should check BSL terms before embedding Vault.
- **Foundation:** "OpenBao, a Series of LF Projects, LLC"; GOVERNANCE.md says it moved from LF Edge to the OpenSSF in May 2025 "becoming a sandbox project there"; the charter revision table dates the move June 5th, 2025. TSC with corporate representatives (governance allows one vote per member organisation). `MAINTAINERS.md` lists 2 org admins, 4 org-level maintainers (one with a WALLIX address) and 12 repository-level committers; employers are mostly not stated.
- **Production users (adopters page):** ApeiroRA (secrets management and PKI), Adfinis (internal infrastructure and 24/7 managed services), Fermilab (auth tokens for scientific computing), NVIDIA Cloud Functions (internal secrets-management infrastructure). The news page also lists GitLab's use (FOSDEM 2025 talk "OpenBao @ GitLab", building native secrets for GitLab CI/CD) and EdgeX Foundry selecting OpenBao.
- **Release cadence:** 43 non-pre-release tags dated 2026 (including SDK/API module tags); two supported minor lines patched in parallel (2.6.x and 2.7.x); latest `v2.7.3` and `v2.6.6` on 2026-11-19. OpenSSF Scorecard and Best Practices badges on the README.
- **Agent-related ecosystem (news page, third-party, not read):** ControlPlane posts "Securing Agent Identity: Hardening SPIRE with OpenBao" and "Agentic Identity with OpenBao" (Oct 2026); Warden "Per-User Access Delegation for AI Agents, on OpenBao" (an agent calls GitHub as a specific human and the vault refuses agents the user never authorized); an AAIF blog post using OpenBao with the official MCP Python SDK; Adfinis "Your AI Agents Will Be Prompt-Injected, and Your Secrets Shouldn't Care"; an Adfinis talk on sovereign workload identities with OpenBao + SPIFFE/SPIRE.
- **Agent frameworks:** no first-party integration with a coding-agent framework found; it is used as the back end behind brokers and gateways.

## Key quotes
1. "OpenBao is a software solution to manage, store, and distribute sensitive data including secrets, certificates, and keys." (README)
2. "After creating these dynamic secrets, OpenBao will also automatically revoke them after the lease is up." (README, Dynamic Secrets)
3. "In May 2025, OpenBao moved from LF Edge to the OpenSSF, becoming a sandbox project there." (GOVERNANCE.md)
4. "When a token is revoked, OpenBao will revoke all leases that were created using that token." (docs, Lease, renew, and revoke)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001: "scoped short-lived credentials" | Dynamic secrets with leases and tree revocation implement per-run credentials for databases and clouds | ✅ confirmed (OSS implementation) |
| F-001 open question 3: per-client credentials and isolation | OpenBao namespaces are under active development (namespaces working group in README); per-client mounts and policies are standard practice | 🟡 partially: namespace support status not verified in pages read |

## Relevance to our framework
- **(a) Identity and attribution:** if agents (or the proxy acting for them) log in via JWT auth with a SPIFFE ID (S-310) and bound claims per run, each secret issuance maps to a run identity (OpenBao's audit devices exist, see `docs/audit`, but were not read here).
- **(b) Short-lived credentials:** the back end for per-run **dynamic** database and cloud credentials with a lease equal to the run, revoked in one call at run end (token revoke cascades). Use as the store behind the egress proxy, not inside the sandbox.
- **(c) OBO and consent:** policies and identity groups can model "agent may use only what this requester may"; third parties (Warden) build per-user delegation on it, but OpenBao has no built-in OBO consent flow.
- **(d) Agent-to-agent trust:** PKI engine can issue mTLS certs or act as the root behind SPIRE (ControlPlane post, not read).
- **(e) Secrets out of context:** OpenBao alone hands secrets to whoever authenticates; pair it with a credential-injecting proxy (OpenShell S-309, or our own) so the agent process never receives them.
- **Maturity:** proven code base (Vault lineage), MPL-2.0, foundation-governed, active dual-line releases. The safe OSS choice for the secret store; avoid BSL Vault unless the client already licenses it.
