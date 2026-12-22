# Factory Runtime

> Design record. For the system as built, see [docs/architecture.md](../architecture.md).

> Final design, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q8 (S-253 to S-277), [F-011](../../research/findings/F-011-runtime.md). Fits the [factory-as-code spec](../factory-as-code/README.md), [identity](../identity/README.md), [agent requests](../agent-requests/README.md), ADR-0001 to ADR-0003. Claims marked *(unverified)* have no source record yet.

## Summary
Every run has two halves. The **control half** is a row in Postgres: it waits for people and CI at no cost and survives a crash. The **work half** is a **disposable sandbox** that exists only while the harness works. The service takes the commits out after each step, so waiting destroys the sandbox and resuming creates a new one on the run's branch. The factory is **one image plus Postgres**, on Compose or Helm, the shape Coder ships [S-273]. New surface: a run table, five adapter verbs, two adapters, one renamed Runner field, one ceiling, ten invariants. No workflow engine, pause, warm pool or rented fleet in v1.

## Service vs skill
**The service enforces** (ADR-0003) the invariants below, and owns the run table, the adapter, the proxy and the reaper.

**Skills decide** how to boot and test an app, from its `AGENTS.md`, `devcontainer.json` and Compose files, inside the sandbox.

**The operator sets once**, in deployment config, never in manifests (spec rule 10): adapter, concurrent sandboxes, sandbox size, backup target.

## The base
| Job | Component | Licence · status | Used from |
|---|---|---|---|
| Run state, queue, timers | Postgres tables; workers claim rows with `SKIP LOCKED` *(unverified)* | PostgreSQL | Solo |
| Sandbox on one host | Docker Engine. MicroVM by **E2B Embed**, the default (owner, 2026-11-30: revises decision 19), if it passes spike 1 [S-561]. Docker Sandboxes (`sbx`) is optional, only under the client's own Docker account and after Docker confirms the terms in writing [S-559]; gVisor where there is no KVM *(unverified on Docker)* | E2B Embed Apache-2.0, no account or licence key [S-561]; `sbx` proprietary, needs a Docker sign-in, governing terms not public [S-559]; gVisor Apache-2.0 *(unverified)* | Solo |
| Sandbox on a cluster | `agent-sandbox` with a gVisor or Kata RuntimeClass [S-260, S-262] | Apache-2.0 · Kubernetes SIG Apps, v1.x | SMB |
| Egress | Envoy, one per sandbox ([identity](../identity/README.md)) | See identity | Solo |
| Browsers | Pinned Playwright images inside the sandbox [S-276] | Apache-2.0 *(unverified)* | Solo |

**Watch, not in v1:** DBOS (MIT, but free waiting is listed as an Enterprise feature [S-269]); Temporal [S-267]; microsandbox (beta [S-259]); E2B cloud and Sprites (rented; Sprites networking not read [S-257]); Agent Substrate (very young [S-264]); memory snapshots (GKE only [S-262]); CRIU [S-265].

## The run
States: `queued → running ⇄ waiting → done | failed | cancelled`.

1. A worker claims the run and the service creates a sandbox and its proxy.
2. The harness works. After each step the service takes the commits out and pushes them to the run's branch (identity step 6).
3. When the run must wait for a person or CI, the service destroys the sandbox and stops the proxy. The answer arrives as a webhook that looks up the row; a laptop polls the forge instead.
4. Resume is a new sandbox on the branch, with a new proxy and credentials issued again (identity step 7).

Durable is not correct [S-266]: side effects carry a key of run and step, and approvals expire (14 days, our default).

## What survives a crash
**Only Postgres and the run's git branch are durable.**

| Failure | Result |
|---|---|
| Service restarts | Rows remain. Runs marked `running` with no live sandbox are queued again from the last pushed commit, up to an attempt limit |
| Host reboots or a sandbox dies | The same. Work not yet pushed in the current step is redone |
| Proxy stops | The service destroys the sandbox and the run is queued again |
| Postgres is lost | Restore from the last dump. The branches are in the forge |

