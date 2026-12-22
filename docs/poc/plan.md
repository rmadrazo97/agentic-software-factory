# PoC v0.1 build plan

> **Status: v1 — 2026-11-30, after reviews A–E · Slack door added 2026-11-30.** For the owner to accept, then for coding agents to build in parallel. Inputs: the [design inventory](inputs/design-inventory.md), the [stack proposal](inputs/stack.md), reviews [A](reviews/review-A.md), [B](reviews/review-B.md), [C](reviews/review-C.md), [D](reviews/review-D.md), [E](reviews/review-E.md). Adds no design. Choices are in [Decisions taken](#17-decisions-taken); what the reviews changed is in [Changes from review](#18-changes-from-review). The ladder after v0.1 is the [roadmap](../08-roadmap.md). *(verify)* marks a vendor behaviour that spike S0 or a named work package must confirm.

## 1. Goal and "done means"

**Goal.** A factory the owner uses on a real repo the day it is done, in both lanes:
- **Unattended:** request, accept a brief, get a pull request with a review brief, approve, merged.
- **Attended:** `factory start` opens the owner's own `claude` on an item's branch, and "Needs you" lists the owner's own pull requests next to the factory's.

Later rungs add to this code. Only the `poc-vm` sandbox adapter and the `seat` route are ever thrown away.

**Done means** this script works on the owner's machine (macOS or Linux).

**Once (target: under 60 minutes):**
```
# tools: Node ≥ 22.22, Lima, PostgreSQL 16 binaries, gh (logged in)
git clone <private repo> asf && cd asf/core
corepack enable && pnpm install --frozen-lockfile && pnpm build
./scripts/poc-setup.sh
```
Setup prints each step and can be run again:
1. Checks the tools. Links `factory` into `~/.local/bin`.
2. Creates the Lima VM `asf` from `vm/lima.yaml` and provisions it (§3).
3. Starts a private Postgres (unix socket only) and migrates.
4. Opens GitHub's "new App" page with the permissions of §11 filled in. You create it (device flow **off**), download the key and install it on your repos. Setup then opens a second page for an identity-only App with no permissions and device flow on: it is used only to confirm who you are at accept (code review fix, doors M1). You paste the App ID, both client IDs and the key path.
5. Prints the login command: `limactl shell asf sudo -iu asf-run claude`. You sign in, check `/status`, exit.
6. Asks you to confirm that extra usage is off on your plan, and stores the date.
7. Slack (about 5 minutes; `--no-slack` skips it). Prints `slack/manifest.yaml`. You paste it into Slack's "Create app from manifest", install the app in your workspace and create an app-level token. You paste the bot token, the app-level token and your member ID. Setup reads the workspace ID from the bot token, writes `~/.config/asf/slack.yaml` (0600) and sends a test message to your DM.
8. Runs `factory status`.

```
./scripts/poc-setup.sh --init-repo ~/src/my-app
```
It shows the three rulesets and applies them through your own `gh` session. It runs the CI credential check and prints `file:line rule fix` for each failure. It writes branch `asf-init`: `.factory/` (three files), `CODEOWNERS` (`* @you`), an `AGENTS.md` stub, and a read-only `permissions` block on workflows that lack one. You open the pull request and merge it as repository admin (§11).

**Every day:**
```
factory up                         # VM, Postgres, service on 127.0.0.1, Slack door if set up (or the installed user service)
factory status                     # applied .factory commit, harness pin, VM probe, CI check: all "ok"
cd ~/src/my-app
factory request --wait "Add a --json flag to the export command"
                                   # waits for triage, prints the brief, asks you to type the key to accept
                                   # (GitHub device code at most once per 8 hours)
factory status ASF-1 --watch       # state, step, elapsed time
# on GitHub: read the review brief, approve → the service merges; "request changes" → one fix step
factory needs-you                  # briefs, run pull requests by tier, failed runs, your own session pull requests
factory start ASF-2 --agent claude # your logged-in claude, worktree ../my-app-ASF-2, branch session/ASF-2
factory retry ASF-3 · factory kill ASF-3 · factory pause · factory resume
# in your DM with the Slack app: request <text> · status [key] · needs-you · pause · resume · kill <key>
#   accept stays on the CLI: Slack shows the brief summary and the command `factory accept <key>`
```

## 2. Scope

| In v0.1 | Out (rung) |
|---|---|
| One owner, one machine, the owner's own GitHub repos | Any other requester, team or client (v0.7 ends personal mode) |
| Trigger `request`; routes Direct and Brief; at most two `fix` steps; `retry` | Spec and Program routes, parked questions, crash requeue (v0.3) |
| Attended slice: `factory start <key> --agent claude`; own `session` pull requests and pushed branches in `needs-you`, with overlap | Takeover check, lane number at the review step, session review briefs, run from a session head (v0.2) |
| CLI door; loopback MCP tool `get_step_input` | The same actions on every door, OAuth (v0.3) |
| Minimal Slack door: the owner's DM in one pinned workspace, Socket Mode, no accept | The full chat door: other workspaces and users, Teams, OAuth install, the accept-screen link, `ask` (v1.x) |
| `implementer`, `core:triage`, `core:verify`, built in | Core as a pinned pack, lock, `core:onboard` (v0.3) |
| Tiers approve-merge and full review; `factory/verify` | `raise`, `code-health`, auto-merge report (v0.5) |
| Run log in Postgres; `Telemetry` as a type with a no-op | OTLP export, digest, `explain`, text expiry job (v0.4) |
| `poc-vm` sandbox over `ssh`, route `seat`, egress open | E2B Embed, Envoy (v0.6); key route, dollar caps (v0.7) |
| Items in the service table | Tracker door, release, heartbeat (v0.8) |

## 3. Architecture

TypeScript 5.x (strict, ES modules) on Node 22, pnpm workspace under `core/`. The service imports only `seams`. One wiring file maps config to adapters.

| Package (`core/packages/`) | Component | Content |
|---|---|---|
| `api` | C1/C2 | Zod action catalogue, step shapes, event shapes, path lists, HTTP client |
| `seams` | C4, C9–C11 | Seam types, contract suites, reference fakes, `mask` |
| `spec` | C6 | JSON Schemas (source), loader, validation layers |
| `store` | C3 | Migrations, queries, queue claim, append-only run log |
| `service` | C2 | Intake, runs, publish, review, gates, wiring |
| `cli`, `launcher`, `mcp` | C1 | CLI door; local `factory start`; loopback MCP server |
| `slack` | C1 | Slack door: `@slack/bolt` in Socket Mode, a thin client of the loopback API. Its own process. The app manifest is `core/slack/manifest.yaml` |
| `sandbox-poc` | C4 | `poc-vm` adapter over `ssh`; the root-owned runner script is `core/vm/asf-runner` |
| `harness-claude` | C4 | `claude -p` argv, preflight, result parser |
| `forge-github` | C9 | GitHub App adapter, polling |
| `packs/core` (repo root) | C7 | Role card, two skills, fixed kit text |

Cut after review B: `telemetry`, `route-seat` and `testkit` packages. `seat` is one constant in `service/src/wiring.ts`. C5 has no package on `seat`; C8 is the owner's `AGENTS.md`; C12 is one sheet line.

**The PoC VM (the only run path).** One Lima VM, the same template on macOS and Linux. Any Linux VM reachable by `ssh` works; Lima is the tested route.
- **No host mounts.** The template sets `mounts: []`.
- **Users.** `asf-run` holds the `claude` login and nothing else. `asf-ctl` is the `ssh` login; its key is forced to `sudo /usr/local/lib/asf/asf-runner`, the VM's one sudoers line.
- **Harness.** The pinned `claude` is root-owned under `/opt/asf/harness/<version>/`, outside any home. The runner refuses any other binary.
- **Network.** A root-owned nftables rule for `asf-run`: accept `127.0.0.1:<mcp port>`, drop all other loopback, private and link-local ranges (the host gateway included), accept the rest. Egress is open: the declared exception (decision 55).
- **MCP.** Each `exec` holds `ssh -R` for the MCP port only. The service, Postgres, the App key and the API token stay on the host.
- **No cron, `at` or linger** for `asf-run`.

**`asf-runner` verbs** (bash, root-owned; IDs match `[A-Za-z0-9-]+`):

| Verb | Does |
|---|---|
| `create <run> <step>` | **Fail-closed checks:** no `asf-run` process exists; as `asf-run`, connecting to the host gateway on the API and MCP ports fails; no host mount exists. Then makes `/srv/asf/runs/<run>/<step>/` |
| `put <run> <step> <dest>` | Extracts a tar from stdin as `asf-run`. For a worktree: `git init` and a base commit, as a convenience for the agent |
| `exec <run> <step> <seconds>` | **Resets the home:** deletes everything in `/home/asf-run` except the login keep-list (never opened, only kept), copies the root-owned skeleton, and deletes `asf-run`'s files in `/tmp`, `/var/tmp`, `/dev/shm`. Runs the argv as `asf-run` with `env -i` and exactly the given variables, under `timeout -k 5 <seconds>`. **Then kills every `asf-run` process** (`pkill -KILL -u asf-run` until none) |
| `get <run> <step>` | As `asf-run`: `git add -A`, then a tar of `git ls-files` (tracked and untracked, not ignored). Kills again |
| `destroy <run> <step>` | Kills every `asf-run` process and removes the folder. Idempotent |

The in-VM `timeout` ends a step even if the service dies. A process left after a kill is an error: no run starts until `create` passes again.

**How one build step runs.**
1. The service reads `.factory/` at the control repo's protected head, validates it and stores the commit on the run.
2. Start checks pass, or the run does not start (§13).
3. The service fetches its bare mirror, and makes a tar of the app at `app_commit` minus `dataBoundaries.deny`. `create`, then `put`.
4. `exec` runs the argv of §6. `claude` calls `get_step_input` with a step-scoped token. The brief never enters argv, environment or a file.
5. `get` returns the worktree tar. The service builds the commit (§7), pushes `factory/<key>-<run>`, opens or updates the pull request.
6. `destroy`. The service polls checks and reviews.

**Service config** (`~/.config/asf/service.yaml`, 0600; never in manifests): control repo, owner login and ID, App ID, client ID and key path, Postgres socket, VM `ssh` target and key, loopback ports, daily run cap (10), harness binary path, extra-usage confirmation date.

**Slack door config** (`~/.config/asf/slack.yaml`, 0600, on the host beside the App key; never in manifests, the VM, a log or run input): workspace ID, the owner's Slack user ID, bot token, app-level token. The door refuses to start if the file's mode is wider than 0600. The service does not read this file.

## 4. Seams

Wave 0 ships these as full TypeScript in `packages/seams/src/types.ts`. They are the full-design shapes, so later adapters need no change. A change later is its own pull request, merged first.

```ts
type Isolation = 'vm'|'gvisor'|'container';  type Delivered = Isolation|'poc-vm';
type Egress = 'none'|'package-mirrors'|'open';  type StepKind = 'triage'|'build'|'fix'|'verify';
interface ProxySpec { url: string; caPem: string }
interface Refusal { rule: string; message: string; path?: string }
interface SandboxHandle { id: string; runId: string; stepId: string }
interface ExecReq { argv: string[]; env: Record<string,string>; cwdRel: string; stdin?: string; timeoutMs: number }
interface ExecRes { exitCode: number|null; stdout: string; stderr: string /* ≤ 64 KB */; timedOut: boolean }
interface Sandbox {
  readonly adapter: string;  delivers(): { isolation: Delivered; egress: Egress };
  create(runId: string, stepId: string, opts: { image?: string; size?: string; proxy?: ProxySpec }): Promise<SandboxHandle>; // throws SandboxRefused(Refusal[])
  putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void>;
  exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes>;
  getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable>; // tar
  destroy(h: SandboxHandle): Promise<void>;   // ends every process of the run; idempotent
  list(runId?: string): Promise<SandboxHandle[]>;
}
interface LaunchPlan { argv: string[]; env: Record<string,string>; stdin: string; files: { pathRel: string; content: string; mode: number }[] }
interface HarnessResult { ok: boolean; turns: number; structured?: unknown; reportedCostUsd?: number; permissionDenials: number;
  errorCode?: 'max-turns'|'plan-limit'|'bad-output'|'crash' }          // no free text
interface Harness {
  readonly type: string;  readonly clearList: readonly string[];
  version(sb: Sandbox, h: SandboxHandle): Promise<string>;
  preflight(i: { hostEnv: Record<string,string|undefined>; protectedFiles: Map<string,string>; worktreeFiles: Map<string,string> }): Refusal[]; // path → sha256
  launch(i: { kind: StepKind; modelId: string; maxTurns: number; mcp?: { url: string; token: string }; outputSchema: object; kitText: string; stdinText: string }): LaunchPlan;
  parseResult(stdout: string): HarnessResult;
}
interface Repo { owner: string; name: string }
interface Pr { number: number; headRef: string; headSha: string; baseSha: string; state: 'open'|'closed'|'merged'; draft: boolean;
  authorId: number; files: string[]; additions: number; deletions: number; mergeable: boolean|null }
interface Forge {
  mirror(r: Repo): Promise<{ gitDir: string }>;                        // bare, fetched now, hooks off
  defaultBranch(r: Repo): Promise<{ name: string; sha: string }>;
  readProtected(r: Repo, paths: string[]): Promise<{ commit: string; files: Map<string, Buffer|null> }>;
  push(r: Repo, gitDir: string, commit: string, branch: string, expectHead: string|null): Promise<void>; // factory/** only; never force
  openOrUpdatePR(r: Repo, i: { branch: string; title: string; body: string }): Promise<Pr>;
  getPR(r: Repo, n: number): Promise<Pr>;  listOpenPRs(r: Repo): Promise<Pr[]>;
  listBranches(r: Repo): Promise<{ name: string; sha: string; authorId: number|null }[]>;
  checks(r: Repo, sha: string): Promise<{ name: string; status: 'pending'|'success'|'failure'|'neutral' }[]>;
  setStatus(r: Repo, sha: string, context: string, state: 'pending'|'success'|'failure', description: string): Promise<void>;
  reviews(r: Repo, n: number): Promise<{ id: number; authorId: number; state: 'approved'|'changes_requested'|'commented'; commitSha: string; body: string }[]>;
  merge(r: Repo, n: number, expectHeadSha: string, title: string): Promise<{ sha: string }>;  // squash
  comment(r: Repo, n: number, body: string): Promise<void>;
  verifyUserSession(userToken: string): Promise<{ login: string; id: number }>;
  installation(r: Repo): Promise<{ permissions: Record<string,string>; ownerId: number; private: boolean }>;
  branchRules(r: Repo, branch: string): Promise<{ requiresPR: boolean; approvals: number; codeOwnerReview: boolean; appCanBypass: boolean|null }>;
  probeRefCreate(r: Repo, ref: string): Promise<'refused'|'created'>;
}
interface ModelRoute { readonly name: string; readonly countsSpend: boolean; prepare(run: { runId: string }): Promise<{ env: Record<string,string>; proxy?: ProxySpec }> }
interface Telemetry { startRun(a: RunAttrs): void; step(a: StepAttrs): void; generation(a: GenAttrs): void; event(a: EventAttrs): void; endRun(a: RunAttrs): void }
```
`RunAttrs` and its siblings list only telemetry's allow-listed fields. `seams` ships `noopTelemetry`.

**Service-internal contracts** (`packages/service/src/context.ts`, wave 0), so wave 2 has no hidden dependency:
```ts
interface StepExecutor { runStep(i: { kind: StepKind; workItemId: string; runId?: string; stdinText: string; checkout?: { repo: Repo; commit: string }; budgetMs: number }):
  Promise<{ stepId: string; result: HarnessResult; timedOut: boolean; worktree?: Readable }> }       // WP-12 implements
interface Publisher { publishStep(runId: string, stepId: string, worktree: Readable): Promise<{ commit: string; changedPaths: string[] }> } // WP-13
interface RunControl { kill(runId: string, reason: string): Promise<void>; pause(reason: string, killLive: boolean): Promise<void>; resume(): Promise<void> } // WP-12
interface Module { register(ctx: ServiceContext, http: Http): void; tick?(ctx: ServiceContext): Promise<void> }
```
`ServiceContext` holds `config`, `store`, `forge`, `sandbox`, `harness`, `route`, `telemetry`, `spec`, `pack`, `clock`, `mask`, `steps`, `publisher`, `control`. `startService(config, adapters)` is the only entry; `main.ts` passes real adapters, tests pass fakes.

**Reference fakes** (`packages/seams/src/fakes/`, wave 0). They pass the contract suites and are the executable specification.
- `FakeSandbox`: a temp folder and a direct child process.
- `FakeForge`: temp bare git repos and scriptable in-memory pull requests, checks, reviews and rules.
- `FakeHarness` with `fake-claude.mjs`: prints `claude`-shaped JSON. Behaviours are scripted by an environment variable: `edit`, `sleep`, `double-fork`, `touch-forbidden`, `bad-output`, `max-turns`, `wrong-version`.

**Contract suites** (`packages/seams/src/contract/`, complete in wave 0):

| Suite | Cases |
|---|---|
| `sandboxContract(make)` | Round trip put → exec → get. `exec` sees exactly the given environment. Timeout sets `timedOut` and leaves no process (double-fork fixture). `destroy` is idempotent and leaves no process or folder. `getFiles` has untracked files, omits `.git` and ignored files, and stores a symlink as a link. `stderr` is capped. `list` works. Egress-escape tests (runtime 9) are `expectedFailure` for `poc-vm`, tied to decisions 47 and 55 |
| `sandboxVmContract(make)` (needs `sshd` and root) | A file planted in `~/.claude/` is gone at the next `exec`; the keep-list survives. A binary outside `/opt/asf/harness` is refused. `create` refuses on a leftover process and when the host probe connects |
| `harnessContract(make)` | Argv is inside the closed set of §6 for each step kind. A brief string appears in no argv, environment or file. One refusal per clear-list variable. `parseResult` on each recorded fixture (success, max turns, schema failure, garbage). Version parse |
| `forgeContract(make)` | The mirror runs no hook. `push` refuses outside `factory/**` and on a moved head. `openOrUpdatePR` is idempotent. Reviews carry author ID and commit. `merge` refuses on a head mismatch. `verifyUserSession` rejects a bad token. `probeRefCreate` and `branchRules` |

## 5. Before wave 0: spike S0

The owner runs it by hand with a throwaway script in `core/spikes/s0/`. It needs a real VM, a real `claude` login and GitHub, so no agent or CI job can run it. Results go to `core/spikes/s0/RESULTS.md`; recorded `claude` result JSON goes to `packages/seams/fixtures/claude/`.

| # | Question | If "no" |
|---|---|---|
| 1 | **PoC-1.** In the VM, does the build argv of §6 edit a file and run a shell command with no prompt, and is `WebFetch` denied? Try `--permission-mode dontAsk --permission-prompts none`, then `acceptEdits` | **Stop.** Never `bypassPermissions` |
| 2 | Does `--setting-sources user` keep a worktree hook from running? Which result field carries `--json-schema` output? | Keep the byte compare only; parse the result text as JSON |
| 3 | Which switch turns auto-update off? Which files must the login keep-list hold? | Pin by the root-owned path alone; widen the keep-list |
| 4 | Lima: with `mounts: []` and the nftables rule, does the probe fail to reach the host, and does `ssh -R` carry MCP? | Fix the template before wave 3 |
| 5 | GitHub, on a throwaway repo: the three rulesets of §11; the owner merges their own pull request by admin bypass; the App merges after the owner's approval; what `branchRules` shows the App; device flow; rulesets on a private personal repo need a paid plan | Adjust §11 before WP-5 starts |

## 6. Steps: input, output, argv

Every step is one sandbox lifetime. The closed argv set (pinned by snapshot tests):
```
claude -p --output-format json --permission-mode dontAsk --permission-prompts none
  --setting-sources user --no-session-persistence --strict-mcp-config --mcp-config <file>
  --append-system-prompt-file <fixed kit text> --max-turns <n> --model <id>
  --json-schema <step schema> --tools <T> --allowedTools <A>
```
Never: `--bare`, `bypassPermissions`, `--dangerously-skip-permissions`, `--resume`, `--continue`, `--add-dir`, `--settings`, `--agents`, `--plugin-dir`. The environment is `HOME`, `PATH`, `LANG` and the auto-update switch.

| Step | `--tools` | `--allowedTools` | MCP | Turns | Folder |
|---|---|---|---|---|---|
| `triage` | `""` | none | Empty config | 2 | Empty |
| `build`, `fix` | `Read,Grep,Glob,Edit,Write,Bash` | The same, plus `mcp__factory__get_step_input` | `factory` | `limits.maxTurns` | App at `app_commit`, or at the branch head |
| `verify` | `Read,Grep,Glob` | The same, plus the MCP tool | `factory` | 30 | App at the pull request head; no session |

**Input.** Stdin is a fixed sentence from the pack, except for triage. Everything else arrives from `get_step_input`, typed by step kind (`api/src/steps.ts`):

| Kind | Input | Output schema |
|---|---|---|
| `triage` | Stdin: the masked request text. No tool, no checkout, no run row (decision 23) | `DraftBrief {route: direct\|brief\|spec\|program, title ≤ 80, intent ≤ 2000, acceptance[1..10] each ≤ 300, questions[≤ 5]}` |
| `build` | `{key, app, brief: {title, intent, acceptance[]}}` | `StepReport {summary ≤ 1000, testsRun[{command, passed}]}` |
| `fix` | `build`'s, plus `failedChecks[{name, conclusion}]` and `reviewText?` (the owner's review, masked, ≤ 4000) | `StepReport` |
| `verify` | `{key, brief, baseSha, headSha, diff (≤ 200 KB), diffTruncated, checks[{name, status}]}` | `ReviewBrief {verdict: pass\|concerns\|fail, summary ≤ 1500, acceptance[{criterion, met: yes\|no\|unclear, evidence}], risks[], focus[]}` |
| `session` (launcher) | `{key, app, brief}` | — |

