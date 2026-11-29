# HashiCorp Vault and OpenBao: dynamic secrets, leases and revocation

> **Source record**
> - **ID:** S-294
> - **Author / org:** HashiCorp/IBM (Vault docs); OpenBao project (Linux Foundation / OpenSSF)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** docs current at retrieval
> - **URL:** https://developer.hashicorp.com/vault/docs/concepts/lease (+ https://developer.hashicorp.com/vault/docs/secrets/databases, https://openbao.org/, https://github.com/openbao/openbao, https://github.com/hashicorp/vault LICENSE)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (lease and database pages read via fetch summaries, lease quotes checked against downloaded HTML; OpenBao homepage read; OpenBao docs on its own SPIFFE or agent features not read)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (Vault docs copyrighted; OpenBao code MPL-2.0)

## Summary
Vault's model for non-identity secrets is **dynamic secrets with leases**: instead of storing a database password or cloud key, Vault creates a fresh credential per request (e.g. a temporary database user), attaches a lease with a TTL, requires renewal, and revokes it at expiry or on demand, including **prefix revocation** of every credential issued from a path during an incident. Unique per-consumer credentials make audit attribution possible down to "which instance ran this SQL". OpenBao is the community fork of Vault under the Linux Foundation's OpenSSF, MPL-2.0 licensed, offering the same dynamic-secret model; Vault itself has been under the Business Source License since 1.15. For a factory this is the piece that turns an agent's short-lived identity into short-lived *resource* credentials (DB users, cloud keys) for test environments.

## Detailed notes

### Leases (Vault concepts)
- Every dynamic secret and every `service` token has a lease: duration + renewability. Vault promises validity for the TTL; after that it may revoke.
- All dynamic secrets must have a lease, forcing consumers to check in regularly; KV secrets have no leases.
- Reads return a `lease_id`; `vault lease renew` / `revoke`.
- Renewal `increment` counts from now (can shorten a lease); backends may cap or ignore it, so check the response.
- Revocation invalidates immediately and blocks renewals; e.g. revoking an AWS lease deletes the AWS keys. Unrevocable leases are possible if the backend fails.
- **Prefix revocation:** lease IDs start with the request path, so `vault lease revoke -prefix aws/` kills every AWS credential issued; intended for intrusion response.
- Stated benefits: more useful audit logs (regular check-ins), easier rotation, fast cleanup after compromise.

### Database secrets engine
- `database/creds/<role>` creates a new DB user on demand from role statements; defaults: 1-hour TTL, 24-hour max TTL.
- Dynamic roles = new temporary users; static roles = Vault rotates the password of one existing user on a schedule (default 24 hours).
- Each consumer gets unique credentials, so suspicious queries trace to a specific service instance by SQL username.

### OpenBao
- "Fork of Vault managed by the Linux Foundation's OpenSSF"; LF Projects series; OpenSSF Sandbox project; community-led, open governance.
- Dynamic secrets for systems such as Kubernetes and SQL databases, revoked automatically at lease expiry.
- **Adoption evidence (checked 2026-11-29):** license MPL-2.0 (repo LICENSE); OpenSSF mailing lists and Scorecard/Best Practices badges in README; release cadence from git tags: two maintained lines, v2.7.x and v2.6.x, patched together roughly monthly (v2.7.1/v2.6.4 2026-10-01, v2.7.2/v2.6.5 2026-10-26, v2.7.3/v2.6.6 2026-11-19). No ADOPTERS file in the repo; production users not verified.
- **Vault license:** the repository LICENSE is the Business Source License (Licensor: IBM; Licensed Work: Vault 1.15.0 or later), i.e. source-available, not OSI open source. Vault's SPIFFE auth method (1.21) and SPIFFE secrets engine (2.0) are Enterprise features (see S-292).

## Key quotes
- "Vault promises that the data will be valid for the given duration, or Time To Live (TTL)." (Lease concepts)
- "When a lease is revoked, it invalidates that secret immediately and prevents any further renewals." (Lease concepts)
- "Lease IDs are structured in a way that their prefix is always the path where the secret was requested from." (Lease concepts)
- "fork of Vault managed by the Linux Foundation's OpenSSF" (openbao.org)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q26 brief: Vault/OpenBao dynamic secrets give short-lived, revocable credentials | Per-request credentials with leases, TTL (DB default 1 h / max 24 h), renewal, revocation and prefix revocation | ✅ confirmed |
| User direction: build on a proven open-source project | OpenBao is MPL-2.0 under OpenSSF; Vault is BSL (not open source) | ⚠️ differs (choose OpenBao, not Vault, if "open source" is a requirement) |

## Relevance to our framework
- **(a) Identity and attribution:** lease IDs and per-run credentials give per-run attribution in the target system (DB username, cloud principal) — encode run ID in the generated username/role session name.
- **(b) Short-lived credentials:** the factory's credential broker should be OpenBao: authenticate with the run's SVID/OIDC token (JWT/OIDC or cert auth), read dynamic creds for the client's *test* environments, TTL ≤ run budget, and revoke by prefix (`<client>/<run-id>/`) when the run ends or is killed.
- **(c) OBO and consent:** Vault/OpenBao policies are per authenticated identity; OBO must come from the identity layer (token exchange), not from Vault.
- **(d) Agent-to-agent:** not covered.
- **(e) Secrets out of context:** the broker, not the agent, reads secrets; hand them to a credential-injecting proxy or a short-lived file mount outside model context. Prefix revocation is the kill switch for a misbehaving run.
- **Maturity:** Vault dynamic secrets are long-established; OpenBao is an OpenSSF Sandbox project with steady releases but unverified production adopter list.
