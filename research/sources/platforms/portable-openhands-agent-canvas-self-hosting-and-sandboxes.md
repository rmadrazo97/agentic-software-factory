# OpenHands self-hosting: Agent Canvas architecture, single-container and VM installs, per-conversation Docker containers, Kubernetes (Helm) chart, Agent Server warm pools (deferred init) and Docker inside the Enterprise sandbox

> **Source record**
> - **ID:** S-270
> - **Author / org:** OpenHands (All Hands AI) documentation
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** living documents, undated; current as retrieved
> - **URL:** https://docs.openhands.dev/openhands/usage/agent-canvas/architecture ; https://docs.openhands.dev/openhands/usage/agent-canvas/backend-setup/docker ; https://docs.openhands.dev/openhands/usage/agent-canvas/backend-setup/docker-execution ; https://docs.openhands.dev/openhands/usage/agent-canvas/backend-setup/vm ; https://docs.openhands.dev/openhands/usage/agent-canvas/backend-setup/kubernetes ; https://docs.openhands.dev/sdk/arch/agent-server ; https://docs.openhands.dev/sdk/guides/agent-server/deferred-init ; https://docs.openhands.dev/enterprise/docker-in-sandbox (all read as Markdown by appending `.md`); https://docs.openhands.dev/openhands/usage/runtimes/overview (legacy page)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the nine pages listed were read in full (the VM page up to the start command; the Enterprise page up to its security guarantees). Not read: the OpenHands Enterprise installation docs, the Docker Sandbox and Apptainer SDK guides, pricing
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (the OpenHands repository is MIT-licensed; the docs site states no license, so treated as copyrighted)

## Summary
OpenHands has split itself into thin, separately deployable parts: **Agent Canvas** (a browser client), **Agent Server** (runs conversations, tools and workspace operations behind an HTTP/WebSocket API) and **Automation Server** (schedules and event triggers). One launcher starts all three on a laptop; the same parts ship as one container image, as a plain install on a 2 vCPU / 4 GB VM, and as a Helm chart (a single-replica StatefulSet with one PVC). State is file- and SQLite-based by default, with Postgres as an option for the automation database. Isolation is a separate, swappable choice: run tools on the host, run **each conversation in its own hardened Docker container** that is stopped after 20 idle minutes and restarted on next use, or use the managed/Enterprise platform, which runs one Kubernetes pod per sandbox under a hardened runtime so agents can run Docker and Docker Compose without privileged mode. The Agent Server also supports **warm pools**: pods boot dormant and receive per-user secrets later through `POST /api/init`.

## Detailed notes

### Architecture (Agent Canvas Architecture page)
- Canvas is "the open-source browser client"; it "is not an agent runtime or sandbox". Agent Server executes; the workspace or sandbox defines the boundary (files, processes, credentials, networks).
- Components and repos: Canvas (OpenHands/OpenHands), Agent Server (OpenHands/software-agent-sdk), Automation Server (OpenHands/automation). A community "Sandbox Server" (standalone sandbox control plane) also exists.
- A remote backend uses the same Agent Server API as a local one. OpenHands Cloud and Enterprise are managed backends whose control planes create sandboxes that host Agent Server.
- Launcher modes: all-in-one, `--frontend-only`, `--backend-only`. Docker and Helm packages bundle client and backend; bundling "changes how services are installed, not which component owns execution or isolation".
- Execution boundary options: host process (no container isolation); Docker or Kubernetes (container or pod with its mounts and network policy); Cloud/Enterprise (platform-managed sandbox).
- **State ownership:** Agent Server stores conversation history, agent and LLM profiles, secrets, MCP config; Automation Server stores automation definitions, schedules and run history; the workspace stores files; Canvas stores only backend connection info.
- Deployment patterns: local all-in-one; self-hosted backend (process, VM, Docker, Kubernetes or Modal); managed platform.

