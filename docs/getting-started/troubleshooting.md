# Troubleshooting the local install

> **In short**
> - **You get:** common failures and their fixes, by symptom.
> - **The one command:** `factory status --detail`, then the last lines of `~/.local/share/asf/logs/service.log` (or `/factory-doctor`, read-only first).
> - **Next:** the full table in [core/README.md](../../core/README.md) §12.

**First, always:** `factory status --detail`, then the last lines of `~/.local/share/asf/logs/service.log`.

## Install and setup

| Symptom | Cause | Fix |
|---|---|---|
| `asf service: start refused (deploy): v0.6 needs deploy.sandbox, deploy.proxy and deploy.seatBox` | `service.yaml` has no `deploy` block (or it has no `mode: local`), so the service starts as a cloud install. On an OFS install: `x-asf.deployment` has no `mode: local` | Add the local block ([01](01-install-local.md) step 6): in `service.yaml`, and in `x-asf.deployment` by a pull request. Setup keeps the `service.yaml` block on later runs |
| Setup warns `no deploy block: this v0.6 service refuses to start without one` | `service.yaml` has no `deploy` block yet | Add the local block ([01](01-install-local.md) step 6); setup then says `local mode` |
| `start refused (config): local mode: deploy.clientWork must be false …` | `clientWork` missing (unknown counts as client work) or `true` | Write `clientWork: false` under `deploy` (OFS install: under `x-asf.deployment`, by a pull request). Never use local mode for client work (decision 47) |
| `start refused (config): local mode: … seat route only (decision 69): remove deploy.modelKey …` | A key-route field in a local block | Remove the fields it names. Local mode runs your seat only |
| `start refused (config): local mode: … runs on the Lima VM (decision 66): remove deploy.sandbox …` | Cloud sandbox parts in a local block | Remove them, or remove `mode` for a cloud install |
| `start refused (config): local mode: local mode needs deploy.tracker …` / `deploy.tracker.repo must be in the owner’s own account` | No tracker, or a tracker repo in another account | A private repo in your own account, in `deploy.tracker` (OFS install: `x-asf.deployment.tracker`) ([01](01-install-local.md) step 6) |
| `start refused (config): local mode: deploy.organisation …` or `controlRepo must be in the owner’s own account` | An organisation install | Local mode serves your own account only |
| `start refused (config): local mode: app <name>: its repo is not in the owner’s own account` | `.factory/factory.yaml` names an app outside your account (a `repositories[]` entry with another `owner`) | Remove that app by a pull request on the control repo |
| `start refused (config): local mode: the model map selects route anthropic-api …` | The model map selects the API route (OFS: `x-asf.models`; legacy: `.factory/models.yaml` says `plan: api`) | The seat route by a pull request (legacy: `plan: seat`) |
| `start refused (deploy): local mode needs ports.mcp` | `ports.mcp` is 0 | Setup writes a fixed port; run it again (it keeps the local block) |
| `Node.js >= … is required` | Node too old | Install Node 24 and put it on your `PATH` (`node -v`) |
| `startup.git_too_old` in `service.log`, or `poc.sh status` says `the conflict fix needs git >= 2.38` | The host git is older than 2.38, so the conflict fix (`git merge-tree --write-tree`) cannot run and conflicting pull requests go to you | Upgrade git (macOS: `brew install git`; check `git --version`), then `factory up` |
| `pnpm: command not found` | corepack not enabled | `corepack enable`, then `pnpm install --frozen-lockfile` |
| `core is not built` | Build missing or stale | `pnpm install --frozen-lockfile && pnpm build` in `core/` |
| `factory: command not found` | `~/.local/bin` not on `PATH` | Add it in `~/.zshrc` (or `~/.bashrc`), open a new terminal |
| `PostgreSQL 16 binaries not found` | Not installed, or not where setup looks | `brew install postgresql@16`, or `export PG_BIN=/path/to/pg16/bin` |
| `Postgres did not start` | Often a stale `postmaster.pid` after a crash | Read `~/.local/share/asf/pg/postgres.log`; `scripts/poc.sh down --all`, then `factory up` |
| `limactl create failed` | Lima or virtualisation problem | Read `~/.local/share/asf/run/limactl-create.log`. Linux: `qemu-system-*` installed and `/dev/kvm` readable |
| `provisioning failed` | The VM needs internet for apt and npm | Read `~/.local/share/asf/run/provision.log`; check your network; `./scripts/poc-setup.sh --redo vm` |
| Setup skipped the GitHub App, Slack or the login step | It ran without a terminal (for example, from an agent's shell) | Run `./scripts/poc-setup.sh` yourself in a terminal. Finished steps are skipped |
| `gh is not logged in` | | `gh auth login` |
| Rulesets refused (403 or 422) | Private personal repo without GitHub Pro, or you are not admin | Upgrade to Pro, or use a public repo, or get admin |
| `branch asf-init exists with commits setup did not write` | Your own branch named `asf-init` | Rename or delete it, then run again |
| `factory init refused (above): asf-init goes without .factory/` | `factory init` could not fetch or lock the core pack (a pin that is not on GitHub, a tag that is not the pack's version, a pack without `ofs/`) | Fix what init printed, then run `--init-repo` again ([01](01-install-local.md) step 4). |

## The OFS format (R1)


| Symptom | Cause | Fix |
|---|---|---|
| `factory config` lists `host-not-migrated` under `last failed` (`service.log`: `config.refused`) | The control repo holds an OFS tree, but `host.yaml` is missing, invalid, or names another control repo | `factory migrate --write` in the control repo checkout (or setup on an OFS install writes it), then restart safely ([01 §10](01-install-local.md#restart-safely)) |
| `factory config` lists `legacy-format-downgrade` under `last failed` | A legacy `.factory/` was merged after an OFS commit had applied. The last OFS config stays | Revert the merge by a pull request. The way back to legacy is a host change, not a merge |
| `factory config` lists `slots` under `last failed` | `x-asf.operations.liveSteps` needs more slot VMs than `host.yaml` `vm.slots` binds | `./scripts/poc-setup.sh --slots <n>`, or lower `liveSteps` by a pull request |
| `factory config` lists `x-asf-schema` under `last failed` (`service.log`: `config.refused`), message `the code half and host.yaml do not make a service config (…): the applied settings use …, which this release cannot start with yet` | A merged OFS tree turns on the Slack door, webhook alert sources or a key route. R1 cannot bind their secrets from `host.yaml` yet, so apply refuses it. The service keeps the last valid config | If the service still runs the legacy tree (no OFS commit has applied), revert the migration pull request and stay on the legacy format: do not migrate this install yet ([07](07-optional-modules.md#where-each-switch-lives)). On an install already on OFS, remove those settings by a pull request |
| `service.log`: `config.restart_needed` | A merged change waits for the next start (`x-asf.deployment`, automations, `liveSteps`, `sessionPollSeconds`, or the first OFS apply: key `host.yaml`). `factory status` shows `restart      needed: <keys>` | Restart safely: `factory pause`, wait until no item is `running`, `scripts/poc.sh restart`, `factory resume`. A restart mid-step ends the step and costs the run an attempt ([01 §10](01-install-local.md#restart-safely)) |
| `factory migrate` refuses with `lock-pack-manifest` (`pack core at v0.8.1 has no ofs/pack.ofs.yaml`) | The pins still name a pack release from before R1. Migrate vendors the packs from the pinned commit, and only `v0.9.0` and later have `ofs/pack.ofs.yaml` | Move the pins first: `spec.packs.<alias>.ref` to `v0.9.0` (or a full commit SHA of main before the tag exists), `factory install --update`, merge, then migrate ([R1 notes](../releases/r1-v0.9.0.md#move-the-pack-pins-to-v090)) |
| `factory migrate` lists differences and writes nothing | The OFS tree would give the service another config than the legacy one, or a source holds a secret value, or a setting cannot move yet in R1 | Fix what it names; keep the install on legacy until it passes ([01](01-install-local.md#10-move-a-legacy-install-to-ofs)) |
| `vendored-file-changed` or `lock-stale` | A copied pack file was edited, or `x-asf.packs` and `factory.lock` disagree | `factory install --update`, then merge what it wrote. Never edit copied pack files |

## Health (`factory status`)

| Line | Fix |
|---|---|
| `cannot reach the factory service` | `factory up`, then read `service.log` |
| `vm` not `ok`; probe `host-reachable` | The VM's firewall rule is not loaded: `limactl shell asf sudo systemctl status asf-nftables`. No run starts until the probe passes |
| `Review agent can't run: update the core pack …` (or `review agent can't run` with `-v`) | The locked core pack predates the review agent (no `core:review`): every agent review is refused and nothing auto-merges. Pull and build the factory, set `x-asf.packs.core.ref` (legacy: `spec.packs.core.ref`) to the new commit or tag, `factory install --update`, merge ([08](08-work-like-a-team.md) §2) |
| `harness pin` mismatch | The VM's `claude` and `.factory/factory.yaml` disagree. Change `workerDefaults.harness.x-asf.version` (legacy: `runners.default.harness.version`) by a pull request (or re-pin with `--claude-version`) |
| `extra usage  NOT confirmed off` | `./scripts/poc-setup.sh --redo extra-usage`, type `off`. No run starts until then |
| `ci check` failures (`file:line rule fix`) | Before `asf-init` is merged, CODEOWNERS and workflow failures are expected. After: follow each fix; `branch-app-bypass` or `probe-ref-created` → run `--init-repo` again |
| `config` failed, or every run fails start check `lock` | No valid core pack lock. Make sure the pinned commit is on GitHub and the factory App is installed on the pack's repository, then `factory install --update` in the control repo and merge the lock ([01](01-install-local.md) step 4). `factory config` shows the applied pack; `service.log` has a `pack.refused` line |
| `service.log`: `config.notice` (`review-agent-kit-missing`), `review.agent_refused` or `automerge.review_agent_kit_missing` | A `reviewAgent` policy is set but the locked core pack has no review agent kit, so the review agent never runs (and `agent-reviewed` auto-merge merges nothing). `factory install --update` in the control repo and merge the lock, or remove `reviewAgent` |
| `ssh -F ~/.config/asf/ssh_config asf-ctl@asf-vm list` fails | Check that `~/.config/asf/ssh_config` exists (`factory up` rewrites it); add `-v` to see the failing step |
| No `mode  LOCAL MODE` line first | The service runs as a cloud install or is an older checkout: check the `deploy` block (OFS install: `x-asf.deployment.mode`) and `factory`'s checkout (`cat "$(command -v factory)"`) |
| Every run fails its start check `isolation-floor` (`local-sandbox-mismatch` or `delivered-below-runner`) | `local-sandbox-mismatch`: the sandbox is not the Lima VM. `delivered-below-runner` with `mode: local`: this checkout's sandbox gate predates local mode (request `core/.build/requests/local-mode.md`) |

## Runs and requests

| Symptom | Fix |
|---|---|
| Runs fail in their first step, and the VM has no `claude` login (`limactl shell asf sudo test -f /home/asf-run/.claude/.credentials.json && echo login` prints nothing) | `limactl shell asf sudo -iu asf-run claude`, sign in, `/status`, exit |
| Runs wait and do not start | `factory status`: paused (on an OFS install, maybe by `x-asf.operations.paused` or `pausedApps` in code: `factory resume` then opens a resume pull request)? daily runs at the cap (`x-asf.operations.dailyRunCap`; legacy `dailyRunCap` in `service.yaml`)? a live step already? extra usage confirmed? Your Claude plan limit may be reached: runs queue until it resets |
| A run `failed (interrupted)` after a restart or sleep | Its branch moved by hand, or it had three attempts. `factory retry <key>` |
| `factory accept`: "needs a person at a terminal" | Run it yourself in a terminal: never piped, never inside an agent's shell (`CLAUDECODE` set) |
| Accept refused `bad-token` | `service.yaml` (OFS install: `host.yaml`) needs `identityApp`; the token must come from the identity App, not the factory App. `--redo github` |
| `factory onboard`: `repo-not-installed` / `app-exists` | Install the factory App on that repo; pick another `--name` |
| `factory request --app <app>` refused for a new app | It is not live yet: merge both onboarding pull requests. An app onboarded before December 2026 at level 1 has `triggers: []`: in `.factory/policies/local.yaml`, by a pull request, set `apps.<app>` to `{ triggers: [request], untested: true }` (keep any other keys). `untested: true` keeps auto-accept and auto-merge off until the app has tests. On an OFS install set the same two keys under `x-asf.apps.<app>` in `.factory/factory.yaml` |
| `factory answer`: `answers-incomplete` / `not-waiting` / `not-requester` | Answer every question at once; the run is not parked; only the requester answers |
| `start` exits 3 with `path  class` lines | Takeover hits. Read each file on GitHub at the printed commit, then `factory start <key> --agent claude --reviewed <full SHA>` |
| `start`: a run is live | `factory kill <key>` first; `start` stops nothing |
| `retry`/`accept` refused `session-head-forbidden-path` | Your session diff touches `.factory/`, `.github/`, `CODEOWNERS` or agent settings: merge that part yourself, then repeat |
| A ready session pull request gets no review brief | Checks still running; head under 2 minutes old; both attempts on this head used; daily cap reached; paused; not on `session/<key>`; or lane number 0 |
| `factory brief` or `retry`: `text-expired` | By design after 30 days. Request again |

## Doors

| Symptom | Fix |
|---|---|
| Slack door does not start | `~/.local/share/asf/logs/slack.log` has a one-line reason (file mode, a token for another workspace) |
| Slack test message failed | Check the app is installed and has its scopes; `--redo slack` |
| MCP: `refused: no-token`, `expired` or `not-owner` | Sign in again in your agent's `/mcp` menu as yourself. `service.yaml` (OFS install: `host.yaml`) needs `oauth`; the identity App needs its callback URLs (`--redo oauth`) |
| MCP sign-in never works | Spike S3-2 has not run; it may fail closed. The CLI and Slack still work. Record what you find in `core/spikes/s3/RESULTS.md` |
| MCP or Slack `accept` starts nothing | By design: run the printed `factory accept <key>` in your terminal |

## Telemetry

| Symptom | Fix |
|---|---|
| `Langfuse refused the key (401)` | Public and secret key from the same project and region (EU: `https://cloud.langfuse.com`). `--redo telemetry` |
| `export: off` after the telemetry step | `scripts/poc.sh restart`: the service reads the files when it starts |

## Still stuck

Run `/factory-doctor` in Claude Code from your `main` checkout. It reads status and logs, never your secrets, and proposes the next step.
