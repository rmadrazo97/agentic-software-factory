# Running core CI on the owner's Mac (self-hosted runner)

GitHub-hosted runners for this private repo stop when the account's Actions minutes or spending limit run out.
Then the jobs fail before they start, with "recent account payments have failed or your spending limit needs to be
increased". Self-hosted runners don't use those minutes, so `core.yml` and `core-weekly.yml` run every job on the
owner's Mac instead.

## How it works

- **One clean VM per job.** `core/scripts/ci-local/ci-local.sh slot <n>` clones a stopped base VM (`asf-ci-base`),
  registers a just-in-time runner for one job, runs it, then deletes the clone. The Envoy and sshd steps of the
  `checks` job run as root and create users, sudoers lines and services; they assume a fresh machine, so a VM is
  never reused.
- **Two jobs per run.** `core.yml` has `checks` (lint and licences as the normal user, then Envoy, then sshd and
  setup) and `test`. The order in `checks` matters: the root steps change the machine and leave root-owned files, so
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
- **The label is literal.** Every job in `core.yml` and `core-weekly.yml` has `runs-on: asf-ci`. The factory's CI
  credential check, which runs before every unattended run on this repo, refuses an expression where a runner label
  belongs, and refuses any self-hosted label the owner has not declared. So the owner declares this one (draft
  decision 94, [declared-ci-runners.md](decisions/drafts/declared-ci-runners.md)) in their local Policy in the
  control repo (`.factory/policies/local.yaml` by default):

  ```yaml
  spec:
    ciRunners:
      https://github.com/rmadrazo97/agentic-software-factory:
        labels: [asf-ci]
        reason: one disposable Lima VM per job on the owner's Mac (docs/ci-local-runner.md)
  ```

  **Deploy order:** deploy the factory service with this change (draft decision 94) first, then merge the
  control-repo Policy `ciRunners` entry. An older service refuses the unknown key, and the whole config then fails
  to apply.

  The repo variable `ASF_CI_RUNNER` is no longer read; delete it if it is still set.
- **Going back to GitHub-hosted runners.** Set `runs-on: ubuntu-24.04` on every job in `core.yml` and
  `core-weekly.yml`, then remove the `ciRunners` entry from the Policy. Checks still show on PRs as usual either way.
- **The weekly run.** The Sunday 23:50 UTC run (#54) is its own workflow, `core-weekly.yml` (schedule and
  `workflow_dispatch` only), because a workflow that mixes `schedule` with push and pull_request fails the
  credential check. Run it by hand with `gh workflow run core-weekly.yml -R rmadrazo97/agentic-software-factory`.

## Set up

The slots are code: `core/scripts/ci-local/runners.yaml` holds the slot count, the runner labels, the runner and
node pins (version and sha256) and the base VM's size (plan-ofs §7.1 row 2). Change them there, by pull request.

```sh
core/scripts/ci-local/ci-local.sh apply    # builds asf-ci-base if it is missing or its pins changed, and loads
                                           # one launchd agent per slot (~/Library/LaunchAgents/com.asf.ci-slot-<n>.plist)
core/scripts/ci-local/ci-local.sh check    # reports drift from runners.yaml; exits 1 on any
```

- **`apply`** renders the base VM (`base.yaml` plus the size from `runners.yaml`) and the agents, loads new or
  changed agents with `launchctl bootstrap`, and unloads and removes the agents of slots `runners.yaml` no longer
  has. When the pins or size change, it stops every slot first and rebuilds `asf-ci-base` (every job VM is a clone
  of it). It writes the pins the base was built from beside it (`~/.lima/asf-ci-base/asf-ci-pins`). It then runs
  `check`.
- **`check`** reads `launchctl list`, `limactl list` and the agent files, and changes nothing. Drift is:
  - a slot's agent missing, different from `runners.yaml`, not loaded, or loaded but not running;
  - an agent loaded or on disk for a slot `runners.yaml` does not have;
  - `asf-ci-base` missing, or built from other pins or size. A base built before `runners.yaml` has no pin stamp
    and counts as drift until `apply` rebuilds it.
- The user name and paths come from the environment: `HOME`, `LIMA_HOME` and `ASF_CI_AGENTS_DIR`. The agents run
  with the folder of the `node` that ran `apply` first on `PATH`, then Homebrew's and the system's.
- `ci-local.sh slot <n>` still runs one slot by hand. It registers the labels its agent names, or else
  `runners.yaml`'s.

With two slots free, both jobs of a run start at once. A second run at the same time queues.

Each slot uses the base VM's size (`runners.yaml base`, 3 CPUs and 6 GiB) while its VM is up. Jobs queue while no slot is free, and nothing runs while the
Mac sleeps. That includes the Sunday 23:50 UTC run (#54, `core-weekly.yml`), whose last step says whether its tests
really crossed Monday 00:00 UTC.