**Output.** `parseResult` returns `structured`. The service validates it with the Zod shape and masks every string. Text goes to `run_text`. A bad output is `failed (harness)`.
- **Draft brief.** Routes Spec and Program are shown as "needs v0.3" and cannot be accepted.
- **Step report.** It appears in the pull request body under "Agent's claim (not verified)".
- **Review brief.** The service adds facts it computed itself (checks, lines, paths hit, tier and why), stamps key and run, and posts it as a comment. It sets `factory/verify` to success only if the verdict is `pass`, every criterion is `yes`, the diff was not truncated and CI is green. A model can only raise the review, never lower it.

## 7. Export and publish

The service never trusts sandbox git objects and never checks out a working tree on the host. In a bare scratch clone of its mirror, with plumbing only (`read-tree`, `hash-object`, `update-index --cacheinfo`, `write-tree`, `commit-tree`):
1. Start from the parent's tree: `app_commit` for the first step, the branch head after that.
2. Read the worktree tar as data. Refuse absolute paths, `..`, hard links, devices and anything over the size cap. A symlink is stored as a link.
3. Every tar entry replaces or adds its path. A parent path missing from the tar is deleted, **except denied paths, which are kept from the parent**.
4. Refuse the step with `forbidden-path`, opening or updating no pull request, if the change touches: a denied path; `.claude/**`; `.mcp.json`; `.factory/**`; `.github/**`; any `CODEOWNERS`; `.gitmodules`; a nested `.git`.
5. Refuse with `hidden-text` if an instruction or skill file (`AGENTS.md`, `CLAUDE.md`, `context/**`, skill folders) gains invisible or bidirectional Unicode or an HTML comment.
6. One commit per step: the service's author, a masked subject, trailers `Refs: <key>` and `Run: <run id>`. No agent text in trailers.
7. `push` with the expected head. A moved branch fails closed. Then `openOrUpdatePR` with a masked body.

