# Local microVM sandboxes for agents: Docker Sandboxes (`sbx` CLI: overview, get started, architecture, isolation, MCP gateway, kits, local vs cloud, Sandboxes API, Docker Agentic Platform) + microsandbox (README)

> **Source record**
> - **ID:** S-259
> - **Author / org:** Docker Inc.; microsandbox maintainers (github.com/zerocore-ai/microsandbox)
> - **Type:** platform/repository: product documentation + open-source repository (folder: `platforms/`)
> - **Date:** living documents, undated; current as retrieved
> - **URL:** https://docs.docker.com/ai/sandboxes/ (and `get-started`, `architecture`, `security/isolation`, `mcp-gateway`, `customize`, `cloud/local-vs-cloud`, `install`, `faq`, read as `.md`); https://docs.docker.com/ai/sandboxes-api/ ; https://docs.docker.com/agentic-platform/ ; https://github.com/zerocore-ai/microsandbox (README, LICENSE)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 the Docker pages were read as Markdown, most in full, architecture/isolation/install/FAQ in part. Not read: Docker billing and limits pages, kits reference, the standalone `docker/mcp-gateway` repository, Docker blog posts. microsandbox README read in full
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (Docker docs copyrighted; microsandbox Apache-2.0)

## Summary
**Docker Sandboxes** run coding agents (Claude Code, Codex, Devin, Kiro, OpenCode and others) on a developer's own machine, each in a **microVM with its own Linux kernel and its own Docker daemon**, via the standalone `sbx` CLI (the older `docker sandbox` commands in Docker Desktop are deprecated). The `sbx` CLI and local compute are free, including for commercial use. A sandbox can mount the host workspace (same absolute path), work in a private clone, or have no mount; everything else inside (images, containers, packages, agent history) persists until the sandbox is removed. A host-side **MCP gateway** registers MCP servers and OAuth credentials once and exposes them to agents inside sandboxes; **kits** (YAML descriptor published as an OCI image) package tools, network rules, credentials and start-up services; organisation admins can centrally govern network, filesystem and MCP policy. The same CLI targets **cloud sandboxes** on Docker-managed compute (pay-as-you-go, experimental "Docker Agentic Platform") with a TypeScript SDK and REST API. **microsandbox** is an Apache-2.0, beta, embeddable library/CLI built on libkrun that boots OCI images as local microVMs (claimed <100 ms on an M1) with pause/resume, snapshot and fork.

## Detailed notes

### Docker Sandboxes: model and isolation
- Each sandbox: own Docker daemon, filesystem and network; the agent can build images and start containers without touching the host daemon.
- Isolation layers named: hypervisor, network, Docker Engine; the docs treat the hypervisor boundary, not privilege separation inside the VM, as the isolation control.
- Platforms: macOS 14+, Windows 11 with Windows Hypervisor Platform, Linux with KVM (user in the `kvm` group; nested virtualization needed when the host is itself a VM). Headless Linux is supported.
- First run pulls the agent image; later runs "start in seconds".
- Network: on first run the user chooses a policy preset (e.g. **Balanced**: common development services allowed, other destinations blocked unless approved).
- Credentials: Claude subscription login via OAuth inside the sandbox keeps the session token on the host; API keys stored with `sbx secret set`.

### Workspaces and persistence (architecture)
- Direct mount: host files via filesystem passthrough at the same absolute path (instant changes, no sync). Clone mode: host repo mounted read-only, agent works in a private clone. No-mount mode (since `sbx` 0.42.0): files live in the sandbox.
- Everything created inside persists across stops and restarts until the sandbox is removed; sandboxes do not share image caches. (No memory snapshot/pause for local sandboxes was described in the pages read.)

### MCP gateway
- Register servers on the host with `sbx mcp add` (OAuth handled on the host); expose them to a sandbox at creation (`--static-mcp`). The agent sees one MCP endpoint. Supported agent integrations: Claude Code, Codex, Devin, Kiro, OpenCode.
- Separate from the Docker Desktop MCP Toolkit; cloud sandboxes use MCP servers configured in Docker Agentic Platform.

