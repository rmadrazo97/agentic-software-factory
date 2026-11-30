# Docker MCP Gateway (`docker/mcp-gateway`): security model, per-server secrets, secret blocking, and gateway-held OAuth tokens

> **Source record**
> - **ID:** S-307
> - **Author / org:** Docker, Inc.
> - **Type:** platform/repository (open-source repo and its docs)
> - **Date:** unknown per page; repository last commit 2026-11-19 (shallow clone)
> - **URL:** https://github.com/docker/mcp-gateway (files `docs/security.md`, `docs/oauth-flows.md`, `docs/oauth-ce-mode.md`, `docs/server-entry-spec.md`, `docs/mcp-gateway.md`, `README.md`, `pkg/interceptors/interceptors.go`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: `docs/security.md` read in full; `oauth-flows.md`, `oauth-ce-mode.md`, `server-entry-spec.md` and README read in the sections on secrets and OAuth; code only grepped to confirm the secret-blocking middleware is wired in. Not read: catalog and profiles docs, Docker Desktop's secret store itself
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (repository is MIT-licensed; notes plus short quotes kept anyway)

## Summary
The Docker MCP Gateway sits between MCP clients (agents) and the MCP servers it runs as containers or proxies remotely, and its security document defines it as a boundary meant to limit what a malicious MCP server can read, receive, log or route. Secrets and OAuth tokens live in the host's credential store (Docker Desktop secrets, or a Docker credential helper such as the OS keychain); the gateway injects **only the secrets a server declares** into that server's container, so the agent/MCP client never holds them. By default it also **scans tool-call arguments and responses for secret-like values** and logs only tool names and argument shapes. OAuth for remote MCP servers is performed once by the gateway/CLI and the tokens are stored and refreshed outside the server and client. This extends S-259, which covered the gateway only as a feature of Docker Sandboxes.

## Detailed notes

### Trust assumptions (`docs/security.md`)
- Trusted: local OS user, Docker daemon/Desktop, the configured credential store, configured interceptors, local MCP config files.
- Untrusted data: catalogs, profiles, server entries, OCI image labels, MCP registry entries, README URLs, remote MCP URLs. These must not be able to widen host, network, secret or routing access.
- The code inside an enabled MCP server **may be malicious** and should get only what the gateway grants: env vars, secrets, mounts, network, routing.

### Boundaries
- **HTTP transports** (`sse`, `streaming`) require a Bearer token by default (`MCP_GATEWAY_AUTH_TOKEN` or generated); browser requests only from localhost origins; `--allow-unauthenticated` is an explicit opt-out.
- **Image verification:** signatures verified by default for images in Docker Hub's `mcp/` namespace, which must be referenced by digest; third-party images are trusted only by the operator's choice.
- **Containers** do not inherit the host environment; get only configured env vars, config values and declared secrets; run with `no-new-privileges` and CPU/memory limits; host bind mounts are validated, read-only by default, and writable binds need an exact allowlist entry.
- **Network egress is not denied by default**; servers can declare `disableNetwork`/`allowHosts`, and `--block-network` enforces more.
- **Remote URLs** must be public HTTPS; loopback, private, link-local and metadata-service addresses are rejected (SSRF protection), including after redirects.
- **Routing/policy:** tool, prompt and resource name collisions are rejected so one server cannot shadow another; policy must apply equally to direct calls, dynamic tools, `mcp-exec` and code-mode.

### Secrets
- Secrets are **scoped to the server that declares them**; names are validated so a server cannot obtain another server's secret by guessing or using wildcards.
- In the server entry spec a secret has a `name` that must be prefixed with the server's unique name (e.g. `brave.api_key`) and an `env` naming the variable it is injected as. OAuth entries reference stored OAuth credentials the same way.
- `--block-secrets` (default on) scans tool-call arguments and text responses for secret-like values before and after execution. `--log-calls` (default on) records tool name and argument *shape* only, never raw keys or values.
- `docker mcp gateway run --secrets=docker-desktop:./.env` shows a fallback lookup (Desktop store first, then a local file). README notes a temporary need to `docker mcp secret export` secrets for Docker Cloud runs until cloud can reach secret stores.