A run must resume from its branch, its brief and the run log alone; harness session export is an optimisation *(unverified for the four harnesses)*, never used for the step after green checks ([agents](../agents/README.md), invariant 1). Cost: a resumed run reinstalls what its image lacks. The image is built **inside a sandbox** from the app's `devcontainer.json` and cached by digest *(spike)*.

## Sandbox interface
**Required verbs:** `create`, `exec`, `putFiles`, `getFiles`, `destroy`. `create` takes the run ID, image, size, and the proxy's address and CA.

**Optional capabilities, none used in v1:** `pause`/`resume`, `fork`, `expose`. Agents must always survive a cold resume, because most backends keep disk only [S-260, S-257]. Rules fixed in advance: the service drives every transition (provider auto-pause and wake-on-traffic stay off); each fork has its own proxy and run row; no fork or memory snapshot of a run holding an OpenBao lease.

**Adapters in v1: two,** one per deployment.

| Adapter | Where | Isolation it can deliver |
|---|---|---|
| `docker` | Laptop, VPS, Line A VM: the Compose host | `vm` where the host has a hypervisor: macOS 14+, Windows 11, or Linux with KVM, which on a VM means nested virtualization [S-259]. Otherwise `gvisor` or `container` |
| `k8s` | Client cluster | `vm` with Kata, which needs bare metal or nested virtualization [S-273]; `gvisor` |

`docker` is built first, `k8s` when the first cluster client signs. A rented provider would be a third adapter.

**The owner's PoC (decision 47).** On route `seat` the harness is the owner's own logged-in `claude` CLI, in a dedicated VM or OS user on the owner's machine. That place holds a login, so "the sandbox holds nothing" does not hold there: a recorded values exception, with its containment spikes in [model access](../model-access/README.md).

## Egress contract with identity
Each adapter must deliver, and its conformance suite must prove:
- The sandbox network is default-deny. The run's Envoy, outside the sandbox, is the only route and the only resolver. UDP, IPv6, the metadata address, other sandboxes, the service, Postgres and the host are unreachable.
- Nested Compose containers inherit this, so registries must be allowed by `egress` or `allowHosts`. `egress: none` still reaches the model through the proxy; `open` still passes through it.
- Files move only by `putFiles` and `getFiles`. No host mounts and no `sbx` clone mode [S-259]: they bypass `dataBoundaries.deny`.
- Provider secret stores and MCP gateways stay off [S-259, S-253].

**Previews stay behind the proxy because v1 opens no port.** Reviewers get run evidence (screenshots, Playwright traces, test output) attached to the pull request by the service, and the client's own CI preview where one exists [S-275]. The factory never deploys a pull request to a cluster: the app would run outside the proxy. If `expose` is added, it is reachable only through the service, behind forge login, with a time limit, never as a provider's public URL.

## Hung runs and orphans
- `limits.timeoutMinutes` is wall-clock time summed over the run's sandboxes, enforced by the service. Harness status cannot extend it. Waiting has no sandbox and does not count; it ends when the approval expires.
- Deployment config caps concurrent sandboxes; further runs queue.
- Adapters label what they create with the run ID. A reaper, at start and every few minutes, destroys sandboxes and proxies that match no `running` row (the Ryuk pattern [S-274]).
- Kill switch: stop the proxy, then destroy the sandbox.

## Postgres on one host
Compose runs a Postgres container, not SQLite [S-272], so moving up a size is `pg_dump` and restore [S-273]. It ships a nightly dump, encrypted before it leaves the host with a standard tool (the key is a deployment secret; [security](../security/README.md)), to storage the client names; install is not complete until one restore has been tested. Dumps are kept by the lifecycle rule on that storage (kit default 30 days; [compliance](../compliance/README.md)), so a dump can hold text up to that long after it expires in the run log. Run-log text expires after 30 days; run and security-event rows (fixed fields, no text) are kept 12 months ([decision 27](../decisions/README.md); traces follow the backend, decision 28). On upgrade the service dumps, drains running steps and migrates forward only. The health endpoint reports backup age, disk, KVM and memory.

