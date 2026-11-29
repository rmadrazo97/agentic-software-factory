# Review A (correctness) — Identity draft v0

## Blockers

**1. The Keycloak path cannot run without a human (§4.3, §6).** S-301: delegation is preview and off by default; consent is "never stored permanently" (every login session); the delegated token has no refresh token; `act` is the actor *client*, not a per-run SPIFFE ID; audience and scopes come from the actor client's config; V2 exchange is internal-only (a client IdP's tokens need deprecated V1). Schedule and alert lanes have no user session. **Fix:** the service's grant table is the consent record; the broker mints tokens from it as a confidential client (RFC 8693 §2.1 requires client authentication). The run ID goes in a custom claim. Define `sub` for lanes with no person (the accountable human, F-003).

**2. Database credentials cannot be "injected at the proxy" (§0, §4.3).** OpenShell places credentials in HTTP headers, query or path [S-309]; database wire protocols are not covered, so an OpenBao lease must enter the sandbox. **Fix:** test databases are created inside the sandbox (no credential); otherwise say the lease enters the sandbox, test-only.

**3. Prefix revoke is not per run (§4.4).** Lease IDs are prefixed by the *request path* (`database/creds/<role>`), not by run, app or lane [S-294]. **Fix:** one OpenBao token per run (JWT auth, bound claims); revoking it revokes its leases [S-311]. The kill switch must also list GitHub tokens (revoke call or 1 h), Keycloak access tokens (no revocation chain [S-301]) and static proxy keys.

## Major

**4. "Sandbox holds only its SVID" breaks the draft's own rule.** A JWT-SVID is a bearer token; S-310 says keep it out of the agent process, and AIMS says the LLM must not reach the agent's credentials [S-291]. **Fix:** the proxy or supervisor outside the sandbox holds it (OpenShell pattern).

**5. "SPIRE attests the sandbox" has no source for our sandboxes.** Sources cover Unix, Kubernetes and Docker attestors [S-292]; the runtime defaults are E2B, `sbx` and Sprites microVMs. **Fix:** cite a per-provider attestation path, or make service-issued JWTs the default and SPIRE the Kubernetes option.

**6. Docker MCP Gateway is misdescribed (§2).** S-307: it injects declared secrets into MCP *server* containers; no placeholders; egress not denied by default; single vendor, no foundation. OpenShell matches but is 0.x with no named production users. **Fix:** default to Envoy `credential_injector` (the pattern in S-298; add a source record for Envoy); OpenShell as candidate; drop the Gateway from this row.

**7. "Every token names person and agent" is false.** Installation tokens act as `app[bot]` and carry no user; OpenBao leases carry neither [S-293, S-294]. **Fix:** say "every issue is recorded with both"; the service computes the intersection, or uses user-to-server tokens (8 h, native user ∩ app) [S-293].

**8. "Never more than the person who asked" contradicts F-005.** Propose-level people (support, sales) may have no repo access, yet their runs read the repo. **Fix:** levels bound write and merge reach; `Policy.apps`, `readers` and `dataBoundaries` bound reads.

**9. `apps.<name>.credentials` breaks the spec.** App fields are closed ("these are the only fields"); `via: openbao` violates rule 10 (capabilities, not vendors); `hosts` bypasses `ceilings.allowHosts` and the default `package-mirrors` egress. **Fix:** names only, mapped in service config; a `hosts` value must also pass the egress ceilings.

**10. `ceilings.credentials` is incomplete.** Ceilings are not per-lane in the spec; "named lanes" for production has no field. Unset means "no constraint": add a built-in default (none), a validation rule and a combine row (**intersect**).

**11. "Unless a person grants more" (§7) loosens Policy.** Levels come from the protected branch and only intersect. **Fix:** external agents stay at Propose; only a Policy change raises them. Same for §6: a grant can never exceed a ceiling.

**12. Merge authority is missing.** The spec says agent credentials cannot approve or merge always-human paths, and autonomous lanes never approve their own gates. **Fix:** run tokens get no merge or approve permission; the service merges under a separate identity after F-006 checks.

**13. MCP: Keycloak is not the AS for third-party servers.** Clients must use each server's own AS [S-299]. Keycloak's RFC 8707, CIMD and 2026-07-28 conformance are experimental; exchange lacks `resource`; ID-JAG is receive-only [S-301]. **Fix:** scope Keycloak exchange to our own MCP servers and APIs; third-party servers use their AS, with tokens held by the broker.

**14. The trifecta guard is too weak (§7).** Nearly every run reads private code and untrusted issue text; "no new egress" leaves existing channels open, and the cited exploit leaked through PR creation [S-305]. **Fix:** fixed allowlist, writes only to the run's own repos, no writes to public repos from runs with private readers.

**15. Solo profile breaks "only state is Postgres" (runtime §2).** OpenBao adds storage and unsealing on a 2 vCPU / 4 GB host. **Fix:** Solo uses in-sandbox test resources; OpenBao from Startup up.

## Minor

**16.** "None of 11 frameworks": Kagenti/Rossoctl issues SPIFFE IDs; two were not verified [S-298].
**17.** §6 cites nothing. AIMS says CIBA fits mid-run confirmation poorly and that approval must bind to an AS-issued grant [S-291]; A2A adds that it covers one operation only [S-306].
**18.** Audit fields omit AIMS's correlation ID, posture and remediation and "tamper-evident" [S-291].
**19.** OpenBao is OpenSSF **Sandbox**; GitLab comes from a news page, not the adopters list [S-311].
**20.** GitHub-signed commits need API commits with no custom author [S-312, partial read]; harnesses commit with git.
**21.** Okta, and Entra over SPIFFE, have no source.
**22.** Say the draft revises F-004 to "act *for*" (delegation) [S-300]. CI test credentials (GitHub OIDC [S-293]) are missing.
