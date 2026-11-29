# Review B (thinness) — Identity and Access draft v0

> 2026-11-29 · Reviews [v0](v0.md) against the [spec](../../factory-as-code/README.md), [runtime](../../runtime/README.md) and ADR-0003.

## Verdict
The shape is right: short-lived, scoped, injected outside the sandbox, attributed to requester and run. The draft is too heavy: five components, three new spec concepts and a consent system, where **one proxy, one Policy field and eight invariants** do the job. The service starts every sandbox, so it already knows which run is behind which proxy. That removes most of the stack.

## Smallest design
1. The egress proxy that already enforces `allowHosts` also injects credentials. No second component.
2. The service is the broker. It maps run → app → allowed credential names and hands the proxy values with a TTL.
3. Revoking is "stop injecting": the sandbox never held the secret.
4. Consent is the accepted work item. Nothing else is asked.

## Components per size
| Size | Needs | Not needed |
|---|---|---|
| Solo | GitHub App; egress proxy; secrets given to the service at start (Compose secrets); GitHub login | SPIRE, Keycloak, OpenBao |
| Startup / SMB | Same. Add OpenBao **only** when a run must reach a shared resource outside the sandbox (cloud account, shared staging database) | SPIRE, Keycloak |
| Enterprise | Client's IdP (OIDC) and secret store behind one adapter; SPIRE if they already run it | Our own defaults |

New running components at Solo: **zero**.

## Cut
| Cut | Why |
|---|---|
| **SPIRE in v1** | Attestation proves which workload is calling. The service created the sandbox and owns its proxy, so it knows. Keep the SPIFFE ID *format* for the run ID; add SPIRE when a third party must verify a run without trusting the service [S-310 notes its running cost for small installs] |
| **Keycloak** | Delegation is preview, re-asks consent per session and has no refresh token [S-301]. People already log in through the host (spec: host teams). `sub`/`act` tokens need a downstream API that checks `act`; defer until a client has one |
| **OpenBao as a default** | Test databases boot inside the sandbox (runtime §5) and need no credential. Static test keys fit Compose or Kubernetes secrets |
| **OpenShell** | 0.x, weekly releases, key features experimental [S-309]. Use Envoy (`credential_injector`, [S-298]) or the sandbox provider's own injection, behind the existing sandbox adapter |
| **OPA, OpenFGA** | The spec already cut the rule engine: Policy is the rule |
| **Grant table, CIBA pause, renewals** | Duplicates work-item acceptance (F-008) and levels (F-005). A run that lacks a credential stops and raises a request; a person changes the policy by pull request |
| **`apps.<name>.credentials` block** | `via: openbao` puts a vendor in a manifest (rule 10). `hosts` duplicates `allowHosts`. The spec says manifests have no secret fields |
| **`ceilings.credentials`** | Ceilings are not per lane, and with no setting to bound there is nothing to cap |
| **"Rights = requester level ∩ ceilings ∩ Policy"** | Levels decide whether a run starts, not credential scope. Repo scope already follows `Policy.apps.readers` |
| **Production credentials for "named lanes"** | Runs implement and test. Deploy is CI after the gates, with CI's own OIDC federation [S-293] |
| **Trifecta taint guard** | Replace with invariant 6: nothing widens mid-run. No taint tracking |
| **A2A, mTLS for external agents** | The MCP door's OAuth already admits them as requesters; unknown users get Propose (spec) |
| **gitsign** | 0.x and shown "Unverified" on GitHub [S-312]. Other forges are deferred |
| **Separate audit store** | Run log, as in agent requests |

## Keep
- GitHub App tokens: ≤ 1 h, named repos, forge-native.
- Injection at the proxy; placeholders only in the sandbox.
- Test-only credentials for runs.
- Requester and agent stamped by the service; commit trailer.
- Standards as the seam (OIDC, SPIFFE ID format).

## Minimal spec delta
One field, following the `tools` pattern (names registered in the service):

```yaml
# .factory/policies/<name>.yaml
spec:
  apps:
    web:
      triggers: [backlog, request]
      readers: []
      credentials: [stripe-test, staging-db]   # new
```

| Field | Combine | Default |
|---|---|---|
| `Policy.apps.<name>.credentials` | **intersect** | none |

- It is a run-time gate like `triggers`, not a ceiling. No Factory, Agent or Lane field. No `grants`.
- Repo token and model key are implicit: every run needs both, and their scope is derived (invariant 4).
- What a name means (hosts, header, where the value lives, TTL) is service configuration, like tool and door registration. An unregistered name fails apply.

## Invariants (the service enforces)
1. A run gets only the credentials listed for its app in the combined policies, read from the protected branch. Missing data means none.
2. Values never enter manifests, prompts, model context or run logs. HTTP credentials are added at the proxy, only for the credential's registered hosts.
3. A credential never opens egress: its hosts must also pass `allowHosts`.
4. The repo token covers the run's app (contents and pull requests) and its `readers` (read only). It can never approve, merge or change always-human paths.
5. Every credential ends at one hour or at run end, whichever is first. A stopped run gets nothing more.
6. Credentials and egress are fixed at run start. Nothing widens mid-run.
7. The service stamps requester and agent on the run, the commit trailer and the log. The agent cannot set them.
8. Each issue and injection is logged: run, agent, requester, name, host, time, result.

## Skill or config, not service
- **Onboarding skill:** finds which credentials an app needs, prefers a seeded database inside the sandbox, proposes names in the onboarding pull request.
- **`raise` skill:** what to do when a credential is missing.
- **Service config:** registration, secret-store adapter, TTLs, rotation runbook.
- **"Test only" is a human duty at registration.** The service cannot tell a test key from a production key; say so in the design.

## Risks to check before final
- Injecting into HTTPS needs the proxy to end TLS (a CA trusted in the sandbox). Not verified in the sources.
- Non-HTTP credentials (database wire protocols) cannot be injected. They must enter the sandbox, so they must be per-run leases. This is the one real case for OpenBao, and the draft's "sandbox never sees them" is wrong for it.
