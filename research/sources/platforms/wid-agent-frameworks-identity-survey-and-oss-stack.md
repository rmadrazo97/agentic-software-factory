# What agent frameworks actually use for identity and credentials, and the open-source identity stack behind them (survey, Nov 2026)

> **Source record**
> - **ID:** S-298
> - **Author / org:** multiple: MCP specification (Agentic AI Foundation / MCP maintainers), MCP ext-auth repo, kagent (CNCF), Kagenti/Rossoctl, LangChain, OpenAI, Google ADK, Anthropic, OpenHands, CrewAI, Keycloak (AAIF blog), CNCF project pages
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** sources current at retrieval; MCP spec revision 2026-07-28; Keycloak MCP blog 2026-08-05
> - **URL:** https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization (+ https://github.com/modelcontextprotocol/ext-auth, https://github.com/kagent-dev/kagent `docs/architecture/oidc-proxy-authentication.md`, `design/EP-1270-scoped-authorization.md`, `contrib/cncf/security-self-assessment.md`, https://github.com/kagenti/kagenti `docs/security/index.md`, https://docs.langchain.com/langsmith/agent-auth, https://openai.github.io/openai-agents-python/mcp/, https://adk.dev/tools-custom/authentication/, https://code.claude.com/docs/en/agent-sdk/secure-deployment, https://docs.openhands.dev/sdk/guides/secrets, https://aaif.io/blog/using-keycloak-as-an-mcp-authorization-server, https://www.cncf.io/projects/ pages for SPIFFE, SPIRE, OPA, Keycloak, OpenFGA, kagent)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (MCP spec, ext-auth, kagent and Kagenti repo files and Claude Agent SDK page read in full; LangChain, OpenAI Agents SDK, ADK, OpenHands, Keycloak blog via fetch summaries; CrewAI and Strands only via search results; Goose only via third-party mirrors, not recorded as fact; Microsoft Agent Framework: no framework-specific identity page found)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (MCP spec and ext-auth are MIT; kagent, Kagenti, SPIRE, Keycloak, OPA, OpenFGA code Apache-2.0; vendor docs copyrighted)

## Summary
Across the agent frameworks surveyed, **none ships its own agent identity**. The common denominator is **MCP authorization = OAuth 2.1** (with Protected Resource Metadata, RFC 8707 resource indicators, Client ID Metadata Documents, no token passthrough) for user-delegated tool access, plus framework-specific credential stores for third-party OAuth tokens (LangChain Agent Auth, ADK credential service, AgentCore token vault) and plain secret injection for API keys (OpenHands, kagent via Kubernetes Secrets). The only open-source projects that give the *agent itself* a cryptographic identity are Kubernetes-native: **Kagenti/Rossoctl uses SPIFFE/SPIRE + Keycloak (token exchange) + sidecar enforcement**, and Google's managed Agent Identity is SPIFFE-based (S-297). kagent (CNCF Sandbox, v1.0 Nov 2026) authenticates *users* via oauth2-proxy/OIDC and keeps model keys in Kubernetes Secrets; its default authorizer is a no-op. Anthropic's Agent SDK guidance is the clearest on secrets: a proxy outside the agent's boundary injects credentials so the agent never sees them. Among open-source building blocks, SPIFFE/SPIRE (graduated) and OPA (graduated) have the strongest adoption evidence; Keycloak (incubating) is the de-facto open-source OAuth server for MCP but its MCP support is still partly experimental.

## Detailed notes

### 1. The common layer: MCP authorization (spec revision 2026-07-28)
- Authorization is optional; for HTTP transports, MCP server = OAuth 2.1 resource server, MCP client = OAuth 2.1 client acting for a resource owner. STDIO servers should take credentials from the environment instead.
- MUST: Protected Resource Metadata (RFC 9728) on servers; clients send RFC 8707 `resource`; PKCE S256; servers validate audience; servers MUST NOT accept or transit other tokens (no passthrough; upstream calls need a separate token).
- Client registration priority: pre-registration → Client ID Metadata Documents (SHOULD) → Dynamic Client Registration (now **deprecated**, kept for backwards compatibility).
- Short-lived access tokens SHOULD be issued; refresh tokens rotated for public clients.
- **Stable auth extensions (ext-auth repo, MIT):** *OAuth Client Credentials* (machine-to-machine, no user; JWT client auth per RFC 7523 recommended) and *Enterprise-Managed Authorization* (enterprise IdP SSO → RFC 8693 token exchange → Identity Assertion JWT Authorization Grant → MCP server's AS; admins control which MCP servers can be used, no per-server user consent).
- Note: neither the core spec nor the extensions define an identity for the agent as a workload; the agent is an OAuth client.

### 2. Framework by framework
| Framework / platform | Agent identity | Credentials for tools | Open-source identity pieces relied on | Evidence |
|---|---|---|---|---|
| **kagent** (CNCF Sandbox) | none of its own; agents are K8s CRDs | model API keys in K8s Secrets mounted into agent pods; no cross-namespace secret refs | oauth2-proxy + any OIDC IdP for UI/API users ("trusted-proxy" mode; default `insecure`); authorization pluggable, default `NoopAuthorizer`; EP-1270 designs scoped authz "without coupling its API to a particular policy system" | repo files read |
| **Kagenti → Rossoctl** (IBM/Red Hat-led) | **SPIFFE ID per workload from SPIRE**, node-attested, auto-renewed | Keycloak issues user tokens, exchanges per-tool audience tokens; agent never holds tool credentials; permissions ≤ user's | SPIRE, Keycloak, Istio ambient (optional mTLS), K8s RBAC/NetworkPolicy, sidecar enforcer; Red Hat demo also used OPA (S-292) | repo `docs/security/index.md` read; repo now titled "Rossoctl" umbrella |
| **LangChain / LangGraph (LangSmith Deployment)** | none; custom auth handlers for end users | **Agent Auth (beta)**: LangChain stores/refreshes OAuth tokens per `user_id` + agent; first use interrupts the run with an OAuth URL | none named (`langchain-auth` packages) | docs summary |
| **OpenAI Agents SDK** | none | caller passes `Authorization` headers or an `httpx.Auth` to MCP servers; hosted MCP via Responses API `authorization` | MCP SDK, httpx | docs summary |
| **Google ADK** | links to Google Cloud Agent Identity integration (S-297) | `AuthScheme`/`AuthCredential` (API key, OAuth2, OIDC, service account); interactive OAuth via `adk_request_credential` event; `BaseCredentialService` (in-memory, session-state experimental); docs warn to encrypt session storage and use a secrets manager or auth manager in production | none open-source specific | docs summary |
| **Claude Agent SDK / Claude Code** | none | **proxy pattern**: credentials injected by a proxy outside the agent's security boundary (Envoy `credential_injector`, mitmproxy, LiteLLM) or by MCP tools that call out; sandbox-runtime, containers, gVisor, Firecracker | Envoy, sandbox-runtime (Anthropic, OSS) | page read in full |
| **OpenHands** | none | secrets registry: values (static or `SecretSource` callables for external stores) injected as env vars into bash; masked in command output; GitHub token exported as `GITHUB_TOKEN` | — | docs summary + search |
| **CrewAI** | none | Enterprise integrations via OAuth in the platform UI, then an Enterprise token env var; SSO via WorkOS/Entra/Okta/Auth0/Keycloak for the platform | — | search results only |
| **AWS Strands** | via AgentCore Identity (S-297) | `@requires_access_token` decorator, token vault | AWS managed (not OSS) | search results only |
| **Microsoft Agent Framework** | not verified; Entra Agent ID SDK/sidecar exists (S-296) | — | — | no framework-specific page found |
| **Goose** | not verified | third-party mirrors describe OS keyring storage of provider keys; not confirmed from official docs | — | not recorded as fact |

### 3. Open-source candidates: adoption evidence (checked 2026-11-29)
| Project | Role | License | Foundation status | Adoption evidence | Release cadence (git tags) |
|---|---|---|---|---|---|
| SPIFFE / SPIRE | workload identity (SVIDs) | Apache-2.0 | CNCF **Graduated** 2022-08-23 | ADOPTERS lists e.g. Bloomberg, ByteDance, GitHub, Netflix, Pinterest, Square, Twilio, Uber; vendors incl. Amazon, Anthropic, Google, IBM, SAP (self-reported) | v1.16.0 2026-11-05; parallel patch lines ~monthly |
| OPA | policy engine | Apache-2.0 | CNCF **Graduated** 2021-01-29 | ADOPTERS lists 53 orgs incl. Atlassian, BNY Mellon, Capital One, Cloudflare (self-reported) | v1.22.0 2026-10-29 → v1.23.0 2026-11-26 (several patches) |
| Keycloak | OAuth/OIDC server, token exchange, MCP AS | Apache-2.0 | CNCF **Incubating** since 2023-04-10 | ADOPTERS lists e.g. Accenture, Capgemini, CERN, Bundesagentur für Arbeit (self-reported); used in Kagenti; CrewAI SSO option | 26.8.2 2026-11-05; 26.6.x and 26.4.x patched in parallel; MCP: 26.7 supports OAuth 2.1/RFC 8414/DCR, CIMD experimental, RFC 8707 not in official release (experimental in 26.8 plan), client-credentials extension experimental in 26.8 (AAIF blog, 2026-08-05) |
| OpenFGA | relationship-based authorization (Zanzibar-style) | Apache-2.0 | CNCF Sandbox 2022-09-14, **Incubating** 2025-10-28 | no ADOPTERS file in repo; not verified | ~monthly minors: v1.19.0 2026-08-25 … v1.23.0 2026-11-20 |
| OpenBao | dynamic secrets broker | MPL-2.0 | LF / OpenSSF Sandbox | no ADOPTERS file; not verified | v2.7.x and v2.6.x patched together ~monthly (S-294) |
| kagent | K8s agent platform | Apache-2.0 | CNCF **Sandbox** 2025-05-22 | CNCF self-assessment names Au10tix as a user | v1.0.0 2026-11-09, v1.0.1 2026-11-11 |
| Kagenti / Rossoctl | K8s agent platform with SPIRE+Keycloak | Apache-2.0 | none found (not on CNCF project list) | — | v0.7.0 2026-08-17, v0.8.0 2026-10-05; repo renamed to Rossoctl umbrella |

## Key quotes
- "MCP servers **MUST NOT** accept or transit any other tokens." (MCP authorization, Token Handling)
- "is deprecated and retained for backwards compatibility with authorization servers that do not support Client ID Metadata Documents." (MCP authorization 2026-07-28, on Dynamic Client Registration)
- "The default remains `insecure`; enabling oauth2-proxy alone does not change it." (kagent `docs/architecture/oidc-proxy-authentication.md`)
- "It never holds a credential that belongs to the tool, and it never has more permissions than you have." (Kagenti/Rossoctl `docs/security/index.md`)
- "The agent sends requests without credentials, the proxy adds them, and forwards the request to its destination." (Claude Agent SDK, Securely deploying AI agents)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| User direction: "build identity on a widely used, proven open-source project" | No agent framework provides agent identity; the proven open pieces are SPIFFE/SPIRE (graduated), OPA (graduated), Keycloak (incubating); agent-specific composition (Kagenti) is young | ⚠️ differs (no single proven OSS *agent identity* project; a proven *stack* exists) |
| S-259: Docker sandboxes keep secrets on the host | Anthropic's own guidance generalises this into the credential-injecting proxy pattern | ✅ consistent |

## Relevance to our framework
- **(a) Identity and attribution:** frameworks won't give us this; the factory must issue identity itself. Use SPIRE (SPIFFE IDs per run/role), as Kagenti and Google do.
- **(b) Short-lived credentials:** keep the framework-agnostic boundary at the sandbox: a sidecar/egress proxy (Envoy `credential_injector`) that holds the run's SVID and exchanges it for short-lived downstream tokens (Keycloak token exchange, GitHub App tokens, OpenBao dynamic secrets).
- **(c) OBO and consent:** speak MCP authorization (OAuth 2.1 + RFC 8707, CIMD) at the tool edge; use the Enterprise-Managed Authorization extension for clients with an enterprise IdP so admins, not individual users, consent; Keycloak as the factory AS (verify its RFC 8707 status per version).
- **(d) Agent-to-agent:** mTLS between SVIDs + per-hop audience-bound tokens (no passthrough, per MCP).
- **(e) Secrets out of context:** proxy injection (Anthropic) or env injection with output masking (OpenHands) — prefer the proxy, since env vars are readable by agent-run code.
- **Policy:** OPA (graduated) for action-level policy read from the protected branch; OpenFGA if relationship-based permissions (who may delegate what on which repo) become necessary.
- **Maturity:** MCP auth is stable but still evolving (DCR deprecated in 2026); Keycloak MCP support partly experimental; Kagenti/Rossoctl and kagent are early. SPIRE, OPA and Keycloak themselves are mature.