### Single container (Use Docker with Agent Canvas)
- One official image (`ghcr.io/openhands/agent-canvas`) holds Canvas, Agent Server, Automation Server and ingress. Run with a named volume for `~/.openhands` (settings, secrets, history) and a bind-mounted projects directory; publish only on `127.0.0.1` by default.
- Config by env vars: `PORT`, `LOCAL_BACKEND_API_KEY` (auto-generated and persisted if unset), `OH_SECRET_KEY`, telemetry opt-out.
- **Docker inside it:** the image contains the `docker` CLI, but the daemon cannot start in an unprivileged container. Enabling it needs `--privileged`. The page says there is "no safer middle ground" here and that rootless Docker does not avoid it (containers fail to launch with a `proc` mount error). It points to Enterprise for the safe alternative.

### VM install
- Any always-on Linux or macOS host; "Ubuntu 24.04 LTS with 2 vCPU and 4 GB RAM is enough for a single user". Prerequisites: Node.js 24+, `uv`, git, curl; optional ngrok and tmux. Installed with `npm install -g @openhands/agent-canvas`.
- Shapes: backend only (UI stays on the laptop and connects to the VM), or full Canvas served from the VM; optionally behind ngrok with an OAuth traffic policy. Public mode requires `LOCAL_BACKEND_API_KEY`. Restrict SSH to your IP, keep port 8000 closed unless proxied.

### Per-conversation Docker containers
- Canvas and the outer Agent Server stay on the host; each conversation gets its own container running a full inner Agent Server (`OH_CONVERSATION_RUNTIME=docker`, image `ghcr.io/openhands/agent-server:latest-python`). It can be made selectable per conversation (Local, Worktree, Docker).
- Started lazily on first need. Each container has its own secret key, session API key and persistence. The outer server proxies requests.
- Hardening: runs as the host user's UID/GID, `--cap-drop ALL`, `no-new-privileges`, API published only on `127.0.0.1` with the per-conversation key, `host.docker.internal` mapped to the host, memory/CPU/PID limits (defaults 4g, 2.0 CPUs, 512 PIDs; startup timeout 120 s).
- Three bind mounts (conversation directory, per-conversation persistence directory, `/workspace`), so files and history survive container removal.
- **Idle handling:** containers stop after `OH_CONVERSATION_IDLE_TTL_SECONDS` (default 1200 s = 20 min); the conversation is kept and the container restarts on next use. Stale containers are removed when the server starts.
- Warning: client-supplied memory/CPU values replace the server defaults and are not capped by them.

### Kubernetes (Helm)
- Chart lives in the OpenHands repo (`./helm/agent-canvas`); requires Kubernetes 1.24+, Helm 3, a ReadWriteOnce StorageClass.
- Deploys a **single-replica StatefulSet** with one PVC (default 20 Gi) mounted via `subPath` at `~/.openhands` (settings, encrypted secrets, history, automation SQLite DB, generated keys) and `~/workspace`; ClusterIP and headless Services; optional Ingress (needs long read/send timeouts for WebSockets, e.g. 3600 s); optional RBAC (RoleBindings to `admin` per listed namespace; `clusterAdmin` off by default).
- **External database:** the automation subsystem uses SQLite on the PVC by default; "For higher-volume deployments, point it at Postgres" via `config.automationDbUrl`.
- Upgrade with `helm upgrade`; pin a build with `--set image.tag=sha-<git-sha>`. The PVC is retained on uninstall.
- The chart is described as **unauthenticated and single-tenant**: all agents share one pod and PVC. OpenHands Enterprise is the upgrade path for SSO, RBAC, multi-tenancy and per-run isolated sandboxes.
- The page includes a ready-made skill for an "internal vibecoding platform": with namespace RBAC, the agent deploys the small apps it builds into a namespace (nginx Deployment + ConfigMap + Service + Ingress, tiny resource limits, cert-manager TLS, auth middleware), keeps each app in its own GitHub repo via the GitHub MCP server, and stores runtime secrets only in Kubernetes Secrets.

