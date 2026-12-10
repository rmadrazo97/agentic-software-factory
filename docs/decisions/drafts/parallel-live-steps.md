# Draft: several live steps at once in local mode (proposed decision 93)

> 2026-12-10 · **Draft for the owner's approval. Not decided.** Decisions 86 to 90 are in [plan-autonomy §5](../../poc/plan-autonomy.md), 91 is the brief-hash draft and 92 is [named instances](named-instances.md), so this draft takes 93. Renumber it at merge. The pull request that adds this draft also adds the `run.maxLiveSteps` key. That key accepts only `1` until the run-user pool below exists.

## Proposed decision row

| # | Item | Decision | Why | Code |
|---|---|---|---|---|
| 93 | Steps at once | **`run.maxLiveSteps: N` in `service.yaml`** (default 1, at most 8) caps how many steps are live at once, triage included. Per-app `maxParallelRuns` stays as it is. In local mode, each live step runs as its own VM run user from a fixed pool: `asf-run` (today's user) plus `asf-run-2` to `asf-run-N`. Each user has its own home, its own login and skeleton reset, and its own MCP forward port. The root runner picks the user at `create`, under its lock, and records it in a root-owned slot record. That record outlives the step folder until `destroy` has fully cleaned up. The runner never takes a user from the caller. Until the pool, the per-step forward port and N sandbox slots are built, **a value above 1 is refused, with the reason**. It is never clamped. | The owner wants triage, builds and fixes on different items to overlap. Two steps under one run user would end each other: `kill_all` kills every process of that user, and `reset_home` empties the one home. One process cannot safely tell which step a process belongs to, so isolation must come from the kernel's user boundary. | This pull request: `service/src/config.ts` (`run.maxLiveSteps`, `liveStepsProblem`) and `scripts/poc-setup.sh` (`owner_service_blocks` keeps `run:`). The rest follows in the pull requests listed at the end. |

Approve it, change it or reject it. Until then, main runs one step at a time, as it does today.

## Why this pull request does not run steps in parallel

Every layer assumes one live step. Lifting only one layer would either fail at the next one or, worse, silently break isolation.

| Layer | What assumes one step | File |
|---|---|---|
| Store | The `sandbox-slot` advisory lock (plan §8: "one step at a time, triage included"). A unique index, `run_steps_one_running`, backs it: even if the lock's connection drops, a second running step is impossible. | `store/src/slot.ts`, the steps migration |
| Store | `getRunningStep()` returns one row. | `store/src/steps.ts` |
| Executor | `reapOrphanStep` and `reapInSlot` treat any running step that no live entry owns as an orphan. With two steps, each executor would see the other's step. | `service/src/run/executor.ts` |
| Worker | It has one `inFlight` promise, one `current` run and `liveRunId()`. The crash sweep's `liveRunIds()` is built from these. | `service/src/run/worker.ts`, `run/index.ts` |
| VM runner | It has one `RUN_USER`. `kill_all` runs `kill -1` as that user. `reset_home`, `sweep_tmp`, `remove_ipc` and the `create` refusals (`leftover-process`, `stray-file`, `stray-ipc`, `scheduled-job`) all key on that one UID. | `vm/asf-runner` |
| Harness exec | Every harness `exec` binds `-R 127.0.0.1:<ports.mcp>:127.0.0.1:<ports.mcp>` with `ExitOnForwardFailure=yes`, so a second exec at the same time fails. Draft decision 85 already noted this. | `sandbox-poc/src/channel.ts` |
| VM firewall | The nftables rule is keyed on `meta skuid "asf-run"`. A second user would have unfiltered egress, including the host's ports. | `vm/nftables.conf` |
| Login | The seat route's `claude` login is in `asf-run`'s home (`KEEP`), and the owner logs in once with `sudo -iu asf-run claude`. | `vm/provision.sh`, `vm/asf-runner` |

The task allowed two smaller options. **Running only the steps that do not use the sandbox in parallel would add nothing.** In local mode, every model step runs its harness inside the VM (draft decision 85), and `Executor.runStep` always takes the sandbox slot, triage included. The only work outside the slot is publishing and the curator's no-model run, both short, so the worker change would add risk for no overlap that matters. **This pull request therefore takes the second option: it refuses values above 1 until the pool exists.** It adds the key, its default and its refusal, keeps the key when setup is run again, and records the full design below for the owner to approve before any of it is built.

## The design

### 1. The run-user pool (VM, root runner)

- **Names.** Slot 1 is `asf-run`, today's user with today's home and login. Slots 2 to N are `asf-run-2` to `asf-run-N`. An existing install keeps its user and its login, and a pool of one is exactly today's VM. Every name still matches the runner's `^asf-[a-z0-9-]+$` check and is never `asf-ctl`.
- **Configuration.** `/etc/asf/runner.conf` gets one new key, `run_users=asf-run asf-run-2 …`. When it is absent, the pool is `run_user` alone. `check_conf` runs today's checks on **every** member: it exists, it is not root, it is not the login user, its home is an absolute path in a root-owned parent, and its UID is distinct. `check_conf` refuses a duplicate UID, and it refuses a pool member that shares a primary group with anyone else.
- **The record outlives the step folder.** Each slot has a root-owned record, `/var/lib/asf/slots/<k>`, which holds `<run> <step>`. The folder is 0700 and lives in a root-owned 0700 folder. `create` writes the record, and only `destroy` removes it, and only after its kill, home reset and sweep **all** pass. The step folder is still created owned by the slot's user, as `create` does today (`install -d -o $RUN_UID`), and every verb checks that the folder's owner matches the record. The record is the source of truth because a step folder can be gone while the step's processes or home still need cleaning. Today, `destroy` removes the folder before it can fail on a surviving process, and a retried `destroy` still kills and resets. With a pool, a retry must still know which user to kill and reset, and only a record that outlives the folder can tell it.
- **Assignment.** `create <run> <step>` takes the global lock as today. It picks the first slot with no record. It does **not** skip a user that has live processes: it runs today's refusals for that slot's user, including `leftover-process`. A refused `create` still ends that user's leftovers, as it does today, so the next `create` passes. `put`, `exec`, `get` and `destroy` find the slot by the record that names `<run> <step>`. They refuse the verb with a new exit code (`8`, "no slot records this step, or its folder's owner is not the slot's user") and then set `RUN_USER`, `RUN_UID` and `RUN_HOME` from that slot. The service never names a user, and the ssh command's words stay `create <run> <step>` and so on.
- **`destroy` and `list` with no folder.** `destroy` of a step whose folder is already gone still kills that slot's user and resets that home when a record names the step. That is today's behaviour, scoped to the slot. `list` also prints every recorded step whose folder is gone. The crash sweep then destroys it, as it already destroys every handle `list` returns (`recovery/sweep.ts`), so a half-finished `destroy` never leaves a slot busy for good.
- **A pool of one is today's runner.** With one slot, `create` keeps today's rule. It ignores other step folders, never refuses `pool-full`, overwrites slot 1's record, and kills any leftover of `asf-run` (refusing as today). An existing install sees no change in behaviour, even with a crash leftover in place.
- **What each verb does per user.** `kill_all` already kills "as the run user" with `kill -1`. For the step's own user, it reaches only that user's processes, so another step's processes are never touched. `reset_home`, `sweep_tmp`, `remove_ipc`, `ipc_present`, `stray_files` and `scheduled_job_present` take the step's user. `destroy` resets that user's home only.
- **A full pool.** With more than one slot, if every slot has a record, `create` refuses with `refused pool-full` (exit 3). The service then sees a normal refusal and the step waits for a slot, so the pool is a second, independent cap under the service's own.
- **New read-only verb.** `pool` prints the pool's size and takes no lock, like `toolchains`. The service compares it with `run.maxLiveSteps` at start.

**Why scoping the refusals per user is not a weakening.** Each refusal exists so that nothing of an earlier step reaches the next step that runs with the same identity: a leftover process, a file outside the step folder, an IPC object, a cron job. With a pool, the next step of user *k* still gets all of these checks against everything user *k* ever ran. That includes `leftover-process`: `create` refuses it and ends it exactly as today, and never routes around it by picking another user. A retried `destroy` still kills and resets, because the slot record outlives the folder. A live step of user *j* cannot signal, ptrace or write into user *k*'s home (0700), step folder (0700) or files: the kernel's UID boundary prevents it, and `fs.protected_hardlinks`, `fs.protected_symlinks` and `no_new_privs` stay required. **What does change is new: two steps are live in one VM at the same time.** That deserves its own section, below. None of the existing checks is removed. Each one runs as before, against the user the step will actually run as.

### 2. What two live steps in one VM can still see of each other

| Channel | Today with one user | With a pool | Proposed handling |
|---|---|---|---|
| Signals, ptrace, `/proc/<pid>/environ` and `mem` | Not applicable | Blocked: different UIDs, `no_new_privs`, Ubuntu's `ptrace_scope=1` | None needed |
| Other steps' process list and command lines (`/proc`) | Not applicable | Visible | Mount `/proc` with `hidepid=invisible` in provision. The runner reads `/proc` as root, so it is unaffected. |
| Files in `/tmp`, `/var/tmp` and `/dev/shm` | Swept per exec | World-readable files of another step are readable, and the sticky bit stops deletion | Run each exec in a private mount namespace with its own tmpfs `/tmp`, `/var/tmp` and `/dev/shm` (`unshare --mount`, root, before `setpriv`). The per-user sweep stays as the backstop. |
| Loopback TCP | The nft rule drops `127.0.0.0/8` for `asf-run` except the MCP port and DNS | The same rule for every pool user, and each user may reach **only its own** forward port | `meta skuid` set of the pool; one `skuid → dport` pair per slot |
| Abstract unix sockets and SysV IPC with open modes | Not applicable | Reachable: the VM shares one network namespace | **Accepted in local mode.** Same owner, same repos (decisions 47, 66, 80). `remove_ipc` still runs per user. Cloud mode uses one microVM per step and is not affected. |
| The other step's MCP door | Not applicable | Its forward port is refused by nft, and its run token is in its own 0700 step folder | None needed |

This is the "new property" the owner accepts by setting `run.maxLiveSteps` above 1. `LOCAL_MODE_PROTECTIONS_OFF` should gain an entry, `step-separation`, that `status`, `/healthz` and the digest show while N > 1.

### 3. The seat login: a spike blocks the pool

The login is `~/.claude/.credentials.json` plus `.claude.json`'s login keys in the run user's home, and the runner keeps it across steps. N homes need N logins, which can be had in two ways:

- **A. One login per pool user.** Setup asks the owner to run `sudo -iu asf-run-k claude` once for each new user. This copies nothing, and each home refreshes its own token. The cost is N browser logins at setup.
- **B. Copy slot 1's login into the other homes.** This needs only one login. But whether a refresh in one home invalidates the copies, through refresh-token rotation, **has not been verified**. If it does, steps on the other users fail at random with an expired login.

**Proposal: A, unless a spike shows that B is safe.** The spike runs two homes with a copied login past one token refresh, in a throwaway VM, never the owner's `asf` VM. All N sessions use one subscription, so the seat's rate and usage limits are shared. Decision 69's seat route makes this the owner's own budget, and the docs should say plainly that N steps at once use the seat's limits N times faster.

### 4. The MCP forward: one VM-side port per slot

The harness exec becomes `-R 127.0.0.1:<mcp_port + k - 1>:127.0.0.1:<ports.mcp>`. The VM-side port is per slot, and the host side stays the one MCP door. VM ports are inside each instance's own VM, so **decision 92's host port blocks are unaffected**. The harness's MCP config names the slot's VM port. `runner.conf`'s `mcp_port` becomes slot 1's port, and `host_reachable` probes every slot's port. The service learns the slot from a new last line of `create` (`ASF-RUNNER-SLOT <k>`) and keeps it on the step's handle. The runner does not rely on the service for the port: nft lets user *k* reach only port `mcp_port + k - 1`, so a wrong forward fails closed, because the harness cannot reach its door.

### 5. The service

- **Store.** The single advisory lock becomes N keys (`SLOT_KEY + k`). A step takes the first free key with `pg_try_advisory_lock`, or waits. `run_steps` gets a `slot` column (1 to 8, set when a step turns `running`). `run_steps_one_running` is replaced by a partial unique index on `(slot) WHERE state = 'running'`, so the same backstop holds per slot, and a check refuses a slot above the configured cap. `getRunningStep` becomes `getRunningSteps`. This is a migration, and it needs the Postgres tests run with `scripts/dev-pg.sh run --`.
- **Executor.** `reapOrphanStep` and `reapInSlot` work per slot: a running step is an orphan only if no live entry of this process owns it **and** its slot's lock is free.
- **Worker.** Up to N runs are in flight (a `Set` of in-flight promises, as `loop.ts` already does for its jobs). **Claims stay serial**: one claim, with its start checks (`maxParallelRuns`, `maxOpenPRs`, the daily cap, the budget), finishes before the next claim begins. Those checks read and then act, so two claims at once could both pass. `liveRunId()` becomes `liveRunIds()` for the crash sweep. Pause stops new claims and lets live steps finish, as today. Kill already works per live entry.
- **Start.** If `run.maxLiveSteps` is above the runner's `pool`, the start is refused, with the fix. A runner too old for `pool` (`unknown verb`) counts as a pool of 1.
- **Cloud.** The cap there is `min(run.maxLiveSteps, deploy.sandbox.maxConcurrent)`. One microVM per step already isolates steps, so no pool is needed.

### 6. Shared host state

- **Bare mirrors.** `git-transport.ts` has no per-repository lock, so two steps of one app could fetch into the same mirror at once. A per-mirror in-process mutex comes with the worker change.
- **The daily run cap and budgets** are counted per run, so they are unchanged.

### 7. Provisioning and rollout order (fail closed in every mix)

- `vm/provision.sh` gets `pool_size` in `provision.env` (default 1). It creates `asf-run-2` to `asf-run-N` with the same steps as `asf-run`: no groups, a locked password, `cron.deny`, no linger, a 0700 home with the skeleton. It also writes `run_users=`, the nft set and the per-slot ports. Running it again converges. It never removes a user that has a step folder. The sudoers file stays the one line it is today: the runner is the only thing `asf-ctl` may run, and the pool needs no per-user sudo.
- `poc.sh restart`'s runner-only refresh (#36) stays runner-only and makes no users. If `service.yaml` asks for more than the VM's `pool`, `restart` says so and names the fix: `scripts/poc-setup.sh --redo vm`, which re-provisions in place, followed by the logins of section 3.
- **Version mixes.** A new runner with an old `runner.conf` sees no `run_users` and gets a pool of 1: today's behaviour. An old runner with a new `runner.conf` dies on the unknown key with `E_CONFIG`, so no step starts until the runner is refreshed. A new service with an old runner gets `pool` = unknown verb, so it is treated as 1 and `maxLiveSteps > 1` is refused at start. An old service ignores the pool and runs one step at a time.

## Pull requests, in order

1. **This one.** The `run.maxLiveSteps` key (default 1, refused above 1, with its reason), setup keeping the `run:` block, and this draft.
2. **The spike** for section 3, in a throwaway VM.
3. **The runner pool and provisioning** (sections 1, 2 and 7): `asf-runner`, `provision.sh`, `nftables.conf`, setup's login step, and the `pool` verb. Its tests are `vm/asf-runner.test.sh` on the Linux CI runner. Two creates at once get two users. A third gets `pool-full`. An exec on a step no slot records, or whose folder's owner is not the slot's user, exits 8. `kill_all` for one step leaves the other step's processes alive. A `create` on a slot whose user has a leftover refuses it and kills it. A `destroy` retried after the folder is gone still kills and resets that slot's user. With one slot, every existing `asf-runner.test.sh` case passes unchanged.
4. **The per-slot MCP forward and N store slots** (sections 4 and 5, store and executor), with the migration.
5. **The worker** (section 5), the mirror mutex, `step-separation` in the protections-off list, and lifting the refusal in `liveStepsProblem` to the runner's `pool`.

## What does not change

- `run.maxLiveSteps` absent or `1` is exactly today's service, VM and runner.
- Per-app `maxParallelRuns`, `maxOpenPRs`, the daily run cap and the merge rules stay as they are.
- No refusal or invariant in `asf-runner` is removed or weakened. Each one is scoped to the user the step runs as, and the pool adds two refusals: `pool-full` and exit 8. With a pool of one, the runner's behaviour is exactly today's.