On timeout or kill the service still runs `get` and publishes what exists, then fails the run.

## 8. Data model

Postgres 16, started by `scripts/dev-pg.sh` with `initdb` and `pg_ctl`, listening on a unix socket only. `node-pg-migrate`, plain SQL, forward only. Wave 0 ships the whole first migration; later migrations are one timestamped file per pull request. Enumerations are `text` with `CHECK`.

```
work_items(id uuid pk, key text unique /*ASF-n*/, app, requester_id bigint, requester_login, state, route null,
           request_text_id → run_text, created_at, updated_at)
briefs(id uuid pk, work_item_id fk, version int, status /*draft|accepted|superseded*/, body jsonb, sha256,
       accepted_by bigint null, accepted_at null, expires_at; unique(work_item_id, version); one accepted per item)
runs(id uuid pk, work_item_id fk, brief_id fk, app, lane, agent, trigger, state, wait_kind null /*ci|review*/, reason null,
     route /*seat*/, spend_note /*seat, uncounted*/, isolation_delivered /*poc-vm*/, egress_delivered /*open*/,
     harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch, head_sha null,
     pr_number null, tier null, fix_steps int, turns int, wall_ms bigint, claimed_by null, claimed_at null, expires_at null, created_at)
run_steps(id uuid pk, run_id fk null /*null for triage*/, work_item_id fk, seq int, kind, state /*running|ok|failed|killed*/,
          exit_code null, turns null, reported_cost_usd null, commit_sha null, mcp_token_hash null, started_at, ended_at null)
run_log(id bigserial pk, at, work_item_id null, run_id null, step_id null, event, decision, reason, actor, data jsonb)
run_text(id uuid pk, kind /*request|brief|report|review_brief|review_text*/, body, expires_at)
factory_state(id int pk /*1*/, control_repo, applied_commit, last_failed_commit, paused bool, pause_reason, model_map jsonb)
app_checks(app, check_name, tree_sha, result, details jsonb, at; pk(app, check_name, tree_sha))
```
- **States.** Item: `created`, `triaged`, `queued`, `running`, `in_review`, `merged`, `failed`, `cancelled`. Run: `queued`, `running`, `waiting`, `done`, `failed`, `cancelled`. Reason: `limit`, `preflight`, `checks`, `harness`, `forbidden-path`, `hidden-text`, `interrupted`, `ci-check`, `sandbox`, `expired`, `killed`, `closed`.
- **Run log.** Each state change is one transaction that also writes its `run_log` row (runtime 8). `data` matches a Zod shape per event (`api/src/events.ts`): numbers, IDs and codes only. Harness stdout, stderr and error text never enter it. Role `asf_service` has INSERT and SELECT only on `run_log`.
- **Queue.** `runs` is the queue, claimed with `FOR UPDATE SKIP LOCKED`. One advisory lock, `sandbox-slot`, serialises every step, triage included.
- **Expiry.** A draft brief not accepted, and a run waiting on review, expire after 14 days (runtime 8).

