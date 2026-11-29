# Review B (thinness) — Identity and Access draft v0

> 2026-11-29 · [v0](v0.md) against the [spec](../../factory-as-code/README.md), [runtime](../../runtime/README.md), ADR-0003.

## Verdict
The shape is right; the draft is too heavy. Five components, three spec concepts and a consent system shrink to **one proxy, one Policy field and eight invariants**, because the service starts every sandbox and so already knows which run is behind which proxy.

## Smallest design
1. The egress proxy that already enforces `allowHosts` also injects credentials.
2. The service is the broker: run → app → allowed credential names → values with a TTL, handed to the proxy.
3. Revoking is "stop injecting": the sandbox never held the secret.
4. Consent is the accepted work item.

## Components per size
| Size | Needs | Not needed |
|---|---|---|
| Solo | GitHub App; egress proxy; secrets given to the service at start (Compose secrets); GitHub login | SPIRE, Keycloak, OpenBao |
| Startup / SMB | Same. OpenBao **only** when a run must reach a shared resource outside the sandbox (cloud, staging database) | SPIRE, Keycloak |
| Enterprise | Client's IdP (OIDC) and secret store behind one adapter; SPIRE if they already run it | Our own defaults |

## Cut
| Cut | Why |
|---|---|
| **SPIRE in v1** | The service created the sandbox and owns its proxy, so nothing needs attesting. Keep the SPIFFE ID *format*; add SPIRE when a third party must verify a run without trusting the service. Its running cost is high for small installs [S-310] |
| **Keycloak** | Delegation is preview, re-asks consent per session and has no refresh token [S-301]. People log in through the host (spec: host teams). Defer `sub`/`act` tokens until a client has an API that checks `act` |
| **OpenBao as a default** | Test databases boot inside the sandbox (runtime §5), needing no credential. Static test keys fit Compose or Kubernetes secrets |
| **OpenShell** | 0.x, weekly releases, key features experimental [S-309]. Use Envoy `credential_injector` [S-298] behind the existing sandbox adapter |
| **OPA, OpenFGA** | The spec cut the rule engine: Policy is the rule |
| **Grant table, CIBA pause, renewals** | Duplicates work-item acceptance (F-008) and levels (F-005). A run lacking a credential raises a request; a person changes the policy by pull request |
| **`apps.<name>.credentials` block** | `via: openbao` puts a vendor in a manifest (rule 10); `hosts` duplicates `allowHosts` |
| **`ceilings.credentials`** | Ceilings are not per lane; with no setting there is nothing to cap |
| **"Rights = requester level ∩ ceilings ∩ Policy"** | Levels decide whether a run starts. Repo scope already follows `Policy.apps.readers` |
| **Production credentials for "named lanes"** | Runs implement and test. Deploy is CI after the gates, with CI's own OIDC [S-293] |
| **Trifecta taint guard** | Invariant 6 instead: nothing widens mid-run |
| **A2A, mTLS for external agents** | The MCP door admits them as requesters; unknown users get Propose (spec) |
| **gitsign** | 0.x, shown "Unverified" on GitHub [S-312]. Other forges deferred |
| **Audit store** | Run log, as in agent requests |

## Keep
GitHub App tokens (≤ 1 h, named repos); injection at the proxy; test-only credentials; requester and agent stamped by the service; commit trailer; standards as the seam.

## Minimal spec delta
One field; names are registered in the service, like `tools`:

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

- A run-time gate like `triggers`. No Factory, Agent or Lane field. No `grants`.
- Repo token and model key are implicit: every run needs both.
- What a name means (hosts, header, value location, TTL) is service configuration, like tools. An unregistered name fails apply.

## Invariants (the service enforces)
1. A run gets only the credentials listed for its app in the combined policies on the protected branch. Missing data means none.
2. Values never enter manifests, model context or logs. The proxy adds them only for the credential's registered hosts.
3. A credential never opens egress: its hosts must also pass `allowHosts`.
4. The repo token covers the run's app (contents, pull requests) and its `readers` (read only). It never approves, merges or changes always-human paths.
5. Every credential ends at one hour or run end, whichever is first.
6. Credentials and egress are fixed at run start. Nothing widens mid-run.
7. The service, never the agent, stamps requester and agent on the run, commit trailer and log.
8. Each issue and injection is logged: run, agent, requester, name, host, time, result.

## Skill or config, not service
- **Onboarding skill:** finds what an app needs, prefers a seeded database inside the sandbox, proposes names in the onboarding pull request.
- **`raise` skill:** what to do when a credential is missing.
- **Service config:** registration, secret-store adapter, TTLs, rotation.
- **"Test only" is a human duty at registration:** the service cannot tell a test key from a production key.

## Risks to check before final
- Injecting into HTTPS needs the proxy to end TLS (a CA trusted in the sandbox). Not verified in the sources.
- Non-HTTP credentials (database wire protocols) cannot be injected. They enter the sandbox, so they must be per-run leases: the one real case for OpenBao. The draft's "never sees them" is wrong here.
