# AU-7 and AU-9 (agent D1, tag `vm`)

Branch `worktree-agent-ad7e17703ed20077b`. It started from plan commit f264075, and I merged `claude/upbeat-clarke-9lexc9` at 939305e (AU-2, AU-8, AU-11, AU-19). No migration was used, so `…06_vm` is still unclaimed.

**Follow-ups from AU-11 (named instances):**
- `factory vm toolchain sync` passes `--instance <name>` to poc.sh for a named instance.
- The #7 local-mode sandbox line names that instance's VM (`asf`, or `asf-<name>`).
- The #3 token check (`asf_token_ok`) still guards poc-setup.sh after AU-11's setup changes.

**inv-X-1 holds.** No served schema changed, and the snapshot file is untouched.

An earlier draft added fields to the `config` and `status` outputs and `appCommit` to the onboard step input, plus a new run-log event `onboard.check_failed`. All four moved the X-1 served-schema hashes. A new run-log event name always does: `status`'s wire `event` enum is `Object.keys(LOG_EVENTS)`.

I reworked the draft as follows:

- The toolchain view is an optional action.
- The real commit is a kit file.
- The onboarding failure reason goes to `service.log`.

**For the orchestrator:** any agent in this wave that adds a run-log event name, or a field to a served output, breaks X-1 the same way.

## AU-7: VM toolchains (issue #5, part)

The switch is `apps.<app>.toolchains` in `.factory/factory.yaml`:

```yaml
toolchains:
  node: 24                  # 22 or 24 (one VM, one Node major)
  rust: 1.91.1              # exact x.y.z
  rustComponents: [clippy, rustfmt]   # clippy | rustfmt | rust-src; needs rust
  packages: [libxkbcommon-dev, libgtk-3-dev, libxcb-render0-dev]  # apt names, max 64
```

- **Absent:** the config carries no `toolchains` key and status prints no line. X-1 is unchanged.
- **Invalid:** validate refuses with a named problem:
  - an unknown key;
  - a Node major other than 22 or 24;
  - a Rust version that is not x.y.z;
  - a bad package name, or more than 64 packages;
  - `rustComponents` without `rust`;
  - `toolchain-conflict`, when two apps want different Node or Rust versions.

What is built:

- **`vm/toolchains.lock`:** a pinned sha256 table.
  - It covers node 24.23.0 and 22.23.5 (x86_64 and aarch64), and rustup-init 1.29.3.
  - The values were fetched over HTTPS on 2026-12-05 from nodejs.org SHASUMS256 and static.rust-lang.org `.sha256` files. They were not GPG-verified.
- **`vm/toolchain.sh plan|apply`:** runs as root in the VM.
  - It never sources its input, and it refuses an unpinned version or machine.
  - Node comes from the official tarball and goes into /opt/asf/toolchains. Its binaries are linked in /usr/local/bin, and `corepack enable` runs.
  - Rust comes from the verified rustup-init with `--default-toolchain none`, then `toolchain install --profile minimal`. The toolchain bin is linked in /usr/local/bin.
  - It installs the allowlisted apt packages, plus build-essential and pkg-config when Rust is declared.
  - It writes the `/etc/asf/toolchains` manifest and never uninstalls.
- **`vm/provision.sh`:** installs Node 24 this way by default. The distro nodejs and npm packages are dropped.
- **`asf-runner toolchains`:** a new read-only verb that prints only `node|rust x.y.z` lines from the root-owned manifest. `PocVmSandbox.toolchains()` calls it, and the health probe reads it with no sandbox slot.
- **`OPTIONAL_ACTIONS.vmToolchains`:** `POST /v1/vm/toolchains`, `cli` door, read-only.
  - It returns `{appliedCommit, apps[{name,toolchains}], check}`.
  - It is served only when the sandbox adapter is `poc-vm`. Elsewhere there is no route.
  - `HealthProbe.vmToolchains()` answers it. `ApiClient.vmToolchains?` is optional.
- **`factory vm toolchain sync [--dry-run]`:** plans from that action with `planVmToolchains`, then runs `poc.sh toolchain-sync node=… rust=… rust_components=… packages=…`. The arguments are revalidated in poc.sh and again in toolchain.sh.
- **`factory status` and `factory config`:** each prints a toolchain line from the action. `--json` outputs are unchanged.

## AU-9: first-use fixes

- **Real commit:** the service writes `onboard-scripts/source-commit` (`<sha>\n`) beside the scripts, as #24 does for `secret-fixtures`. The step input is unchanged.
  - Pointing SKILL.md at this file changes the X-1 pack-text snapshot. Re-recording it was refused in this session, so SKILL.md is unchanged here. See the open calls.