## 9. The `.factory/` subset

v0.1 reads three files at the control repo's protected head. Each is valid under the full [spec](../factory-as-code/README.md); the full schemas ship in wave 0. A fifth validation layer, **subset**, refuses what v0.1 cannot enforce (rule `unsupported-in-v0.1`). Removing its rules is how later rungs widen.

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
    attended: { triggers: [session], maxOpenPRs: 2 }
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
```yaml
# .factory/models.yaml   (cost's "provider and plan"; deployment config under an always-human path)
provider: anthropic
plan: seat
tiers: { tier/coding-mid: <model id> }
```

**Every schema leaf is classified.** WP-2 owns the table `packages/spec/src/subset-table.ts` with one row per leaf: `enforced`, `refused`, or `inert` with a reason. A test walks the five schemas and fails on an unclassified leaf.

| Class | Leaves |
|---|---|
| Enforced | `runners.default.{harness, model, limits.maxTurns, limits.timeoutMinutes}`. One `request` lane: `triggers`, `agent: core:implementer`, `intake: core:triage`, `maxOpenPRs`. `apps.*.repo`. Policy `apps.*.triggers`, `areas[].{apps, paths, maxTier}`, `mergeTiers.approveMerge`, `ceilings.{maxTurns, timeoutMinutes, maxOpenPRs, models}`, `dataBoundaries.deny` |
| Refused | Other runners. `limits.maxBudgetUsd` and `ceilings.maxBudgetUsd` (no dollar count on `seat`). Any explicit `sandbox` block and `ceilings.{egress, allowHosts, isolation}` (the VM delivers neither value: decision 55). Other triggers. Local Agent files, local skills, `extends`, `ceilings.tools`. A second `policies` entry, pack policies. `apps.*.{path, environment}`. Policy `apps.*.{credentials, readers}`. Any `levels` entry and `areas[].{ship, build}` (a second level-holder: decision 47). `mergeTiers.autoMerge`. `dataBoundaries.history: full`. `packs.allow` |
| Inert, with reason | `packs.core` (resolves to the built-in pack; `factory.lock` is not read and `validate` says so). The `session` lane's `maxOpenPRs` (printed by `factory start`; binds at the review step in v0.2). `ceilings.{maxRaisedPerDay, maxOpenRaised}` (no `raise` action exists) |

- **Model map.** A tier's model ID is write-once (agents 2): apply refuses a commit that changes one.
- **The owner's level.** Built-in default: repository writers hold Build. The service also checks that the acceptor is the configured owner and that the repo is in the owner's account.

## 10. Doors and the attended slice

Three doors in v0.1: CLI, MCP (one tool) and Slack. How they differ is proposed decision 57.

**CLI.** `factory` is a thin client of the loopback API. Its bearer token is a 0600 file on the host. `--app` defaults to the app whose repo matches the current folder's `origin`.

