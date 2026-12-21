# Architecture

This page shows the factory's parts and how they connect: packages, the service loop, the store, seams and adapters, the VM and the network. For what happens to one request from start to merge, read [How it works](how-it-works.md).

> **State.** The factory is a proof of concept. Local mode, on the owner's Mac, is the only setup in daily use, and it runs with three protections off (see [where a step runs](#where-a-step-runs-in-local-mode)). Cloud mode is built, not proven.

An **item** is one piece of requested work. A **run** is one attempt to finish an item. A **step** is one agent session inside a sandbox; a run has one or more steps. The **control repo** is the GitHub repository that holds the factory's settings in `.factory/`. An **app repo** is a repository the factory changes.

## One process, one Postgres

```mermaid
flowchart LR
  subgraph doors["Doors"]
    cli["CLI: factory"]
    console["Console (separate repo)"]
    slack["Slack"]
    mcp["MCP door"]
  end
  subgraph svc["Service process"]
    http["Loopback HTTP API<br/>127.0.0.1:7461"]
    cat["Action catalogue"]
    mods["Modules<br/>intake, run, publish,<br/>review, gates, recovery"]
    wiring["wiring.ts"]
  end
  seams["Seams<br/>(interfaces)"]
  adapters["Adapters<br/>forge-github, sandbox-poc,<br/>harness-claude, ..."]
  store[("Postgres")]
  cli --> http
  console --> http
  slack --> http
  mcp -->|"in process"| cat
  http --> cat --> mods
  mods --> seams
  mods --> store
  wiring -->|"only importer of adapters"| adapters
  adapters -.->|"implement"| seams
```

The factory is one Node service and one Postgres database. A **door** is a thin client that people and agents use to reach it: the CLI, the console, Slack or the MCP door. Every door call names an action in one catalogue, and one handler serves it. Team chat, off by default, has its own routes. [Using it](using-it.md) covers each door.

**Start-up.** The service reads its config, checks Postgres, builds its modules, checks that every action has a handler, and applies `.factory/` from the control repo. It then sweeps runs that a crash left behind, opens the MCP door, probes the VM, opens the HTTP API and starts the loop. Three faults refuse the start: Postgres down, a missing module, or an action with no handler. A bad `.factory/` or a silent VM does not: `factory status` shows the problem, and runs fail their own start checks.

**The loop.** Each tick runs one module at a time in a fixed order: core, recovery, intake, run, session, publish, review, onboard. A failing tick is logged and the loop goes on. With more than one live step, the run module also ticks on its own timer.

## Package map

Packages live in `core/packages/`; packs live in `packs/`.

| Group | Packages | Job |
|---|---|---|
| Contract | `api` | The action catalogue (one Zod schema per action: input, output, which doors hold it), item and run states, path rules, the HTTP client |
| Service | `service` | Intake, runs, publish, review, gates, recovery; `wiring.ts` picks the adapters |
| Store | `store` | Migrations, queries, the run queue, the append-only log |
| Seams | `seams` | Interfaces, contract suites, reference fakes |
| Adapters | `sandbox-poc`, `sandbox-e2b`, `proxy`, `seat-box`, `harness-claude`, `forge-github`, `tracker-github`, `route-key`, `telemetry-otlp`, `dump-s3`, `advisory-osv`, `redactor-presidio` | One vendor each, behind a seam |
| Doors | `cli`, `mcp`, `slack`, `chat-team`, `launcher` | Thin clients of the service; `factory start` (the launcher) opens your own `claude` on an item |
| Factory definition | `spec`, `ofs`, `factory` | Schemas and validation for `.factory/`, `factory install` and the lock file |
| Optional modules | `ask`, `curator`, `multi-app`, `webhooks`, `shadowing`, `accept-screen` and others | Off by default; each needs its own setting |

One rule holds the shape together: **only `service/src/wiring.ts` imports adapters, and adapters import only `seams`.** Dependency-cruiser enforces it in CI (`pnpm run depcruise`), along with a ban on importing the Claude Agent SDK.

## Seams and adapters

A **seam** is a TypeScript interface for anything outside the service. An **adapter** implements one seam for one vendor. Each seam has a contract suite, which every adapter must pass, and a fake, which the service's own tests use.

| Seam | Adapter today | Fake | Contract suite |
|---|---|---|---|
| Sandbox | `sandbox-poc`: Lima VM over ssh (local mode, works today). `sandbox-e2b`: E2B microVM (cloud mode, built, not proven) | `FakeSandbox` | `sandboxContract`, `sandboxVmContract` |
| Proxy | `open-local`: enforces nothing (local mode). `proxy`: Envoy (cloud mode, built, not proven) | `FakeProxy` | `proxyContract`, `egressContract` |
| Harness | `harness-claude`: the unmodified `claude -p` | `FakeHarness` | `harnessContract` |
| Forge | `forge-github`: a GitHub App | `FakeForge` | `forgeContract` |
| Tracker | `tracker-github`: GitHub Issues | `FakeTracker` | `trackerContract` |
| Model route | seat route: your Claude login (works today). `route-key`: an API key held at the proxy (built, not proven) | `fakeSeatRoute`, `fakeKeyRoute` | `modelRouteContract`, `keyRouteContract` |
| Telemetry | `telemetry-otlp` (off by default) | `RecordingTelemetry` | `telemetryContract` |
| Clock | system clock | `FakeClock` | `clockContract` |
| Dump store, advisories, redactor | `dump-s3`, `advisory-osv`, `redactor-presidio` (off by default) | `FakeDumpStore`, `FakeAdvisorySource` | `dumpStoreContract`, `advisorySourceContract`, `redactorContract` |