### Agent Server (SDK)
- `openhands-agent-server` runs the SDK behind HTTP/WebSocket for any backend, UI or automation system; started with `python -m openhands.agent_server`. It starts without authentication; set `OH_SESSION_API_KEYS_*` and `OH_SECRET_KEY` before exposing it; clients send `X-Session-API-Key`.
- **Deferred init (warm pool):** with `OH_DEFERRED_INIT=true` the server boots *dormant*: health and readiness return 200, stateless services (tool preload, VS Code) start, but `/api/*` returns 503 until an orchestrator calls `POST /api/init` (authenticated with the bootstrap secret) with per-user `env` (e.g. LLM key), `conversations_path`, `session_api_keys`, webhooks, concurrency limit. States: dormant → initializing → ready; on error it rolls back to dormant and can be retried. Purpose: lower cold-start latency "while keeping per-user data out of the image".

### Docker in the Enterprise sandbox
- Agents can run their own Docker daemon, Docker Compose stacks and image builds inside their sandbox, to run a containerised app for QA, prove a Dockerfile works, or use image-only toolchains.
- It rejects both privileged DinD and host-socket mounting. Instead each sandbox runs "under a hardened container runtime that provides kernel-level isolation"; nested containers run unprivileged with user-namespace remapping. Guarantees listed: no privileged mode, no host Docker socket, non-root sandbox processes, **one Kubernetes pod per sandbox**, no service-account token mounted, no host networking. (The page does not name the runtime.)

### Legacy runtime page
- In OpenHands V1 "sandbox" replaces "runtime". Types: Docker (recommended), Process (unsafe but fast, legacy `local`), Remote (managed deployments). Selected with `RUNTIME=docker|process|remote`.

## Key quotes
1. "Agent Canvas is the open-source browser client and control center for OpenHands conversations and automations." (Architecture)
2. "A bundled deployment changes how services are installed, not which component owns execution or isolation." (Architecture)
3. "Ubuntu 24.04 LTS with 2 vCPU and 4 GB RAM is enough for a single user." (VM / Self-Hosted Installation)
4. "Containers are stopped when a conversation has been idle for the idle timeout" (Run Each Conversation in Its Own Docker Container)
5. "This pattern reduces cold-start latency for users while keeping per-user data out of the image." (Deferred Init)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Our design: the factory is a headless service and harnesses are pluggable runners (ADR-0003) | OpenHands made the same split: UI client, Agent Server (execution) and Automation Server (schedules) are separate services with one API; the client holds no state | ✅ consistent |
| Brief: agents need Docker and multi-service apps inside their sandbox (F-007) | Confirmed as a real need; OpenHands says plain containers cannot do it safely (privileged only) and solves it in Enterprise with a hardened runtime and user-namespace remapping | ✅ consistent; adds the constraint |

## Relevance to our framework
- **(a) Factory deployment per client size.** Copy the shape: one image for a laptop or VPS (named volume, SQLite, bound to localhost), the same image on a 2 vCPU / 4 GB VM, and a Helm chart with a single-replica StatefulSet + one PVC for a cluster, with Postgres as the switch when volume grows. Note OpenHands' own limit: their Helm chart is single-tenant and unauthenticated; multi-tenant isolation is a separate product. For Line B (installed), we should ship authentication from the start rather than make it an upgrade.
- **(b) Agent sandboxes.** Two patterns worth adopting for `Runner.sandbox`: (1) **container per run with an idle TTL** (stop after N idle minutes, keep the bind-mounted workspace and history, restart on next use), which is cheap suspend/resume without snapshots; (2) **dormant warm pool** (boot the image ahead, inject per-user secrets through an init call), which gives fast start without baking secrets into images. Copy the hardening list (non-root UID, drop all capabilities, `no-new-privileges`, PID/memory/CPU limits, API on localhost with a per-run key) as our `container` baseline, and enforce a server-side cap on requested resources (OpenHands documents that it does not).
- **(c) Booting client apps.** Agents need Docker/Compose inside the sandbox. OpenHands' statement that plain Docker offers no safe middle ground means our `container` sandbox type cannot boot Compose stacks; we need either a sysbox-type runtime or a VM (`microvm`) type for apps with several services (see S-273).
- **(d) Thin and vendor-neutral.** Core is MIT and fully self-hostable; the Agent Server API is the stable seam (usable from our factory as one more harness behind ADR-0003). Enterprise features (SSO, multi-tenancy, safe Docker-in-sandbox) are commercial. Maturity: the Agent Canvas/V1 split is recent and the docs mark older runtime pages as legacy, so expect churn.
