# Review C — real world and safety (identity draft v0)

> 2026-11-29 · Basis: the draft, three specs, F-005, F-006, Q26 source records. No web checks run; the GitLab/Bitbucket token facts in blocker 9 are from memory and need a source record.

**Verdict:** the shape is right, but the draft treats "the model never sees the secret" as the control. An injected agent does not need the secret, only the proxy that uses it.

## Blockers

**1. Hiding the credential does not stop its misuse.**
Scenario: an issue comment injects the run. It calls `api.stripe.com` through the proxy, which adds the real credential. Binding by host allows every endpoint.
Fix: bind each credential to host + method + path prefix; the proxy strips any `Authorization` header the sandbox sends (otherwise the agent pushes code to an attacker's repo with an attacker's token).

**2. CI is a second sandbox with no proxy.**
Scenario: the agent edits a test or a `package.json` script. The PR's CI job runs it with repo secrets and cloud OIDC. Protecting `.github/**` does not help: the workflow is unchanged.
Fix: agent branches get no CI secrets (treat as forks, or use protected environments); cloud OIDC trust pinned to the protected branch; the App never gets `workflows` or admin permissions; a ruleset limits its pushes to `factory/**`.

**3. The broker trusts whoever holds the SVID, and Solo has no attestation.**
Scenario: in Solo the service issues a SPIFFE-format JWT. If it sits in the sandbox, an injected run reads it and asks the broker directly for raw credentials.
Fix: the SVID never enters the sandbox. One proxy per sandbox, outside it, holds the identity. The broker is unreachable from sandbox networks and resolves the run from the service's run table, never from a claim the caller sends.

**4. Egress control is undefined below HTTP.**
Scenario: DNS tunnelling, UDP, IPv6, the cloud metadata address, a tool that ignores `HTTP_PROXY`.
Fix: default-deny at the network layer; the proxy is the only route and resolver; block UDP and `169.254.169.254`; cert-pinned clients fail, never bypass.

**5. The trifecta guard is too weak.**
Scenario: almost every run reads private code and untrusted text. "No new egress" leaves GitHub writes open: enough to exfiltrate.
Fix: once tainted, writes are limited to the run's own branch and PR; no comments elsewhere, no production-class credential.

**6. "Test" is only a name.**
Scenario: `stripe-test` holds a live key; `web-test-db` points at production; the provider has no sandbox mode.
Fix: a human sets each credential's class (test or production) in the service, not the manifest. Onboarding verifies it (key prefix `sk_test_`, database host not on the production list) and records who attested. No sandbox mode: record/replay stub by default, or a separate tenant with a spend cap; otherwise the lane is not autonomous. Static keys are long-lived secrets: say so and set a rotation date.

**7. Solo cannot run this stack, and the draft contradicts the runtime spec.**
Scenario: the VPS reboots at 3 a.m.; OpenBao comes up sealed; every run stalls until the founder finds unseal keys. Runtime says the only state is Postgres; OpenBao adds a second store to back up and upgrade.
Fix: Solo gets a built-in broker: credentials encrypted in Postgres, key from the host or a cloud KMS.

**8. Preview software sits in the default path.**
Scenario: OpenShell is 0.x with weekly releases and an experimental SPIRE API [S-309]; Keycloak delegation is a one-month-old preview and RFC 8707 is experimental [S-301].
Fix: v1 uses only GA parts: a plain proxy (Envoy) with our broker, standard RFC 8693 exchange, the service's grant table as the consent record. OpenShell and Keycloak delegation become adapters, promoted after shadow use.

**9. Expiry, renewal and other forges are not designed.**
Scenarios: a lease ends mid-migration; a grant expires in week 3 and Solo's weekly digest leaves the run paused for days; the requester leaves mid-run; GitLab and Bitbucket have no one-hour App token (theirs are day-granular or non-expiring).
Fix: the broker renews leases up to the run timeout; pause revokes, resume re-issues; renewal asks go out at 80% of grant life by direct notification; the requester's level is re-checked at every issue. Other forges: token held only by the proxy, rotated daily, documented as weaker.

**10. Trailers and consent.**
Scenario: the agent writes the commit message, so it can forge the requester trailer; names become permanent in public repos; public Rekor leaks identities [S-312]. One-click accept silently grants credential scopes.
Fix: the service adds the trailer and removes agent-written ones; use an opaque requester ID; the accept screen lists the scopes. Items from external agents follow the agent-raised invariants (no run until a human accepts, never auto-merge).

## Defaults per size

| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Run identity | Service-issued, held by the proxy | Same | SPIRE if the client has a platform team |
| Secrets | Built-in broker on Postgres | Built-in, or the client's cloud secret manager | Client's Vault/OpenBao or cloud store |
| People | GitHub login | Client's IdP (Google, Entra) over OIDC | Client's IdP; no Keycloak unless they already run it |
| Operated by | Nobody: nothing extra to run | Us or the client | Client, with our runbook |
| Production credentials | None in v1 | Named lane, human grant | Named lane, human grant |

Rule: we never install SPIRE, Keycloak or OpenBao for a client with nobody to patch, back up and unseal them.