- **Matrix runner labels:** `checkWorkflow` accepts `runs-on: ${{ matrix.<key> }}` when every value of the key, including the literal list and `include` entries, is a hosted label. An expression, a missing key or a partial expression still fail closed.
- **#7:** `factory brief <key>` on a draft prints it read-only, with the `factory accept` command. `factory config` in local mode prints "sandbox Lima VM 'asf' (poc-vm), open egress — local mode", taken from `status`'s existing `health.localMode`.
- **#12:** each failed onboarding check is logged as the service.log line `run.onboard_check_failed`.
  - The fields are `{runId, stepId, check, issues, paths}`.
  - `check` is one of `ONBOARD_FAILED_CHECKS`. `paths` holds only zod `path:code` pairs, never values.
  - `factory retry` works on a failed onboarding item. It refuses with `app-exists` once the name is configured, and starts from the repo's default-branch head.
- **#3:** the token check is now the bash builtin `asf_token_ok` instead of grep `{32,256}`. A test scans scripts/ and vm/ for any bound over 255.

## Tests

| Area | Coverage |
|---|---|
| api toolchains | Lock format on the real file, both machines, the default matches toolchain.sh, parsers, conflicts. `vmToolchains` is optional only, and `status`, `config` and the onboard input carry nothing new. |
| spec toolchains | Absent means no key, and each refusal |
| cli vm-toolchain | Sync, dry-run, conflict, not-on-VM refusal, script failure, the status and config lines, `--json` unchanged, local-mode line, `toolchain.sh plan` refusals, `asf_token_ok` bounds, bound scan |
| health | `vmToolchains()` is null off the VM, the check states, and the report has no field |
| service full-line | The kit file `source-commit`, the logged checks, onboarding retry and `app-exists` |
| workflows | Matrix cases |
| asf-runner.test.sh | Two checks for the `toolchains` verb |

`v1x.test.ts`'s exact list of optional actions gained `vmToolchains`. The list is still exact.

## Open calls (safe default built)

1. **SKILL.md source line.** The onboard skill still says `git rev-parse HEAD`. Changing it to read `<scriptsDir>/source-commit` needs the X-1 pack-text snapshot re-recorded on purpose, as #24 did. Suggested text: "the text of `<scriptsDir>/source-commit`; never `git rev-parse HEAD`; when missing or not 40 hex characters, `source commit: unknown`".
2. **#12 in `factory status <key>`.** The reason is in service.log only. Putting it in the run log needs a new event name, which grows `status`'s served schema (X-1), or a data field on `run.transition`, which is store work.
3. **#12 part 3**, keeping a failed run's structured output for a short time, is not built.
4. **`toolchain.sh apply` is untested here.** A root smoke test was refused in this sandbox, so only `plan` and the parsers are tested. The first sync on the Lima VM should be watched.
5. **Checksums** were not GPG-verified against the Node release keys.
6. **A sync while a step runs** can swap binaries mid-step. Sync when the VM is idle.
7. **Corepack** fetches pnpm or yarn per step, because the home is reset every step. There is no cache.
8. **`rust-toolchain.toml`** in a repo cannot switch Rust: there is no rustup proxy.
9. **Postgres per app** (the rest of #5) is not built.

## Gate

All runs are after the merge with 939305e. The machine has 4 CPUs, and five other worktrees were running vitest at the same time (load average 15 to 26) on the same fixed e2e ports.

- **`pnpm run check`:** passes. Build, Biome clean, lint-sh ok (26 files), depcruise found no violations (1535 modules), licence-gate ok.
- **Full suite under dev-pg** (`--maxWorkers=2`): 10500 passed, 50 failed, 41 skipped, out of 10591.
  - Every failure was a 5 s timeout, `EADDRINUSE` on a 2050x e2e port, or a seat-box race with another worktree's run. None is in a file this work changed.
  - All 26 failing files pass when run one worker at a time (`--testTimeout=120000`). The two that still clashed on a port pass when run alone.
- **Seat e2e** (`ASF_E2E_ROUTE=seat`, `--project @asf/e2e`): 194 passed, 12 failed, 2 skipped, out of 208 (76 files).
  - The 12 failures were `EADDRINUSE` or a timeout.
  - All 10 failing files pass serially. `cw-accept-page` passes alone.
- **inv-X-1 (`x1-default-install.test.ts`):** passes, and the snapshot file is untouched.
- **Targeted suites:** api, cli and spec give 1752 tests and 75 files, all passing. Service health, http, workflows and X-1 give 63, all passing.
