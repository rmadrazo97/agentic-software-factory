# Identity and Access for Agents — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Research: Q26 (S-291 to S-312) · Extends: [factory-as-code spec](../factory-as-code/README.md), [runtime](../runtime/README.md), F-004 (act as the requester), F-005 (levels), F-006 (merge tiers)

## In one paragraph
Agents must implement and test **without stopping to ask for credentials**, yet never hold a long-lived secret. We do it with **proven open-source parts, not our own crypto**: every run gets its own workload identity (SPIFFE, issued by SPIRE) [S-291, S-292, S-310]; the factory service **exchanges** that identity for short-lived, narrowly scoped credentials (GitHub App tokens, OpenBao dynamic secrets, OAuth token exchange through Keycloak) [S-293, S-294, S-300, S-301]; and those credentials are **injected at an egress proxy**, so the sandbox and the model never see them [S-309, S-307]. Every token names both the **person the run works for** and the **agent acting** [S-300, S-296]. People consent **once per scope**, as a grant the service holds, not per action; anything beyond a grant pauses the run and asks through the "Needs you" digest.

## 1. What the frameworks and platforms do
- None of 11 agent frameworks surveyed gives the agent its own identity; they use MCP authorization (OAuth 2.1) or their own token stores [S-298, S-299].
- The platforms that do (Microsoft Entra Agent ID, AWS AgentCore, Google Cloud) converge on: one identity per agent, a human sponsor, the user as subject and the agent as actor, short-lived credentials, a token vault keyed to agent + user [S-296, S-297].
- The IETF draft (AIMS) states the same shape on open standards: SPIFFE/WIMSE IDs, OAuth with both parties in the token, the LLM never sees credentials, minimum audit fields [S-291].
So we adopt the platforms' shape on the open standards, with open-source defaults.

## 2. The open-source base
| Job | Default | License · governance | Evidence of use |
|---|---|---|---|
| Run identity | **SPIFFE / SPIRE** | Apache-2.0 · CNCF graduated | GitHub, Netflix, Uber; Claude API accepts JWT-SVIDs [S-292, S-310] |
| Delegation, OAuth, MCP auth | **Keycloak** | Apache-2.0 · CNCF incubating | CERN, HPE; token exchange with "AI agent" delegation (preview) [S-301] |
| Secrets with leases | **OpenBao** (Vault fork) | MPL-2.0 · OpenSSF | GitLab, NVIDIA; Vault itself is BSL [S-294, S-311] |
| Repo access | **GitHub App** installation tokens (forge-native) | — | ≤ 1 h, named repos and permissions [S-293] |
| Credential-injecting proxy | **Candidate:** NVIDIA OpenShell (pinned) or Docker MCP Gateway | Apache-2.0 · CNCF sandbox (0.x) / MIT | Placeholders in sandbox, real secret added for approved endpoints [S-309, S-307] |

**Standards are the contract; these are defaults.** A client that already runs Entra, Okta or Vault plugs in through the same standards (OIDC, RFC 8693, SPIFFE) (ADR-0002).

## 3. Identities
| Who | Identity | Source |
|---|---|---|
| People | Client's IdP login (OIDC) | Existing IdP, or Keycloak |
| Runs | `spiffe://<factory>/app/<app>/lane/<lane>/run/<id>`, minted per run, never reused | SPIRE attests the sandbox |
| Factory service | Its own SPIFFE ID | SPIRE |

Agents are **not** standing accounts. A role (Agent file) is a template; the identity is the run.

## 4. How a run gets credentials (no human in the loop)
1. The service starts a run for an accepted work item. The **requester** (accountable human, F-003) and the **agent** are stamped on it.
2. The run's **effective rights = requester's level (F-005) ∩ Agent/Runner ceilings ∩ Policy**. Never more than the person who asked.
3. The sandbox holds only its SVID. When it calls out, the **egress proxy** asks the service's broker for the target's credential:
   - repo → GitHub App token for the run's repos only, ≤ 1 h;
   - database, cloud, queue → OpenBao dynamic secret, leased to the run;
   - MCP server or internal API → Keycloak token exchange: `sub` = requester, `act` = run, audience = that one server; never passed on [S-299, S-300].
4. All leases end when the run ends; one prefix revoke (run, app, lane, factory) is the kill switch [S-294].

## 5. Testing without production secrets
- Autonomous lanes get **test credentials only**: per-run database branches or seeded containers, provider sandbox keys, generated test users. Production credentials exist only for named lanes and need a human grant.
- Apps declare what credentials they need by **name and scope**, never value:
```yaml
# factory.yaml → apps.web
credentials:
  - name: db-test        # OpenBao role; leased per run
    via: openbao
    role: web-test-db
  - name: stripe-test    # static test key, injected by the proxy for api.stripe.com only
    via: proxy
    hosts: [api.stripe.com]
```
- Policy adds a ceiling: `ceilings.credentials` (names a lane may use; **intersect**). Manifests still carry no secret values.

## 6. Consent: grant once, ask only when needed
- A **grant** = requester + scope + targets + expiry, held by the service (Keycloak consent or the service's grant table). Accepting a work item grants the scopes its lane needs for that item.
- Beyond the grant, the run **pauses durably** (F-011) and the ask goes to the digest; approval is asynchronous (the CIBA pattern), not a chat click.
- Grants expire; long programs renew through the digest.

## 7. Agent-to-agent trust
- Inside the factory agents never call each other directly; the service passes work between runs, so trust is the service's.
- External agents (A2A, other MCP clients) authenticate with OAuth or mTLS [S-306] and enter as **requesters at Propose level** unless a person grants more. Their input is untrusted data.
- Lethal-trifecta guard: a run that read private data and untrusted input gets no new egress [S-305].

## 8. Attribution and audit
- Commits go through the GitHub App API (signed and verified by GitHub) with a trailer naming the requester [S-312]; gitsign on other forges.
- Every credential issue and use is logged with the AIMS minimum fields: run, agent, requester, target, scope, time, result [S-291].

## 9. Size profiles
| Size | What runs |
|---|---|
| Solo | GitHub App + OpenBao in the same Compose file; run identity issued by the service in SPIFFE format; GitHub login |
| Startup / SMB | + SPIRE, + Keycloak (or the client's IdP) |
| Enterprise | Client's IdP (Entra Agent ID, Okta) and secret store, through the same standards |

## 10. Open questions
- Is OpenShell (0.x) acceptable, or do we wait and use a plain proxy (Envoy) with our broker?
- Do we need OPA or OpenFGA for per-call policy in v1, or is our Policy file enough? [S-302, S-303, S-304]
- Keycloak delegation re-asks consent per session and gives no refresh token [S-301]: is the service's grant table the better home for long runs?
- Is SPIRE too heavy for Solo, or is service-issued SPIFFE JWT enough until Startup?
