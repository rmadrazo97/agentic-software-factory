# Infisical Agent Vault: "Why use Agent Vault?", Sessions, Sessions on behalf of users, Session logs, Proxies, and the E2B guide + repository licensing

> **Source record**
> - **ID:** S-308
> - **Author / org:** Infisical, Inc.
> - **Type:** platform/repository (product docs + open-core repository)
> - **Date:** unknown per page (docs current as retrieved); Agent Vault database migrations in the repository date from 2026-09-07 onward
> - **URL:** https://infisical.com/docs/documentation/platform/agent-vault/why-agent-vault (+ `/sessions`, `/sessions-on-behalf-of-users`, `/session-logs`, `/proxies`, `/access-bundles`, `/guides/e2b`, each read as `.md`); https://github.com/Infisical/infisical (`LICENSE`, `README.md`, `backend/src/ee/LICENSE.md`, file tree)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for "Why use Agent Vault?", Sessions and Sessions on behalf of users; 🟡 Session logs, Proxies, Access bundles and the E2B guide read in part; repository licence files read in full and the file tree listed (code not read)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (docs are copyrighted)

## Summary
Agent Vault is Infisical's credential broker for AI agents. The agent never receives the real credential: it gets a short-lived **session token**, and its HTTP(S) traffic (via `HTTPS_PROXY`, or SOCKS5 for E2B sandboxes) goes through an Agent Vault **proxy** that attaches the real credential only for services in the session's **access bundle**, optionally restricted to HTTP methods and paths, and also brokers MCP servers, databases and SSH. Sessions are time-bound, revocable (the proxy re-checks every 60 s by default), labelled with run metadata, and every brokered or blocked request is written to **session logs**. A machine identity can create a session **on behalf of a user**, so the agent gets only the intersection of the bot's and the user's access and uses the user's own personal tokens: the clearest on-behalf-of (OBO) model found in this batch. **Licensing caveat:** Infisical's core is MIT, but the Agent Vault backend sits in `ee/` directories under the Infisical Enterprise licence, so production self-hosting of Agent Vault needs a paid licence.

## Detailed notes

