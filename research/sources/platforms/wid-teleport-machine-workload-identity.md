# Teleport Machine & Workload Identity (tbot, bots, delegated join methods)

> **Source record**
> - **ID:** S-295
> - **Author / org:** Gravitational Inc. (Teleport docs)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** docs current at retrieval
> - **URL:** https://goteleport.com/docs/machine-workload-identity/introduction/ (+ https://goteleport.com/docs/reference/machine-workload-identity/configuration.md, https://goteleport.com/docs/reference/deployment/join-methods/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (introduction via fetch summary; configuration reference and join-methods page downloaded and quotes checked; GitHub Actions join walkthrough and audit-event schema not read)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (copyrighted docs)

## Summary
Teleport gives machines a first-class identity called a **bot**, governed by the same roles and audit log as humans, plus SPIFFE-compatible workload identities. The `tbot` agent joins the cluster without a static secret by using a **delegated join method** (GitHub Actions, GitLab, Kubernetes, AWS IAM, GCP, Azure, TPM, generic OIDC and more), then writes short-lived credentials (SSH/X.509/kubeconfig/database) for tools to use. Defaults: credential TTL 1 hour (max 24 hours), renewal every 20 minutes; a one-shot mode exists for CI. Each tbot connection is tracked as a Bot Instance with heartbeats. It is a commercial (open-core) product, but it shows a complete pattern: platform-attested join → short-lived certs → role-scoped access → audit.

## Detailed notes

### Machine & Workload Identity overview
- Two capabilities: zero-trust access for machines (bots) and SPIFFE-compatible workload identities (X.509 or JWT SVIDs via files, K8s secrets or the SPIFFE Workload API), issued by a Teleport root CA.
- Bot identity = X.509 client cert signed by the Auth Service; bots are governed by Teleport roles; access is recorded in audit logs; workload identity issuance/usage is also recorded.
- Bots join with join tokens naming the bot and the join method; several tokens per bot possible.
- Each tbot connection creates a server-side **Bot Instance** recording authentication attempts and heartbeats (`tctl get bot_instance`).
- tbot "services" generate artifacts (credentials + config) for tools like kubectl.
- The page does not mention AI agents or MCP.

### Configuration reference (tbot)
- `credential_ttl`: default `1h`, maximum `24h`; can be overridden per output to be shorter.
- `renewal_interval`: default `20m`, must be lower than the TTL; ignored in one-shot mode.
- `oneshot: true` exits after generating outputs, intended for ephemeral environments such as CI/CD.

### Join methods
- Secret-based (static, ephemeral tokens) vs **delegated** (trust established from platform context via a third party: cloud provider, CI platform or container runtime). Static tokens kept only for backward compatibility.
- Delegated methods listed: azure, azure_devops, bitbucket, bound_keypair, circleci, ec2, env0, gcp, generic_oidc, github, gitlab, iam, kubernetes, oracle, spacelift, terraform_cloud, tpm.
- Delegated methods can be more granular (e.g. join only from a given AZ, service account or cloud account).
- Renewable vs non-renewable certificates depend on join method; non-renewable ones must re-join to renew.

## Key quotes
- "Teleport provides machines with an identity ("bot") that can authenticate to the Teleport cluster." (introduction)
- "By default, this value is `1h`. This has a maximum value of `24h`." (configuration reference, `credential_ttl`)
- "Delegated join methods rely on the context of the joining instance and a third party to establish trust." (join methods)
- "delegated join methods should be preferred when available." (join methods)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q26 brief: Teleport machine and workload identity issues short-lived identity | Bot certs default 1 h (max 24 h), renewed every 20 min; SPIFFE SVIDs for workloads | ✅ confirmed |

## Relevance to our framework
- **(a) Identity and attribution:** "bot as a first-class principal in the same role/audit system as humans" is the model to copy; Bot Instances (one per running copy) match our need to tell parallel runs of the same agent apart.
- **(b) Short-lived credentials:** copy the defaults as a starting point: 1-hour credentials, renew at ~1/3 of TTL, one-shot for ephemeral sandboxes. Delegated join (platform attestation) replaces bootstrap secrets.
- **(c) OBO and consent:** not covered; bots act as themselves.
- **(d) Agent-to-agent:** via SPIFFE-compatible SVIDs and mTLS (as S-292).
- **(e) Secrets out of context:** tbot writes credentials for tools; in our design the equivalent sidecar should write them where the tool (git, kubectl) reads them, not into the model's context.
- **Maturity:** mature commercial product; a good reference or a client-side integration target, but not the open-source base (it is a vendor platform).
