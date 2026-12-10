# Running core CI on the owner's Mac (self-hosted runner)

GitHub-hosted runners for this private repo stop when the account's Actions minutes or spending limit run out.
Then the jobs fail before they start, with "recent account payments have failed or your spending limit needs to be
increased". Self-hosted runners don't use those minutes, so `core.yml` can run every job on the owner's Mac instead.

## How it works

- **One clean VM per job.** `core/scripts/ci-local/ci-local.sh slot <n>` clones a stopped base VM (`asf-ci-base`),
  registers a just-in-time runner for one job, runs it, then deletes the clone. The `sshd` and `envoy` jobs run as
  root and create users, sudoers lines and services; they assume a fresh machine, so a VM is never reused.
- **No host mounts.** The base VM mounts nothing from the Mac (`mounts: []`, and the template's default home mount is
  left out), so a CI job never sees `~/.config/asf`, the GitHub App key or the factory VM. It is not the factory's
  `asf` VM.
- **Rosetta.** The Mac is arm64. The `envoy` job's pinned `linux-x86_64` binary runs through Rosetta in the VM
  (`vmOpts.vz.rosetta.binfmt`), so the pin and its sha256 are unchanged.
- **The switch.** Every job in `core.yml` has `runs-on: ${{ vars.ASF_CI_RUNNER || 'ubuntu-24.04' }}`.
  - Set the repo variable `ASF_CI_RUNNER=asf-ci` to use the Mac.
  - Delete the variable to go back to GitHub-hosted runners.
  - Checks still show on PRs as usual.

## Set up

```sh
core/scripts/ci-local/ci-local.sh base                 # once: builds asf-ci-base (Docker, Rosetta, pinned runner)
core/scripts/ci-local/ci-local.sh slot 1 &             # one job at a time; add `slot 2` for two in parallel
gh variable set ASF_CI_RUNNER -b asf-ci -R rmadrazo97/agentic-software-factory
```

Each slot uses 3 CPUs and 6 GiB while its VM is up. Jobs queue while no slot is free, and nothing runs while the
Mac sleeps. That includes the Sunday 23:35 UTC run (#54).
