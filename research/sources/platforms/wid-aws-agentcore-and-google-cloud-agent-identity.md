# Hyperscaler agent identity services: AWS Bedrock AgentCore Identity and Google Cloud Agent Identity

> **Source record**
> - **ID:** S-297
> - **Author / org:** Amazon Web Services (AgentCore developer guide); Google Cloud (IAM documentation)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** docs current at retrieval; Google page last updated 2026-11-17
> - **URL:** https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/identity.html (+ https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/key-features-and-benefits.html, https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/identity-terminology.html, https://docs.cloud.google.com/iam/docs/agent-identity-overview)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (AWS feature and terminology pages read in full; workload-access-token API pages not read; Google overview downloaded and quotes checked, its delegation-architecture and audit-log pages not read; Google launch stage not stated on the page)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (vendor documentation; we keep notes and short quotes)

## Summary
Both hyperscalers now ship a managed identity layer for agents, and they converge on the same shape. **AWS AgentCore Identity** keeps an agent identity directory (workload identities with ARNs), a KMS-encrypted **token vault** holding OAuth tokens and API keys bound to a specific agent + user pair, 2LO (client credentials) and 3LO (authorization code with user consent) flows with prebuilt providers (GitHub, Google, Slack, Salesforce, Jira), an "agent access token" carrying both workload and user identity, and SDK decorators (`@requires_access_token`, `@requires_api_key`) that inject credentials so secrets never live in agent code. **Google Cloud Agent Identity** gives every deployed agent a SPIFFE ID and a 24-hour auto-renewed X.509 certificate from a Google-managed CA, binds access tokens to that certificate (mTLS, plus DPoP via Agent Gateway), brokers user-delegated OAuth through an "auth manager", and logs both agent and delegating user. Unlike service accounts, Google agent identities cannot be impersonated or have long-lived keys.

## Detailed notes

### AWS Bedrock AgentCore Identity
- **Directory:** agent identities are workload identities with agent attributes; ARN like `arn:aws:bedrock-agentcore:region:account:workload-identity/directory/default/workload-identity/<agent>`; directory works like a Cognito user pool as a unit of governance; same identity regardless of hosting (AgentCore Runtime, self-hosted, hybrid).
- **Token vault:** stores OAuth tokens, OAuth client credentials and API keys; KMS (customer- or service-managed) encryption; credentials retrievable only with verifiable workload identity proof, and only by "the specific agent and user combination that originally obtained them"; every access validated independently "to protect end-user data from malicious or misbehaving agent code".
- **Flows:** 2LO (machine-to-machine) and 3LO (user consent); built-in providers for Google, GitHub, Slack, Salesforce, Atlassian; custom OAuth providers; hosted **consent portal** keeps the OAuth flow server-side for Gateway.
- **Agent access token:** AWS-signed token containing both workload and user identity, produced via token exchange, so downstream services can authorize on both ("identity propagation").
- **SDK:** `@requires_access_token` / `@requires_api_key` retrieve and inject credentials; on missing consent the SDK returns an authorization URL. Strands Agents is the framework used in AWS's AgentCore Identity tutorials (search-result evidence only).
- **Audit:** "All operations are logged with detailed context"; stated benefit: no secrets embedded in agent code or config.
- Also MCP-aware: MCP servers act as OAuth resource servers to agents and as OAuth clients downstream.

### Google Cloud Agent Identity
- Per-agent cryptographic identity based on SPIFFE; supported on Agent Runtime (Vertex AI Agent Engine), Gemini Enterprise, Cloud Run, GKE. Works with Agent Registry and Agent Gateway.
- **IDs:** `spiffe://TRUST_DOMAIN/resources/SERVICE/RESOURCE_PATH`; IAM principal `principal://...`; trust domain `agents.global.org-<ORG_ID>.system.id.goog` (or per project). Roles are granted to the agent principal or a principalSet of agents.
- **Credentials:** X.509 certs valid 24 hours, auto-renewed, chained to a Google-managed root; Google access tokens and OIDC ID tokens. Default Google-managed Context-Aware Access policy enforces mTLS and DPoP binding; access tokens bound to the agent's certificate so stolen tokens can't be replayed elsewhere.
- **Versus service accounts:** not shared by default, can't be impersonated, no long-lived keys.
- **Delegation:** three contexts (user, agent, delegated); delegated access via scoped 3LO tokens brokered by **Agent Identity auth manager** (sign-in, consent, admin view/revoke of end-user grants); auth providers for 3LO, 2LO, API keys, basic auth (discouraged).
- **Audit:** records both the agent and the delegating user.
- **Lifecycle caveats:** deleting an agent leaves its IAM bindings as inactive grants (manual cleanup); redeploying creates a new principal, so grants don't carry over.

## Key quotes
- "The token vault ensures credentials can only be accessed by the specific agent and user combination that originally obtained them." (AWS terminology)
- "An AWS-signed token that contains both workload identity and user identity information" (AWS terminology, agent access token)
- "Each X.509 certificate is valid for 24 hours, and Google Cloud automatically keeps it current to maintain security." (Google overview)
- "can't be impersonated, and don't allow developers to generate long-lived service account keys." (Google overview)
- "Deleting an agent doesn't remove the IAM bindings that reference its principal." (Google overview)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q26 brief: AWS Bedrock AgentCore Identity and Google Cloud agent identity are new agent identity products | Both exist and are documented; Google's is SPIFFE-based with 24 h certs; AWS uses workload identities + token vault | ✅ confirmed |
| S-259: secrets stay on the host, outside the sandbox | Same principle at cloud scale: token vault/auth manager outside the agent; SDK injects at call time | ✅ consistent |

## Relevance to our framework
- **(a) Identity and attribution:** Google's choice of SPIFFE IDs confirms SPIFFE as the cross-vendor identifier format; per-deployment principals mean "redeploy = new identity", which suits per-run identities.
- **(b) Short-lived credentials:** certificate-bound tokens (mTLS/DPoP) are the next step beyond short TTLs; target it for factory-issued tokens.
- **(c) OBO and consent:** both products store user-delegated OAuth tokens keyed to **(agent, user)** and broker consent outside the agent; our factory needs the same "token vault + consent portal" keyed to (agent role, requester, client), with revoke visible to the requester.
- **(d) Agent-to-agent:** agent access tokens with both identities (AWS) and mTLS between SPIFFE identities (Google).
- **(e) Secrets out of context:** decorators/sidecars inject credentials at call time; nothing in code or prompt.
- **Maturity:** both are managed, proprietary services tied to their cloud; good integration targets when a client runs on AWS/GCP, but our portable base should replicate the pattern with open components (SPIRE + Keycloak + OpenBao).
