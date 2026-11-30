# Identity and Access for Agents

> Final design, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q26 (S-291 to S-312). Fits F-003, F-005, F-006, F-008, the [factory-as-code spec](../factory-as-code/README.md), [runtime](../runtime/README.md) and [agent requests](../agent-requests/README.md). Revises F-004: runs act **for** the requester (delegation), not **as** them [S-300].

## Summary
Agents implement and test without stopping for a human, because **the sandbox holds no credentials and never asks for any**. The service starts every sandbox, so it knows which run is behind which egress proxy. It gives that proxy short-lived credentials, and the proxy adds them only on the endpoints each is registered for. Forge access stays in the service. Runs get **test credentials only**. We write no crypto and run no identity provider: tokens come from the forge, the proxy is Envoy, and larger clients plug in their IdP, secret store or SPIRE through standards. New surface: one Policy field, one credential registry, nine invariants.

## Service vs skill
**The service enforces** (ADR-0003) the invariants below, and owns the credential registry, the proxy, checkout, publishing and the audit record.

**Skills decide:** onboarding finds what an app needs to test and proposes credential names in its pull request. On a missing credential the run finishes what it can and raises a request. It never pauses to ask.

**Humans do once:** register each credential in the service and attest its class.

## The open-source base
| Job | Component | License · governance | Used from |
|---|---|---|---|
| Repo access | GitHub App installation tokens: 1 hour, narrowed per request to named repos and permissions [S-293] | Forge feature | Solo |
| Egress and injection | Envoy with `credential_injector`, the pattern Anthropic's agent guidance names [S-298] | Apache-2.0 · CNCF graduated [S-558] † | Solo |
| Broker | Glue inside the service: run → app → names → proxy. It mints and stores nothing itself | Ours, small | Solo |
| Secret values | Compose or Kubernetes secrets, or the client's secret store | Existing | Solo |
| Per-run database or cloud credentials | OpenBao dynamic secrets with leases [S-294, S-311] | MPL-2.0 · OpenSSF sandbox | Only when a password must enter the sandbox |
| People | Forge login, or the client's IdP over OIDC | Client's | Solo |
| Verifiable run identity | SPIFFE/SPIRE [S-292, S-310] | Apache-2.0 · CNCF graduated | Only when a third party must verify a run |

† Envoy is kept (owner, 2026-11-30; decision log, Round 7, L4). Envoy's own metadata marks the `credential_injector` filter `alpha` with `security_posture: unknown` [S-558], so it is not used before the spike below passes.

**Watch, not in the default path:** OpenShell (does this whole job, but 0.x and CNCF sandbox [S-309]); Keycloak token-exchange delegation (preview [S-301]); gitsign (not shown as verified on GitHub [S-312]); the IETF AIMS draft (early [S-291]). Infisical Agent Vault shows the same pattern but needs a paid licence [S-308]. OPA and OpenFGA stay cut: Policy is the rule.

**Rule:** we never install SPIRE, Keycloak or OpenBao for a client with nobody to patch, back up and unseal them.

## Identities
| Who | Identity | Notes |
|---|---|---|
| People | Forge or IdP login, mapped to levels by host teams (F-005) | No IdP of ours |
| Run | A row in the service's run table, named `spiffe://<factory>/app/<app>/run/<id>` | A name, not a token. The service resolves a run from the proxy it started, never from a claim a caller sends |
| Requester | The accountable human of the work item (F-003), also for schedule and alert lanes | Stamped by the service |
| Service | The GitHub App; its deployment credentials | Shown as `<app>[bot]` [S-293] |

- Levels decide whether a run starts and how far its change goes (F-005, F-006). Policy (`apps`, `readers`, `dataBoundaries`) bounds reads, not the requester's own repo access.
- Where SPIRE is used, the proxy holds the SVID, never the sandbox [S-310, S-291]. It lets a run call a model provider's API with no static key (shown for the Claude API [S-310]).

