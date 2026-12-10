# Running core CI on the owner's Mac (self-hosted runner)

GitHub-hosted runners for this private repo stop when the account's Actions minutes or spending limit run out.
Then the jobs fail before they start, with "recent account payments have failed or your spending limit needs to be
increased". Self-hosted runners don't use those minutes, so `core.yml` can run every job on the owner's Mac instead.

## How it works

- **One clean VM per job.** `core/scripts/ci-local/ci-local.sh slot <n>` clones a stopped base VM (`asf-ci-base`),
  registers a just-in-time runner for one job, runs it, then deletes the clone. The `sshd` and `envoy` jobs run as
  root and create users, sudoers lines and services; they assume a fresh machine, so a VM is never reused.
- **Isolation from the Mac.** `base.yaml` locks down three things:
  - **No host mounts.** `mounts: []`, the template's default home mount is left out, and there is no Rosetta share. So a job never sees `~/.config/asf`, the GitHub App key or the factory VM. This is not the factory's `asf` VM.
  - **No loopback access** (`networkOpts.hostLoopback: false`, Lima ≥ 2.3). Through `host.lima.internal`, a job cannot reach the Mac's loopback services: the factory API on 7461/7462, the console, or the `asf` VM's SSH port. This was tested from inside the VM: every one was closed, and the internet was still reachable.
  - **No port forwards.** A rule on guest IP `0.0.0.0` with `guestIPMustBeZero: false` ignores every port, so nothing a job listens on appears on the Mac. For example, the Postgres service container's 5432 no longer does.
  - **What is still reachable:** a Mac service bound to all interfaces, through the Mac's LAN IP, and anything on the LAN or the internet.
- **Who can run code there.** Anyone with write access to this repo can change `core.yml` and run code in these VMs. Pull requests from forks don't run workflows here (`run_workflows_from_fork_pull_requests` is off). Keep it that way.
- **arm64.** The Mac is arm64, and so is the VM. `core.yml` picks the actionlint and Envoy downloads by `uname -m`, each pinned by sha256. There is no Rosetta: its share is a virtiofs mount, which `asf-runner` rightly refuses as a host mount.
- **A steady clock.** On vz, Lima's guest agent steps the VM clock back about 100 ms every 20 to 60 s to follow the
  Mac, which made wall-clock-sensitive tests flaky. Each job's VM stops the guest agent, and `chrony` keeps time from
  NTP instead. Port forwarding is off, so nothing else needs the agent. `limactl shell` still works, and
  `limactl delete -f` still works too. A graceful `limactl stop` waits for the agent, so use `stop -f`.
- **The switch.** Every job in `core.yml` has `runs-on: ${{ vars.ASF_CI_RUNNER || 'ubuntu-24.04' }}`.
  - Set the repo variable `ASF_CI_RUNNER=asf-ci` to use the Mac.
  - Delete the variable to go back to GitHub-hosted runners.
  - Checks still show on PRs as usual.

## Set up

```sh
core/scripts/ci-local/ci-local.sh base                 # once: builds asf-ci-base (Docker, pinned runner)
core/scripts/ci-local/ci-local.sh slot 1 &             # one job at a time; add `slot 2` for two in parallel
gh variable set ASF_CI_RUNNER -b asf-ci -R rmadrazo97/agentic-software-factory
```

Each slot uses 3 CPUs and 6 GiB while its VM is up. Jobs queue while no slot is free, and nothing runs while the
Mac sleeps. That includes the Sunday 23:50 UTC run (#54), whose last step says whether its tests really crossed Monday 00:00 UTC.
