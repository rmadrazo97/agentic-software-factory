# PoC v0.1 build plan

> 2026-11-30 · For the owner to review, then for coding agents to build in parallel. Builds on the [design inventory](inputs/design-inventory.md) and the [stack proposal](inputs/stack.md). Adds no design. Where it had to choose, the choice is in [Decisions taken](#17-decisions-taken). The ladder after v0.1 is in the [roadmap](../08-roadmap.md). *(verify)* marks a vendor behaviour a named work package must confirm.

## 1. Goal and "done means"

**Goal.** A factory the owner uses on a real repo the day it is done: request, accept a brief, get a pull request with a review brief, approve, merged. Later rungs add to this code. Only the two PoC adapters (`local-user`, `seat`) are ever thrown away.

**Done means** the owner runs this script on their own machine and it works.

**Once (about 30 minutes):**
```
git clone <private repo> asf && cd asf/core
corepack enable && pnpm install && pnpm build
./scripts/poc-setup.sh                 # asks "vm or user"; makes asf-run; starts Postgres; migrates;
                                       # runs GitHub's App manifest flow; you install the App on your repos;
                                       # prints the two rulesets to add and the pinned claude version
sudo -iu asf-run claude                # sign in by hand, once; /status; exit   (vm mode: the script prints the ssh line)
./scripts/poc-setup.sh --init-repo ~/src/my-app    # writes .factory/ (3 files), CODEOWNERS and an AGENTS.md stub on a branch
# you read the branch, open the pull request, and merge it yourself
```
**Every day:**
```
pnpm poc                               # Postgres + service on 127.0.0.1
pnpm factory status                    # applied .factory commit, harness pin, CI credential check: all "ok"
pnpm factory request --app my-app "Add a --json flag to the export command"
pnpm factory needs-you                 # shows draft brief ASF-1
pnpm factory accept ASF-1              # prints the brief; GitHub device code; you confirm
pnpm factory status ASF-1 --watch      # queued → running → waiting (CI) → in review
# on GitHub: read the review brief on the pull request, approve. The service merges.
pnpm factory needs-you                 # empty
pnpm factory kill ASF-2                # or: pnpm factory kill --all
```

## 2. Scope

| In v0.1 | Out (rung) |
|---|---|
| One owner, one machine, the owner's own GitHub repos, trigger `request` only | Any other requester, team or client (v0.5 ends personal mode) |
| Routes Direct and Brief (F-008) | Spec and Program routes, parked questions, crash requeue (v0.2) |
| CLI door: `request`, `accept`, `needs-you`, `status`, `kill`, `validate` | `factory start`, attended rows, MCP OAuth door, `install`, lock (v0.2); `raise`, `explain` (v0.3); `ask`, `replay`, chat (v0.6+) |
| Loopback MCP server, one tool `get_brief` | The same actions on every door (v0.2) |
| `implementer`, `core:triage`, `core:verify`, bundled with the build | Core as a pinned pack; `core:onboard` (v0.2) |
| Merge tiers approve-merge and full review; `factory/verify` | Auto-merge, `code-health`, the factory's coverage job (v0.3) |
| Run log in Postgres; telemetry seam with a run-log sink | OTLP export, security events in Langfuse, digest (v0.3) |
| `local-user` sandbox (VM or OS user), route `seat` | E2B Embed, Envoy, egress contract (v0.4); key route, dollar caps (v0.5) |
| Items in the service table | Tracker door, release step, heartbeat, value files (v0.6) |

## 3. Architecture

TypeScript on Node 22, pnpm workspace under `core/`, as the stack input sets out. The service imports only `seams`. One wiring file maps config to adapters.

| Package (`core/packages/`) | Component | v0.1 content |
|---|---|---|
| `api` | C1/C2 | Zod action catalogue (`request`, `accept`, `needsYou`, `status`, `kill`, `getBrief`), HTTP client, shared types |
| `cli`, `mcp` | C1 | The two doors. They import only `api` |
| `service` | C2 | Intake, triage, accept, queue, worker, publish, gates, tiers, merge, kill switch, health, apply |
| `store` | C3 | Migrations, queries, queue claim, append-only run log |
| `seams` | C4, C9, C10, C11 | Interfaces and one contract suite per seam |
| `sandbox-local`, `harness-claude` | C4 | `local-user` over `sudo` or `ssh`; `claude -p` launch, preflight, version check |
| `spec` | C6 | JSON Schemas (source of truth), loader, validation, policy combining |
| `forge-github` | C9 | GitHub App adapter, polling |
| `route-seat` | C10 | No key, no proxy; tier → model ID |
| `telemetry` | C11 | Allow-list filter and run-log sink |
| `testkit` | — | Fake forge, fake harness |
| `packs/core` (repo root) | C7 | Role card, two skills, fixed kit text |

C5 has no package on `seat`. C8 is the owner's `AGENTS.md`. C12 is one sheet line.

**Seams.** Wave 0 fixes these signatures. Changing one later is its own pull request, merged first.
```ts
interface Sandbox { isolation(): 'vm'|'gvisor'|'container'|'poc-vm'|'poc-user';
  create(runId, stepId): Promise<Handle>; putFiles(h, tarStream, destRel): Promise<void>;
  exec(h, {argv, env, cwdRel, stdin, timeoutMs}): Promise<{exitCode, stdout, timedOut}>;
  getFiles(h, {kind:'git-bundle', baseCommit}): Promise<Readable>;
  destroy(h): Promise<void>; list(runLabel?): Promise<Handle[]>; kill(h): Promise<void> }
interface Harness { type: string; version(sb, h): Promise<string>;
  preflight(input): Refusal[]; launch(runner, step, mcp): {argv, env, files};
  parseResult(stdout): {ok, turns, text, reportedCostUsd?, error?} }
interface Forge { checkout(app, commit, denyPaths): Promise<TarStream>;
  readProtected(repo, paths): Promise<{commit, files}>; pushBranch(repo, branch, bundle, expectParent);
  openOrUpdatePR(...); checks(repo, sha); setStatus(repo, sha, 'factory/verify', state);
  reviews(repo, pr); merge(repo, pr, sha); comment(repo, pr, body); pollEvents(cursor);
  verifyUserSession(token): Promise<{login, id}>; appPermissions(repo); probePush(repo, ref) }
interface ModelRoute { name: 'seat'; countsSpend: false; prepare(run): {env, proxy?: never}; modelId(tier): string }
interface Telemetry { startRun(a); step(a); generation(a); event(a); endRun(a) }
```

**How one step runs.**
1. The service reads `.factory/` at the control repo's protected head, validates it and records the commit on the run.
2. Run-start checks pass or the run does not start (§9).
3. `Forge.checkout` gives the app at the protected commit, minus `dataBoundaries.deny`. `putFiles` copies it into a fresh run folder. It is a copy, never a shared `.git`.
4. `exec` starts the fixed wrapper. The wrapper clears the environment to an allow-list and starts `claude -p` with `--mcp-config <file> --strict-mcp-config`, `--append-system-prompt-file <kit text>`, `--max-turns`, `--allowedTools <narrow list>`, `--model <id>`, `--output-format json`. Never `--bare` or `bypassPermissions`.
5. `claude` calls `get_brief` on the loopback MCP port with a run-scoped token. The brief never enters the prompt.
6. `getFiles` returns a git bundle. The service fetches it as data into a scratch repo with hooks and config off. It builds one new commit per step from the tree, with its own author, a masked subject and `Refs: <key>` and `Run: <run id>` trailers. It pushes `factory/<key>-<run>` and opens or updates the pull request.
7. `destroy` removes the run folder. The service polls checks.

**Two transports, one adapter.** `sandbox-local` runs the wrapper by `sudo -u asf-run` (OS-user mode) or `ssh asf-run@<poc-vm>` with a forced command (VM mode, recommended). In VM mode `ssh -R` forwards only the MCP port. The service, Postgres, the App key and the API token stay outside. The service config, not a manifest, picks the transport.

**Service config** (never in manifests; `~/.config/asf/service.yaml`, 0600): control repo, owner login, App ID and key path, database URL, transport, daily run cap, harness name → binary path, model-map path.

## 4. Data model

Postgres 16 in Compose, on 127.0.0.1. `node-pg-migrate`, plain SQL, forward only, one timestamped file per pull request. The first migration is wave 0.

| Table | Key columns | Notes |
|---|---|---|
| `work_items` | `id`, `key` (`ASF-n`, unique), `app`, `requester_id` (opaque), `requester_login`, `state`, `route` | Items live here until the tracker door (v0.6) |
| `briefs` | `id`, `work_item_id`, `version`, `status` (`draft`, `accepted`, `superseded`), `body` jsonb (`intent`, `acceptance[]`), `sha256`, `accepted_by`, `accepted_at` | The run reads only the `accepted` row |
| `runs` | `id`, `work_item_id`, `brief_id`, `app`, `lane`, `agent`, `trigger`, `state`, `reason`, `route` (`seat`), `spend_note` (`seat, uncounted`), `isolation_delivered`, `harness_type`, `harness_version`, `model_tier`, `model_id`, `factory_commit`, `app_commit`, `branch`, `pr_number`, `tier`, `turns`, `wall_ms`, `mcp_token_hash`, `claimed_by`, `claimed_at` | The queue: claimed with `FOR UPDATE SKIP LOCKED` |
| `run_steps` | `id`, `run_id`, `seq`, `kind` (`triage`, `build`, `fix`, `verify`), `state`, `exit_code`, `turns`, `commits_exported`, `reported_cost_usd`, times | One sandbox lifetime each |
| `run_log` | `id`, `at`, `run_id`, `work_item_id`, `event`, `decision`, `reason`, `actor`, `data` jsonb | Fixed fields only. The service role has INSERT and SELECT only |
| `run_text` | `run_log_id`, `body`, `expires_at` | Briefs, masked triage input. Separate so text can expire (decision 27) without touching the log |
| `factory_state` | `control_repo`, `applied_commit`, `last_failed_commit`, `kill`, `kill_reason` | Last valid version stays live |
| `app_checks` | `app`, `check`, `tree_sha`, `result`, `details` | The CI credential check, keyed by the `.github` tree |
| `poll_cursors` | `repo`, `kind`, `cursor` | Forge polling |
| `credentials` | — | Created empty |

Each state change is one transaction that also writes its `run_log` row (runtime 8).

## 5. The `.factory/` subset

v0.1 reads three files from the control repo's protected branch. Every file is valid under the full [spec](../factory-as-code/README.md). The full schemas ship in wave 0. A fifth validation layer, **subset**, refuses what v0.1 cannot enforce, with rule ID `unsupported-in-v0.1`. It never ignores a safety field. Removing the layer, rule by rule, is how later rungs widen.

```yaml
# .factory/factory.yaml
apiVersion: asf.dev/v1alpha1
kind: Factory
metadata: { name: owner }
spec:
  packs: { core: { git: https://github.com/asf-packs/core, ref: v0.1.0 } }
  policies: [local]
  runners:
    default:
      harness: { type: claude-code, version: "<exact, from setup>" }
      model: tier/coding-mid
      limits: { maxTurns: 60, timeoutMinutes: 45 }
  lanes:
    development: { triggers: [request], agent: core:implementer, intake: core:triage, maxOpenPRs: 2 }
  apps:
    my-app: { repo: . }
```
```yaml
# .factory/policies/local.yaml
apiVersion: asf.dev/v1alpha1
kind: Policy
metadata: { name: local }
spec:
  apps: { my-app: { triggers: [request] } }
  mergeTiers: { approveMerge: { maxLines: 200, require: [factory/verify] } }
  ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: [tier/coding-mid] }
  dataBoundaries: { deny: [".env*", "secrets/**"] }
```

| Read and enforced | Refused by the subset layer |
|---|---|
| `runners.default` (`harness`, `model`, `limits.maxTurns`, `limits.timeoutMinutes`) | Other runners; `limits.maxBudgetUsd` (no dollar count on `seat`); `sandbox.egress: open`; `allowHosts` |
| `lanes.*` with `triggers: [request]`, `agent: core:implementer`, `intake: core:triage`, `maxOpenPRs` | Other triggers; local agents and skills; `extends` |
| `apps.<name>.repo` (`.` or an HTTPS GitHub URL) | `apps.<name>.path` |
| Policy `apps.*.triggers`, `areas`, `mergeTiers.approveMerge`, `ceilings`, `dataBoundaries.deny` | `mergeTiers.autoMerge`; `apps.*.credentials` and `readers`; any `levels` entry (it would add a second level-holder: decision 47); `dataBoundaries.history: full` |

- **Packs.** `core:` refs resolve to the pack built into the service. `packs.core` stays in the file so it is valid later. `factory.lock` is not read; `validate` says so.
- **Sandbox.** The Runner keeps the default `isolation: vm`. The exception to runtime invariant 4 is service behaviour (decision 55), not a field.
- **Model map.** `.factory/models.yaml`: `route: seat` and one model ID per tier. Key names beyond the cost design's are a PoC shape.
- **The owner's level.** Built-in default: repository writers hold Build. The service also checks that the acceptor is the configured owner and that the repo is in the owner's account.

## 6. Doors

**CLI** (`pnpm factory …`), a thin client of the loopback API. It sends a bearer token from a 0600 file `asf-run` cannot read.

| Command | Does |
|---|---|
| `request --app <a> "<text>"` | Creates an item; triage starts. Prints the key |
| `accept <key> [--edit]` | Prints the whole brief. Runs GitHub's device flow. The service checks the login and stores the snapshot. `--edit` opens the draft first |
| `needs-you` | Briefs to accept (at most three), pull requests by tier, failed runs with reason and branch |
| `status [key] [--watch]` | Without a key: factory health. With one: item, run, steps, log events |
| `kill <key>` / `kill --all` / `kill --clear` | Run-level and factory-level kill switch |
| `validate [path]` | Local: all layers, the same code the service runs |

**MCP door.** A second loopback port. One tool, `get_brief`, which returns the accepted brief of the calling run. Auth is a random run-scoped token in the generated `--mcp-config` file. Its hash is on the run row. It works only while that run is `running`, so a stolen token is worth nothing. The owner-facing MCP door with OAuth is v0.2.

## 7. GitHub App

Created by the manifest flow. Webhook inactive. Device flow on.

| Permission | Level | Use |
|---|---|---|
| Contents | Read and write | Checkout; push to `factory/**`; merge |
| Pull requests | Read and write | Open, update, comment, read reviews |
| Commit statuses | Read and write | Set `factory/verify` |
| Checks | Read | CI results |
| Metadata | Read | Required |
| Administration, Workflows, Secrets, Actions | **None** | Identity: no admin or `workflows` right |

**Rulesets the owner adds** (printed by setup; the exact shape is *(verify)* in WP-5). (1) Default branch: pull request required, one approval, code-owner review, required checks, no bypass for the App. (2) All branches except the default and `factory/**`: creation, update and deletion restricted, bypass for repository admins only.

**CI credential check.** It must pass before the first unattended run on an app. Triage does not touch the repo, so it may run first. All checks are fixed and fail closed:
1. The installation has no `administration` or `workflows` permission.
2. A live probe: the App tries to create a ref outside `factory/**` and must be refused.
3. For every workflow at the protected head that can run on a `factory/**` push or pull request: no `secrets.*` other than `GITHUB_TOKEN`, no `secrets: inherit`; an explicit `permissions` block with no write scope; no `self-hosted` runner; no `pull_request_target` or `workflow_run`; no `environment` on such a job; no external reusable workflow. An unparsable file fails.

The result is stored per `.github` tree SHA. A new tree runs the check again. A failure queues runs with reason `ci-check`.

## 8. Run lifecycle

Item states are the architecture model's (§4), minus Released.

| Item state | Run state | Enters when | Leaves when |
|---|---|---|---|
| `created` | — | `request` from the owner | Triage step ends |
| `awaiting_accept` | — | Draft brief stored. Route Spec or Program is shown as "needs v0.2" | `accept`, or closed |
| `queued` | `queued` | Snapshot stored | Start checks pass, the lane has room, no run is live, the daily cap has room |
| `running` | `running` | Worker claims the row | Step exported and pushed |
| `running` | `waiting` (`ci`) | Pull request open | Checks finish. Red: at most two `fix` steps, fed check names and conclusions only, then `failed (checks)` |
| `in_review` | `waiting` (`review`) | `core:verify` wrote the review brief; tier chosen | Owner approves the head commit; or closes the pull request |
| `merged` | `done` | Service merges (squash, key in the title) | Terminal in v0.1 |
| `failed` | `failed` | `limit`, `preflight`, `checks`, `harness`, `forbidden-path`, `interrupted` | Shown in `needs-you` with branch and reason. Never retried with a higher limit |
| `cancelled` | `cancelled` | `kill`, or the pull request is closed | — |

- **Limits.** The service owns the wall clock: `timeoutMinutes` summed over steps. At the limit it kills the process group, exports what exists, and fails the run with `limit`. A limit after green checks keeps the pull request and leaves `factory/verify` unset.
- **Restart.** At start the service marks `running` rows with no live process `failed (interrupted)` and keeps the branch. Requeue is v0.2.
- **No CI.** If the app has no checks, verify still runs and the tier is full review.
- **Tier.** Read from the Policy at the merge base on the control repo's protected branch. Approve-merge needs: lines within `maxLines`, every `require` status green, no always-human or never-auto-merge path, no `areas` cap. Otherwise full review. Both tiers need the owner's approval on GitHub; the tier tells the owner how hard to look.

## 9. Safety invariants

Each row has a unit or contract test named `inv-NN` and, where marked, an end-to-end scenario.

| # | Invariant | Enforced by | Tested by |
|---|---|---|---|
| 1 | Route `seat` runs only in decision 47's scope. Only the owner's items start anything, triage included. Loopback only | Start check: requester equals configured owner; repo owner equals owner account; listeners bind 127.0.0.1; `levels` refused | e2e: non-owner request starts nothing. Unit: bind address |
| 2 | No forge token or other secret where the agent runs | The App key and API token are 0600 in a 0700 folder; the wrapper's env allow-list; the copy has no remote | Contract: `exec env` shows only the allow-list; `asf-run` cannot read the key path. Manual: search the VM |
| 3 | The unmodified `claude` only. No Agent SDK, `--bare`, `setup-token` or `bypassPermissions`. No clear-list variable set | `harness-claude` builds argv from a closed set. Preflight refuses on any clear-list variable. dependency-cruiser bans the SDK | Unit: argv snapshot; one refusal per variable. CI: licence and import gate |
| 4 | Harness pinned | Start check: `claude --version` in the sandbox equals `runners.default.harness.version` at the protected head. Version stored on the run row. Auto-update off in `asf-run`'s user scope *(verify)* | Unit and e2e: the fake harness reports another version; the run is refused |
| 5 | Only the factory's MCP server loads. `.claude/**` and `.mcp.json` equal the protected branch at start and resume. A run that changes them gets no next step and full review | `--strict-mcp-config`; byte compare in preflight; publish check on changed paths; `asf-run`'s user-scope `settings.json` hash checked by the wrapper | e2e: a branch that edits `.claude/settings.json` is refused at the next step |
| 6 | The brief is data | The system prompt file is fixed kit text from the build. The brief is returned only by `get_brief` | Unit: the brief text appears in no argv, env or file. Contract: token scope and expiry |
| 7 | Time and count bounds | Service wall clock; `--max-turns`; one live run (advisory lock); daily run cap; `maxOpenPRs` at queue | e2e: a sleeping fake harness fails with `limit` and its branch is pushed. Unit: caps |
| 8 | Guardrails come from the protected branch. `.factory/**`, `.github/**`, `CODEOWNERS` are always-human | `readProtected` at the merge base only; tier function; a step touching `.github/workflows/**` fails with `forbidden-path` | Unit: a pull request that loosens its own Policy gets the old tier |
| 9 | Never-auto-merge list; hidden text refused at publish | Path list in `service/gates`; scan of added lines for invisible or bidirectional Unicode and HTML comments | Unit: fixtures per path class and per character class |
| 10 | Accept needs a forge session. The run starts from the stored snapshot | `verifyUserSession`; the token is used once and dropped; the run holds `brief_id` | e2e: accept without a session fails; an edited draft after accept does not reach the run |
| 11 | CI credential check before any unattended run | §7, as a start check | Unit: one failing fixture per rule. Forge contract: probe |
| 12 | Sandbox output is data. Only the branch and pull request carry over | Bundle fetched with hooks and config off; commits rebuilt by the service; a fresh run folder per step; verify starts with no session | Contract: a bundle with a hook and a hostile `.gitattributes` runs nothing. e2e: verify gets a new folder |
| 13 | Kill switch, run and factory level | `kill` stops the process group, then destroys the folder; the factory flag blocks claims | e2e: `kill` ends a live run within seconds; `--all` blocks the queue |
| 14 | Mask and stamp on published text | One pure `mask` function on triage input, commit messages, pull-request text and review briefs; agent trailers dropped | Unit: pattern table. e2e: an email in the request never reaches the fake forge |
| 15 | Missing data fails closed | Any unreadable policy, check or status means "do not start" or "full review" | Unit: each reader with a missing input |

**Accepted, not passed** (decision 47's row): agent commands can read the login; model calls have no egress binding; no dollar cap; `asf-run`'s home persists between runs. The empty VM or user bounds the loss. The sandbox contract suite lists the egress-escape tests as expected failures tied to decisions 47 and 55, so the gap stays visible in CI.

## 10. Telemetry

- **The run log is the record:** one row per state change, start check, refusal, publish, tier choice, merge and kill. No text; text goes to `run_text` with an expiry date.
- **The seam is real.** The service calls `Telemetry` at run, step and event. The v0.1 adapter applies the telemetry design's allow-list and writes to `run_log`. Nothing is exported; the OTLP sink is v0.3, in the same package.
- **Evidence only.** Turns and reported cost come from the harness result, as numbers. Spend is `seat, uncounted`.

## 11. Work packages

One agent per package. Paths do not overlap. Everything is under `core/` unless it starts with `packs/` or `.github/`.

| ID | Owns | Inputs | Outputs | Must honour | Needs | Acceptance |
|---|---|---|---|---|---|---|
| **WP-0** Contracts | `package.json`, `pnpm-workspace.yaml`, `tsconfig*`, `biome.json`, `.dependency-cruiser.cjs`, `OWNERS`, `compose.yaml`, `packages/api`, `packages/seams`, `packages/spec/schemas`, `packages/store/migrations/*_init.sql`, `packages/service/src/context.ts`, `.github/workflows/core.yml` | This plan; the spec; stack §1–3 | Action catalogue; seam interfaces with contract-suite skeletons; five JSON Schemas; first migration; `ServiceContext` and the module `register(ctx)` shape; green CI on an empty workspace | Spec rule 2; §3 signatures; §4 tables | — | `pnpm build`, lint, dep-cruiser and licence gate pass. Spec examples validate against the schemas. Human-merged |
| **WP-1** Store | `packages/store` (not the first migration) | §4 | Typed queries, `claimRun`, `appendLog`, migration runner | Runtime 8; append-only grant | 0 | Two workers never claim one row. UPDATE on `run_log` is denied. Runs on Testcontainers |
| **WP-2** Spec | `packages/spec` (not `schemas/`) | Spec; §5 | Loader; layers parse, schema, resolve (no lock), guardrails, subset; policy combine table; error format `file:line rule-id message fix` | Spec rules 2, 4, 7, 8 | 0 | Every row of the combine table has a test. The four spec examples: valid by schema, each refused or accepted by subset as §5 says |
| **WP-3** Sandbox | `packages/sandbox-local`, `scripts/run-wrapper` | §3; stack §3 | `local-user` adapter, `sudo` and `ssh` transports, the root-owned wrapper | `Sandbox`; inv 2, 12 | 0 | Sandbox contract suite on both transports (ssh against localhost). Expected-failure list for egress |
| **WP-4** Harness | `packages/harness-claude`, `scripts/spikes/` | Model access, Personal mode; PoC-1 result | `launch`, `preflight`, `parseResult`, `version`; spike scripts the owner runs | `Harness`; inv 3, 4, 5, 6 | 0 | Argv snapshot tests. A refusal test per clear-list variable. Harness contract suite |
| **WP-5** Forge | `packages/forge-github` | §7; identity | GitHub App adapter; device-flow check; probe; setup's manifest JSON and ruleset JSON | `Forge`; inv 8, 10, 11 | 0 | Forge contract suite on `nock` fixtures; `pnpm test:live` against a throwaway repo |
| **WP-6** Route and telemetry | `packages/route-seat`, `packages/telemetry` | Cost; telemetry allow-list | `seat` route; allow-list filter; run-log sink | `ModelRoute`, `Telemetry` | 0 | An attribute off the list is dropped. `prepare` returns no key and no proxy |
| **WP-7** Testkit | `packages/testkit` | Seams | Fake forge (in-memory API, bare git remote); fake harness binary with scripted behaviours | Both pass the real contract suites | 0 | Forge and harness contract suites pass on the fakes |
| **WP-8** Core pack | `packs/core` | Agents; signals; F-008 | `implementer` role card; `triage` and `verify` skills; fixed kit text; brief and review-brief JSON shapes (from `api`); pack lint | Role card ≤ 40 lines, no vendor name | 0 | Lint passes. Golden outputs parse against the `api` schemas |
| **WP-9** CLI | `packages/cli` | §6 | The six commands | Imports only `api` | 0 | Each command against a stub server. Device flow against `nock` |
| **WP-10** MCP | `packages/mcp` | §6 | Loopback MCP server, `get_brief` | Imports only `api`; inv 6 | 0 | Wrong, expired or other-run token is refused. Reference MCP client reads a brief |
| **WP-11** Service core | `packages/service/src/{main,wiring,http,config,apply,kill,health}` | WP-0 context | Process start, routes from the catalogue, protected-head apply, kill switch, start-up checks | Only this WP imports adapters | 1, 2 | Apply keeps the last valid version on a bad commit. Health reports Postgres, pin and transport |
| **WP-12** Intake | `packages/service/src/{intake,mask}` | §8; signals | `request`, triage step, `accept`, `needsYou`, the mask | inv 1, 10, 14 | 1, 6 | Unit tests on fakes: non-owner refused; snapshot stored; mask table |
| **WP-13** Runs | `packages/service/src/{run,publish}` | §3, §8 | Worker loop, start checks, step execution, wall clock, export, commit rebuild, push, pull request | inv 2–7, 12, 13 | 1, 2, 3, 4, 7 | Fake sandbox and harness: timeout exports a branch; a hooked bundle runs nothing |
| **WP-14** Review | `packages/service/src/{review,gates}` | §7, §8; F-006 | Poller, CI wait, fix steps, verify step, CI credential check, hidden-text and path checks, tier function, merge | inv 8, 9, 11, 15 | 1, 2, 5, 7 | One test per tier rule and per check rule. Missing data gives full review |
| **WP-15** End to end | `e2e/` | All | Scenarios of §13 on real Postgres and the real `local-user` adapter | — | 11–14 | All scenarios green in CI |
| **WP-16** Setup | `scripts/poc-setup.sh`, `scripts/poc.sh`, `README.md` (in `core/`) | §1; stack §5 | Setup, `--init-repo`, `pnpm poc`, the owner's runbook | Never reads the login; never adds `asf-run` to the docker group | 3, 5, 11 | Runs clean twice on a fresh Ubuntu container. `shellcheck` passes |

## 12. Build order

| Wave | Packages | Rule |
|---|---|---|
| 0 | WP-0, by one agent | Merged by the owner before anything else starts |
| 0S | Spike PoC-1 and the setup dry run, by the owner, with scripts from WP-4 and WP-16 | Runs beside wave 1. PoC-1's answer is one constant in `harness-claude` |
| 1 | WP-1 to WP-10, in parallel | Each builds against `seams` and `api` only |
| 2 | WP-11 to WP-14, in parallel | Each owns its folders under `service/src`; shared types change only through WP-0's files, in their own pull request |
| 3 | WP-15, WP-16 | Integration fixes go back to the owning package |
| 4 | The owner's manual run (§13) | Closes v0.1 |

Lockfile conflicts: rebase and run `pnpm install` again.

## 13. Test strategy

- **Unit (Vitest):** every pure rule: combining, ceilings, subset, tiers, mask, hidden text, CI check, argv, env allow-list, preflight.
- **Seam contracts:** `seams` exports `sandboxContract(make)`, `harnessContract`, `forgeContract`, `routeContract`, `telemetryContract`. Real adapters and fakes run the same suite.
- **Store:** real Postgres through Testcontainers or `DATABASE_URL`.
- **End to end in CI:** the service, real Postgres, the fake forge, the fake harness, the real `local-user` adapter with a real `asf-run` user. Scenarios: (a) the whole path, request to merge; (b) timeout, branch pushed; (c) `kill` and `kill --all`; (d) `.claude/settings.json` edited on the branch; (e) wrong harness version; (f) clear-list variable set; (g) non-owner request; (h) CI check fails, run queues; (i) red checks, two fix steps, then `failed (checks)`; (j) restart gives `failed (interrupted)`; (k) `maxOpenPRs` full.
- **Live smoke:** `pnpm test:live`, on the owner's machine only: real `claude -p` on a sample repo, real GitHub on a throwaway repo.
- **One manual run on a real repo:** the first-day script of §1, then the checks in §15.

## 14. CI

`.github/workflows/core.yml`, actions pinned by SHA, Node 22 and 24. Jobs: Biome; `tsc`; dependency-cruiser (adapters import only `seams`; only `wiring` imports adapters; doors import only `api`; nothing imports the Agent SDK); licence gate; unit and contract tests on `postgres:16`; end to end with a real `asf-run` user; `factory validate` over the spec examples; pack lint; `shellcheck`. No job holds the owner's login or any key.

## 15. Definition of done for v0.1

1. Every acceptance test in §11 and every scenario in §13 is green in CI.
2. The first-day script works on the owner's machine with no step missing from it.
3. Five real changes are merged on a real repo. Each has a key, a run ID, a review brief and a tier.
4. On the real setup: a branch that edits `.claude/settings.json` is refused; `kill` ends a run; a run past its timeout fails with its branch pushed; a search of the VM or of `asf-run`'s files finds no forge token.
5. The exception rows for decisions 47 and 55 are on the owner's sheet with the plan, the date and the isolation mode in use.

## 16. Risks and spikes

| Risk | Effect | Answer |
|---|---|---|
| No permission mode runs a narrow tool list headless (PoC-1) | No unattended run | Run the spike in wave 0S, before wave 2. If it fails, stop: never `bypassPermissions` |
| macOS keeps the login in the keychain, out of reach of a non-GUI user | OS-user mode fails on a Mac | Use VM mode (a Linux VM); that is the recommended mode anyway |
| The App cannot merge under ruleset 1, or read what the check needs | Merge or the CI check fails | WP-5 proves the ruleset shape on a throwaway repo first |
| Anthropic answers "no" (K4a), or acts on the account | Route `seat` ends at once | The route is one adapter. v0.5 moves up the ladder |
| The plan limit is hit mid-run | A run fails | `failed (harness)` in `needs-you`; a low daily cap |
| A run poisons `asf-run`'s home for the next run | Carry-over inside the exception | Fresh run folder; settings hash check; accepted until v0.4 |

| Spike | In v0.1? |
|---|---|
| PoC-1 permission mode; auto-update switch; ruleset shape; macOS login | **Yes** (waves 0S and 1) |
| Blocking loopback for `asf-run` except the MCP port | Yes, best effort in WP-16; VM mode does it by construction |
| PoC-2 mid-run hooks and settings | v0.2 |
| PoC-3, PoC-4, RT-1 to RT-3 | v0.4 |
| Identity (Envoy), TEL-1, MA, AG-1 to AG-3 | v0.5 |
| H5, CH-1, TEL-2 to TEL-5 | v0.3 |
| COST-2, DEL, VAL, OPS, COMP | v0.6 |

## 17. Decisions taken

| # | Open call | Taken |
|---|---|---|
| D1 | Harness pin or unmodified CLI | Both. The `claude` version is recorded per run. A run does not start if it differs from `runners.default.harness.version` at the protected head. The CLI is never modified, wrapped inside or patched; an upgrade is a human-merged change to that field |
| D2 | When the CI credential check applies | Stricter wins: it passes before the first unattended run on an app, at level 2 |
| D3 | Coverage (decision 44) | v0.1 reads coverage only as a status the repo's own CI already posts, named in `mergeTiers.approveMerge.require`. With none, coverage is "unknown" in the review brief. Nothing auto-merges. The factory's own coverage job is v0.3 |
| D4 | PoC runner isolation | Proposed decision 55, below |
| D5 | The README's "no implementation" line | Proposed text below |
| D6 | Where items live | The service table, until the tracker door (v0.6); only while there is no client |
| D7 | Brief-tool auth | A run-scoped token; OAuth in v0.2 |
| D8 | Service-to-sandbox channel | `sudo` with one sudoers line, or `ssh` with a forced command |
| D9 | Telemetry | Seam and allow-list now; export in v0.3 |
| D10 | Attended lane (decision 54) | In the PoC at v0.2: `factory start` needs the MCP door with OAuth |
| D11 | Model-map path | `.factory/models.yaml`, set in service config; the designs name no path |

**Proposed decision 55** (for the owner to add to the [decision log](../decisions/README.md); not edited here):

> | 55 | PoC runner isolation | On route `seat`, inside decision 47's scope only, the service may start a run below runtime invariant 4. **Recommended:** a dedicated VM on the owner's machine that holds only the `claude` login and the run folders; the service, Postgres and the GitHub App key stay outside it. **Allowed, for the owner's own repos only:** a dedicated OS user on the owner's machine that holds the same and nothing else. The run row records which was delivered. The Runner's `isolation` and `ceilings.isolation` are unchanged: no spec field. Every other route and every repo the owner does not own keeps invariant 4: the run does not start. It ends with decision 47, or earlier when the E2B adapter passes conformance | An OS user is not a kernel boundary, so it is below the runtime minimum and fails value 5. The owner accepts it for their own repos so the PoC can start before the sandbox spikes. One line added to decision 47's exception row | [runtime](../runtime/README.md), The owner's PoC; [values exceptions](../decisions/README.md#values-exceptions) |

**Proposed README change** (not edited here). Replace the status line with:

> **Status: design complete (decisions 1–54); building the proof of concept.** The build follows the [PoC plan](docs/poc/plan.md) and the [roadmap](docs/08-roadmap.md). Code lives in `core/` and `packs/`.

In the phase table, row 8 links `docs/08-roadmap.md`. Under "Repository layout", add `core/` (the Factory Core) and `packs/` (core pack and kit).