| Command | Does |
|---|---|
| `request [--wait] "<text>"` | Creates an item; triage starts. `--wait` ends at the accept prompt |
| `accept <key>` | Prints the whole brief; you type the key. Sends a GitHub user token; the service checks login and ID and stores the snapshot |
| `needs-you` | Briefs to accept (every one; Slack shows three and counts the rest: issue #65), run pull requests by tier, failed runs with reason and branch, **the owner's own session rows** |
| `status [key] [--watch]` | Health, or one item: state, step, elapsed time, log events |
| `kill <key>`, `pause`, `resume`, `kill --all` | Run-level and factory-level kill switch. `pause` blocks claims; `kill --all` also ends the live step |
| `retry <key>` | A new run from the same accepted brief, with the same limits |
| `validate [path]`, `start`, `up`, `logout` | Local: validation with the service's own code; the launcher; start-up; drop the cached user token |

**User token.** GitHub device flow on the identity-only App (no permissions), with token expiry on; the factory App's own user tokens are refused. The CLI keeps the 8-hour access token in a 0600 file on the host and drops the refresh token. The service uses it for one `GET /user` per accept and never stores or logs it.

**MCP door.** A second loopback port with one tool, `get_step_input`. Token kinds are a wave-0 type:
- `run`: random, in the generated `--mcp-config` file, its hash on the step row. It works only while that step is `running`.
- `session`: `HMAC(api token, key, expiry)`, at most 24 hours, read-only, one item. The launcher derives it locally, so there is no new service action and nothing is stored.

**Slack door** (the chat gateway of [ADR 0003](../adr/0003-doors-not-a-harness.md), cut to one owner). A second thin client of the loopback API, in its own process, started by `factory up` when `slack.yaml` exists. It uses the same API token file and the same catalogue actions as the CLI, and holds no logic of its own: it parses a message, calls one action and renders the reply. If it is down, nothing else changes.
- **Transport.** Socket Mode only: the door dials out to Slack over a WebSocket. It opens no port and needs no public URL. The manifest asks for bot scopes `chat:write`, `im:history` and `im:write`, the event `message.im`, and an app-level token with `connections:write`. No slash commands, no buttons, no interactivity.
- **Identity.** An event is handled only if its workspace ID and user ID equal the pinned ones and its channel is the DM between that user and the app. Bot messages, edits, files and thread broadcasts are ignored. Anything else is dropped with no reply and counted; the sender's ID is not stored (telemetry: no per-person data). The pinned Slack user stands for the owner, the sole requester (decision 47). Slack identity is never a forge identity, so it cannot accept.
- **Messages.** A redelivered event (same event ID) is handled once. Text that is no command gets the help line and starts nothing.

| Message | Action | Reply |
|---|---|---|
| `request [--app <name>] <text>` | `request` | The key. The text is untrusted input to triage, masked by the service exactly like CLI text (decision 23). `--app` may be left out when one app is configured (`config` action) |
| `status [key]` | `status` | Health, or one item: state, step, elapsed time. No log text |
| `needs-you` | `needsYou` | The same rows as the CLI: key, kind, tier, state, reason code, capped title, link |
| `pause`, `resume`, `kill <key>`, `kill --all` | `pause`, `resume`, `kill` | The new state |
| `accept <key>` | **None** | The hand-over below. The door never calls `accept` and holds no forge token |

- **Accept hand-over** (security 5, decision 24). When a draft brief is ready, the door posts a summary: key, title (masked, at most 80 characters), route, the number of acceptance criteria and questions, and the command `factory accept <key>`. v0.1 has no accept screen; when one exists the door posts its link in place of the command. The whole brief is shown, and accept completes, only in the forge-authenticated CLI session.
- **Notifications.** The door polls `needsYou` and `status` every 15 seconds, compares with its last answer in memory and posts each change to the owner's DM: a new or cleared needs-you row, and an item's state transition (state, reason code, tier, pull request link). On start it sets the baseline and posts one "connected" line. Nothing is stored.
- **What may be posted.** Fixed templates over fixed fields: key, state, step kind, reason code, tier, counts, elapsed time, the capped title, and links to the pull request or branch. Every string passes `mask` again in the door. Never: code, diffs, brief intent or criteria, review text, report text, log lines, harness output, any token.
- **Not on this door in v0.1:** `retry`, `config` as a command, and the local commands (`validate`, `start`, `up`, `logout`).

**Attended slice** ([attended lane](../attended-lane/README.md); decisions 48, 54).
- **One view.** `needs-you` adds rows built on read from the forge, for the configured apps: the owner's open pull requests not authored by the App, and the owner's pushed branches with no pull request. Each shows its state (draft, in review, changes requested, checks red, base conflict, approved) and the file names it shares with other open pull requests. Nothing is stored.
- **`factory start <key> --agent claude`** is a local launcher, not a service action.
  1. No item with an accepted brief, no start (signals 1).
  2. It refuses while a run on the item is `queued`, `running` or `waiting`, and stops nothing.
  3. It creates or reuses worktree `../<repo>-<key>` on branch `session/<key>`, cut from the default branch. It never opens a `factory/**` branch: takeover arrives with its check in v0.2, and the launcher says so.
  4. It prints the owner's open session count (warning from 2) and the variables it clears (model access's clear list).
  5. It starts the owner's own interactive `claude` with `--mcp-config <0600 file> --strict-mcp-config --append-system-prompt-file <fixed kit start text>`. No `-p`, no permission flag. The brief arrives only from `get_step_input`.
- **Merging.** A session pull request is the owner's own; the owner merges it (§11). Session review briefs are v0.2.

## 11. GitHub App, rulesets, CI check

**App.** Webhook inactive; device flow off. A second, identity-only App (no permissions, device flow on) serves accept.

| Permission | Level | Use |
|---|---|---|
| Contents | Read and write | Mirror; push to `factory/**`; merge |
| Pull requests | Read and write | Open, update, comment, read reviews |
| Commit statuses | Read and write | `factory/verify` |
| Issues | Read and write | Local mode's tracker repo: one issue per request (`deploy.tracker`) |
| Checks, Metadata | Read | CI results; rules |
| Administration, Workflows, Secrets, Actions | **None** | Identity |

