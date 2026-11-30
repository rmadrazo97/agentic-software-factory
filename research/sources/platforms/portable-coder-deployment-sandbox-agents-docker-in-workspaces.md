# Coder docs: architecture and install (single binary with built-in PostgreSQL, Docker, Kubernetes), workspace autostop and dormancy, prebuilt workspaces, "Sandbox agents" (kernel, network and secrets isolation, fast startup) and "Docker in workspaces" (Sysbox, Envbox, rootless Podman, privileged sidecar) + the Sysbox README

> **Source record**
> - **ID:** S-273
> - **Author / org:** Coder Technologies (docs in the `coder/coder` repository); Nestybox / Docker (Sysbox)
> - **Type:** platform/repository: product documentation and open-source README (folder: `platforms/`)
> - **Date:** living documents; current as retrieved (the sandbox page cites an EKS feature dated 2026-10)
> - **URL:** https://github.com/coder/coder/tree/main/docs (published at https://coder.com/docs). Files read: `install/plan/architecture.md`, `install/server/docker.md`, `admin/setup/index.md`, `install/plan/sizing/index.md`, `workspaces/workspace-scheduling.md`, `templates/managing-templates/schedule.md`, `templates/extending-templates/prebuilt-workspaces.md`, `templates/extending-templates/sandbox-agents.md`, `templates/extending-templates/docker-in-workspaces.md`; https://github.com/nestybox/sysbox (README)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 the Docker install, sandbox-agents, docker-in-workspaces, prebuilt-workspaces and scheduling pages were read in full or nearly; architecture, sizing (validated architecture) and admin setup were read in part; the Sysbox README was read through License and Relationship sections. Not read: Kubernetes install page, sizing tables per user count, the registry templates themselves, the Coder pricing page
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (Coder is AGPL-3.0 with Premium features under a commercial license; Sysbox is Apache-2.0)

## Summary
Coder is the most complete public example of a **self-hosted control plane for long-lived, stateful, idle-prone workspaces**, now explicitly marketed for AI agents. Its control plane (`coderd`) is a thin API whose only state is PostgreSQL; the default install bundles a **built-in PostgreSQL** (downloaded on first run) into one process, documented as fine for production, with a `pg_dump` path to an external database. Workspaces are whatever Terraform can create (Docker containers, Kubernetes pods, VMs), with autostop on inactivity and (Premium) dormancy and auto-deletion. For agents, the "Sandbox agents" page lays out the real trade-offs as four building blocks: **kernel isolation** (VMs, gVisor, Kata, Nitro), **network isolation** (NetworkPolicy, egress proxy, OpenShell, Cilium), **secrets isolation**, and **fast startup** (prebuilt-workspace pools, faster templates, Kubernetes agent-sandbox warm pools), noting that ready capacity costs idle compute. "Docker in workspaces" compares four ways to let a workspace run Docker; **Sysbox** gives Docker and systemd inside an unprivileged container through user namespaces, but is not kernel isolation.

## Detailed notes

### Architecture and install
- `coderd` is the control plane ("a thin API that connects workspaces, provisioners and users"); it stores state in Postgres and is the only component that talks to it. `provisionerd` runs Terraform (the only provider); external provisioners can be added. Workspace **agents** inside each workspace provide SSH, port forwarding, liveness and startup scripts.
- Default installs bundle `coderd` and Postgres into one system service; the docs say running production this way is "perfectly fine", with decomposition for latency, scale or HA.
- If no database URL is set, Coder downloads PostgreSQL binaries and keeps all data in its config root (built-in PostgreSQL 13). Migration to an external database: `pg_dump` the built-in one and restore. Air-gapped installs need an external database.
- Docker install (Linux only): 2 CPU and 4 GB free. A Compose file with a Postgres container, or a single `docker run` with the built-in database for proof of concept, mounting the host Docker socket so Coder can create Docker workspaces. External Postgres 13+ recommended for production.
- The Coder Validated Architecture prescribes Kubernetes with reference architectures up to 3,000 users (single and multi-region).

### Idle handling and cost
- Autostop stops a workspace after a set time; an "activity bump" extends it while there is an active session (VS Code, JetBrains, web terminal, SSH) or **when an AI agent reports "working" task status**. A background process (e.g. Claude Code in detached `tmux` or `nohup`) does not count as activity, so an autostop deadline will stop it mid-work.
- **Dormancy threshold** (Premium): inactive workspaces become dormant (stopped, not eligible for autostart, must be reactivated); **dormancy auto-deletion** (Premium) deletes them after a further period.

### Prebuilt workspaces (Premium)
- A reconciliation loop keeps a pool of ready workspaces per template preset; creating a matching workspace **claims** one. Pools have TTLs and time-based scheduling (scale up in working hours, down at night) and count toward quotas. Prebuilds do not follow normal autostart/autostop.

