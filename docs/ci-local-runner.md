# Running core CI on the owner's Mac (self-hosted runner)

Since 2026-12-22, `core.yml` and `core-weekly.yml` run on GitHub-hosted `ubuntu-24.04` runners by default (the Mac
runners were overloaded and the test job timed out). This page is the way back: set the repo variable `CI_RUNNER` to
`asf-ci` and every job of both workflows runs on the owner's Mac again, with no YAML edit:

```sh
gh variable set CI_RUNNER --body asf-ci -R rmadrazo97/agentic-software-factory     # back to the Mac
gh variable delete CI_RUNNER -R rmadrazo97/agentic-software-factory                # GitHub-hosted again
```

GitHub-hosted runners for this private repo stop when the account's Actions minutes or spending limit run out.
Then the jobs fail before they start, with "recent account payments have failed or your spending limit needs to be
increased". Self-hosted runners don't use those minutes.

## How it works

- **One clean VM per job.** `core/scripts/ci-local/ci-local.sh slot <n>` clones a stopped base VM (`asf-ci-base`),
  registers a just-in-time runner for one job, runs it, then deletes the clone. The Envoy and sshd steps of the
  `checks` job run as root and create users, sudoers lines and services; they assume a fresh machine, so a VM is
  never reused.
- **Jobs per run.** `core.yml` has `checks` (lint and licences as the normal user, then Envoy, then sshd and
  setup), `tests` (five parts: four `vitest --shard`s and the vendored-corePack and kit tests) and `test`, the
  required check that is green only when every part passed. On the Mac that is seven VMs per run. The order in `checks` matters: the root steps change the machine and leave root-owned files, so
  they come last. Later groups also run when an earlier one fails.
- **Isolation from the Mac.** `base.yaml` locks down three things:
  - **No host mounts.** `mounts: []`, the template's default home mount is left out, and there is no Rosetta share. So a job never sees `~/.config/asf`, the GitHub App key or the factory VM. This is not the factory's `asf` VM.
  - **No loopback access** (`networkOpts.hostLoopback: false`, Lima ≥ 2.3). Through `host.lima.internal`, a job cannot reach the Mac's loopback services: the factory API on 7461/7462, the console, or the `asf` VM's SSH port. This was tested from inside the VM: every one was closed, and the internet was still reachable.
  - **No port forwards.** A rule on guest IP `0.0.0.0` with `guestIPMustBeZero: false` ignores every port, so nothing a job listens on appears on the Mac. For example, the Postgres service container's 5432 no longer does.
  - **What is still reachable:** a Mac service bound to all interfaces, through the Mac's LAN IP, and anything on the LAN or the internet.
- **Who can run code there.** Anyone with write access to this repo can change a workflow and run code in these VMs. Pull requests from forks don't run workflows here (`run_workflows_from_fork_pull_requests` is off). Keep it that way.
- **arm64.** The Mac is arm64, and so is the VM. `core.yml` picks the actionlint and Envoy downloads by `uname -m`, each pinned by sha256. There is no Rosetta: its share is a virtiofs mount, which `asf-runner` rightly refuses as a host mount.
- **A steady clock.** On vz, Lima's guest agent steps the VM clock back about 100 ms every 20 to 60 s to follow the
  Mac, which made wall-clock-sensitive tests flaky. Each job's VM stops the guest agent, and `chrony` keeps time from
  NTP instead. Port forwarding is off, so nothing else needs the agent. `limactl shell` still works, and
  `limactl delete -f` still works too. A graceful `limactl stop` waits for the agent, so use `stop -f`.
- **The label is literal.** Every job in `core.yml` has `runs-on: ${{ matrix.runner }}` over the literal labels
  `[ubuntu-24.04, asf-ci]`, and an `exclude` that reads `CI_RUNNER` drops the one not in use. The factory's CI
  credential check, which runs before every unattended run on this repo, refuses an expression where a runner label
  belongs (a matrix key whose values are all literal labels is the one exception), and refuses any self-hosted label
  the owner has not declared. `core-weekly.yml` is outside the check's scope and reads the variable directly. So the
  owner keeps this one declared (draft
  decision 94, [declared-ci-runners.md](decisions/drafts/declared-ci-runners.md)) in their local Policy in the
  control repo (`.factory/policies/local.yaml` by default):

  ```yaml
  spec:
    ciRunners:
      https://github.com/rmadrazo97/agentic-software-factory:
        labels: [asf-ci]
        reason: one disposable Lima VM per job on the owner's Mac (docs/ci-local-runner.md)
  ```

  On a control repo whose `.factory/` is an OFS tree (R1), the same entry sits under `x-asf.policy` in
  `.factory/factory.yaml`. It is a hand edit; `factory settings propose` cannot change it:

  ```yaml
  x-asf:
    policy:
      ciRunners:
        https://github.com/rmadrazo97/agentic-software-factory:
          labels: [asf-ci]
          reason: one disposable Lima VM per job on the owner's Mac (docs/ci-local-runner.md)
  ```

  **Deploy order:** deploy the factory service with this change (draft decision 94) first, then merge the
  control-repo Policy `ciRunners` entry. An older service refuses the unknown key, and the whole config then fails
  to apply.

  The repo variable `ASF_CI_RUNNER` is no longer read; delete it if it is still set. `CI_RUNNER` is the switch now.
