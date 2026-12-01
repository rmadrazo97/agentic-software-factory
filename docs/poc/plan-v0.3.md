# v0.3 Full line build plan

> **Status: v1, reviewed — 2026-11-30** ([review changes](#review-changes)). It extends the [v0.1 plan](plan.md) ("v0.1 §n") and the [v0.2 plan](plan-v0.2.md) ("v0.2 §n") and rewrites neither. It adds no design: sources are the [roadmap](../08-roadmap.md) (v0.3), [runtime](../runtime/README.md), [onboarding](../onboarding/README.md) §1 and §4, the [spec](../factory-as-code/README.md) (Packs), the [operating model](../03-operating-model.md) §5, [ADR-0003](../adr/0003-doors-not-a-harness.md) and decisions 23, 24 and 57. Its own choices are marked *(ours)*; see [§13](#13-owner-choices).

## 1. Goal and "you can now"

**Goal.** The whole line: spec work with parked questions, runs that survive a crash, a second repo onboarded, core as a locked pack, one catalogue on three doors.

```
factory accept ASF-9            # a Spec or Program brief can now be accepted
factory needs-you               # "ASF-9  question  3 parked"  → factory answer ASF-9
factory answer ASF-9 1 "<text>" 2 --recommended 3 --recommended   # the run resumes on its branch
factory onboard https://github.com/<you>/<repo> --name shop      # estimate, accept, two pull requests
factory install --frozen        # fails on a missing, stale or tampered lock;  --update rewrites it
#   kill -9 the service mid-step and restart it: the run is queued again from its last pushed commit
#   in your own agent: add the factory's MCP server, sign in with GitHub once; every action is a tool (accept hands over)
#   in Slack: retry, answer, onboard, brief and config join the v0.1 commands
#   accept completes only in `factory accept <key>`: device-flow identity, the whole brief, the typed key
```

## 2. Scope

| In v0.3 | Out (rung) |
|---|---|
| Routes Spec and Program; one round of at most five parked questions; a new accept when the spec changes the criteria | An interview step on route Brief (triage's questions stay); a second round |
| Crash requeue from the last pushed commit, three attempts | The reaper, proxy loss (v0.6) |
| A second app in another repo of the owner's; `core:onboard` steps 1, 2, 4 and 6, levels 1 and 2 | History analysis, context drafts beyond `AGENTS.md`, levels 3 and 4, `path`, `environment`, `readers`, cross-app changes (v0.8, v1.x) |
| `packs.core` pinned: lock, resolve layer, `packs.allow`, `install --frozen` and `--update`, the policy combine table | A second pack, local agents and skills, `extends`, signatures, the update bot; `factory explain` (v0.4) |
| MCP door: every action as a tool, behind a forge OAuth session; **accept by hand-over**; the launcher uses a read-only endpoint; `get_step_input` keeps its run token | A remote MCP door, other users, external agents as OAuth clients (v0.8, v1.x) |
| Slack: every action; accept still by hand-over | A web accept screen and its link (v1.x). Until then the accept step is the CLI (3.8) |

**New surface, counted (value 1).** Two actions (`answer`, `onboard`) and an HTTP path for `getStepInput` (`factory brief`); two step kinds; two wait kinds; one service route; one migration (five columns, four widened `CHECK`s); the spec's `install` verb; three pack skills; nine log events; six service contracts; one fake; one hand-over shape; one widened run transition. No table, seam method, package or dependency.

## 3. How each part works

**3.1 Spec route.** A run on route `spec` starts with a `spec` step (tools `Read,Grep,Glob,Edit,Write`; 40 turns *(ours)*; skills `core:interview` and `core:spec`).
1. The step returns `questions` (1 to 5, each with a recommended answer) or `spec`.
2. **Questions park the run:** `waiting (answer)`, a `question` row in "Needs you", and no sandbox: a step is one sandbox lifetime (v0.1 §6).
3. `answer` takes every open question at once, from the requester only. The masked text reaches the next `spec` step only through `get_step_input`. The run and item go `queued` (as 3.3: same run, same branch, the one-slot claim; the daily cap does not count it).
4. The second `spec` step starts from the branch head, or `app_commit` if nothing was pushed. More questions: `failed (harness)`.
5. `spec` publishes `specs/<key>/SPEC.md` *(ours)* as the pull request's first commit. Any other changed path fails `forbidden-path`. `specs/**` joins the hidden-text scan.
6. **Changed criteria.** If the step's `acceptance` differs from the accepted brief's (canonical compare), the service stores a new draft version and the run waits `(accept)`. Accepting it (CLI only, 3.8) supersedes the old version, sets the run's `brief_id` and queues the same run, in one transaction. The accepted criteria are the stored draft's, never re-read from `SPEC.md`.
7. `build` follows with `specPath` in its input, then CI and `verify` as v0.1. A parked run expires after 14 days (runtime 8).

**3.2 Program route.** The `spec` step returns 1 to 5 specs *(ours)*, published as `specs/<key>/<n>-<slug>.md`. No `build` step. The tier is always full review. On merge the service creates one child item per spec: `triaged`, route `brief`, a draft brief from the step's validated fields, `parent_id` set. The requester is the parent's. Each needs its own accept (signals 1).

**3.3 Crash requeue.** `Recovery.sweep` is the only restart handling: v0.1's start-up `interrupted` marking is removed from `run/**`, and v0.1 scenario (k) is rewritten to expect a requeue. A run-less `verify` step found `running` is failed as in v0.2 (V2-7), by the same sweep. At start-up and on each tick, for every `running` run with no step live in this process:
1. End the stale step `killed`; `destroy` what `list` returns for the run.
2. If `attempts < 3` *(ours)* and the forge branch head equals the stored `head_sha` (or neither exists): run and item go `queued`, `attempts + 1`. The interrupted step is redone from that head.
3. Otherwise `failed (interrupted)`, as v0.1. A moved branch fails closed.
- The wall clock keeps the lost step's time: `started_at` to the sweep, capped at the step's own limit. The daily cap does not count a requeue.
- Side effects are idempotent: `push` with its expected head, `openOrUpdatePR`, comments found by their stamp.
- A `waiting` run holds no sandbox and loses nothing.

**3.4 Second repo and onboarding.** `factory.yaml` may list apps with an HTTPS `repo`; each needs a local `Policy.apps` entry. The repo holding `.factory/` is the control repo.
1. `onboard {repo, name}`: the App is installed, the repo is the owner's, the name is unused. The service counts files and commits from its mirror and stores a **fixed-template brief** (repo, name, counts, the Runner's limits): the estimate. The item waits in `triaged`, route `onboard`.
2. `accept` (CLI, 3.8) queues the run. It does not call v0.2's `Handover`: the base is the new repo's protected head. Start checks include the CI credential check on the new repo.
3. One `onboard` step (build's tools) in a checkout of the new repo. The pack's fixed scripts arrive beside the worktree: `detect`, `baseline` (build and test as found, tests three times), `secret-scan` (the tree only; history comes with onboarding §2), `level`. The agent may write only `AGENTS.md` files, at most 400 lines in all (onboarding §1).
4. The step returns `OnboardReport` (fixed fields). **The service, not the agent, writes the control-repo pull request** on `factory/<key>-<run>-control`: the `apps.<name>` entry, `Policy.apps.<name>.triggers` (level 1: none; level 2: `[request]`) and `onboarding-report.md`. The report's free-text fields (`command`, `gaps`) are masked, pass the hidden-text scan and are rendered as code spans, never as prose. The control-repo pull request is opened first (onboarding §1). A secret finding opens no pull request.
5. Both pull requests get full review. The service merges neither; the owner does (v0.1 §11). The run is `done` when both are merged, `cancelled` if one is closed.
6. **Live** means the control repo's protected head lists the app with `request`, and `AGENTS.md` is at the app's protected head (start check `agents-md`). Until then only `session` works on it.

**3.5 Core as a pinned pack.**
- `.factory/factory.lock` is read at the protected head with the other files. The **resolve** layer checks that it matches `factory.yaml` and that the URL passes `packs.allow` (built-in default: `https://github.com/asf-packs/`; a local policy line allows a mirror).
- **Apply** fetches the pack with `Forge.mirror` at the locked commit, hashes its tree (sorted `mode path blob-sha` lines, SHA-256), compares, loads it as `CorePack` and caches it by hash. **`loadPack` reads files only** (`pack.yaml`, `agents/`, `skills/`, `kit/`): it never imports, builds or executes anything from the fetched tree, so `triageStdin` becomes a pack text file with one placeholder, filled by `spec`. On any failure the last valid version stays (spec, Apply). Each step of a run loads the pack of the version applied when the step starts, under that version's `packs.allow` (apply and start check `lock` use the same list and matcher); a lock merged mid-run changes the kit text of the run's later steps (review v0.3-security m2: accepted, since every lock is locked, hashed and human-merged). **First start after v0.2:** there is no valid version and no built-in fallback; doors answer, and every run fails start check `lock` until the lock pull request is merged (§10 item 4).
- `packs/core/` stays the pack's source and the tests' fixture; the service no longer imports it.
- `factory install` is local and uses the person's own git: `--frozen` checks; `--update` rewrites the lock for a pull request.
- **Combine.** One pure function implements every row of the spec's table and the floor rule. Core ships no policy *(ours)*; tests use a fixture pack.

**3.6 MCP door with OAuth.** Same loopback port, Streamable HTTP, in the service process.
- **Tools.** One per catalogue action, from its Zod definition; `readOnlyHint` is `!mutates`; outputs pass `mask` again. The door refuses a request with an `Origin` header or a non-loopback `Host`.
- **Accept hands over.** The `accept` tool takes `{key}` only, calls no action and returns the hand-over of 3.8. The service refuses `accept` from any door but `cli` (`forbidden`), so the tool cannot be wired through by mistake.
- **Resource server only** (value 4: no identity provider of ours). The door serves protected-resource metadata (RFC 9728) naming the authorization server in `service.yaml`: on ring 0, GitHub with the App's client ID.
- **A token is checked with `Forge.verifyUserSession`** and must carry the owner's ID. The result is cached 60 seconds in memory under the token's SHA-256; the token is never stored or logged. The bearer is never passed on as an accept `userToken`: an agent holds it, so it proves the owner signed in, not that the owner read the brief.
- **Runs.** `get_step_input` with a run token is unchanged. With an OAuth session it takes `key` and returns the accepted brief.
- **Launcher.** The `--mcp-config` file holds the URL and no secret. It names the door's `/session` endpoint, which lists only the tools with `readOnlyHint` *(ours)*: a session may read run-written text (v0.2 §7), so it gets no tool that starts, stops or answers a run. The `session` HMAC token is retired: the door refuses `asfs.` tokens.
- **Fallback, if spike S3-2 fails:** the SDK's proxy provider forwards authorize and token calls to GitHub. The door still issues nothing.

**3.7 Slack door.** New commands: `retry`, `answer`, `onboard`, `brief`, `config`. `accept` answers with the hand-over of 3.8; `brief` with summary fields and the CLI command. A refused `retry` shows v0.2's rule code. Question text is never posted *(ours)*: the notice is the key, a count and the command.

**3.8 Accept step (security 5, decision 24).** Every door offers accept; it completes in one place.
- **Where.** `factory accept <key>` in the owner's terminal, as v0.1 §10: the GitHub device-flow identity (`verifyUserSession`, owner ID), the whole brief on screen, and the key typed by the person. New in v0.3: the CLI refuses when stdin is not a terminal *(ours)*, so a piped key is not a typed one. This is the accept screen until a web one exists; no page is built.
- **Hand-over.** The MCP and Slack doors return `AcceptHandover {key, title (masked, ≤ 80), route, criteria: count, questions: count, command}` and call nothing. It covers a first accept, a changed-criteria accept (3.1 step 6), an onboarding accept and each Program child.
- **Service rule.** `accept` runs only for door `cli` with a valid `userToken`, `confirmKey`, version and hash. No other door, token kind or cached session completes it.

## 4. Changes per package

Paths under `core/`, except `packs/core` (repo root, as v0.1 §4). `sandbox-poc`, `forge-github` and `spec/schemas` do not change (`forge-github` only if a new `forgeContract` row fails on it: then by request to V3-0). `packages/service/src/session/**` (v0.2) does not change.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts` | §5 |
| `packages/store` | Migration `migrations/20261202000000000_full_line.sql` (§6). `src/**`: the six queries of §5 |
| `packages/spec` | `src/resolve/**` (lock, `packs.allow`), `src/pack/**` (tree hash, `loadPack`), `src/combine/**`, `src/onboard/**` (the fixed templates). `src/subset-table.ts` (§10 item 5) |
| `packages/harness-claude` | Tool constants and argv snapshots for `spec` and `onboard`; S3-1's result |
| `packages/mcp` | 3.6 |
| `packages/cli` | `answer`, `onboard`, `brief`, `install`; `validate` with the lock; `accept` refuses without a terminal (3.8) |
| `packages/launcher` | Token-free config; the sign-in hint |
| `packages/slack` | 3.7 |
| `packages/service` | New `src/{packs,recovery,onboard,program}/**`; changes in the v0.1 folders, as §8 lists |
| `packs/core` | `pack.yaml`; agent frontmatter; skills `interview`, `spec`, `onboard` (with `scripts/`); kit and stdin text for the new kinds |
| `scripts/poc-setup.sh`, `README.md` | Setup: `--init-repo <url>`, the OAuth step, `--no-oauth`. Runbook: pack tag, lock, onboarding |
| `e2e` | §9 |

## 5. Contract deltas (wave A, one agent, applied first)

All additive to wave 0's `api` as extended by v0.2 §5.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `states.ts` | `ACCEPTABLE_ROUTES` gains `spec`, `program`. `SERVICE_ROUTES = ['onboard']`, `ITEM_ROUTES`. `WAIT_KINDS` gains `answer`, `accept`. `RUN_TRANSITIONS.running`, `RUN_TRANSITIONS.waiting` and `ITEM_TRANSITIONS.running` gain `queued` (a parked item stays `running`). `TIER_REASONS` gains `program`, `onboarding`. `RUN_TEXT_KINDS` gains `question`, `answer`, `onboard_report`. `MAX_ATTEMPTS = 3` |
| `steps.ts` | `STEP_KINDS` and `INPUT_KINDS` gain `spec`, `onboard`. `SpecInput {key, app, brief, specDir, answers?[{n, question, answer ≤ 1000}]}`. `SpecOutput`: `{status: 'questions', questions[1..5]{text ≤ 300, recommended ≤ 300}}` or `{status: 'spec', summary ≤ 1000, acceptance[1..10], specs[1..5]{path, title ≤ 80, intent ≤ 2000, acceptance[1..10]}}`. `OnboardInput {app, repo, scriptsDir}`. `OnboardReport {level: 1\|2, commands[≤ 10]{kind, command ≤ 200}, baseline{build, failing, flaky}, secretFindings, gaps[≤ 10] each ≤ 300, agentsMd[]}`. `BuildInput` and `VerifyInput` gain `specPath?` |
| `actions.ts` | New `answer {key, answers[{n, text ≤ 1000} \| {n, recommended: true}]}` and `onboard {repo, name}`. `getStepInput`: input gains `key?`, path `/v1/step-input`. **Every action but `accept`:** `doors` is all three kinds and `mcpTool` is set. **`accept`:** `doors` stays `['cli']`; new `ACCEPT_HANDOVER_DOORS = ['mcp', 'slack']`, `ACCEPT_HANDOVER_TOOL = 'accept'` and `AcceptHandoverSchema` (3.8); it takes the two routes, `onboard`, and a waiting run's new version (output `state: 'queued'` as before). `needsYou`: row kind `question {key, count, expiresAt}`; run rows gain `controlPr?`. `status`: `run` gains `attempts`, `waitKind`, `questions?`. Errors: `not-waiting`, `answers-incomplete`, `not-requester`, `repo-not-installed`, `app-exists`. `ConfigViewSchema`: `pack {ref, commit, contentHash}`, `apps[].triggers`, `oauth {issuer}` |
| `events.ts` | `Actor` doors gain `mcp`. New: `run.parked {count}`, `run.answered {count}`, `brief.changed {version}`, `run.requeued {attempt, fromSha}`, `pack.applied {commit}`, `pack.refused {check}`, `onboard.published {controlPr, appPr, level}`, `program.spawned {count}`, `door.auth {door, outcome}`. `START_CHECKS` gains `lock`, `agents-md` |
| `paths.ts` | `FACTORY_FILES` gains `.factory/factory.lock`. `STEP_WRITE_SCOPE {spec: ['specs/**'], onboard: ['AGENTS.md', '**/AGENTS.md']}`. `specDir(key)`, `controlBranch(key, runId)`. `isHiddenTextScope` covers `specs/**`. `OFFICIAL_PACK_PREFIX` |
| `pack.ts` | `CorePack.skills` gains `interview`, `spec`, `onboard`; `onboardScripts[{pathRel, content}]`; `source {commit, contentHash}`. `triageStdin` stays in the type; `loadPack` builds it from `kit/triage-stdin.txt` (exactly one `{{request}}` placeholder, refused otherwise) |
| `config.ts` | `EffectiveConfig` gains `pack`, per-app `triggers`. `SpecApi` gains `readLock`, `treeHash`, `combine`, `renderOnboarding` |
| `mcp.ts` | `McpDoorOptions` gains `verifyUser`, `invoke`, `oauth {issuer, resource}`. `MCP_REFUSALS` gains `not-owner`, `session-token-retired`, `bad-origin`. `MCP_SESSION_PATH = '/session'` |
| `tokens.ts` | `deriveSessionToken`, `verifySessionToken` marked deprecated; unused |
| `store.ts` | `parkRun`, `answerRun`, `resumeWithBrief`, `requeueRun`, `createOnboardItem`, `createChildItems` |

**`packages/service/src/context.ts`**
```ts
interface PackSource { load(l: LockedPack): Promise<CorePack> }                    // throws PackRefused('not-allowed'|'fetch'|'hash'|'invalid')
interface Recovery { sweep(): Promise<{ requeued: number; failed: number }> }
interface Parked { park(runId: string, stepId: string, q: SpecQuestion[]): Promise<void> }
interface ControlPublisher { publishOnboarding(runId: string, r: OnboardReport): Promise<{ pr: Pr }> }
interface Programs { spawn(runId: string): Promise<{ keys: string[] }> }           // idempotent per run
interface ActionInvoker { call<N extends ActionName>(n: N, input: ActionInput<N>, caller: { door: DoorKind }): Promise<ActionOutput<N>> }   // `accept` with door ≠ 'cli' throws `forbidden`
// StepExecutor.runStep gains `kitFiles?` and `writeScope?: string[]`; ServiceContext gains the six
```

**`packages/seams/src/`**: `StepKind` widens. `fakes/fake-idp.ts`: a loopback authorization server (metadata, PKCE authorize, token) whose tokens `FakeForge.verifyUserSession` accepts. `fake-claude.mjs` behaviours `ask-questions`, `write-spec[:n]`, `change-criteria`, `onboard:<level>`, `hang`. `FakeForge` serves a second repo and a pack repo, with `tamperPack()`. `forgeContract` adds: `mirror` holds a tagged commit's exact tree; an expired user token is rejected.

## 6. Data model

One forward-only migration (`-- Up Migration` on line 1, no other marker line):
```
20261202000000000_full_line.sql
  runs:       wait_kind CHECK + 'answer','accept';  attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3);
              question_text_id, answer_text_id → run_text NULL (ON DELETE SET NULL);  control_pr_number int NULL
  run_steps:  kind CHECK + 'spec','onboard'
  work_items: route CHECK + 'onboard';  parent_id uuid NULL → work_items
  run_text:   kind CHECK + 'question','answer','onboard_report'
```
No table and no new grant. The four widened checks are column checks, unnamed in the initial migration, so PostgreSQL named them `<table>_<column>_check` (`runs_wait_kind_check`, `run_steps_kind_check`, `work_items_route_check`, `run_text_kind_check`): drop by that name, with no `IF EXISTS`, and add the wider one under the same name. v0.2's `run_steps_runless` checks stay. Questions are one `run_text` row. The pack cache is files keyed by content hash, rebuilt from the forge.

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.2 §7.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 21 | Questions and answers are data, bounded, and free while parked | One round, five questions; masked text only through `get_step_input`; requester only; 14-day expiry | Unit: an answer is in no argv, file or log row. E (z), (ab) |
| 22 | A changed contract needs a new accept | Canonical compare; no `build` step before a CLI accept (3.8) | Compare table. E (aa) |
| 23 | A crash loses no pushed work and repeats no side effect | 3.3: head equality or fail closed; three attempts; stamped comments | Unit tables. E (ad), (ae) |
| 24 | The pack that runs is the locked one | Lock from the protected head; `packs.allow`; commit and tree hash; apply keeps the last valid version | One refusal per check. E (ah), (ai) |
| 25 | A pack policy can only tighten | The combine table; the built-in floor | One test per row. E (am) |
| 26 | An app goes live only through human-merged pull requests | The agent writes only `AGENTS.md`; the service writes `.factory/` text from validated fields and merges neither pull request; triggers never exceed the level | Template snapshot; scope fixtures. E (af), (ag) |
| 27 | A person's MCP call is the owner's forge session | `verifyUserSession` and owner ID per call; loopback, `Host` and `Origin` checked; no stored token; a run token reaches only its step input; `/session` lists no mutating tool | Unit: one refusal per token fault; `/session` tool list. E (aj), (ak) |
| 28 | One catalogue, three doors | A handler per action per door, by type and test; MCP and Slack accept are the hand-over | `catalogue.test.ts`; E (al) |
| 13 (extended) | Accept completes only in the CLI's forge session with a typed key | 3.8: the service refuses `accept` for any door but `cli`; the MCP tool and Slack command call nothing; no TTY, no accept | Unit: an MCP `accept` with a valid owner bearer creates no run and changes no brief; the invoker throws for `mcp` and `slack`; piped stdin is refused. E (ak), (al) |
| 9 (extended) | A run cannot publish guardrails | `spec` and `onboard` write scopes; control-repo text is the service's | Fixtures per scope |
| 5, 15, 16 (extended) | A new repo's config steers no step; question text stays out of the log and Slack; missing data fails closed | `--setting-sources user` and S3-1; event shapes; an unreadable lock, head or token means no apply, requeue or call | Unit per reader; snapshot |

**Accepted, not passed.** The owner's own agent holds the owner's forge session, so a fooled agent can call every tool but accept: `request`, `retry`, `answer`, `onboard`, `kill`, `pause`. Each is bounded by accept, the caps and human review. An agent with a shell as the owner can also read the CLI's token files or drive a pseudo-terminal: 3.8 stops a tool-only agent, not code running as the owner (ring 0, one person). GitHub user tokens are not audience-bound to the door; it is loopback only. The onboarding `level` is the agent's report of the fixed scripts' output: a claim, checked by the person who merges the control pull request. The secret scan is not a claim: the service runs the same fixed rules over the repo's committed blobs before the control pull request, and over the step's own changes at publish (review v0.3-security M1). `/session` versus `/mcp` is not a credential boundary: the same owner token opens both, so `/session` stops a tool-only session agent, not one that can replay its token (review m4).

## 8. Work packages

Rules as v0.1 §14 and v0.2 §8: after wave A, a change to `api`, `seams`, `context.ts` or a migration is V3-0's own pull request, merged first. No dependency is added.

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V3-0** Contracts | `packages/api/**`, `packages/seams/**`, `packages/service/src/context.ts`, `packages/store/migrations/**`, one new file `packages/store/src/full-line-migration.test.ts` (V3-1 owns it afterwards), and, in the same pull request only, throwing stubs or placeholder entries where a widened type breaks another package (`store/src`, `spec/src`, `packs/core`, `mcp`, `service` wiring) | §5, §6 | v0.2 done, every v0.1 and v0.2 test green; S3 | `tsc` passes across the workspace and the contract suites pass. `catalogue.test.ts`: `accept` has door `cli` only. The migration applies on `dev-pg` over a v0.2 database with rows. The fake IdP completes a PKCE flow with the SDK's client. Human-merged |
| **V3-1** Store | `packages/store/src/**` | §5's `store.ts` queries | V3-0 | A fourth requeue is refused. An answer needs every open question. Children are created once per run |
| **V3-2** Spec | `packages/spec/src/**` (not `generated/`) | Resolve, pack loader and hash, combine, onboarding templates, subset moves | V3-0 | inv-24, inv-25. `loadPack` on a tree holding a `.js` or `package.json` file executes nothing. The spec examples load. The unclassified-leaf test passes. A rendered `factory.yaml` validates and adds exactly one app |
| **V3-3** Harness | `packages/harness-claude/**` | The two step kinds; S3-1's result | V3-0 | Argv snapshots inside the closed set; `harnessContract` |
| **V3-4** Core pack | `packs/core/**` (not `package.json`) | §4 pack row | V3-0 | Pack lint. `loadPack` yields a full `CorePack`. Scripts pass `shellcheck` and run on two fixture repos |
| **V3-5** MCP door | `packages/mcp/**` | 3.6 | V3-0 | Fake IdP, stub invoker: inv-27; each tool's schema equals the catalogue's, except `accept` (`{key}`); `accept` never reaches the invoker; the reference client calls them |
| **V3-6** CLI | `packages/cli/**` | §4 CLI row | V3-0 | Temp git repos: `--frozen` fails on each of its three faults; `--update` writes a valid lock; `accept` with piped stdin exits non-zero and calls nothing |
| **V3-7** Launcher | `packages/launcher/**` | 3.6 launcher | V3-0 | The config file holds no token; v0.2's tests pass unchanged |
| **V3-8** Slack | `packages/slack/**` | 3.7 | V3-0 | One action per command, none for `accept`; no question, answer or brief text in any post |
| **V3-9** Intake | `packages/service/src/intake/**` | `answer`, accept changes, rows | V3-0 | Non-requester and partial answers refused; `accept` from door `mcp` or `slack` is `forbidden`; accepting a newer version queues the same run |
| **V3-10** Runs | `packages/service/src/run/**` | Step sequence per route; wait kinds; start checks `lock`, `agents-md` | V3-0 | On fakes: inv-21, inv-22; a second question round fails; no start-up `interrupted` marking remains |
| **V3-11** Publish | `packages/service/src/publish/**` | Write scopes; stamped comments | V3-0 | One fixture per scope; a republish posts nothing twice |
| **V3-12** Review | `packages/service/src/{review,gates}/**` | Tiers `program`, `onboarding`; the merge hook | V3-0 | No merge call for an onboarding pull request; one `spawn` call |
| **V3-13** Recovery and packs | `packages/service/src/{recovery,packs}/**` | 3.3, `PackSource` | V3-0 | inv-23 tables; a tampered tree is refused and not cached |
| **V3-14** Onboard and program | `packages/service/src/{onboard,program}/**` | 3.2, 3.4 | V3-0 | inv-26; a secret finding opens nothing; children carry `parent_id` |
| **V3-15** Wiring and e2e | `packages/service/src/{main,wiring,http,config,apply,health,loop}.ts`, `e2e/**` | Apply with resolve; `ActionInvoker`; OAuth config; §9 | V3-1 to V3-14 | Every scenario, v0.1 to v0.3, green locally and in CI, with v0.1 (k) rewritten (3.3) |
| **V3-16** Setup | `scripts/poc-setup.sh`, `scripts/poc.sh`, `README.md` | §4 scripts row | V3-2, V3-5 | `shellcheck`. `--no-github --no-slack --no-oauth` runs clean twice |

| Wave | Who | Rule |
|---|---|---|
| S3 | The owner (§12) | Results in `core/spikes/s3/RESULTS.md` before V3-0 |
| A | V3-0 | Merged by the owner before wave B |
| B | V3-1 to V3-14, in parallel | Cross-module calls go through `context.ts`, stubbed in unit tests |
| C | V3-15, V3-16 | Fixes go back to the owning package |
| D | The owner's manual run (§10) | Closes v0.3 |

## 9. Tests and end-to-end scenarios

Build rules are v0.1 §14 and §15, unchanged: Node 22, pnpm, PostgreSQL 16 binaries, no Docker daemon. Store and e2e tests use `DATABASE_URL` or `core/scripts/dev-pg.sh`. Fakes: `FakeForge` or `nock`, `fake-claude.mjs`, `FakeSlack`, the fake IdP. A crash is `startService` stopped mid-step and started again. CI adds no job and no secret.

Scenarios after v0.2's (s) to (y):
- **(z)** Spec route: questions parked, `answer`, spec as first commit, build, merge.
- **(aa)** The spec changes a criterion: the run waits `(accept)`; no build step before the new accept.
- **(ab)** A parked run expires after 14 days. A Slack answer is masked like a request.
- **(ac)** Program: three specs, no build step, three `triaged` children after the merge, none running.
- **(ad)** Restart mid-build after one pushed commit: the next step starts there; one pull request, one review brief comment.
- **(ae)** A fourth crash is `failed (interrupted)`. A branch moved by hand fails at once.
- **(af)** Onboarding at level 2: two pull requests, neither merged by the service; `request` on the app is refused until both are merged.
- **(ag)** The `onboard` step edits `.github/workflows/ci.yml`: `forbidden-path`, no pull request. A secret finding: none either.
- **(ah)** A tampered pack tree: apply fails; the old version stays live.
- **(ai)** A lock that disagrees with `factory.yaml`, and a pack URL outside `packs.allow`: refused with `file:line rule fix`.
- **(aj)** MCP: sign-in at the fake IdP, then request and answer with tools; the `accept` tool returns the hand-over and no run exists; `factory accept` then starts it.
- **(ak)** MCP: no token, another user's, an expired one, an `asfs.` token and an `Origin` header each call nothing. `accept` with a valid owner bearer, and with a run token, changes nothing. `/session` lists no mutating tool.
- **(al)** Every action answers on all three doors; MCP and Slack `accept` return the same hand-over; Slack `retry` starts a run.
- **(am)** A fixture pack policy with a lower `maxLines` tightens the tier; a looser one changes nothing.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. On ring 0, with the real VM, GitHub and `claude` (the roadmap's exit):
   - A second repo goes live only through its two merged onboarding pull requests.
   - A run survives `kill -9` of the service and a restart.
   - `factory install --frozen` fails on a pack with one changed byte.
   - Every CLI action answers through the MCP door and in Slack, with accept by hand-over on both. No brief was accepted except in `factory accept`.
3. One Spec-route change is merged with its `SPEC.md` first in the pull request.
4. Ring 0's `factory.lock` arrived by a merged pull request.
5. The subset table shows `packs.core`, `packs.allow`, pack policies and a second app as enforced, and no inert `packs` leaf.
6. Decision 57's exception row is closed by the owner (§11).

## 11. What stays manual

- Spike S3 (§12). The pack repo: push `packs/core`, tag it, allow it in the local policy.
- Installing the App on the second repo and the pack repo; `--init-repo`.
- Reading and merging both onboarding pull requests, and every lock change.
- Signing in to the MCP door once per agent; accepting each child of a Program.
- Every accept: `factory accept <key>` in a terminal, with the typed key.
- The decision log: close row 57; decision 24 stays as written, for Slack and for MCP. The roadmap's v0.3 exit line should say "accept by hand-over" for both doors (this plan edits neither file).

## 12. Spike S3 (the owner, by hand, before wave A)

| # | Question | If "no" |
|---|---|---|
| 1 | **PoC-2.** Do hooks or settings written mid-run load? Does `--setting-sources user`, or a deny rule on `.claude/**`, stop them? | Add a post-step byte compare of `.claude/**` to the publish refusal and home reset |
| 2 | Can the owner's `claude` sign in to a loopback MCP server whose metadata names GitHub, with a pre-registered client ID, also under `--strict-mcp-config`? | Build the 3.6 fallback |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | The launcher's session gets read-only tools only (3.6) | Keep: run-written text can steer a session agent. Widen only with a per-tool reason |
| 2 | Authorization server | GitHub through the App; the proxy fallback only if S3-2 fails |
| 3 | Where a spec lives | `specs/<key>/SPEC.md`, so specs never collide |
| 4 | Question text in Slack | No: count and command only, as v0.1's posting rule |
| 5 | Where the core pack is published | A private repo of the owner's, allowed by one `packs.allow` line, until `asf-packs` exists |
| 6 | The other *(ours)* defaults: three attempts, one question round, five specs, no core pack policy | Keep |
| 7 | v0.6 before v0.4 and v0.5? | The roadmap's one swap; decide at this rung's exit |
| 8 | v0.2 §12 (a): a brief-revision action | Not in v0.3. 3.1 step 6 covers a spec that changes the criteria; a person's change stays `kill` and a new `request`. Revisit with the web accept screen |
| 9 | A web accept screen | Not built: the CLI is the accept step (3.8). When built, the thinnest form is a loopback page behind the device-flow identity with the typed key; the hand-over then carries its link |

## Review changes

Review of 2026-11-30 against the roadmap, security §5, decisions 23, 24 and 57, signals, onboarding, the spec, runtime, the revised v0.2 plan and the wave-0 code (`api`, `seams/src/types.ts`, the initial migration, `.build/notes`). Migration number, invariant numbers (21 to 28) and scenario letters ((z) on) already follow v0.2 as revised.

| Issue | Fix |
|---|---|
| **Blocker, safety.** MCP `accept` completed with the agent's bearer: a fooled agent could accept a brief (security §5, decision 24) | 3.8: accept completes only in the CLI (device flow, whole brief, typed key, terminal required); MCP and Slack return one hand-over; the service refuses other doors. 3.6, §5 `actions.ts` and `ActionInvoker`, inv-13 (extended), 27, 28, scenarios (aj) to (al), §10, §11; removed from §13 |
| **Blocker, safety.** The launcher's session agent, which may read run-written text, gained every mutating tool | 3.6: a `/session` endpoint with read-only tools; inv-27; §13 call 1 |
| **Blocker, safety.** Loading a fetched pack as `CorePack` could mean importing its code in the service; `triageStdin` is a function | 3.5: files only; a template file with one placeholder; V3-2 test |
| **Blocker, build.** Widened types (`StepKind` records, `StoreQueries`, `SpecApi`, `CorePack`, `McpDoorOptions`) break `tsc` outside V3-0's paths; the migration test had no owned file | V3-0 row: stubs in the same pull request; one named test file (as v0.2) |
| **Blocker, build.** No rule for how a parked or re-accepted run gets the one sandbox slot; `accept` returns `queued` | 3.1 steps 3 and 6: `waiting → queued`; §5 `states.ts` |
| **Blocker, build.** v0.1 marks runs `interrupted` at start-up and scenario (k) expects it; v0.2 fails stale run-less verify steps in `run/**` | 3.3: one sweep owns restart; (k) rewritten; V3-10, V3-15 |
| **Blocker, build.** The checks to widen are unnamed in the initial migration | §6: the generated names |
| No valid pack on the first start after v0.2 | 3.5: fail closed on start check `lock` |
| Onboarding: report text from an untrusted repo reached `.factory/` unscanned; pull-request order and the 400-line cap were missing; `accept` would call v0.2's `Handover` on an unlisted app | 3.4 steps 2 to 4; §7 accepted note on `level` |
| MCP on loopback had no `Origin` or `Host` check | 3.6; `bad-origin` |
| `packs/core` is at the repo root; `session/**` and `forge-github` ownership was unstated; the wave-A change rule was missing | §4, §8 |
| v0.2's open call (a) was dropped silently | §13 call 8 |