### Sandbox agents page
- Defines a sandbox by kernel, network and secrets isolation, plus speed. Trade-off table: kernel isolation "needs node support that managed node pools can lack"; finer network rules need more components; less secret access means more setup; "Ready capacity costs idle resources".
- **Kernel isolation:** VM per workspace (more expensive, slower to start); gVisor (user-space kernel; slower for file-heavy work); Kata Containers (pod in a small VM; needs bare metal or nested virtualization); EKS Nitro Sandboxes (Firecracker VM per pod, EKS only). Selected per pod with a Kubernetes RuntimeClass, optionally as a user-chosen parameter. "Sysbox isn't kernel isolation": it maps root to an unprivileged user but syscalls still hit the node kernel; use it when agents need Docker and add gVisor/Kata if they also need kernel isolation.
- **Network isolation:** NetworkPolicy (IP-based, built in; may be accepted but not enforced by the CNI, so test it), egress proxy such as Squid (by host name), NVIDIA OpenShell (by host name and binary; nested and slower to start), Cilium (DNS, IP, HTTP rules). Pod-wide rules are harder to bypass than per-process wrappers. Recommends an additional firewall outside the cluster and DNS limits. Example rule sets: route all model traffic through an AI Gateway; allow only internal Git and artifact store; no internet for sensitive research.
- **Secrets isolation:** every process gets the workspace agent token (`CODER_AGENT_TOKEN`), so scope it; use scoped AI Gateway tokens, service accounts, dynamic secrets.
- **Fast startup:** "If the sandbox takes minutes to start, users run the agent on their own machine instead, outside every control on this page." Options: prebuilt workspaces (Premium; idle cost); speeding up templates (bake tools into the image; no idle cost); Kubernetes SIG **agent-sandbox** warm pools (`SandboxTemplate` + `SandboxWarmPool`; another controller, idle cost). The page cites a Coder talk taking a Kubernetes template from 98 s to 1.8 s (not verified here).
- Registry templates combine these: agent-sandbox (gVisor/Kata + NetworkPolicy + scoped gateway token + warm pools), Plain Sandbox (optional gVisor/Kata + Squid), OpenShell.

### Docker in workspaces
| Method | Summary from the page |
|---|---|
| Sysbox runtime | Install `sysbox-runc` on Docker hosts or Kubernetes nodes; secure Docker-in-Docker and systemd-in-Docker; works on GKE, EKS, AKS (compatible distros only) |
| Envbox | Coder's image bundling Sysbox: an outer **privileged** container runs the Sysbox daemons and spawns an unprivileged inner workspace container; no node changes, but slower start; same kernel requirements |
| Rootless Podman | No custom runtime or privileged containers; needs FUSE device exposure (smarter-device-manager), user namespaces enabled (Bottlerocket disables them by default), SELinux adjustments |
| Privileged sidecar | Docker daemon as a privileged sidecar; "This is insecure": workspaces can gain root on the host |

### Sysbox README
- Open-source runtime (a specialised runc), "originally developed by Nestybox (acquired by Docker on 05/2022)". User namespace on all containers (root in the container has no host privileges), virtualised parts of procfs/sysfs, locked initial mounts.
- Lets containers run systemd, Docker, Kubernetes/K3s, buildx without privileged mode or special images. "Unlike alternative runtimes such as Kata and KubeVirt, it does not use VMs", so it avoids nested virtualization but gives less isolation than VM runtimes. Can run side by side with runc and Kata.
- Apache-2.0. Docker is the main sponsor but Sysbox is "not officially supported by Docker"; support is best effort via GitHub and Slack.

## Key quotes
1. "It is a thin API that connects workspaces, provisioners and users." (Architecture, coderd)
2. "If the sandbox takes minutes to start, users run the agent on their own machine instead, outside every control on this page." (Sandbox agents, Fast startup)
3. "Sysbox isn't kernel isolation." (Sandbox agents, Kernel isolation)
4. "A process that runs in the background doesn't open a session, so Coder doesn't count it as activity." (Workspace scheduling)
5. "Unlike alternative runtimes such as Kata and KubeVirt, **it does not use VMs**." (Sysbox README)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| `Runner.sandbox.type: container \| microvm` in our factory-as-code draft | Coder treats isolation as a per-pod RuntimeClass choice (runc, Sysbox, gVisor, Kata, Nitro) with explicit trade-offs; "container" alone does not say whether Docker-in-sandbox or kernel isolation is available | ⚠️ our two values are too coarse |
| Kagent (S-197) runs agents as Kubernetes resources | Coder points to the Kubernetes SIG agent-sandbox project (`SandboxTemplate`, `SandboxWarmPool`) as the cluster primitive for agent sandboxes and warm pools | ✅ consistent; names a newer primitive |

## Relevance to our framework
- **(a) Factory deployment per client size.** Coder's pattern is the one to copy for our own control plane: **one binary/image whose only state is Postgres, with an embedded Postgres by default** and a documented `pg_dump` move to managed Postgres. That avoids n8n's SQLite→Postgres gap (S-272) while keeping a one-command install. Clusters get the same binary via Helm, with stateless replicas in front of one database.
- **(b) Agent sandboxes.** Replace `sandbox.type: container|microvm` with a small capability set the operator maps to a runtime: `docker: true|false` (needs Sysbox or a VM), `kernelIsolation: none|gvisor|vm`, `egress` (keep ours), plus a `warmPool` size and `idle: {stopAfter, deleteAfter}`. Track activity from the harness (agent "working" status, as Coder does) so autostop never kills a running agent, and so an agent waiting on a human or another agent can be stopped and resumed. Warm pools cost idle compute; make them opt-in per client.
- **(c) Booting client apps.** For multi-service apps, the safe default on Kubernetes is Sysbox (unprivileged Docker + Compose in the sandbox) or a VM; avoid privileged sidecars and host-socket mounts. On a single VPS, Sysbox on the Docker host gives the same capability without Kubernetes. Note Sysbox's kernel and distro requirements and its best-effort support.
- **(d) Thin and vendor-neutral.** Coder is AGPL and self-hostable; prebuilds and dormancy are Premium. For the agent-specific parts (warm pools, runtime classes) the upstream, neutral building blocks are the Kubernetes agent-sandbox SIG project, gVisor, Kata and Sysbox, which we can target directly without depending on Coder. Coder itself is a candidate "bring your own workspace platform" integration for enterprise clients that already run it.