### OAuth (`docs/oauth-flows.md`, `docs/oauth-ce-mode.md`)
- Design note: "We implement the OAuth flows, nobody else has to." `docker mcp oauth authorize <server>` runs the browser PKCE flow once; tokens are stored via a secret-management API with a **per-server policy**, and the server reads its token from a mounted secret file.
- On a 401, the doc prefers that **the gateway** (not the server or client) triggers the token refresh, calling it "the most elegant and safest solution" because neither side needs to know the OAuth details.
- On plain Docker Engine ("CE mode", `DOCKER_MCP_USE_CE=true`), tokens are stored through a Docker credential helper (`osxkeychain`, `secretservice`, `pass`, `wincred`); dynamic client registration is supported.

### Explicitly out of scope
Prompt injection and tool-description poisoning (unless they bypass a gateway boundary); a malicious server abusing a secret or host it was **intentionally granted**; compromise of the local user, keychain or credential helper.

### Adoption evidence (open-source criteria)
- **License:** MIT (`LICENSE`, "Copyright (c) 2025 Docker"). No foundation: a single-vendor project owned by Docker.
- **Release cadence:** 74 tags in total; 24 non-pre-release tags dated 2026; latest `v0.44.3` (tag dated 2026-10-26), counted from a treeless clone of the tags. Still 0.x, so no API stability promise.
- **Who uses it:** it is the gateway behind Docker Desktop's MCP Toolkit and Docker Sandboxes (S-259). No adopters list or third-party production users were found in the repository.
- **Agent frameworks:** any MCP client can connect to it (stdio, SSE or streaming HTTP); S-259 lists Claude Code, Codex and others running in Docker Sandboxes behind it.

## Key quotes
1. "Docker MCP Gateway is a security boundary between MCP clients and the MCP servers that the gateway runs or connects to." (security.md, intro)
2. "The code inside an enabled MCP server may be malicious." (security.md, Trust assumptions)
3. "Secrets are scoped to the server that declares them." (security.md, Secrets and logs)
4. "Raw tool-call argument keys and values must not be logged by the default call logger." (security.md, Secrets and logs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-259: a host-side MCP gateway registers OAuth credentials once and the token never enters the sandbox | The gateway stores tokens in the host credential store and injects only declared secrets into the specific MCP server container; the agent/client never receives them. The MCP server itself does receive its secret as an env var or file | ✅ confirmed, with the nuance that the MCP server (not the agent) holds the secret |
| docs/runtime: "Secrets are injected at start, never baked into images" | Matches the gateway's model for MCP server containers (secrets injected at start as env/file from a store) | ✅ consistent; note injection at start still places the secret in the server process |

## Relevance to our framework
Informs Execution (sandboxes, F-011), the MCP door (ADR-0003) and Governance.
- **(a) Identity and attribution:** the gateway authenticates its HTTP clients with a bearer token but does not attribute calls to a named agent or human; we must add run/requester identity (F-004) at our own gateway layer and log tool name + argument shape per run.
- **(b) Short-lived credentials:** the gateway owns OAuth (authorize once, refresh centrally); adopt "the gateway refreshes, never the agent or tool".
- **(c) OBO and consent:** OAuth consent happens once per server per host user; there is no per-run or per-requester scoping. For multi-requester factories this is insufficient on its own.
- **(d) Agent-to-agent / tool trust:** treat every MCP server as potentially malicious: per-server secret scoping by name prefix, signed images pinned by digest, deny-by-default host binds, SSRF guards, no tool-name shadowing. These are directly reusable as Policy checks in `.factory/`.
- **(e) Secrets out of the model:** secrets go to the tool process, not the agent; plus a default **secret scanner on tool inputs and outputs** so a tool cannot echo a secret back into the model context. Adopt both.
- **Maturity:** actively maintained open source (MIT); egress is *not* denied by default, so pair it with sandbox egress control.