- **Switching runners.** `CI_RUNNER=asf-ci` for the Mac, unset (or anything else) for GitHub-hosted. Keep the
  `ciRunners` entry in the Policy either way: `asf-ci` stays in the matrix, so the check needs it declared. The
  required check names are the same on both, so PRs merge as usual either way. A run reads the variable when it
  is created, so a new push (or `gh pr update-branch`) picks up a switch.
- **The weekly run.** The Sunday 23:50 UTC run (#54) is its own workflow, `core-weekly.yml` (schedule and
  `workflow_dispatch` only), because a workflow that mixes `schedule` with push and pull_request fails the
  credential check. Run it by hand with `gh workflow run core-weekly.yml -R rmadrazo97/agentic-software-factory`.

## Set up

The slots are code: `core/scripts/ci-local/runners.yaml` holds the slot numbers (`slots: [3, 4]`, the agents this
Mac runs), the runner labels, the runner and node pins (version and sha256) and the base VM's size (plan-ofs §7.1
row 2). Change them there, by pull request. Run the commands from `~/asf`, the checkout the agents run.

`runners.yaml` holds these keys only, one value per line (a strict subset of YAML; an unknown key, a tab or a
quoted value is refused with exit 2):

| Key | What |
|---|---|
| `slots` | the slot numbers, one launchd agent `com.asf.ci-slot-<n>` each |
| `labels` | the runner labels each slot registers |
| `runner.version`, `runner.sha256` | the GitHub Actions runner the base VM installs |
| `node.version`, `node.sha256` | the Node the base VM installs |
| `base.cpus`, `base.memoryGiB`, `base.diskGiB` | the base VM's size; every job VM is a clone of it |

`base`, `apply`, `check` and `stamp-base` need `node` on the Mac to read the file. `slot` does not.

```sh
core/scripts/ci-local/ci-local.sh stamp-base  # once, on a Mac whose asf-ci-base predates runners.yaml (below)
core/scripts/ci-local/ci-local.sh apply       # builds asf-ci-base if it is missing or its pins changed, and loads
                                              # one launchd agent per slot (~/Library/LaunchAgents/com.asf.ci-slot-<n>.plist)
core/scripts/ci-local/ci-local.sh check       # reports drift from runners.yaml; exits 1 on any
```

- **`stamp-base`** records that the existing `asf-ci-base` was built from `runners.yaml`'s pins and size, without
  rebuilding it (it writes `~/.lima/asf-ci-base/asf-ci-pins`). A base built before `runners.yaml` has no stamp, and
  `apply` would otherwise stop every slot and rebuild it: a CI outage of the length of a base build. Use it only when
  the base really has those pins (runner 2.339.0, node 24.24.0, 3 CPUs, 6 GiB, 60 GiB when `runners.yaml` landed).
- **`apply`** renders the base VM (`base.yaml` plus the size from `runners.yaml`) and the agents, loads new or
  changed agents with `launchctl bootstrap`, and unloads and removes the agents of slots `runners.yaml` no longer
  has. After each `launchctl bootout` it waits (up to 30 s) until the job is gone, and it retries a refused
  `bootstrap`. When the pins or size change, it stops every slot first and rebuilds `asf-ci-base` (every job VM is a
  clone of it), then writes the stamp. It then runs `check`. It refuses (exit 2) when run from a checkout other than
  `~/asf` (or `ASF_CI_CHECKOUT`), since the agents would then run that checkout's script.
- **`base`** builds `asf-ci-base` from `base.yaml` and `runners.yaml` by hand. It refuses when the VM exists
  (delete it first with `limactl delete -f asf-ci-base`). `apply` calls the same build when it needs one.
- **`check`** reads `launchctl list`, `limactl list` and the agent files, and changes nothing. Drift is:
  - a slot's agent missing, different from `runners.yaml`, not loaded, or loaded but not running;
  - an agent loaded or on disk for a slot `runners.yaml` does not have (`com.asf.ci-slot-<digits>` only, so
    `com.asf.ci-slot-03` is not slot 3; other names, such as a `.old` file, are never touched);
  - `asf-ci-base` missing, without a stamp, or built from other pins or size.
- An agent is compared by what it does, not byte for byte: its label, `<checkout>/core/scripts/ci-local/ci-local.sh
  slot <n>` (run directly or through bash), KeepAlive, `ThrottleInterval` 60, the log
  `~/.local/share/asf-ci/slot-<n>.log`, and the labels it registers (`ASF_CI_LABELS`, else `asf-ci`). `PATH` and
  other keys are not compared; rendered agents use Homebrew's and the system's `PATH`.
- `ci-local.sh slot <n>`, what the agents run, needs only `limactl` and `gh`, as before: it reads neither
  `runners.yaml` nor node. It registers the labels its agent names (`ASF_CI_LABELS`), else `asf-ci`.
- The user name and paths come from the environment: `HOME`, `LIMA_HOME`, `ASF_CI_AGENTS_DIR` and `ASF_CI_CHECKOUT`.

With two slots free, both jobs of a run start at once. A second run at the same time queues.

Each slot uses the base VM's size (`runners.yaml base`, 3 CPUs and 6 GiB) while its VM is up. Jobs queue while no slot is free, and nothing runs while the
Mac sleeps. That includes the Sunday 23:50 UTC run (#54, `core-weekly.yml`), whose last step says whether its tests
really crossed Monday 00:00 UTC.
