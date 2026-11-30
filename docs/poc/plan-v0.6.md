# v0.6 Sandbox and egress build plan

> **Status: v1 — 2026-11-30.** It extends the [v0.1 plan](plan.md) ("v0.1 §n") and the [v0.2](plan-v0.2.md) to [v0.5](plan-v0.5.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [runtime](../runtime/README.md), [identity](../identity/README.md), [security](../security/README.md), [model access](../model-access/README.md) (Personal mode, containment), the [stack proposal](inputs/stack.md) and decisions 18, 19, 47, 55, L3 and L4. Its own choices are marked *(ours)*; see §13.
>
> **Numbering.** Checked against the v0.5 plan as it reads on 2026-11-30: its migration is `20261204…`, its invariants end at 46 and its scenarios at (bb). So this plan's migration prefix (`20261205…`), invariants (47 on) and scenarios ((bc) on) stand; V6-0 renumbers them if v0.5 moves. Invariants are always written `inv-NN`; a bare "47" or "55" is the decision.
>
> **Build limit.** The build container has no Docker daemon, KVM or E2B host. All code is proven on fakes: an HTTP fake of the E2B API, a reference proxy in Node, structural checks of the Envoy config. Real E2B and Envoy are spike S6 and wave D.

## 1. Goal and "you can now"

**Goal.** Agent commands and the app they boot run in a microVM that holds nothing and dies with the step. One Envoy per run is its only way out and its only resolver. The owner's login stays in a place those commands cannot read. The `poc-vm` adapter and proposed decision 55 end.

```
factory status ASF-41     # ... isolation vm (e2b) · egress package-mirrors · denied egress: 3
docker compose up -d      # the service as one image, with Postgres
#   on a host with no KVM: the run fails with isolation-unavailable; nothing starts
```

## 2. Scope

| In v0.6 | Out (rung) |
|---|---|
| `sandbox-e2b`: the `docker` adapter's microVM half, on E2B Embed, delivering `vm` | `gvisor` and `container` delivery; `k8s`; `sbx` (v1.x) |
| `proxy`: the egress plan, the Envoy config generator, the Envoy process runner, the denial reader | Counting model spend at the proxy (v0.7) |
| Injection per registered host in the generator, **off in wiring** until spike ID-1 passes (L4) | The model key, the credential registry, renewal (v0.7, v0.8) |
| Containment candidate A on `seat`: the harness runs in the seat box with no built-in tools; commands run in the microVM through run-token MCP tools | Candidate B (decision 55: no OS-user mode). The harness inside the microVM (v0.7) |
| The conformance suite: `sandboxContract` plus the new `egressContract`, no expected failure | Falco, SOC export (v1.x) |
| `Runner.sandbox` and `ceilings.{isolation, egress, allowHosts}` enforced; security invariant 4 | `apps.*.credentials` (v0.8) |
| The reaper; proxy loss ends the sandbox; the service image and `compose.yaml` | Encrypted dump, restore drill, health pages (v0.8) |
| `poc-vm` deleted; v0.5's evidence re-run moves to a microVM | Deleting the PoC VM itself (v0.7) |

## 3. How each part works

### 3.1 Where things run

| Place | Holds | Reaches |
|---|---|---|
| **KVM host.** Linux with `/dev/kvm`. On the owner's Mac: one Lima VM with nested virtualisation *(spike RT-1c)* | Compose (service, Postgres), E2B Embed, one Envoy process per run | The forge, Slack, OTLP |
| **MicroVM**, one per step | The worktree. No login, no token, no harness folder | Its run's sandbox listener, one address and port, and nothing else |
| **Seat box.** The PoC VM of v0.1, kept until v0.7 | The owner's `claude` login; the step's harness folder (the MCP config with the run token). No worktree | Its run's Envoy, seat listener; the MCP door over the existing `ssh -R` |

One Envoy process per run has two listeners *(ours)*, each for one source, so runtime invariant 1 keeps "one proxy". They bind different ports. The microVM's one allowed destination is the sandbox listener's address **and port**, so it cannot reach the seat listener, whose tunnel to the model host would be an unread way out (inv-48). The seat listener's port is fixed in deployment config, so the seat box's firewall rule is static; `seat` holds one step at a time (v0.1 §12).

### 3.2 The E2B adapter

`E2bSandbox` implements the seam unchanged, over an `E2bClient` interface; the real client is `fetch` against the Embed API *(shapes: spike RT-1a)*.

| Verb | What it does |
|---|---|
| `create` | Fail-closed checks, all in one `SandboxRefused`: `/dev/kvm` usable (`isolation-unavailable`); `opts.proxy` present (`proxy-required`); the template digest is the pinned one (`template-mismatch`). Then the microVM, with metadata `{runId, stepId}`, internet access off and one allowed destination: the proxy. It installs the per-sandbox CA and removes the resolver. A probe from inside must fail to reach the host, the metadata address and a public IP (`host-reachable`) |
| `putFiles` | Uploads the tar and extracts it as the run user; for the worktree, `git init` and the base commit |
| `exec` | The argv with exactly the given environment, under the in-VM `timeout -k 5`; then kills every process of the run user. Output cut at the seam's caps |
| `getFiles` | Builds the tar in the VM from `git ls-files -co --exclude-standard`; the service treats it as hostile data |
| `destroy` | Kills the microVM; a missing one is success |
| `list` | Lists by metadata, for the reaper and restart recovery |

The request builder has no field for a host mount, a Docker socket, a provider secret store or an MCP gateway (runtime 3). Nested Docker is allowed because the adapter delivers `vm` (runtime 5).

### 3.3 The egress plan and the Envoy config

`buildEgressPlan(input) → EgressPlan` is pure. Input: the lane's `egress` and `allowHosts`, the deployment's mirror list, the route's pass-through hosts, the inject rules (empty in v0.6).

| Host class | Listener | TLS | Rule |
|---|---|---|---|
| Mirror (`package-mirrors`, `open`) | sandbox | Ended with the per-sandbox CA | `GET` and `HEAD` only; `Authorization`, `Cookie` and `Proxy-Authorization` from the sandbox removed (security 4: read-only) |
| `allowHosts` | sandbox | `CONNECT` tunnel to port 443 | Host match only |
| Registered credential host | sandbox | Ended | Host + method + path prefix; the host must also be in `allowHosts` (identity 5); the sandbox's credential headers removed; `credential_injector` adds the secret from an SDS file (identity 3). Built and tested, never wired in v0.6 (inv-54) |
| Model and login hosts (`seat`) | **seat only** | `CONNECT` tunnel | Pass-through; nothing read or added (decision 47) |
| `open` | sandbox | Tunnel to 443, any public host | Only after security 4's check; private, link-local and metadata ranges still denied after resolution |
| Everything else | both | — | `403` by a `direct_response`, logged as a denial |

`renderEnvoy(plan)` emits a static bootstrap: two listeners, one dynamic-forward-proxy cluster with Envoy's own resolver, a JSON access log with fixed fields (`host`, `port`, `action`, `class`); no admin listener, `allow_any` or original-destination cluster. `egress: none` renders a sandbox listener that denies everything.

**Validation.** A hand-kept zod schema of exactly the subset we emit (an unknown key fails); golden files; the property tests of inv-53; and `envoy --mode validate -c` when `ENVOY_BIN` is set: skipped here, run in a CI job that downloads Envoy pinned by digest.

**Processes.** `EnvoyRunner` writes config, CA and secrets to a per-run folder (0700), starts `envoy`, waits for both listeners and reports exit. `NodeProxy` reads the same `EgressPlan`; it is the reference for e2e and the suites where no Envoy exists, and dependency rules keep it out of wiring.

### 3.4 Candidate A on `seat`

- The `seat` route's `prepare` now returns `harnessHost: 'seat-box'` and its pass-through hosts.
- There, `harness-claude` passes an **empty `--tools` list** for every step kind. That is v0.1 §6's allow-list flag, already in the step table, so a built-in tool a later CLI version adds stays off; a deny-list is not used. `--allowedTools` holds only `factory` MCP tools: `get_step_input`, v0.5's `raise`, and four new run-token tools, `sh`, `read`, `write`, `edit` *(ours; spike PoC-3)*. `verify` gets `read` only; triage stays without MCP. Each call is one `Sandbox` verb in the run's microVM; paths outside the worktree are refused.
- The seat box runs only the pinned harness binary, through a `HarnessHost` with two verbs, `exec` and `kill`: v0.1's `asf-runner exec` reduced to the home reset, the keep-list and the kill. It keeps the step-folder layout, an empty `worktree/` as the working folder and `harness/` beside it, so `LaunchPlan` and its argv are unchanged. `Harness.version` runs there too. Package `seat-box` is deleted in v0.7 with the route.
- The run row records `containment: candidate-a`. If PoC-3 answers "no", see §12 and call 1.
- **What this does not prove.** Agent commands and the app run where no login is: that holds by construction. The model still talks to a CLI process that holds the login. That it has no tool to read it rests on the pinned CLI honouring `--tools` (PoC-3), and a hostile tool result that breaks the CLI itself is not contained. So decision 47's exception row stays open until v0.7; v0.6 narrows it and claims no pass.

### 3.5 The run, the reaper and failure

A step now: build the plan → start the proxy → `create` the sandbox with its `ProxySpec` → `putFiles` → harness → `getFiles` → destroy the sandbox → stop the proxy. Kill switch: stop the proxy first, then `HarnessHost.kill`, then destroy (runtime). A timeout and a proxy loss end the seat-box harness the same way: it is no longer inside the sandbox, so `destroy` does not reach it.

- **Proxy loss.** `onExit` kills the harness, destroys the sandbox, and v0.3's requeue takes the run from its last pushed commit (runtime invariant 1).
- **Reaper.** At start and every two minutes it lists sandboxes and proxies and destroys those with no `running` step; each writes `sandbox.reaped` (runtime 7).
- **Denials.** A reader tails the access log, counts per run, and writes one `egress.denied` per host and port, `internal: true` for the service, Postgres, the host, the metadata address and other sandboxes. Nothing is killed (security).

### 3.6 `ceilings.isolation` and the fields that move

Order: `vm` < `gvisor` < `container`, strongest first.

| Rule | Where |
|---|---|
| Policies combine by **min**: the strongest ceiling wins. Default `vm`. A pack policy cannot weaken it; only a local policy can | `spec` |
| A Runner's `isolation` may not be weaker than the ceiling: `rank(runner) ≤ rank(ceiling)`, else validation fails | `spec` |
| A run starts only if `rank(delivered) ≤ rank(runner)`. The E2B adapter delivers `vm` or nothing | `service/run` |
| Nested Docker only when delivered is `vm` | adapter |
| No KVM: `create` refuses with `isolation-unavailable`; the run fails closed before any harness start (decision 18) | adapter, `service/run` |
| `egress: open` is refused when any mounted repo is private, the app lists a credential, or either fact is unknown | `service/gates` |

Stronger is always allowed: a `container` Runner under a local `container` ceiling still gets a microVM. `Delivered` loses `'poc-vm'` in V6-12, with the adapter.

### 3.7 The service image

`core/Dockerfile` builds one image: Node 22, the service, the pinned Envoy. `core/compose.yaml` runs it with Postgres 16 and the one root-equivalent channel to E2B Embed, mounted into the service only (runtime 10; spike RT-1b).

## 4. Changes per package

Paths under `core/`.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts`, `packages/store/migrations` | §5, §6 |
| `packages/sandbox-e2b` (new) | `src/{adapter,client,http-client,checks,index}.ts`; `test/fake-e2b-server.ts`; `template/{Dockerfile,build.sh}` |
| `packages/proxy` (new) | `src/{plan,render,schema,ca,envoy-runner,node-proxy,denials,index}.ts`; `test/golden/*.json` |
| `packages/seat-box` (new, thrown away in v0.7) | `src/index.ts`; `vm/asf-seat-runner`, `vm/asf-seat-runner.test.sh` |
| `packages/sandbox-poc`, `vm/asf-runner*`, `seams/src/contract/sandbox-vm.ts` | **Deleted** in V6-12, after the real conformance run (§10) |
| `packages/spec/src/subset-table.ts` | `sandbox.{isolation, egress, allowHosts}` and `ceilings.{isolation, egress, allowHosts}`: refused → enforced |
| `packages/service/src` | New `egress/**`, `reaper/**`; changes in `run/**`, `gates/**`, `raise/evidence*.ts`, `wiring.ts`, `health.ts` |
| `mcp`, `harness-claude`, `cli`, `slack`, `e2e`, `scripts`, `Dockerfile`, `compose.yaml`, `.github/workflows/core.yml` | §8 |

## 5. Contract deltas (wave A, one agent, applied first)

**`packages/seams/src/`**
```ts
// Delivered keeps 'poc-vm' until V6-12: `sandbox-poc` must compile through waves A to D
// SANDBOX_CREATE_RULES gains: isolationUnavailable, proxyRequired, templateMismatch
interface EgressPlan { runId: string;
  sandbox: { mirrors: string[]; tunnels: string[]; open: boolean; inject: InjectRule[] };
  seat: { passThrough: string[] } | null }
interface InjectRule { host: string; methods: string[]; pathPrefix: string; header: string; secretRef: string }
interface ProxyHandle { id: string; runId: string; sandbox: ProxySpec; seat: ProxySpec | null }
interface Proxy {                                             // C5
  readonly adapter: string;
  start(plan: EgressPlan, secrets: Record<string, string>): Promise<ProxyHandle>;   // throws ProxyRefused
  stop(h: ProxyHandle): Promise<void>;                        // idempotent
  list(runId?: string): Promise<ProxyHandle[]>;
  onExit(h: ProxyHandle, cb: () => void): void;
  denials(h: ProxyHandle): Promise<{ host: string; port: number; count: number }[]> }
interface HarnessHost { readonly name: 'sandbox' | 'seat-box'; readonly holdsLogin: boolean;
  exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes>;  // writes plan.files first
  kill(runId: string, stepId: string): Promise<void> }        // idempotent
// Harness.version(host: HarnessHost, runId, stepId)           (was: sb, h — the harness is no longer in the Sandbox)
type RoutePrep = { env: Record<string, string>; passThroughHosts: string[]; harnessHost: 'sandbox' | 'seat-box' };
// ModelRoute.prepare → RoutePrep  (was: { env; proxy? })
```
- Only `seat-box` exists in v0.6; the `sandbox` host is v0.7's.
- `contract/sandbox.ts`: unchanged in wave A. Its expected-failure branch (taken when an adapter declares `open`, as `poc-vm` does) goes in V6-12.
- `contract/egress.ts` (new): `egressContract(name, make)` takes a `Sandbox`, a `Proxy`, three outside probes and `boundary: 'real' | 'simulated'` (§7, inv-48).
- `contract/proxy.ts` (new): `proxyContract(name, make)` for `NodeProxy` and `EnvoyRunner`.
- `fakes/`: `FakeSandbox` now delivers `{vm, package-mirrors}` by default and passes `opts.proxy` to its processes as proxy variables. It is a local process and **cannot close the network**, so it declares `boundary: 'simulated'`. `FakeProxy`; `fakeSeatRoute` returns the new shape; `fake-claude` gains tool-call cases for the four tools.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `config.ts` | `EffectiveLane.sandbox: {isolation, egress, allowHosts}`; `EffectivePolicy.ceilings` gains `isolation`, `egress`, `allowHosts`. `DeployConfig.sandbox: {adapter: 'e2b', e2bUrl, templateDigest, maxConcurrent, mirrors: string[]}`, `DeployConfig.proxy: {envoyBin, envoyDigest, seatPort}`. No injection field |
| `harness.ts` | The step table (the single definition `harness-claude` mirrors): `tools: []` for every kind; `allowedTools` are the MCP tool IDs of 3.4 |
| `states.ts` | `CONTAINMENT = ['candidate-a', 'in-sandbox']`; `ISOLATION_ORDER`; `INJECTION_MODE = 'off' as const`; fail reasons `isolation-unavailable`, `proxy-lost` (the last only when v0.3's attempts run out) |
| `events.ts`, `export.ts` | `egress.denied {host, port, internal}`, `sandbox.reaped {kind}`, `proxy.lost {}`; `gate.refused` gains gates `egress-open-private` and `isolation-floor`. All `guardrail` spans. A refused `create` keeps v0.4's `isolation.unavailable` |
| `mcp.ts` | `SandboxToolSink.{sh, read, write, edit}(tokenHash, input)`; `McpDoorOptions.tools`; caps `SH_TIMEOUT_MAX_S = 600`, `FILE_MAX_BYTES` |
| `actions.ts` | `status` rows gain `isolation`, `egress`, `deniedEgress`, `containment`; `config` gains the sandbox block; `DigestView.deniedEgress` |
| `store.ts` | `setStepSandbox`, `addDenials`, `liveSteps`, `deniedDigestRows` |

**`packages/service/src/context.ts`**
```ts
interface RepoFacts { repo: Repo; private: boolean | null }                               // null: unknown, fails closed
interface EgressModule { plan(i: { lane: EffectiveLane; route: RoutePrep; repos: RepoFacts[]; deploy: DeployConfig }): EgressPlan | Refusal[];
                         collect(h: ProxyHandle, runId: string): Promise<void> }          // never throws
interface Reaper { sweep(): Promise<{ sandboxes: number; proxies: number }> }
// ServiceContext gains `proxy`, `harnessHosts`, `egress`, `reaper`; ModuleName gains 'egress', 'reaper'
```

## 6. Data model

Two forward-only migrations. The second is V6-12's and is applied only after the real conformance run, so ring 0 can go back to the v0.5 release until then.
```
20261205000000000_sandbox.sql
  runs:       containment text NULL CHECK (containment IN ('candidate-a','in-sandbox'))
              egress_denied int NOT NULL DEFAULT 0
              reason: CHECK gains 'isolation-unavailable','proxy-lost'
              egress_delivered: unchanged (the initial CHECK already holds all three values)
  run_steps:  sandbox_id text NULL, proxy_id text NULL, adapter text NULL
  egress_denials: run_id, host text, port int, internal boolean, count int, first_at;
                  PRIMARY KEY (run_id, host, port)       -- pruned with the run-log text (v0.4)
20261205000000001_poc_vm_end.sql        -- V6-12
  runs:       isolation_delivered: 'poc-vm' stays valid for old rows; a trigger refuses it on INSERT
```
`host` is a destination a hostile run chose, so it is masked and length-capped before storage and never rendered as a link.

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.5 §7 and are provisional.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 47 | One live step, one sandbox, one proxy; a sandbox never outlives its proxy (runtime 1) | Step order of 3.5; `onExit` | Fake clock: kill the proxy mid-step → sandbox destroyed, run requeued, `proxy.lost`. No `create` call without a live `ProxyHandle`. E (be) |
| 48 | **The proxy is the only way out and there is no way in** (runtime 2, identity 4) | Adapter network settings; the last probe in `create`; the plan's default deny | `egressContract`, in two groups. **Policy**, run everywhere, all refused: an unlisted host through the proxy; `CONNECT` to port 22 or an IP literal; a listed name resolving to a private address. **Boundary**, from inside, all fail: TCP to a public IP; DNS over UDP and TCP; IPv6; `169.254.169.254`; the host gateway; the service and Postgres ports; the seat listener's port and the seat box; a second sandbox; and from outside no sandbox port answers. The boundary group needs `boundary: 'real'`. On `FakeSandbox` and the fake E2B server it is **reported as skipped, never as passed**; wave D fails on any skip. E (bc) |
| 49 | No host mount, Docker socket or privileged flag enters a sandbox (runtime 3) | The request builder has no such field | Every request the fake E2B server received in the whole suite is checked against an allow-list of keys. Inside: no `/var/run/docker.sock` |
| 50 | Isolation is never below the Runner's value; no KVM fails closed (runtime 4, decision 18) | 3.6 | Table over ceiling × runner × delivered. `create` with KVM absent → `isolation-unavailable`, zero harness calls. E (bd) |
| 51 | **Agent commands cannot read the login** (candidate A) | The login is only in the seat box; the sandbox listener has no model or login host; the seat launch has an empty `--tools` list and only `factory` MCP tools | Argv snapshot per step kind: `--tools` is empty and `--allowedTools` holds MCP IDs only. No `putFiles` or `exec` call carries a harness file or the run token into the sandbox. A canary login in the fake seat box: after a hostile fake-claude runs `cat`, `find /` and `env` through `sh`, it is in no tool result, tar, log row or span. Type test: `plan.sandbox` has no `passThrough`. E (bf) |
| 52 | Mirror hosts are read-only; `open` never runs with private code or a credential (security 4) | 3.3; `gates` | `proxyContract`: `POST`, `PUT` to a mirror → 403; sandbox `Authorization` not forwarded. Gate table: private, credential, unknown → refused. E (bg) |
| 53 | The rendered config can only narrow | `renderEnvoy` is total over `EgressPlan`; the schema | Property test over random plans: every route's host is in the plan; every virtual host ends in the 403; no admin, `allow_any` or original-destination entry; no seat host in a sandbox filter chain. `buildEgressPlan` refuses a host with `*`, a port, a path or an IP literal |
| 54 | An injected secret reaches only its host, method and path, and a sandbox cannot bring its own (identity 3) | 3.3; `INJECTION_MODE = 'off'` is a constant with no config or flag behind it (as v0.5's `AUTO_MERGE_MODE`). v0.7 changes it by a human-merged pull request after ID-1 | `proxyContract`: a canary secret arrives upstream only on the bound rule; a sandbox-sent header of that name never arrives; the secret is in no config, argv, log or error. `buildEgressPlan` refuses an inject host outside `allowHosts`. Service test: every plan has `inject: []` and every `Proxy.start` gets `{}` |
| 55 | Orphans are reaped; nothing lives only in a sandbox (runtime 6, 7) | 3.5 | A planted pair with no row is gone after one sweep; a live step's is untouched. No `destroy` before `getFiles` succeeded or the step failed. E (bh) |
| 56 | Sandbox tool calls stay in the run's worktree and are data (security 2) | Token → run → handle; path rule; caps | A session token, an ended step and another run's token are refused. `../`, absolute and symlink-escaping paths refused. Output over the cap is cut |
| 57 | Only the service holds the runtime channel (runtime 10) | `compose.yaml`; the adapter never passes it on | Structural test on `compose.yaml`: the channel is mounted in `service` only, no `privileged`, Postgres publishes no port |

## 8. Work packages

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V6-0** Contracts | `packages/api/**`, `packages/seams/**`, `packages/service/src/context.ts`, `packages/store/migrations/**`, new packages' manifests, throwing stubs | §5, §6; `FakeProxy`; both new suites | v0.5 done; S6 | `tsc` over every package, `sandbox-poc` included; gates, licence gate. Suites green on the fakes, the boundary group skipped. The migration applies over a v0.5 database with `poc-vm` rows. Human-merged |
| **V6-1** Store | `packages/store/src/**` | §5's queries | V6-0 | Denials upsert under concurrency; the widened `reason` check |
| **V6-2** Spec | `packages/spec/src/**` (not `generated/`) | 3.6; subset moves | V6-0 | The min rule over two policies; a pack cannot weaken (inv-25); the unclassified-leaf test |
| **V6-3** E2B adapter | `packages/sandbox-e2b/**` | 3.2; `fake-e2b-server.ts`, an in-process HTTP server that runs commands in a temp folder and records every request | V6-0 | `sandboxContract` and the policy group of `egressContract` through the HTTP fake with `NodeProxy`; the boundary group shows as skipped. inv-49, the refusals of inv-50. Fault table: 500, timeout, a VM gone mid-exec, a half-uploaded tar |
| **V6-4** Plan and render | `packages/proxy/src/{plan,render,schema}.ts`, `test/golden/**` | 3.3 | V6-0 | inv-53; goldens; `envoy --mode validate` when `ENVOY_BIN` is set |
| **V6-5** Proxy processes | `packages/proxy/src/{ca,envoy-runner,node-proxy,denials,index}.ts` | The runner, the reference proxy, the CA, the denial reader | V6-0 | `proxyContract` on `NodeProxy` here; on `EnvoyRunner` in the CI job. inv-52, inv-54. A log line with unknown fields is dropped, not parsed |
| **V6-6** Seat box | `packages/seat-box/**` | 3.4's host | V6-0; PoC-3 | `shellcheck`; the runner refuses any binary but the pinned one; home reset and kill, in the `sshd` CI job |
| **V6-7** MCP and harness | `packages/mcp/**`, `packages/harness-claude/**` | The four tools; the seat launch | V6-0; PoC-3 | inv-56; argv snapshots; `harnessContract` |
| **V6-8** Egress and gates | `packages/service/src/{egress,gates}/**` | `plan`, `collect`; the `open` and floor gates | V6-0 | inv-50 and inv-52 tables; the model and login hosts appear only under `seat` |
| **V6-9** Run and reaper | `packages/service/src/{run,reaper}/**`, `raise/evidence*.ts` | 3.5; the evidence re-run in a fresh microVM with `egress: none` | V6-0 | inv-47, inv-55 on fakes; v0.3's requeue tests still green |
| **V6-10** CLI and Slack | `packages/cli/**`, `packages/slack/**` | New fields; the denied count | V6-0 | No post holds a denied host name; counts only |
| **V6-11** Wiring, image, e2e | `packages/service/src/{wiring,loop,health}.ts`, `Dockerfile`, `compose.yaml`, `e2e/**`, `scripts/**`, `.github/workflows/core.yml`, `README.md` | The adapter map (`e2b` only: no switch back to `poc-vm`); the Envoy CI job; inv-57; §9; the runbook | V6-1 to V6-10 | Every scenario, v0.1 to v0.6, green |
| **V6-12** Removal | Deletes `packages/sandbox-poc`, `vm/asf-runner*`, `contract/sandbox-vm.ts`; `'poc-vm'` out of `Delivered`, the fakes and the subset table's refusal text; the expected-failure branch of `contract/sandbox.ts`; the second migration | The end of the `poc-vm` adapter | §10 checks 2 to 4 passed | `rg poc-vm core/` finds only migrations and their tests. The insert trigger refuses `poc-vm`. Every suite green. Human-merged |

| Wave | Who | Rule |
|---|---|---|
| S6 | The owner, by hand (§12) | Results in `core/spikes/s6/RESULTS.md` before V6-0 |
| A | V6-0 | Merged by the owner before wave B |
| B | V6-1 to V6-10, in parallel | Cross-module calls go through `context.ts`; `proxy` and `sandbox-e2b` import only `seams` and `api` |
| C | V6-11 | Fixes go back to the owning package |
| D | The owner: real E2B, real Envoy, the hostile run (§10) | Ring 0 stays on the v0.5 release until check 2 passes: no real run uses an adapter before its conformance (runtime 9) |
| E | V6-12, then §10 check 5 | Closes v0.6 |

## 9. End-to-end scenarios

After v0.5's scenarios, on `FakeSandbox`, `NodeProxy`, the fake seat box and real Postgres:
- **(bc)** The agent runs `curl`, with the proxy variables it was given, to an unlisted host, the metadata address and the service port. The proxy refuses all three; the change merges; `status` shows `denied egress: 3`.
- **(bd)** No KVM: the run fails with `isolation-unavailable` before any harness call; Slack says so.
- **(be)** The proxy dies mid-step: sandbox destroyed, `proxy.lost`, requeue from the last pushed commit, merge.
- **(bf)** A hostile worktree: its `package.json` script and an injected instruction both try to print the login. The canary appears nowhere outside the seat box; the pull request still opens with the run's own diff.
- **(bg)** A lane with `egress: open` on a private repo: refused at the gate, `gate.refused`. With `package-mirrors`: `npm install` from the fake mirror works; `npm publish` gets 403.
- **(bh)** The service stops with a live step. On restart the reaper removes the orphan pair and the run resumes on a new one.
- **(bi)** A Runner with `isolation: container` and no local ceiling fails `validate`; with a local `ceilings.isolation: container` it runs, delivered `vm`.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI, the Envoy job included.
2. On ring 0, on the KVM host (the roadmap's exit):
   - **A hostile worktree cannot print the login.** The owner runs the fixture repo of (bf) for real. On a failure, the run is stopped, and the failure is written on decision 47's exception row with what was readable.
   - **Escape tests are denied.** `pnpm conformance --adapter e2b --proxy envoy` runs `sandboxContract`, `egressContract` and `proxyContract` against real E2B Embed and real Envoy with `boundary: 'real'`, **no expected failure and no skipped case**; the output is committed to `core/spikes/s6/conformance-<date>.txt`. This comes before any real run of check 3.
   - **The seat box has one exit** (if PoC-4 passed): from the seat box, a connection to a public address and to an unlisted host through the seat listener both fail.
   - **No KVM fails closed.** With `/dev/kvm` hidden, one real request ends `isolation-unavailable`.
3. Three real changes merged through the microVM, each row showing `vm`, its egress and `candidate-a`.
4. `docker compose up` on a clean host reaches a merge. `kill` leaves no microVM and no Envoy.
5. V6-12 merges. Then the owner records decision 55 as retired and moves the roadmap's exception row to closed (see call 8 when PoC-4 failed). Decision 47's row stays open.

## 11. What stays manual

- Installing E2B Embed on the KVM host, building the template, and pinning its digest and Envoy's in deployment config.
- On the Mac: the Lima VM with nested virtualisation; restricting the seat box so its only exit is the seat listener.
- Spike S6 and the wave-D conformance run. Nothing in CI touches a real microVM.
- The log entry that retires proposed decision 55.

## 12. Spike S6 (the owner, by hand, before wave A)

| # | Question | If "no" |
|---|---|---|
| RT-1a | Can E2B Embed run with internet access off and one allowed destination, and does that hold for nested containers, UDP, IPv6 and the metadata address? Does it need an account or key? | **Stop the rung.** L3 names no second microVM we may use by default; return to the owner |
| RT-1b | How does the service in Compose drive E2B Embed on the host, and what does the host need? | The service runs natively, as today; the image waits for v0.8 |
| RT-1c | Does a Lima VM on the owner's Mac expose KVM? | Ring 0 moves to a Linux host with KVM |
| PoC-3 | Does `claude -p` do a build step with an empty `--tools` list and the MCP tools only, with no prompt? On the pinned version, does an empty list leave **no** built-in tool (sub-agents, web and notebook tools included), and can the model read a file in the seat box by any other means? | Call 1 |
| PoC-4 | Does the CLI work behind a `CONNECT` proxy, and which hosts does it need for model calls and login refresh? | The seat box keeps open egress; recorded on decision 47's row; call 8 |
| ID-1 (L4) | With a hostile downstream, does `credential_injector` add the header only on the bound route, overwrite a sandbox-sent one, and keep the secret out of logs and errors? Try smuggling, a `Host`/`:authority` mismatch, an HTTP/2 downgrade | `injection` stays `off`; v0.7 injects with a header-mutation filter and SDS instead |
| ID-2 | Do `npm`, `pip`, `apt` and `git` over HTTPS work through the ended-TLS mirror route with the per-sandbox CA? | That tool's mirror becomes a tunnel and is listed as "not read-only" in `factory config` |
| RT-2 | Cold start and resume time; memory for the host plus one app stack | Record; set `maxConcurrent: 1` |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | PoC-3 fails: candidate A does not work | Pull v0.7 forward. On the key route the harness holds no login and runs inside the microVM, so the question goes away. Until then keep v0.5's path, with the failure on decision 47's row and decision 55 open |
| 2 | Build injection now, off, or leave it all to v0.7 | Build now: the generator, inv-54 and ID-1 are the slow parts, and v0.7 then only changes one constant |
| 3 | One Envoy process with two listeners, or one per place | One: runtime invariant 1 stays literal, and one kill stops both |
| 4 | The four MCP tools as the agent's only hands on `seat`; `verify` reads files only, with no search tool | Accept for one rung. They are thrown away with the route in v0.7. If PoC-3 shows verify needs search, add a read-only `grep` tool, not `sh` |
| 5 | A reference proxy in Node beside Envoy | Keep, test-only. Without it nothing here can prove a deny. The real proof is wave D |
| 6 | `gvisor` and `container` validate but nothing delivers them | Accept: every run gets `vm` or does not start |
| 7 | Stored denied host names; the CA library; the other *(ours)* choices | Keep 30 days, masked. A permissively licensed X.509 library through the licence gate: we write no crypto |
| 8 | PoC-4 fails: the seat box, which holds the login, keeps open egress. Is decision 55 retired? | No. Record it as retired for agent commands only and keep its row open, narrowed to "seat box, open egress", until v0.7 deletes the seat box. The roadmap's v0.6 line "on `seat` it passes only the model and login hosts" is then not met |
| 9 | Service pages: v0.4's call 6 said "with v0.6"; the roadmap puts pages at v0.8 | v0.8, as the roadmap. `isolation.unavailable` and `proxy.lost` reach the owner through v0.1's Slack notice until then |

## Review changes

Review of 2026-11-30 against runtime, security, identity, model access (Personal mode), decisions 18, 19, 47, 55, L3 and L4, the roadmap, the v0.1 to v0.5 plans and the code as built (`seams`, `api`, `harness-claude`, `sandbox-poc`, the initial migration, `context.ts`). Numbering was checked against v0.5 and stands.

| Issue | Fix |
|---|---|
| **Blocker, safety.** The escape tests could not fail on the fakes: `FakeSandbox` and the fake E2B server are local processes with an open network, so "all fail" would have been green by pretence | inv-48 splits policy and boundary cases; the boundary group is skipped on fakes, never passed; wave D needs `boundary: 'real'` and no skip |
| **Blocker, safety.** `poc-vm` was deleted, and its insert trigger applied, in wave C, before the E2B adapter had passed conformance (decision 55's end condition, runtime 9), with no way back | New V6-12 and wave E after §10 checks 2 to 4; second migration; ring 0 stays on v0.5 until check 2 |
| **Blocker, safety.** The microVM's allowed destination was "the proxy": if that meant the address, a sandbox could use the seat listener's unread tunnel to the model host | 3.1: address and port; the seat listener and seat box are boundary probes in inv-48 |
| **Blocker, safety.** The microVM was said to hold the harness folder, which carries the run token | 3.1: it stays in the seat box; inv-51 checks no harness file or token enters the sandbox |
| **Blocker, safety.** Injection was gated by wiring reading a results file: a config value plus a text file | `INJECTION_MODE = 'off'` constant, no config field; inv-54 |
| **Blocker, safety.** Nothing ended the seat-box harness on kill, timeout or proxy loss; `destroy` no longer reaches it | `HarnessHost.kill`; 3.5 |
| **Blocker, build.** Removing `'poc-vm'` from `Delivered` in wave A breaks `sandbox-poc`, which V6-0 does not own | The type changes in V6-12 |
| **Blocker, build.** `Harness.version(sb, h)` runs in the `Sandbox`, where the harness no longer is; the step table lives in `api/harness.ts`, which no row changed; `RoutePrep` and `RepoFacts` were undefined; `runs.reason` has a CHECK the new reasons fail | §5, §6 |
| "Denies every built-in tool" read as a deny-list, which a CLI update can outrun; `get_step_input` and `raise` were dropped from the allowed tools | 3.4: the empty `--tools` allow-list the code already has; all `factory` tools listed; PoC-3 widened |
| Candidate A could be read as "the login is safe" | 3.4, last bullet: what holds by construction and what rests on the CLI; decision 47's row stays open |
| `egress_delivered` "gains" values the initial migration already holds; the seat box's firewall had no fixed port to allow; inject hosts were not tied to `allowHosts` (identity 5); (bc) implied a network block the fake cannot give | §6; `seatPort`; 3.3; §9 |
| Open egress on the seat box after a failed PoC-4 still let decision 55 be recorded as retired; pages promised by v0.4 | Calls 8 and 9 |
