# Model Context Protocol: Authorization (protocol revision 2026-07-28), Authorization Security Considerations, and the MCP Authorization Extensions (Enterprise-Managed Authorization, OAuth Client Credentials)

> **Source record**
> - **ID:** S-299
> - **Author / org:** Model Context Protocol project (modelcontextprotocol.io; extensions maintained by the MCP Authorization Interest Group in `modelcontextprotocol/ext-auth`)
> - **Type:** platform/repository (protocol specification + extension repository)
> - **Date:** protocol revision 2026-07-28 (the site's "latest"; page metadata shows last modified 2026-11-24)
> - **URL:** https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization (+ https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations, https://github.com/modelcontextprotocol/ext-auth: `enterprise-managed-authorization/2026-07-28` and `oauth-client-credentials/2026-07-28`; read as `.md`/`.mdx` sources)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: core authorization page, its security-considerations page and the Enterprise-Managed Authorization extension read in full; the OAuth Client Credentials extension read for scope and client-auth requirements only; the linked sub-pages (Authorization Server Discovery, Client Registration) and the Security Best Practices tutorial were not read
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (spec site; the `ext-auth` repository is MIT-licensed, but we keep notes only for consistency)

## Summary
The MCP authorization spec makes every remote (HTTP) MCP server an **OAuth 2.1 resource server** and every MCP client an OAuth 2.1 client acting on behalf of a resource owner. Its load-bearing rules for agents are **audience binding** (clients must send an RFC 8707 `resource` indicator naming the exact server; servers must reject tokens not issued for them), **no token passthrough** (a server that calls upstream APIs must obtain its own, separate upstream token), **least-privilege scopes with step-up** (servers challenge for exactly the scopes an operation needs; clients re-authorize with the union), and PKCE, issuer validation and short-lived tokens against theft and mix-up attacks. Two stable extensions cover what the core flow leaves out: **Enterprise-Managed Authorization** (the enterprise IdP issues, by policy, a short-lived ID-JAG assertion via RFC 8693 token exchange so the client gets MCP tokens without per-server consent screens) and **OAuth Client Credentials** (machine-to-machine access with no user). It matters to us because our factory is itself an MCP server (ADR-0003) and its agents are MCP clients of many others.

## Detailed notes

### Scope and roles (core spec)
- Authorization is optional, but HTTP-based implementations should conform. **STDIO servers should not use this flow and instead take credentials from the environment.**
- Built on a subset of: OAuth 2.1 (draft-13), RFC 6750 bearer tokens, RFC 8414 AS metadata, RFC 7591 dynamic client registration, RFC 8707 resource indicators, RFC 9728 protected resource metadata, RFC 9207 issuer identification, the OAuth Client ID Metadata Document draft, OpenID Connect Discovery and Registration.
- Roles: the MCP server is the resource server; the MCP client is the OAuth client "making protected resource requests on behalf of a resource owner"; the authorization server (AS) talks to the user and issues tokens and may be co-hosted or separate.

### Discovery and registration
- MCP servers MUST publish RFC 9728 Protected Resource Metadata; clients MUST use it to find the AS. ASes MUST offer RFC 8414 or OIDC discovery, and clients must support both.
- Client registration: Client ID Metadata Documents (a URL as `client_id`) are the SHOULD; pre-registration is allowed; **Dynamic Client Registration is deprecated**, kept only for backward compatibility.

### Scopes: least privilege and step-up
- Servers SHOULD put the needed `scope` in the `WWW-Authenticate` challenge on 401. Clients use that first, else `scopes_supported` (which is meant to be the *minimal* set for basic functionality).
- At runtime, missing permissions produce **403 `insufficient_scope`** with the scopes needed; servers should list all scopes for the operation in one challenge (no incremental drip), and may compute them from the request arguments.
- Clients **acting for a user SHOULD run step-up authorization** with the union of previously requested and newly challenged scopes, with retry limits. `client_credentials` clients MAY step up or abort.
- Servers must honour scope hierarchies (a broad scope implies narrower ones).

### Audience binding (resource indicators)
- Clients MUST send `resource` (the server's canonical URI, e.g. `https://mcp.example.com/mcp`) in **both** authorization and token requests, even if the AS ignores it.
- Servers MUST validate that tokens were issued for them (audience), MUST only accept tokens for their own resources and "MUST NOT accept or transit any other tokens". Clients MUST NOT send a server tokens from any AS other than that server's AS.
- Tokens go only in the `Authorization: Bearer` header of every request, never in the query string.

### Other security requirements (security-considerations page)
- Token theft: secure storage; ASes SHOULD issue **short-lived access tokens**; refresh tokens MUST be rotated for public clients. Refresh tokens are at the AS's discretion; servers should not ask for `offline_access`.
- PKCE with S256 is mandatory; a client MUST refuse to proceed if AS metadata does not advertise PKCE support.
- Mix-up attacks: clients record the expected `issuer` with the PKCE verifier and validate the RFC 9207 `iss` response parameter (a future revision is expected to make `iss` a MUST for ASes).
- Redirects: exact pre-registered redirect URIs, `state` checks, HTTPS or localhost only.
- **Confused deputy:** MCP proxy servers that use a static client ID with a third-party AS MUST obtain user consent for each dynamically registered client before forwarding.
- **Token passthrough is forbidden:** if the server calls upstream APIs it acts as an OAuth client there, with a separate token issued by the upstream AS; it MUST NOT forward the token it received.

### Extension: Enterprise-Managed Authorization (stable, revision 2026-07-28)
- A profile of the IETF draft "Identity Assertion JWT Authorization Grant" (itself a profile of the "Identity Chaining Across Trust Domains" draft). Steps: user SSO into the MCP client (OIDC or SAML) → client does an **RFC 8693 token exchange** at the enterprise IdP, presenting the ID token as `subject_token` and naming the MCP server's AS as `audience` (and optionally the server as `resource`) → IdP evaluates admin policy and returns an **ID-JAG** (a signed JWT, `typ` `oauth-id-jag+jwt`, carrying `sub`, `client_id`, `aud`, `resource`, `scope`; the example has `expires_in` 300) → client presents the ID-JAG as an RFC 7523 JWT bearer grant to the MCP server's AS → AS issues an access token that MUST be audience-restricted to that MCP server.
- Benefits stated: users don't connect and consent to each MCP server; admins control which MCP servers can be used; clients get new tokens without user interaction.
- Policy granularity: the IdP can decide which users may use which clients with which servers and, depending on server scopes, which scopes (example: engineering gets read-only source-control access from an AI code editor).
- Limit: the IdP sees only token issuance, not the MCP traffic itself.
- Discovery via `authorization_grant_profiles_supported` containing `urn:ietf:params:oauth:grant-profile:id-jag`.

### Extension: OAuth Client Credentials (stable, revision 2026-07-28)
- Adds the OAuth 2.1 client credentials flow for machine-to-machine use without a user. Clients authenticate with `private_key_jwt` (RFC 7523) or `client_secret_basic`; extension builds on the core requirements.

## Key quotes
1. "Implementations using an STDIO transport **SHOULD NOT** follow this specification, and instead retrieve credentials from the environment." (Protocol Requirements)
2. "MCP servers **MUST NOT** accept or transit any other tokens." (Access Token Usage → Token Handling)
3. "The MCP server **MUST NOT** pass through the token it received from the MCP client." (Security Considerations → Access Token Privilege Restriction)
4. "Clients acting on behalf of a user **SHOULD** attempt the step-up authorization flow." (Step-Up Authorization Flow)
5. "The visibility the IdP has between the MCP Client and MCP Server is limited to the process of issuing the access token, but does not extend to the actual MCP traffic between the MCP Client and Server." (Enterprise-Managed Authorization §7.2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003: the factory offers a "Remote MCP server (HTTP with OAuth)" door | The spec defines exactly this: HTTP MCP servers as OAuth 2.1 resource servers with RFC 9728 metadata, PKCE, audience-bound tokens | ✅ confirmed (and it implies concrete MUSTs we have not yet listed) |
| F-004: runs "act as the person who asked" | The spec's client acts "on behalf of a resource owner"; the token carries the user, but the spec does not define how the agent is distinguished from the user in the token | ⚠️ partial: OBO is the model, agent attribution is not specified here |
| factory-as-code: "Credentials stay in the service" | Consistent with no-passthrough: each hop gets its own audience-bound token; STDIO servers read credentials from the environment | ✅ consistent |

## Relevance to our framework
**Standards status:** core MCP authorization is a published protocol revision (2026-07-28) but rests on OAuth 2.1, which is still an IETF draft; Client ID Metadata Documents and the ID-JAG grant are IETF drafts; Dynamic Client Registration is deprecated. The two extensions are marked Stable. Mature enough to build on now; expect minor churn (e.g. `iss` becoming MUST).
- **(a) Agent identity and attribution:** register the factory (and each agent class, if we split them) as its own OAuth client with a **Client ID Metadata Document URL**, so every downstream server sees a stable `client_id` next to the user's `sub`. That pair (user + client) is the minimum attribution record; the spec itself has no actor claim, so finer agent attribution needs RFC 8693 `act` (S-300).
- **(b) Short-lived, scoped credentials:** request tokens per target server with `resource` set and the *minimal* scope; let servers drive step-up via `insufficient_scope`. Ask the AS for short-lived access tokens and rotating refresh tokens; never request `offline_access` unless a lane really needs it.
- **(c) OBO and consent:** for client tenants with an enterprise IdP, adopt **Enterprise-Managed Authorization**: the client's IdP decides by group policy which factory runs may reach which MCP servers with which scopes, so weeks-long runs refresh tokens without a human, and consent is an admin policy rather than per-run prompts. Note the IdP does not see the traffic, so our own audit log of tool calls remains necessary.
- **(d) Agent-to-agent trust:** **never pass a token through.** When the factory's MCP server calls GitHub, cloud APIs or another agent, it obtains a separate token for that audience (token exchange or its own client credentials). The same rule should govern our sub-agents.
- **(e) Secrets out of the model context:** tokens live in the transport layer (headers), never in URLs or tool arguments. For STDIO tools inside sandboxes, inject credentials as environment of the tool process, not as text the model sees; for the factory's own server, reject any token not minted for it.