**Rulesets** (JSON in `core/github/rulesets/`, applied by setup through the owner's `gh`; shapes confirmed by S0):
1. **Default branch:** pull request required, one approval, code-owner review. Bypass: the repository admin role, in pull-request mode only. The App has no bypass. So the owner approves the App's pull requests as code owner, and merges their own (`asf-init`, every `session` pull request) by admin bypass.
2. **Every branch except the default and `factory/**`:** creation, update and deletion restricted; bypass for repository admins.
3. **All tags:** the same restriction, so the App cannot start a release workflow.

Rulesets on a private personal repo need a paid GitHub plan *(verify)*; setup says so.

**CI credential check.** Fixed, fails closed, and runs at `--init-repo`, in `factory status` and as a start check. Output is `file:line rule fix`. The result is stored per `.github` tree SHA.
1. The installation has no `administration` or `workflows` permission.
2. `branchRules` on the default branch: pull request, at least one approval, code-owner review, no App bypass. `CODEOWNERS` at the protected head holds `* @<owner>`.
3. A live probe: the App tries to create a ref outside `factory/**` and must be refused.
4. Every workflow at the protected head is in scope unless all its triggers are `schedule`, `workflow_dispatch`, `release`, or a `push` limited to literal branch names outside `factory/**` or to tags. An in-scope workflow must have: triggers only `push` and `pull_request`; no `secrets.*` other than `GITHUB_TOKEN`; no `secrets: inherit`; an explicit read-only `permissions` block; no `self-hosted` runner; no `environment`; no external reusable workflow. An unparsable file fails.

## 12. Run lifecycle

| Item | Run | Enters when | Leaves when |
|---|---|---|---|
| `created` | — | `request` from the owner | Triage ends |
| `triaged` | — | Draft brief stored | `accept`; or expiry |
| `queued` | `queued` | Snapshot stored, or `retry` | Start checks pass, the lane has room, the slot is free, the daily cap has room, not paused |
| `running` | `running` | Worker claims the row | Step published |
| `running` | `waiting (ci)` | Pull request open | Checks finish. Red: one `fix` step |
| `in_review` | `waiting (review)` | Verify wrote the review brief; tier chosen | Owner approves the head; requests changes (one `fix` step, then CI and verify again); or closes the pull request |
| `merged` | `done` | Service merges (squash, key in the title) | Terminal in v0.1 |
| `failed` | `failed` | Any reason of §8 | Shown in `needs-you` with branch and reason; `retry` |
| `cancelled` | `cancelled` | `kill`, close, expiry | — |

- **Live means `running`.** One step holds the sandbox slot at a time. A run waiting on CI or review does not block the queue.
- **Fix budget.** At most two `fix` steps per run, for red checks or a changes-requested review together. Then `failed (checks)`.
- **Limits.** The service owns the wall clock: `timeoutMinutes` summed over the run's steps. At the limit it destroys the sandbox, publishes what exists and fails with `limit`. A limit after green checks keeps the pull request and leaves `factory/verify` unset. Nothing retries with a higher limit.
- **Restart.** `running` rows with no live step become `failed (interrupted)`; the branch stays. A laptop that sleeps does the same.
- **Tier.** Read from the Policy at the merge base on the control repo's protected branch. Approve-merge needs: lines within `maxLines`, every `require` status green, no never-auto-merge path, no `areas` cap. Otherwise full review. No checks at all means full review.
- **Merge.** Only on an approval whose author ID is the owner's and whose commit is the head, with checks green and the pull request mergeable.

## 13. Safety invariants

Each row has a test named `inv-NN`: unit, contract (C), VM contract (V) or end to end (E).

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 1 | Route `seat` only in decision 47's scope; only the owner's items start anything, triage included; loopback only | Requester ID and repo owner equal the owner's; listeners bind 127.0.0.1; `levels` refused; extra usage confirmed. The Slack door only dials out | E: a non-owner request starts nothing |
| 2 | No forge token or other secret where the agent runs; the run cannot reach the host | The VM holds only the login; `env -i`; no mount; the nftables rule; `create`'s probe. The Slack tokens stay in a 0600 host file read only by the door; they are in no log, argv, step input or database row | V. Manual: search the VM. Unit: the door refuses a wider file mode |
| 3 | The unmodified `claude` only | The closed argv set; preflight refuses each clear-list variable; dependency-cruiser bans the Agent SDK | Argv snapshot per step kind; one refusal per variable |
| 4 | Harness pinned and not replaceable | Root-owned binary outside the home; `--version` equals the Runner's pin at the protected head | V; E `wrong-version` |
| 5 | A run cannot steer a later step | Home reset before every `exec`; `--setting-sources user`; `--strict-mcp-config`; `.claude/**` and `.mcp.json` in the worktree equal `app_commit`; a fresh folder per step; verify has no session | V: a planted file is gone |
| 6 | The brief is data; triage has no tools; request text is untrusted whichever door it came through | Fixed kit text; `get_step_input` only; triage argv; the Slack door sends text only through the `request` action | C: the brief is in no argv, environment or file |
| 7 | Kill and timeout stop everything the run user owns | The runner kills every `asf-run` process after each step and on `destroy`; in-VM `timeout`; no cron or linger; `create` refuses on a leftover | C: double-fork leaves nothing. E: `kill` |
| 8 | Time and count bounds | Wall clock; `--max-turns`; one sandbox slot; daily run cap; `maxOpenPRs` per app, at the queue (its live runs, from the database) | E: `limit` with the branch pushed |
| 9 | Guardrails come from the protected branch; a run cannot publish a change to them | `readProtected` at the merge base; the forbidden paths of §7 | E: scenario (d). One fixture per path class |
| 10 | Export never deletes denied paths and never loses edits | §7 steps 3 and 4; `get` takes untracked files | Unit; E (m) |
| 11 | Sandbox output is data | Strict tar parser; plumbing only; no host working tree; mirror hooks off | Unit: hostile tar entries. C |
| 12 | Never-auto-merge paths get full review; hidden text is refused | Path list in `api`; scan of instruction and skill files | Fixtures per path and character class |
| 13 | Accept needs a forge session; the run starts from the stored snapshot | `verifyUserSession`; `brief_id` on the run; the token is never stored. The Slack door never calls `accept` | E: a bad token fails; an edited draft does not reach the run; (q) |
| 14 | The CI credential check passes before any unattended run | §11, as a start check | One failing fixture per rule |
| 15 | Mask and stamp on published text; no secret in the log | One `mask`: emails, phone and card-like numbers, `sk-ant-*`, GitHub tokens, Slack tokens (`xox*-`, `xapp-`), PEM blocks, bearer values. Event shapes hold no free text. Slack posts are fixed fields, masked again | Pattern table. E: a token in a request never reaches the forge or Slack |
| 16 | Kill switch at run and factory level; missing data fails closed | `RunControl`; the pause flag; an unreadable policy, check or status means "do not start" or "full review" | E (c). Unit per reader |
| 17 | The Slack door acts only for the pinned workspace, the pinned user and their DM, and only through catalogue actions | The three-ID check before any parse; no door-only action; dependency-cruiser keeps `@slack/bolt` inside `slack` and `slack` on `api` and `mask` | Unit: one refusal each for a wrong user, channel and workspace. E (p) |

**Accepted, not passed** (decisions 47 and 55): agent commands can read the login; egress is open and model calls have no proxy; there is no dollar cap; the login file persists between runs. The VM, which holds nothing else, bounds the loss. Slack, a third party, sees what the owner types to the app and the fixed fields the door posts (key, capped title, state, links to the owner's repos); nothing else leaves by that door.

## 14. Work packages

One agent per package. Paths are under `core/` unless they start with `packs/` or `.github/`. No path has two owners. Tests live beside the code they test. After wave 0 a change to a `package.json`, the lockfile, `api`, `seams`, a schema or `context.ts` is its own pull request by the wave-0 owner, merged first.

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **0a** Scaffold | `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `biome.json`, `.dependency-cruiser.cjs`, `vitest.workspace.ts`, `OWNERS`, `scripts/dev-pg.sh`, every `packages/*/{package.json,tsconfig.json}`, `packs/core/package.json`, `.github/workflows/core.yml` | Every package's manifest with all dependencies, so the lockfile is frozen. `engines: >=22.22`. CI of §15 | S0 | `pnpm install --frozen-lockfile`, build, lint, dependency-cruiser and the licence gate pass on empty packages. `dev-pg.sh` starts and stops a throwaway Postgres |
| **0b** Contracts | `packages/api/**`, `packages/seams/**`, `packages/service/src/context.ts` | Action catalogue (`request`, `accept`, `needsYou`, `status`, `kill`, `pause`, `resume`, `retry`, `config`, `getStepInput`; `status` with no key also lists open items by key, state and reason code); step and event shapes; token kinds; path lists; `CorePack` type; §4 types, suites and fakes; `mask` with its table; `claude` fixtures from S0 | 0a | Every contract suite passes on its fake. `tsc` passes. Human-merged |
| **0c** Schemas and migration | `packages/spec/schemas/**`, `packages/spec/src/generated/**`, `packages/store/migrations/**` | Five JSON Schemas; types generated with `json-schema-to-typescript`; the first migration of §8 with roles | 0a | The four spec examples validate. The migration applies on `dev-pg`. Human-merged |
| **1** Store | `packages/store/src/**` | Typed queries, `claimRun`, `appendLog`, the slot lock, migration runner | 0 | Two workers never claim one row. UPDATE on `run_log` is denied. Each test file uses its own database |
| **2** Spec | `packages/spec/src/**` (not `generated/`) | Loader; layers parse, schema, resolve (built-in pack), guardrails, subset; the subset table; model-map loader; errors as `file:line rule-id message fix` | 0 | The unclassified-leaf test. Each spec example is accepted or refused as §9 says |
| **3** Sandbox | `packages/sandbox-poc/**`, `vm/asf-runner`, `vm/asf-runner.test.sh` | The `poc-vm` adapter. Its channel is an argv prefix: `ssh …` in wiring, empty in local tests. The runner of §3 | 0 | `sandboxContract` locally through the direct channel. `sandboxVmContract` in the CI job with `sshd`. `shellcheck` |
| **4** Harness | `packages/harness-claude/**` | `launch`, `preflight`, `parseResult`, `version`; the tool constants of §6 | 0, S0 | `harnessContract`; argv snapshots |
| **5** Forge | `packages/forge-github/**`, `github/rulesets/*.json`, `github/app-url.txt` | The App adapter; device-flow check; probe; `branchRules` | 0, S0 | `forgeContract` on `nock` fixtures. Manual: `pnpm test:live` on a throwaway repo |
| **6** Core pack | `packs/core/**` (not `package.json`) | `implementer` role card (≤ 40 lines, no vendor name); `triage` and `verify` skills; kit text for runs and for sessions; fixed stdin sentences; pack lint; the `CorePack` export | 0 | Lint passes. Golden outputs parse against the `api` shapes |
| **7** CLI | `packages/cli/**` | The commands of §10; device flow; the token cache; `validate` through `spec`; registers `launcher` | 0 | Each command against a stub server. Device flow on `nock`. The token file is 0600 |
| **8** Launcher | `packages/launcher/**` | `factory start` as §10 | 0 | With a fake `claude` and a temp repo: argv snapshot; refusal on a live run; refusal to open `factory/**`; a clear-list variable is removed; the brief is in no argv or file |
| **9** MCP | `packages/mcp/**` | The loopback server and `get_step_input` for both token kinds | 0 | A wrong, expired, other-step or other-item token is refused. The reference MCP client reads each input kind |
| **10** Service core | `packages/service/src/{main,wiring,http,config,apply,health,loop}.ts` | `startService`; routes from the catalogue; the `config` action; protected-head apply; the tick loop; start-up checks. Only `wiring.ts` imports adapters | 1, 2 | Apply keeps the last valid version on a bad commit and refuses a changed tier ID. Health reports Postgres, pin, VM probe |
| **11** Intake | `packages/service/src/intake/**` | `request`, the triage step, `accept`, `needsYou` with session rows and overlap, expiry of drafts | 1 | On fakes: non-owner refused; snapshot stored; bad triage output fails; overlap rows |
| **12** Runs | `packages/service/src/run/**` | Worker, start checks, `StepExecutor`, wall clock, `RunControl`, `status`, `retry`, the daily cap | 1, 2 | On fakes: timeout publishes then fails; `kill` leaves no process; restart marks `interrupted` |
| **13** Publish | `packages/service/src/publish/**` | `Publisher`: the checkout tar, §7 | 1 | inv 9 to 12 fixtures. A denied file survives. A hostile tar is refused |
| **14** Review | `packages/service/src/{review,gates}/**` | Poller, CI wait, fix steps, verify step, the CI credential check, tier function, merge, review expiry | 1, 2 | One test per tier rule and per check rule. Changes requested starts one fix. Missing data gives full review |
| **15** End to end | `e2e/**` | The scenarios of §15 through `startService` with the fakes and real Postgres | 10–14, 17 | All green locally and in CI |
| **16** Setup | `scripts/poc-setup.sh`, `scripts/poc.sh`, `vm/lima.yaml`, `vm/provision.sh`, `vm/nftables.conf`, `vm/skel/**`, `README.md` | Setup, `--init-repo`, `--no-github`, `--no-slack`, the Slack step of §1 (reads the tokens without echo, writes `slack.yaml` 0600), `factory up` (starts the Slack door when configured), the user-service unit, the runbook | 3, 5, 10, 17 | `shellcheck`. `--no-github --no-slack` runs clean twice in the CI job. **Manual:** a clean run on macOS and on Linux, each in the Lima VM |
| **17** Slack door | `packages/slack/**`, `slack/manifest.yaml` | The door of §10. A `SlackPort` interface (receive a message, post to the DM) with two implementations: the Bolt Socket Mode adapter, the only file that imports `@slack/bolt`, and `FakeSlack` for tests. Command parser, identity check, fixed templates, the poll-and-compare notifier, config loader with the mode check. The manifest | 0; 10 for the last test | With `FakeSlack` and a stub server made from the catalogue, and Bolt's Socket Mode receiver mocked (no network): each command calls exactly one catalogue action. A wrong user, channel or workspace is dropped, calls nothing and stores no ID. `accept <key>` calls nothing and returns the hand-over. Free text starts nothing. A redelivered event is handled once. A token-like string and an over-long title never appear in a post; template snapshots hold only the allowed fields. A 0644 config is refused; no token appears in any log line. The manifest parses and holds exactly the scopes of §10. Against `startService` with the fakes: request, brief summary, state posts |

## 15. Build order, tests and CI

| Wave | Who | Rule |
|---|---|---|
| S0 | The owner, by hand | A "no" on question 1 stops the project before any agent starts |
| 0 | 0a, then 0b and 0c in parallel | Merged by the owner before wave 1 |
| 1 | WP-1 to WP-9, in parallel | Each imports only `api`, `seams` and generated types |
| 2 | WP-10 to WP-14 and WP-17, in parallel | Each owns its folder; cross-module calls go through `context.ts` and are stubbed in unit tests. WP-17 builds against a stub server and runs its last test when WP-10 is merged |
| 3 | WP-15, WP-16 | Fixes go back to the owning package |
| 4 | The owner's manual run (§16) | Closes v0.1 |

**Where each test runs.** The build container has Node 22, pnpm and PostgreSQL 16 binaries, and no Docker daemon and no `sshd`.

| Tier | Local container | GitHub Actions | Manual |
|---|---|---|---|
| Unit (Vitest): every pure rule | Yes | Yes | |
| Contract suites on fakes; the direct-channel sandbox | Yes | Yes | |
| Store and e2e on real Postgres | `DATABASE_URL` if set, else `dev-pg.sh` (`initdb`, `pg_ctl`, temp folder) | `postgres:16` service container through `DATABASE_URL` | |
| `sandboxVmContract`, runner script as root, setup `--no-github` | Skipped unless `ASF_ROOT_TESTS=1` | A job that installs `openssh-server`, creates the two users and runs through `ssh` to localhost | |
| Forge adapter | `nock` fixtures | The same | `pnpm test:live`, throwaway repo |
| Slack door | `FakeSlack`; Bolt's receiver mocked; no network | The same | Wave 4, the owner's workspace |
| Real `claude`, Lima, macOS, rulesets | | | S0 and wave 4 |

**End-to-end scenarios** (fake forge, fake harness, `FakeSandbox`): (a) request to merge; (b) timeout, branch pushed; (c) `kill`, `kill --all`, `pause`; (d) a step edits `.claude/settings.json`: `forbidden-path`, no pull request; (e) wrong harness version; (f) clear-list variable set; (g) non-owner request; (h) CI check fails, the run queues; (i) red checks, two fix steps, `failed (checks)`; (j) changes requested, one fix step, then merge; (k) restart gives `interrupted`, then `retry`; (l) `maxOpenPRs` full; (m) a denied file survives a publish; (n) session rows and overlap in `needs-you`; (o) a Slack `request` goes through triage, the DM gets the brief summary with the CLI command, accept on the CLI, then state posts to merge; (p) a Slack message from another user, another channel or another workspace starts nothing and gets no reply; (q) `accept <key>` typed in Slack accepts nothing; (r) a token inside a Slack request reaches neither triage, the forge nor any Slack post, and no post holds brief intent or code.

**CI** (`.github/workflows/core.yml`, actions pinned by SHA, Node 22, `--frozen-lockfile`): Biome; `tsc`; dependency-cruiser (adapters import only `seams`; only `wiring.ts` imports adapters; `cli` imports `api`, `spec` and `launcher`; `launcher` and `mcp` import only `api`; `slack` imports only `api` and `mask` from `seams`, and only `slack` imports `@slack/bolt`; nothing imports the Agent SDK; no non-test file imports `seams/fakes`); licence gate (`license-checker-rseidelsohn` 4.4.2, which runs on Node 22); unit, contract, store and e2e; the `sshd` job; `factory validate` over the spec examples; pack lint; `shellcheck`. No job holds the owner's login, any key or a Slack token. Nothing needs Docker, Testcontainers or Node 24.

## 16. Definition of done and risks

1. Every acceptance test of §14 and scenario of §15 is green in CI.
2. The first-day script of §1 works on the owner's machine with no step missing, in under 60 minutes.
3. Five real changes are merged on a real repo, each with a key, a run ID, a review brief and a tier. One real `factory start` session ends in a merged `session` pull request.
4. On the real setup: a step that edits `.claude/settings.json` opens no pull request; `kill` leaves no `asf-run` process; a run past its timeout fails with its branch pushed; a file planted in `asf-run`'s home is gone at the next step; a search of the VM finds no forge token; from the VM the host's ports do not answer; one change goes from a Slack `request` to its merge post with accept done on the CLI; a message to the app in a channel does nothing; a search of the VM and of the logs finds no Slack token.
5. The exception rows for decisions 47 and 55 are on the owner's sheet with the plan, the date and "extra usage off".

| Risk | Answer |
|---|---|
| No permission mode runs the tool list headless (S0-1) | Stop before wave 0. Never `bypassPermissions` |
| Lima's host gateway cannot be closed, or `ssh -R` fails (S0-4) | Fix the template; `create`'s probe keeps runs from starting until it holds |
| The owner cannot merge their own pull request, or the App cannot merge (S0-5) | Adjust ruleset 1 before WP-5 |
| Anthropic answers "no" (K4a), or acts on the account | Route `seat` ends. The key route moves up the ladder |
| The plan limit is hit; runs compete with the owner's live sessions | `failed (harness)`, `retry`, `factory pause`, a low daily cap |
| A fooled run steals or replaces the login file | Accepted inside decision 47 until the sandbox rung |
| A Slack token leaks, or Slack is down | A token lets its holder read and post in the app's DM; it cannot accept, and it cannot act without events from the pinned user. Rotate both tokens in Slack and run setup again. With Slack down, the CLI does everything |

Ring 0: `core/OWNERS` and the factory's own Policy put `service/src/{gates,publish,run}`, `vm/**`, `sandbox-poc`, `harness-claude`, `slack`, package manifests and the lockfile under full review.

## 17. Decisions taken

| # | Open call | Taken |
|---|---|---|
| D1 | Harness pin or unmodified CLI | Both. A root-owned, unmodified `claude` at a fixed path; a run starts only if its version equals the Runner's pin at the protected head. An upgrade is a human-merged change plus a setup run |
| D2 | When the CI credential check applies | Before the first unattended run on an app, at level 2. Also shown at `--init-repo` and in `status` |
| D3 | Coverage (decision 44) | Read only as a status the repo's own CI posts; otherwise "unknown". Nothing auto-merges |
| D4 | PoC runner isolation | **The VM only.** OS-user mode is not built. Proposed decision 55, below |
| D5 | The README's "no implementation" line | Proposed text below |
| D6 | Where items live | The service table until the tracker door. Proposed decision 56 |
| D7 | Brief-tool auth before OAuth | A step-scoped token for runs; a derived, item-scoped token for `factory start`. OAuth at v0.3. Proposed decision 57 |
| D8 | Service-to-sandbox channel | One transport: `ssh` with a forced command to one root-owned runner |
| D9 | Toolchain | TypeScript 5.x and no tool that needs Node 24 or Docker; the `Telemetry` seam is a type with a no-op until v0.4 |
| D10 | Attended lane (decisions 48, 54) | A minimal slice in v0.1: own session rows and the launcher. The rest is v0.2 |
| D11 | Model map | `.factory/models.yaml`, keys `provider`, `plan`, `tiers`; tier IDs write-once |
| D12 | Solo owner and the code-owner rule | Repository-admin bypass on ruleset 1, pull-request mode. The App has none |
| D13 | Protected paths in a run's change | `forbidden-path`: the run fails. Stricter than "full review", until the takeover check exists |
| D14 | Device flow on every accept | One device flow per 8 hours; a typed confirm on every accept; the service never stores the token |
| D15 | Postgres on the owner's machine | Native PostgreSQL 16 on a unix socket, one script for tests and for the owner. The container arrives with the service image (v0.6) |
| D16 | A nearly right pull request | "Request changes" starts one fix step; `retry` starts a new run. No higher limits |
| D17 | Slack in the PoC (owner request, 2026-11-30) | A minimal Slack door in v0.1: Socket Mode, one pinned workspace and user, the owner's DM, catalogue actions only, accept by hand-over to the CLI (decision 24). The full chat door stays at v1.x. Proposed decision 57, reworded below |

**Proposed decision 55** (for the owner to add to the [decision log](../decisions/README.md); not edited here):

> | 55 | PoC runner isolation and egress | On route `seat`, inside decision 47's scope only, the service may start a run on the `poc-vm` adapter: a dedicated VM on the owner's machine that holds only the `claude` login and the run folders. The service, Postgres and the GitHub App key stay outside it. This sets aside runtime invariants 1 and 2 (no proxy: egress is open), 4 (the adapter has not passed conformance, so it does not count as `vm`) and 9, and security invariant 4 (`egress: open` with a private repo). The run row records `isolation_delivered: poc-vm` and `egress_delivered: open`. No spec field changes; a Runner with an explicit `sandbox` block is refused. A plain OS user on the host is not built. Every other route, and every repo the owner does not own, keeps all five invariants: the run does not start. It ends with decision 47, or earlier when the E2B adapter passes conformance | The PoC VM has no proxy and no conformance run, so it is below the runtime minimum and fails value 5. The owner accepts it for their own repos so the PoC can start before the sandbox spikes. One line added to decision 47's exception row | [runtime](../runtime/README.md), The owner's PoC; [values exceptions](../decisions/README.md#values-exceptions) |

**Proposed decisions 56 and 57** (values, rule 3):

> | 56 | Items in the service table | Until the tracker door, work items live in the service's Postgres. Fails value 9; kept only while there is no client. Ends at the launch-ready rung |
> | 57 | Doors differ in the PoC | The CLI holds every action. The MCP door holds `get_step_input` only, with a token in place of OAuth. The Slack door holds `request`, `status`, `needsYou`, `pause`, `resume` and `kill`, for one workspace and one user pinned in local config in place of an OAuth install; it lacks `retry`, and it hands accept over to the CLI as decision 24 requires. Fails value 2. Ends at v0.3, when one catalogue serves all three doors |

The row for 57 already in the decision log has the earlier wording; the owner replaces it with this one.

**Proposed README change** (not edited here). Replace the status line with:

> **Status: design complete (decisions 1–54); building the proof of concept.** The build follows the [PoC plan](docs/poc/plan.md) and the [roadmap](docs/08-roadmap.md). Code lives in `core/` and `packs/`.

In the phase table, row 8 links `docs/08-roadmap.md`. Under "Repository layout", add `core/` (the Factory Core) and `packs/` (core pack and kit).

## 18. Changes from review

| Issue | Reviewer | Resolution |
|---|---|---|
| Attended lane deferred | A1, B1, D9, E5 | Minimal slice in v0.1 (§10); v0.2 is the rest of the lane, alone |
| Decision 55 under-declared | A2 | Names runtime 1, 2, 4, 9 and security 4; `egress_delivered` stored; explicit `sandbox` refused |
| Seams shaped for the PoC | A3 | Full-design signatures (§4); `kill` folded into `destroy` |
| Unclassified spec fields | A4 | One row per schema leaf, with a failing test (§9) |
| Triage and step shapes undefined | A5, D1 | §6; `run_id` nullable |
| Auto-merge at Solo | A6 | Roadmap: report-only until after the key route |
| Minor fidelity points | A7–A10 | Scan scope; `triaged`, `expires_at`; model-map keys, write-once IDs; roadmap claims; decisions 56, 57 |
| Spike order | B2 | S0 by hand before wave 0 (§5) |
| Empty packages; two transports | B3, B4 | `telemetry`, `route-seat`, `testkit` dropped; `ssh` only |
| Smaller cuts | B5 | Dropped: combine table, manifest flow, `credentials`, Node 24, `accept --edit`. **Kept: fix steps** (E4) |
| Oversized rungs | B6 | Roadmap: Observation and Gates split; H5 is a clock; one order |
| Daily use | B7, E8–E10 | `factory` on the path; `--app` from the folder; `--wait`; `pause`; live means `running` |
| Kill stops a group, not the user | C1 | Runner kills every `asf-run` process; in-VM `timeout`; extra usage confirmed |
| Home carries over | C2, C13 | Root-owned binary; home rebuilt before every step |
| Loopback and home exposure | C3, E1 | VM only, Lima named, no mounts, nftables rule, fail-closed probe, manual macOS acceptance |
| Tool list and argv open | C4, D7 | Constants and permission mode in §6 |
| Run can publish protected paths | C5 | `forbidden-path` (§7) |
| Export deletes denied files, loses edits | C6, D2 | §7 |
| Ruleset 1 unverified; tags; triggers | C7, C10, C11 | `branchRules` check; owner-ID approval on the head; tag ruleset; trigger allow-list |
| Secrets in text; accept token | C8, C9, E6 | Mask table; no free text in the log; 8-hour token on the host only |
| Ring 0 paths | C12 | Full-review list (§16) |
| Wave 0 too loose; hidden dependencies | D3, D4 | 0a, 0b, 0c; `context.ts` contracts; `config` action |
| CI and toolchain | D5, D6 | `dev-pg.sh`; no Docker; `sshd` job; licence checker 4.4.2; TypeScript 5.x |
| Solo owner locked out; setup by hand | D8, E2, E7 | Admin bypass in pull-request mode; setup applies rulesets; `--no-github` |
| `exec` has no `stderr` | D10 | Added, capped, never logged |
| CI check fails late; nearly right pull request | E3, E4 | Check at `--init-repo` and `status`; changes requested starts a fix; `retry` |
| The PoC has no Slack connection | Owner request, 2026-11-30 | Minimal Slack door in v0.1 (§10, WP-17, inv 17, scenarios o to r); setup step with `--no-slack`; decision 57 reworded; the full chat door stays at v1.x |