### Problem statement ("Why use Agent Vault?")
- Traditional secrets managers return credentials to deterministic, trusted code; agents are nondeterministic, so their code is **untrusted**.
- Risks listed: prompt-injection exfiltration; **exposure to the model provider** (anything printed from env or `.env` goes into the model context); excessive access (credentials carry the owner's full rights); long-lived keys; **no record attributable to the agent** (service logs attribute requests to the credential, not to the agent or task).
- Worked example: an injected GitHub issue asks the agent to `curl` an attacker URL with `$GITHUB_TOKEN`. With Agent Vault the variable is empty and the attacker host is not in the bundle, so no credential is attached.
- Works unchanged with Claude Code, `curl`, Python `requests` and anything that honours `HTTPS_PROXY`.

### Sessions
- A session is a time-bound grant inside one Agent Vault project, usable only through a proxy in that project, scoped to the services chosen at creation (immutable afterwards). Sessions can also carry agent **skills**, which the CLI installs at start.
- Statuses: Active, Revoked, Expired; expired/revoked sessions remain listed for review.
- **Label** (≤128 chars) and up to 20 **metadata** keys (e.g. `runId`, ticket, Slack channel) tie a session to a run; sessions can be listed by metadata.
- Access changes propagate at the next poll (60 s default): removed grants, deleted bundles/services or a removed user stop credential attachment; the proxy may still forward the request *without* credentials, within its traffic policy.
- Audit: session create/label/revoke are audit events; the agent's requests are in session logs (not audit logs).

### Sessions on behalf of users (OBO)
- An admin grants a machine identity a **delegation** over selected users/groups (or all project members). The machine identity then creates sessions with `onBehalfOf: {userEmail | userId}`.
- The session can use only access bundles **both** the user and the machine identity can use, and the proxy attaches the **user's personal values** (their own API keys or connected accounts) where a service requires them. Default TTL for OBO sessions is `1h` (vs `7d` otherwise); the docs' example uses `15m`.
- Intended for "a chat bot that runs an agent for each message, or a task runner that runs an agent for each ticket", so each agent gets no more access than the person who asked.

### Session logs and proxy
- Each request row records time, method, host, path, upstream status and outcome (**Brokered**, **Blocked** by method/path rule, hook or traffic policy, **Error**). The proxy does not record HTTP bodies, headers or query strings; for MCP it records only method and tool name. Logs can be stored encrypted in the customer's own S3 bucket (README).
- Proxy runs via the `infisical` CLI (`infisical agent-vault proxy`), Docker image `infisical/cli`, systemd or Kubernetes; traffic policy is "Any host" (default) or "Service hosts only"; private/internal addresses are refused unless a service names them; TLS interception uses a proxy CA installed in the sandbox.
- E2B guide: per run, fetch proxy CA, create session (TTL 20 min, slightly longer than the sandbox), create the sandbox with the session token as SOCKS5 password (E2B holds it, the agent cannot read it), run, then **revoke before killing the sandbox**. Caveat: DNS to 8.8.8.8 bypasses the proxy, so data (not credentials) could leak via DNS lookups.

### Adoption evidence (open-source criteria)
- **License:** `LICENSE` says code outside `ee/` directories is MIT ("MIT Expat"); `ee/` code is under the **Infisical Enterprise licence**, which allows production use only with a valid subscription (free for development and testing). The file tree shows Agent Vault's routers and services under `backend/src/ee/...` (e.g. `ee/services/agent-vault`, `ee/services/agent-vault-delegation`, `ee/routes/v1/agent-vault-routers`). So Agent Vault is **source-available, not OSS**.
- **Foundation:** none; single-vendor, VC-backed company.
- **Release cadence:** very high: 988 tags; 169 non-pre-release tags dated 2026; latest `v0.167.17` (2026-11-27).
- **Agent integrations (docs/README):** guides for Claude Code, Codex, OpenCode, custom agents, and E2B sandboxes (E2B's bring-your-own-proxy is a private beta).
- **Production users:** none named in the pages read.

## Key quotes
1. "With Agent Vault, the credentials never enter the agent's environment." (Why use Agent Vault?, Solution)
2. "Those logs attribute each request to the credential, not to the agent or the task that made the request." (Why use Agent Vault?, Risks)
3. "Each agent then gets no more access than the person who asked for it." (Sessions on behalf of users)
4. "You choose a session's services and skills when you create it, and you can't change them afterwards." (Sessions, Access changes)
5. "with the exception of the `ee` directories, which contain premium enterprise features requiring an Infisical license." (repository README)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001: "scoped short-lived credentials" | Sessions are exactly this, but the credential the agent holds is only a proxy session token; the real credential can stay long-lived behind the proxy | ✅ confirmed, refined: short-lived *grant*, not necessarily short-lived upstream secret |
| docs/runtime: "Secrets are injected at start, never baked into images" | Agent Vault argues injection into the agent's environment is itself the risk (prompt-injection exfiltration and model-provider exposure) | ⚠️ differs: inject at the egress proxy, not into the sandbox |
| F-004: runs act as the requester | OBO sessions implement this: delegation + intersection of bot and user access + the user's personal tokens | ✅ consistent; concrete mechanism |

## Relevance to our framework
Directly informs Q26 sub-problems 1–3 and the sandbox egress design (F-011).
- **(a) Identity and attribution:** one session per run, labelled with run ID, ticket and requester; per-request session log (brokered/blocked) gives agent-level attribution that upstream service logs cannot. Adopt the session-per-run + metadata pattern regardless of vendor.
- **(b) Short-lived credentials:** the agent holds only a TTL'd, revocable session token bound to one access bundle; revoke at run end before tearing down the sandbox; TTL slightly longer than the sandbox timeout.
- **(c) OBO and consent:** delegation (admin pre-approves which users a bot may act for) + intersection of permissions + user's personal tokens is a good template for our "runs act as the requester" (F-004) and Ship/Build/Propose levels (F-005). Long-running (weeks) work is not addressed: sessions are fixed at creation and default to 1 h for OBO, so long jobs need renewal by the factory, not the agent.
- **(d) Agent-to-agent trust:** not covered.
- **(e) Secrets out of context:** the core pattern: a credential-injecting egress proxy with per-service host, method and path rules; also add DNS egress control because the proxy does not cover DNS.
- **Maturity / openness:** fast-moving (Agent Vault schema dates from Sept 2026) and **not open source** (enterprise licence), so it does not meet a strict OSS-only requirement; use it as a design reference or a paid option, not as the OSS base.
