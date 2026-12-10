# Draft: several live steps at once in local mode, one VM per slot (decision 93)

> 2026-12-10 · **Decided by the owner on 2026-12-10; the number is proposed.** Decisions 86 to 90 are in [plan-autonomy §5](../../poc/plan-autonomy.md), 91 is the brief-hash draft and 92 is [named instances](named-instances.md), so this one takes 93. Renumber it at merge. #62 added the `run.maxLiveSteps` key, which accepted `1` alone. The second pull request builds the slots and lifts that refusal up to the slot VMs in `service.yaml`.

## Decision row

| # | Item | Decision | Why | Code |
|---|---|---|---|---|
| 93 | Steps at once | **`run.maxLiveSteps: N` in `service.yaml`** (default 1, at most 4; the owner runs 2) caps how many steps are live at once, triage included. Per-app `maxParallelRuns` stays as it is. In local mode, **each slot is its own Lima VM**. Slot 1 is today's VM (`asf`). Slot *k* is a second VM built exactly like it: the same `provision.sh`, one run user `asf-run`, and the same root runner, firewall and sudoers line. A live step holds one slot VM from `create` to `destroy`. **`asf-runner` stays single-user and unchanged.** A value above the number of slot VMs in `service.yaml` is refused, with the reason. It is never clamped. | The owner wants triage, builds and fixes on different items to overlap. Two steps in one VM under one run user would end each other: `kill_all` kills every process of that user, and `reset_home` empties the one home. A VM per slot keeps every runner invariant exactly as it is. The VM boundary sits between steps, and no runner check has to be re-scoped. | `service/src/config.ts` (`run.maxLiveSteps`, `vm.slots`, `liveStepsProblem`), `store/src/slot.ts` and the `step_slots` migration, `run/worker.ts`, `run/executor.ts`, `sandbox-poc/src/slots.ts`, `service/src/health.ts`, `run/status.ts`, `scripts/poc-setup.sh` (`--slots N`) and `scripts/poc.sh` (`copy-login`, `login`). |

**This replaces the earlier proposal**, a pool of run users in one VM. The owner chose a VM per slot because it changes nothing in the root runner. Two steps never share a kernel, a `/tmp`, loopback, `/proc`, abstract sockets or SysV IPC, so that proposal's whole "what two steps in one VM can see" table no longer applies. The cost is memory and disk: one more VM per slot.

## What assumes one step today

| Layer | The assumption | What changes |
|---|---|---|
| Store | The `sandbox-slot` advisory lock (plan §8: "one step at a time, triage included"). A unique index, `run_steps_one_running`, backs it: even if the lock's connection drops, a second running step is impossible. `getRunningStep()` returns one row. | The lock becomes N keys. A `slot` column (1 to 4) is set when a step turns `running`. The single-row index becomes a unique index on `(slot) WHERE state = 'running'`, the same backstop per slot. `getRunningSteps()` replaces `getRunningStep()`. This needs a migration. |
| Executor | `reapOrphanStep` and `reapInSlot` treat any running step this process does not own as an orphan. | Per slot: a running step is an orphan only when no live entry here owns it **and** its slot's lock is free. |
| Worker | One `inFlight` promise, one `current` run and `liveRunId()`. The crash sweep's `liveRunIds()` is built from these. | Up to N runs in flight. **Claims stay serial**: one claim, with its start checks (`maxParallelRuns`, `maxOpenPRs`, the daily cap, the budget), finishes before the next claim begins. Those checks read and then act. `liveRunId()` becomes the set of live runs. Pause stops new claims and lets live steps finish, as today. |
| Sandbox driver | One `PocVmSandbox` over one ssh channel (`vm.sshTarget`, `vm.sshKeyPath`, `vm.sshConfigPath`). | A slot sandbox holds one `PocVmSandbox` per slot VM, each with its own ssh target, key and config. A step's slot picks its VM. `list` asks every slot VM, so the crash sweep still finds and destroys every leftover. |
| MCP forward | Every harness exec binds `-R 127.0.0.1:<ports.mcp>:127.0.0.1:<ports.mcp>` with `ExitOnForwardFailure=yes`. | Nothing. The bind is on **each VM's own loopback**, so two VMs never collide. The host side is the one MCP door, and a remote forward opens no host port. |
| Health | `probeVm` runs in the sandbox slot (`wait: false`) and probes the one VM. | It probes each slot VM in that slot's own lock. `factory status` shows one line per slot: the VM's last probe, its toolchains, the login (`ok`, `broken` or `unknown`) and the live step. |
| Scripts | `poc.sh` and `poc-setup.sh` know one VM (`ASF_VM_NAME`, `ASF_VM_ALIAS`). | Each script derives every slot VM's name from the instance and the slot (below). It creates, provisions and refreshes each slot VM idempotently. `restart` refreshes the runner in every slot VM, and toolchain sync installs to every slot VM. |

**Steps that don't use the sandbox in parallel?** That option would add nothing. In local mode, every model step runs its harness in the VM (draft decision 85), and `Executor.runStep` always takes the sandbox slot, triage included.

## Names: slots compose with named instances (decision 92)

| | Instance `default` | Instance `<name>` |
|---|---|---|
| Slot 1 (today) | VM `asf`, alias `asf-vm` | VM `asf-<name>`, alias `asf-<name>-vm` |
| Slot *k* ≥ 2 | VM `asf-<k>`, alias `asf-<k>-vm` | VM `asf-<k>-<name>`, alias `asf-<k>-<name>-vm` |