## How a run gets credentials
1. A work item is accepted. The accept screen lists the credential names the run will get. That is the consent: there is no grant table.
2. The service checks out the app and its `readers`, without `dataBoundaries.deny` paths. The sandbox has **no forge credential**.
3. The service starts one proxy per sandbox, outside it, and loads the model key and the credentials in `Policy.apps.<name>.credentials`. Sandbox networks cannot reach the broker.
4. The proxy is the only route out and the only resolver. The network denies the rest: UDP, direct IPv6, the cloud metadata address, tools that ignore proxy settings. For credentialed hosts the proxy ends TLS with a per-sandbox CA [S-308]; clients that pin certificates fail.
5. Each credential is bound to **host + method + path prefix**, and its hosts must also be in the runner's `allowHosts`. The proxy removes credential headers the sandbox sends, so an injected agent cannot bring an attacker's token.
6. The service takes the commits out of the sandbox and publishes them to the run's own branch and pull request. CI results and review comments reach the agent through a service tool.
7. The service renews credentials up to the run's timeout. Waiting stops the proxy, so injection ends; resume issues again (runtime, The run).

**Kill switch** (run, app or factory): stop the proxy. The sandbox held nothing, so all use ends. Then revoke the installation token and the run's OpenBao token, which revokes its leases [S-311].

## Testing credentials
- **First choice:** databases, queues and stubs boot inside the sandbox ([runtime](../runtime/README.md), Service vs skill). No credential.
- **Provider test keys** (payment, mail): injected by the proxy. They are long-lived secrets, so each has an owner and a rotation date.
- **Shared database or cloud outside the sandbox:** a wire protocol cannot be injected, so the password must enter the sandbox. Allowed only as a per-run OpenBao lease on a test resource, one OpenBao token per run [S-311]. This is the one exception to "the sandbox holds nothing". Not offered at Solo.
- **Class.** A human sets `test` or `production` at registration. The service runs fixed checks where it can (key prefix, host not on the production list) and records who attested. Runs never receive `production`.
- **Provider has no test mode:** record/replay stub, or a separate tenant with a spend cap. Otherwise that path is not tested autonomously.
- **Deploy is CI, after the gates,** with CI's own OIDC federation [S-293].

**CI is a credential path too:** a pull-request job runs agent-written code. Before an app gets an autonomous lane, onboarding checks that CI secrets and cloud OIDC trust are tied to the protected branch or a protected environment [S-293], that the App has no `workflows` or admin permission, and that a ruleset limits its pushes to `factory/**`. The same check holds four more fixed checks from [security](../security/README.md): jobs on `factory/**` branches get no secrets, a read-only token, no persistent self-hosted runner, and previews only behind a protected environment. It is the "CI credential check" of onboarding level 3.

## Agent to agent
- Inside the factory agents never call each other: the service passes work between runs.
- External agents enter through the MCP door as OAuth clients [S-299, S-306]. They stay at Propose; only a Policy change raises that. Their items follow the agent-raised invariants (no run except triage until a human accepts; triage is the only pre-accept reader and has no tools; never auto-merge) and their text is data.
- Third-party MCP servers use their own authorization server [S-299]. Their tokens are registered credentials like any other.

## Lethal trifecta
Nearly every run reads private code and untrusted text, so the third leg, sending data out, is fixed in advance [S-305]: nothing widens mid-run, the sandbox cannot write to the forge, and a run that mounts a private repo publishes to no public repo. Residual risk: allowed hosts remain a narrow channel.

## Attribution and audit
- The service, never the agent, stamps requester and agent. On publish it drops agent-written requester trailers and adds its own, with an opaque requester ID, not a name.
- Tokens do not name both parties: installation tokens act as the App [S-293]. Instead every **issue and injection is recorded** in the run log: run, agent, requester, credential name, endpoint, time, result, correlation ID (after the AIMS minimum [S-291]). The log is append-only, not tamper-evident, in v1.

