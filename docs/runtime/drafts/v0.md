# Factory Runtime — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Evidence: [F-011](../../research/findings/F-011-runtime.md) · Extends: [factory-as-code spec](../factory-as-code/README.md) (`Runner.sandbox`)

## In one paragraph
Agents aren't web apps: they are **isolated, stateful, single-instance workloads that sit idle most of the time** [S-263]. So we split every run in two. A **durable control loop** lives in the factory and waits on Postgres without using compute [S-266, S-269]. A **disposable sandbox** does the work and is paused or stopped while the agent waits [S-253, S-270]. The factory itself is **one container image whose only state is Postgres**, run with Docker Compose on one machine or Helm on a cluster [S-273, S-271]. Sandboxes come from existing providers behind **one small interface**, chosen per client size. Client apps boot **inside** the sandbox, never on the host.

## 1. Two halves of every run
| Half | Where | While waiting | Tool |
|---|---|---|---|
| **Control loop** (state, steps, approvals, timers) | Factory service | Costs nothing: a row in Postgres | Durable workflows on Postgres (DBOS by default; Temporal for clients who already run it) [S-269, S-267, S-266] |
| **Sandbox** (repo, harness, tools, app under test) | Sandbox provider | Paused (memory kept) → stopped (disk kept) → archived | Provider adapter [S-253, S-257, S-262] |

Durable isn't the same as correct: steps need idempotency keys, approvals expire, workflows are versioned [S-266].

## 2. The factory's own deployment
| Client size | How it runs | State |
|---|---|---|
| Solo (1–5) | `docker compose up` on a laptop or small VPS (2 vCPU / 4 GB) | Embedded Postgres |
| Startup (5–30) | Same Compose file on a VPS, or managed by us (Line A) | Postgres (managed or embedded) |
| SMB (50–150) | Helm chart on the client's cluster (Line B) | Client's Postgres |

One image everywhere [S-270, S-271]; the only state is Postgres, so moving up a size is a database move, not a rewrite (avoid SQLite dead ends [S-272]). Secrets are injected at start, never baked into images [S-270].

## 3. Sandboxes: one interface, adapters per provider
**Interface:** `create`, `exec`, `pause`, `resume`, `fork`, `expose(port)`, `lease` (heartbeat that keeps a busy agent awake), `destroy` [S-253, S-256, S-257].

| Where | Default adapter | Why |
|---|---|---|
| Laptop | Docker Sandboxes (`sbx`): local microVM with its own Docker daemon [S-259] | Free, isolated, Compose works inside |
| VPS | E2B self-hosted (Firecracker; pause keeps memory; fork) [S-253] | Open source (Apache-2.0), fast resume [S-261] |
| Kubernetes | `agent-sandbox` resources with gVisor or Kata, warm pools [S-262, S-260] | Native to the client's cluster |
| Managed by us | E2B cloud or Fly Sprites [S-253, S-257] | Pause/resume and wake on request |
| Very large fleets (later) | Google Agent Substrate: many agents on few warm workers [S-264] | Density; v1.0, joining CNCF |

**Lifecycle:** `running → paused → stopped → archived`, driven by idle timers; harness "working" status and the lease count as activity [S-270, S-260]. Snapshot a prepared environment once (dependencies installed, apps built) and fork from it for each task [S-253, S-256].

## 4. Proposed change to `Runner.sandbox`
Today's `type: container|microvm` mixes two choices [S-259 note]. Replace it with:
```yaml
sandbox:
  provider: auto            # auto | docker-sbx | e2b | k8s-agent-sandbox | sprites
  isolation: vm             # container | gvisor | vm   (guardrail: Policy can set a minimum)
  docker: true              # apps can run Compose inside
  egress: package-mirrors   # unchanged
  warmPool: 0               # opt-in
  idle: { pauseAfter: 5m, stopAfter: 30m, deleteAfter: 7d }
```
`isolation` becomes a guardrail: `Policy.ceilings` sets the **minimum** (default `vm` for autonomous lanes).

## 5. Booting and testing client apps
- **Compose inside the sandbox**, using the app's own `devcontainer.json`/Compose files (F-010). Never mount the host Docker socket or run privileged; use a microVM or Sysbox [S-273, S-274].
- **Previews on clusters:** for heavier stacks, deploy the PR to its own namespace or VM, test, post the URL, sleep when idle, delete on close [S-275].
- **Browsers:** pinned Playwright images or isolated Playwright MCP profiles [S-276, S-157].
- **Mobile:** Android emulators need hosts with `/dev/kvm` (a separate pool); iOS needs Macs because of Apple's license (two macOS VMs per Mac) [S-277].

## 6. Deferred
- Raw checkpoint/restore (CRIU): Kubernetes can checkpoint but not restore yet [S-265].
- GKE-only memory snapshots and Agent Substrate until a client needs that scale [S-262, S-264].

## 7. Open questions
- DBOS (Postgres only) as the default durable layer, or keep it simpler with plain Postgres tables until needed?
- Do we run our own sandboxes for Line A, or rent (E2B cloud, Sprites)?