An instance name starts with a letter (`^[a-z]…`), so `asf-<digit>…` is never another instance's VM, and two slots of two instances never share a name. Each slot VM has its own Lima ssh port, which setup records in the instance's ssh config as one `Host` block per alias. Each slot VM also has **its own `asf-ctl` key** (`vm_ed25519` for slot 1, `vm_ed25519-<k>` for slot *k*), so a key taken from one VM opens no other. Slot VMs live inside the instance's own VM set: decision 92's host port blocks are untouched, because the slot VMs need no host port.

`service.yaml` lists the extra slot VMs, and setup writes the list from its state:

```yaml
vm:
  sshTarget: asf-ctl@asf-vm          # slot 1, as today
  sshKeyPath: ~/.config/asf/vm_ed25519
  sshConfigPath: ~/.config/asf/ssh_config
  slots:                             # slots 2..N; absent = one slot
    - sshTarget: asf-ctl@asf-2-vm
      sshKeyPath: ~/.config/asf/vm_ed25519-2
run:
  maxLiveSteps: 2                    # at most 1 + vm.slots
```

`run.maxLiveSteps` above `1 + len(vm.slots)` is refused with the fix: create the slot VMs with `scripts/poc-setup.sh --slots <n>`. Above 1 outside local mode is refused too. Two slot VMs with the same `sshTarget` or `sshKeyPath` are refused, and `vm.slots` holds at most three.

## The login of a slot VM

Each slot VM's `asf-run` home needs the seat login (`~/.claude/.credentials.json`, plus the login keys of `.claude.json`). The owner chose: **copy slot 1's login first, and keep an interactive login as the fallback.**

- **Copy (owner-run, never by an agent).** The command streams the two login files from slot 1's `asf-run` home straight into slot *k*'s `asf-run` home, inside one pipe. Nothing lands on the Mac's disk and nothing is printed. Both ends run **as `asf-run`** (`sudo -u asf-run tar …`), not as root. A file a step planted in either home (a symlink to `/etc/shadow`, say) then reaches only what `asf-run` could reach anyway, and root never writes into a home a step controlled. Slot *k*'s runner keeps the copied files only if they are regular files of `asf-run` with one link (`kept_file_ok`), and it filters `.claude.json` to the login keys at the next reset, as it does today.
  `scripts/poc.sh copy-login <k>` runs it. It checks only that the files are there afterwards; it never reads them.
- **Fallback.** `scripts/poc.sh login <k>` runs `limactl shell <slot VM> sudo -iu asf-run claude`, an interactive login in that slot. The owner signs in once and exits. Setup prints both commands for each slot from 2 on.
- **The risk, stated plainly.** If the seat's OAuth refresh tokens rotate, the first slot to refresh may invalidate the copy in the other slot. That slot's steps would then fail with a login error until the owner signs in there again. This has **not been verified**, so:
  - when a step fails, the service matches the harness's result text and the head of its stderr against fixed login phrases ("please run /login", an expired OAuth token, an authentication error, "not logged in"). Nothing of either is kept or logged;
  - the service keeps each slot's last login outcome in memory: `broken` after such a failure, `ok` after a step there succeeds, `unknown` before either (and after a restart);
  - `factory status` shows each slot's login on that slot's line, and a `broken` one names the fallback command (`scripts/poc.sh login <k>`).
  - **Not built in this pull request:** a slot whose login is broken still takes new steps, and they fail until the owner signs in there. Keeping such a slot out of the rotation is a follow-up.
- All slots use one subscription, so the seat's rate and usage limits are shared. N steps at once reach them N times faster. Decision 69's seat route makes this the owner's own budget.

## Rollout order (fail closed in every mix)

- **Default unchanged.** With no `run:` and no `vm.slots`, the service, scripts, VM and runner behave exactly as today, byte for byte in what they run.
- **Strict schema, downgrade.** `service.yaml` is parsed strictly, so a `run:` block or `vm.slots` makes an **older** service refuse to start (`start refused (invalid): service config invalid: run`). To go back to an older version, delete those lines first. Setup keeps `run:` on a rerun, and it writes `vm.slots` itself from its state.
- **A new service with a slot VM missing or unreachable:** that slot's probe fails and its status line says `FAIL`. The start is not refused. A step that lands in that slot fails with the sandbox reason, as a step does today when the one VM is down; the other slots run. Skipping a failed slot is a follow-up.
- **The runner** is unchanged, and `restart` refreshes every slot VM's copy of it to the same SHA-256 (#36's runner-only refresh, run once per slot VM).

## Pull requests, in order

1. **#62 (merged).** The `run.maxLiveSteps` key (1 to 4, refused above 1, with its reason), setup keeping `run:`, and this record.
2. **The slots, in one pull request.**
   - The service: store slots and the migration, the executor's per-slot reaper, the worker's N runs with serial claims, the slot sandbox over N VMs, `vm.slots` in `service.yaml`, per-slot health and status, the login check, and lifting the refusal up to `1 + len(vm.slots)`.
   - The scripts: `poc-setup.sh --slots N` creates and provisions slot VMs idempotently, with their keys and ssh config, and writes `vm.slots`. `poc.sh restart` refreshes every slot's runner, toolchain sync covers every slot, and `poc.sh copy-login <k>`, `poc.sh login <k>` and the status lines are added.

## What does not change

- `asf-runner`, `provision.sh`'s users, sudoers, firewall and skeleton, and every refusal and invariant of the runner.
- Per-app `maxParallelRuns`, `maxOpenPRs`, the daily run cap and the merge rules.
- `run.maxLiveSteps` absent or `1` is exactly today's service.