## Service invariants
1. A run gets only the credentials listed for its app in the combined policies on the protected branch. Missing data means none.
2. Values never enter manifests, model context or logs. The sandbox holds no credential, except a per-run test lease for a non-HTTP resource.
3. Injection is bound to host, method and path. Credential headers from the sandbox are removed.
4. The proxy is the only way out. A credential never opens egress.
5. Runs never receive a `production` credential.
6. The sandbox has no forge credential. The service publishes only to the run's branch and pull request, and merges only after the F-006 checks. A run never approves or merges.
7. Credentials and egress are fixed at run start. Each credential ends at one hour or run end, whichever is first.
8. The requester's level is re-checked at every issue. If it is gone, the run waits and the digest asks for a new accountable person.
9. The service stamps identity; every issue and injection is recorded.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| People | GitHub login | Client's IdP over OIDC | Client's IdP |
| Run identity | Run table | Run table | SPIRE if the client has a platform team |
| Secret values | Compose secrets, on an encrypted disk, files readable by the owner only | Compose secrets or cloud secret manager | Client's store (Vault, OpenBao, cloud) |
| Test resources outside the sandbox | No | OpenBao leases, if someone operates it | Client's store |
| Extra to operate | Nothing: the proxy is started by the service | Nothing by default | Client, with our runbook |
| Production credentials for runs | None | None | None |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| SPIRE, Keycloak, OpenBao as defaults | A, B, C | Cut from the default path; opt-in by need | The service starts the sandbox, so nothing needs attesting; Solo cannot operate them |
| Built-in broker vs "proven open source" | B, C | Glue only; values in Compose or Kubernetes secrets, not our own encrypted table | No crypto of ours |
| OpenShell, Keycloak delegation, Docker MCP Gateway | A, B, C | Watch list; Envoy is the proxy | Pre-1.0 or preview; the Gateway does a different job [S-307] |
| Keycloak path needs a user session | A | No token exchange in v1; consent is the accepted item | Schedule lanes have no session [S-301] |
| Grant table, CIBA pause, renewals | B, C | Cut. Accept screen lists names; missing credential → raise | Safe without it once production credentials are out |
| Hidden credential can still be misused | C | Endpoint binding; strip sandbox auth headers | Safety; overrides B's host-only binding |
| SVID in the sandbox; unattested Solo | A, C | No token in the sandbox; run resolved from the run table | Nothing to steal |
| Egress below HTTP | C | Network default-deny; proxy is the only route | Safety |
| Database credentials "injected" | A, B | In-sandbox first; else per-run test lease, stated exception | Wire protocols cannot be injected |
| Prefix revoke | A | Stop the proxy; revoke per-run tokens | Lease prefixes are paths, not runs [S-294] |
| Trifecta guard, GitHub writes, forged trailers, merge authority | A, C | The service checks out and publishes; the sandbox has no forge credential | One rule closes four findings and respects `dataBoundaries.deny` |
| CI as a second sandbox | C | Onboarding precondition for autonomous lanes | The workflow file is unchanged, so path protection does not help |
| "Test" is only a name | C | Class set and attested at registration; fixed checks | The service cannot tell keys apart alone |
| `apps.credentials` block, `ceilings.credentials` | A, B | One field: `Policy.apps.<name>.credentials`, intersect, default none | No vendor in manifests; a run-time gate like `triggers` |
| "Never more than the requester" | A, B | Levels bound start and merge reach; Policy bounds reads | Fits F-005 |
| External agents "granted more" | A | Propose only; Policy raises | Nothing loosens outside the protected branch |
| Production credentials for named lanes | B, C | None for runs in v1 | Deploy is CI |
| Requester leaves; lease ends mid-run | C | Level re-checked at issue; renew to timeout | Thinnest fix |
| GitLab, Bitbucket | C | GitHub only in v1. Same design later: the token stays in the service. Token lifetimes need a source record | Not verified |
| Misread sources (S-298, S-307, S-311, S-312, "every token") | A | Corrected | Kagenti does issue SPIFFE IDs [S-298] |
| Audit store, gitsign, A2A mTLS, OPA | B | Run log; rest cut or watched | No second store |

## Follow-ups
Runtime: the sandbox adapter must force all traffic through the proxy. Spike: Envoy TLS handling and per-path injection on the laptop and microVM providers. The spike must test the alpha `credential_injector` filter against a hostile sandbox (an untrusted downstream) before use [S-558].

## Open questions
Closed in the [decision log](../decisions/README.md).