## Store

The store is Postgres. Plain SQL migrations run forward only, all pending ones in one transaction. Every service connection runs as `asf_service`, a role that cannot log in and holds only the grants the service needs. `run_log` is append-only: the role may only read and insert, and a trigger refuses update, delete and truncate. The only deletion is the retention prune of rows older than 12 months.

| Table | Holds |
|---|---|
| `work_items` | One row per item and its state |
| `briefs` | The plan for an item |
| `runs`, `run_steps` | Each attempt and each step in it |
| `run_text` | Plan, report and review text, each with an expiry date |
| `run_log` | Every event, append-only |
| `factory_state` | One row: applied commit, pause, model map |

## One step's sandbox lifetime

```mermaid
sequenceDiagram
  participant S as Service
  participant R as asf-runner (root, in the VM)
  participant C as claude -p (asf-run)
  participant M as MCP door (host)
  participant G as GitHub
  S->>R: create
  Note right of R: fail-closed checks, new step folder
  S->>R: put (tar of the checkout)
  S->>R: exec (MCP port forwarded with ssh -R)
  R->>C: reset home, start under a timeout
  C->>M: get_step_input (run token)
  M-->>C: the plan
  C-->>R: exits
  R-->>S: exit status, every asf-run process killed
  S->>R: get
  R-->>S: tar of the worktree
  S->>R: destroy
  Note over S: publish checks on the worktree
  S->>G: push the factory/ branch, open the pull request
```

Each step gets one sandbox, from create to destroy. The agent reads its plan only through the MCP tool `get_step_input`. The step never publishes: the service treats the worktree as untrusted, runs the publish checks, then commits, pushes and opens the pull request itself.

In the VM, a root-owned program, `asf-runner`, does the work. Its verbs are create, put, exec, get, destroy, list, toolchains and stats. It resets the run user's home before each exec and kills every run-user process after it.

## Where a step runs in local mode

![Local mode: the host and the Lima VM](assets/local-topology.svg)

**Local mode** runs every step in a Lima VM on your Mac, one VM per slot. The VM has no host folders and no port forwards. Two users live in it:

- `asf-ctl` is the only ssh login. Its key may run one command: `sudo asf-runner <verb>`.
- `asf-run` runs the agent and holds your `claude` login.

The service reaches the VM only over ssh. For exec, one reverse forward brings the MCP port into the VM's loopback. An nftables rule lets `asf-run` reach that port, the local DNS stub and the public internet. It drops the host gateway, private and link-local ranges, and all IPv6.

Three protections are off in local mode: there is no microVM, egress is open with no run proxy, and the `claude` login sits beside the agent's commands. Local mode therefore starts only for the owner's own repositories and refuses client work. The [security model](security-model.md) explains what this costs.

## Egress

| Mode | Egress | Status |
|---|---|---|
| Local mode | Open IPv4 to the internet; host, private ranges and IPv6 blocked | Works today, open by design |
| Cloud mode | One Envoy proxy per run, default deny, only the hosts the run's plan allows; a host firewall for the Envoy user | Built, not proven |

**Cloud mode** uses E2B microVMs and Envoy. Without a sandbox, a proxy and a model route configured, the service refuses to start in cloud mode. Cloud mode has not passed a real conformance run.

## GitHub

The factory acts on GitHub as a GitHub App. It polls; the App's webhook is inactive. Each call gets an installation token for one repository, with write access only to push, open a pull request, set a status or merge. Tokens stay in the service's memory. The App pushes only to `factory/**` branches, and each push must match the expected head and be a fast-forward. Requests become issues in a tracker repository, which the service also polls.

## Packs

A **pack** is a versioned folder of agent text: workers, stage prompts and skills. The control repo pins packs in its lock file.

| Pack | Role |
|---|---|
| `core` | The workers, stage prompts and skills the engine runs |
| `security`, `new-product`, `visual` | Add-ons, off by default until the lock pins them |
| `kit` | An install kit for app repos (CI templates, checklists); the service does not load it |

## Limits worth knowing

- One live step at a time by default. Local mode allows up to 4, with one Lima VM per slot; cloud mode refuses more than 1.
- One harness: Claude Code. Other harnesses are planned.
- The doors bind loopback only. A team-reachable listen address is refused at start (planned).
- One forge: GitHub.

## Design records

[docs/architecture/](architecture/README.md), [docs/architecture/execution.md](architecture/execution.md) and [docs/runtime/](runtime/README.md) describe the target design. Parts are not built. Where they disagree with this page, the code wins.

## Read next

- [How it works](how-it-works.md): one request from intake to merge
- [Security model](security-model.md): what each boundary protects, and what local mode gives up
- [Operator runbook](../core/README.md): every setting and command