### Kits and environment files
- A kit = YAML descriptor + files, published as a container image (e.g. `docker.io/sbx/claude:<version>`), contributing tools, network access, credentials, setup commands, agent instructions and **services started with the sandbox** (e.g. a dev server for previews). Kits compose; verified-publisher kits are on Docker Hub.
- A sandbox environment file selects kits plus workspace paths, resources, credentials and lifecycle commands (an editable, shareable per-project definition).

### Local vs cloud
| | Local | Cloud |
|---|---|---|
| Compute / billing | host machine, no metered charge | Docker-managed, pay-as-you-go per second |
| Workspace | host mounts or private clone | no host access; clone or transfer files |
| Hardware | GPU passthrough, USB, display, nested virtualization | none |
| Ports | bound to host ports | public HTTPS URL |
| Lifetime | persists across stops until removed | expires by time-to-live and timeout action |
- Resources (sandboxes, templates, secrets, volumes, policies) are separate per backend. A documented limitation affects Docker exec/healthchecks in cloud sandboxes, which can affect Compose service readiness.
- **Sandboxes API/SDK** (cloud only): TypeScript SDK and REST API with OpenAPI spec to create sandboxes, run commands, transfer files, manage images, snapshots, volumes and secrets. **Docker Agentic Platform** (experimental) adds a web console; running or paused sandboxes can be returned to.

### microsandbox (README)
- Runs untrusted workloads (agents, user code, CI jobs, dev environments) in local microVMs; hardware isolation; Linux, macOS and Windows; OCI images from any registry; Docker-like image/command/shell/volume workflows.
- Embeddable: "Spawn VMs right within your code. No setup server. No long-running daemon." Detached long-running sandboxes; secrets that never enter the VM; agent skills and an MCP server.
- Fork live sandboxes, save and restore running state (demos of pause/resume, snapshot and fork are linked).
- Built on libkrun and smoltcp; boot time "under 100 milliseconds" measured as guest boot on an M1.
- Status: "still beta software"; Apache-2.0.

## Key quotes
1. "Each sandbox gets its own Docker daemon, filesystem, and network" (Docker Sandboxes, Get started)
2. "Every sandbox runs inside a lightweight microVM with its own Linux kernel." (Docker Sandboxes, Isolation)
3. "The `sbx` CLI and local sandbox compute are free to use, including for commercial work." (Docker Sandboxes overview)
4. "you register MCP servers once on the host, and the sandbox gateway exposes them to supported agents inside isolated sandboxes." (Docker Sandboxes, MCP gateway)
5. "Microsandbox is still beta software." (microsandbox README warning; original is bold)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "Docker/K8s on client VMs" as a sandbox provider option (ADR-0002) | Docker now ships a microVM sandbox runtime for agents, local and cloud, separate from plain Docker Engine containers | ✅ confirmed, and stronger than plain containers |
| `Runner.sandbox.type: container \| microvm` (factory-as-code README) | Docker's own agent sandbox is a microVM that contains a Docker daemon; containers run inside the VM | ⚠️ supports making `microvm` the default for untrusted agents |

## Relevance to our framework
- **(a) Factory deployment.** For the solo-founder/laptop tier, `sbx` gives free, local microVM isolation on macOS, Windows and Linux with nothing to operate; the factory can drive it as a runner backend. Central organisation policy (network, filesystem, MCP) is a separate paid subscription and fits SMB/enterprise clients that already standardise on Docker.
- **(b) Agent sandboxes.** Local sandboxes persist until removed (no idle compute when the host sleeps, but no memory pause either). Cloud sandboxes add TTL and per-second billing. microsandbox is the lightest embeddable option with fork/snapshot, but beta.
- **(c) Booting client apps.** A private Docker daemon per sandbox means an agent can run the client's own `docker compose up` unchanged, the most direct answer to "agents must boot the client's apps". Kits can declare those services; watch the cloud exec/healthcheck limitation.
- **(d) Thin and vendor-neutral.** Reuse the patterns, not necessarily the product: host-side secrets and OAuth (token never enters the sandbox), a host-side MCP gateway, network policy presets, and a kit = OCI-published bundle of tools + policy + services (close to our `.factory/` packs). The kit and environment-file formats are Docker-specific; the CLI is free but not stated to be open source in the pages read.