## Stacks that do not fit
No pools in v1 for stacks above the sandbox size, GPU, Android (needs `/dev/kvm`), iOS (needs Macs) [S-277] or Windows *(unverified)*. **The app's own CI is the test bed:** the service already returns CI results to the agent. Onboarding records the limit and proposes the lanes that fit.

## Service invariants
1. Only the service creates sandboxes: one live run, one sandbox, one proxy. If the proxy stops, the sandbox is destroyed.
2. The proxy is the only way out of a sandbox and there is no way in.
3. No host Docker socket, privileged mode or host mount ever enters a sandbox.
4. Isolation is never below the Runner's value. If the deployment cannot deliver it, the run does not start.
5. Nested Docker runs only at `vm`. Sysbox is not kernel isolation [S-273].
6. Nothing lives only in a sandbox. The service exports before it destroys.
7. Every sandbox ends at `timeoutMinutes` or run end. Orphans are reaped.
8. Each state change is one Postgres transaction; side effects are idempotent; approvals expire.
9. An adapter or capability is offered only after it passes conformance, including egress-escape tests.
10. The channel to the host's sandbox runtime is root-equivalent. Only the service holds it.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Factory | Compose on a laptop to try it; one always-on Linux host with KVM for autonomous lanes | Same Compose file on the client's VM, or Line A | Helm on the client's cluster (Line B) |
| Sandboxes | **Run**, same host: `docker`, `vm` | **Run**, same host. Line A: one VM per client, operated by us | `k8s`, Kata or gVisor |
| Host without KVM | The run fails closed. `gvisor` only by a reviewed Policy; no nested Compose, so the app's CI tests | Choose a host with KVM | — |
| State | Postgres container + nightly dump | The same, or managed Postgres | Client's Postgres |
| Upgrades, backups | Client pulls the new image; backup built in | We do (Line A) | Client's platform team |
| Heavy, mobile, GPU | App's CI | App's CI | App's CI |

Host size is unmeasured: Coder alone asks for 2 CPU and 4 GB [S-273] *(spike)*.

**Rent vs run.** Run, for Solo and for Line A. No source shows that E2B cloud or Sprites can be locked to our proxy, and Line A needs no fleet when the cloud's VM is the tenant boundary. Cost: no scale to zero; one box per client to patch.

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| DBOS vs plain Postgres | A, B, C | Plain tables. DBOS on the watch list | Identity already needs the run table; nothing needs replay; free waiting in open-source DBOS is unconfirmed [S-269] |
| Temporal option | B, C | Cut | A second code path |
| Five adapters | A, B, C | Two: `docker`, `k8s` | Covers laptop to cluster |
| E2B cloud as second adapter | C vs B | Not in v1 | Safety: the proxy lock is unproven on rented networks. Overrides C's lighter Solo VPS |
| Identity missing from v0 | A, C | Egress contract and conformance suite | Blocker |
| Eight verbs; pause as durability | A, B, C | Five required; pause, fork, expose optional and unused | Only Postgres and the branch are durable. Files verbs kept (A) because the service checks out and publishes |
| `expose`, cluster previews | A, B, C | No port opened in v1; evidence and client CI | Thinner than C's private URL and closes A's blocker |
| Hung runs, orphans | C | Service wall clock, sandbox cap, reaper | Blocker |
| Sandbox seconds in `maxBudgetUsd` | C | Deferred until a rented adapter | Own hosts have no per-second price |
| Embedded Postgres backup | C | Nightly dump, tested restore, retention | Blocker; the audit log lives there |
| `factory doctor`, `factory upgrade` | C | Health endpoint and start-up steps | No new CLI verbs |
| Solo VPS without KVM | A, C | Fails closed; `gvisor` only by Policy | Thinnest fix that keeps the floor |
| Sysbox; `docker: true` | A, C | No field. Nested Docker only at `vm` | The `devcontainer.json` already says it |
| `Runner.sandbox` with seven fields | A, B | `isolation`, `egress`, `allowHosts` | The rest is deployment config |
| Isolation floor needs **max** | A vs B | `ceilings.isolation`, **min** in the order `vm < gvisor < container` | Keeps "no field uses max" |
| "Default `vm` for autonomous lanes" | A | One default, `vm`, for every lane | The spec has no lane-aware defaults |
| Heavy, mobile, GPU pools | B, C | App's CI | No pools to operate |
| Misread sources (S-269, S-270, S-271, S-261, S-264, S-275) | A | Corrected or dropped | Only S-273 supports "one image, only Postgres" |

## Spec delta
For [`docs/factory-as-code/README.md`](../factory-as-code/README.md). `v1alpha1` may break, so there is no alias for `type`. Items 1 to 6 are applied in the spec.

**1. Runner paragraph.** Replace the `sandbox` clause with:

> `sandbox: {isolation: vm|gvisor|container, egress: none|package-mirrors|open, allowHosts: [host]}` (default `vm`, `package-mirrors`)

and add: "`isolation` is the kernel boundary around the agent and the app it boots. Which adapter delivers it is deployment config. `limits.timeoutMinutes` is wall-clock time summed over the run's sandboxes. See [runtime](../runtime/README.md)."

```yaml
# Runner
sandbox:
  isolation: vm            # was `type`. vm | gvisor | container. Default: vm
  egress: package-mirrors  # unchanged
  allowHosts: []           # unchanged
# Policy
ceilings:
  isolation: vm            # weakest isolation a Runner may request
```
Migration: `type: microvm` → `isolation: vm`; `type: container` → `isolation: container`, which now also needs `ceilings.isolation: container` in a local policy.

**2. Policy table, `ceilings` row.** Add `isolation` to the field list, and to the meaning: "`isolation`: the weakest sandbox isolation a Runner may request."

**3. Combine table.** Add one row; "No field uses **max**" stays true:

| What | Rule |
|---|---|
| Policy `ceilings.isolation` | **min** in the order `vm` < `gvisor` < `container` |

**4. Settings and guardrails.**
- "Validation fails if a setting exceeds a ceiling": add "weaker isolation" to the list.
- Built-in defaults: add "isolation `vm`".
- Add a bullet: "A sandbox reaches the network only through its proxy, never runs below the Runner's `isolation` (if the deployment cannot deliver it, the run does not start), and runs nested Docker only at `vm`: service invariants, not fields."

**5. Deferred.** Add: "sandbox provider, size, warm-pool, idle, pause, fork and preview fields."

**6. Decisions from review.** Add: `| Sandbox isolation | [runtime](../runtime/README.md) | type → isolation; ceilings.isolation, min in the order vm < gvisor < container | A floor without max; the adapter is deployment config |`

Closed after this delta: a *pack* policy that sets `ceilings.isolation: container` (or `ceilings.egress: open`) where no local policy does no longer loosens the built-in default. Built-in defaults are a floor for packs; only a local policy moves one (spec, Reuse and merging).

## Spikes before build
1. Can E2B Embed, and Docker with gVisor, be locked to an outside Envoy? How does the service, a Compose container, drive E2B Embed on the host, and what does the host need [S-253]? **Licence check:** done; E2B Embed is Apache-2.0 [S-561]. `sbx` is proprietary and its governing terms are not public [S-559], so it is used only under the client's own Docker account, after Docker confirms the terms in writing.
2. Cold resume time; host size for the factory plus one client stack.
3. Source records: a Postgres queue library, gVisor on Docker.

## Open questions for the owner
None open: all four were closed on 2026-11-29 in the [decision log](../decisions/README.md), round 2, items 16 to 19. The owner revised item 19 on 2026-11-30 (Round 7, L3): E2B Embed is the default, `sbx` optional.
