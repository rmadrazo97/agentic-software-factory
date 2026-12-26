# v0.5 Gates build plan

> **Status: v1, reviewed — 2026-11-30** ([review changes](#review-changes)). It extends the [v0.1 plan](plan.md) ("v0.1 §n"), and the [v0.2](plan-v0.2.md), [v0.3](plan-v0.3.md) and [v0.4](plan-v0.4.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [agent requests](../agent-requests/README.md), [code health](../code-health/README.md), the [spec](../factory-as-code/README.md), [security](../security/README.md) (Solo default, invariant 3), [business](../business/README.md) §1 (T3) and decisions 34, 44, 45 and 46. Its own choices are marked *(ours)*; see §13.
>
> **Numbering.** Checked against the reviewed v0.1 to v0.4 plans: migration `20261204…` follows `20261203…` (v0.4); invariants 38 to 46 follow 29 to 37; scenarios (av) to (bb) follow (au). V5-0 changes a number only if the built v0.4 differs.

## 1. Goal and "you can now"

**Goal.** Agents may report what they find, under caps and with evidence the service re-runs. A change that makes the code worse gets full review. The owner sees which changes *would* have merged alone, and nothing merges alone.

```
#   during a build or fix step the agent may call the tool `raise` once
factory close ASF-31 --reason not-worth-it     # blocks that dedupe key for 90 days
factory status ASF-27           # ... tier approve-merge · would auto-merge: no (coverage-unknown)
factory digest                  # raised per agent; number 8 (health-gate trips); would-auto-merge counts
```

## 2. Scope

| In v0.5 | Out (rung) |
|---|---|
| `raise` as a run-token MCP tool in `build` and `fix` steps; one per run; both caps; dedupe; 14-day expiry | Scans and cleanup campaigns (they need `schedule`, an open roadmap item). Factory-change patches. Near-duplicate suggestions |
| The evidence re-run: a command, a run ID, a quoted path | Trigger-event IDs (v1.x). Pages for a private raise (v0.8) |
| `code-health` in `mergeTiers.*.require`: the job template, the comparison step (spike CH-1), the onboarding gap lines, heartbeat number 8 | Architecture and dead-code ratchets; OpenRewrite |
| The `diff-coverage` job template, after its short design (§12) | Coverage read from anything but a CI status (v0.1 D3 stands) |
| The auto-merge **report**: `mergeTiers.autoMerge` is read, "would auto-merge" is recorded with its blockers | A merge with no human, on any path, by any switch. Levels; clearing `private` (v0.8) |

**New surface (value 1).** One agent tool; one action (`close`); two seam fields; one migration; one service module and one pure function; six log events; two CI job templates. No new `.factory/` field: leaves move in the subset table (§4).

## 3. How each part works

**3.1 `raise`.** A second tool on the run-token MCP endpoint, beside `get_step_input`.
1. The harness lists `mcp__factory__raise` for `build` and `fix` only when the effective agent's `tools` holds `raise` and `ceilings.tools` allows it; an absent `ceilings.tools` allows nothing *(ours)*. No other step kind gets it. The service checks the same again at step 3, so a fooled harness changes nothing.
2. Input: `{app, title ≤ 80 (one line), text ≤ 4000, dedupeKey, private, evidence?}`, `.strict()`. `dedupeKey` matches `^[A-Za-z0-9._:/@#-]{1,128}$` *(ours)* and is never shown, posted or exported, so it cannot carry text. Title and text are masked and scanned for hidden text. The service stamps `raisedBy` (the agent name) and the run from the token.
3. Checks, in order, each refusal a code and one log row: token and running step; tool allowed; `maxRaisedPerDay: 0`; one per run; app known and its `Policy.apps` entry allows `request`; hidden text; dedupe (3.3); the per-agent day cap; the open cap. A cap refusal writes `raise.cap_hit {cap}`. **One per run** means one admitted call, a new item or an occurrence. A run gets one log row per refusal code; a repeat is answered and not logged, so a looping agent cannot fill the log. Dedupe, both counts and the insert run in one transaction under one advisory lock (`RAISE_LOCK`).
4. An admitted raise is a `work_items` row with `origin = 'agent'` and no requester. The agent gets `{key}` or the code.
5. The item follows v0.1 intake: the evidence check, triage (no tools), a draft brief. `evidence` is `NULL` until the check has run (a raise with no evidence is `unverified` at once); intake triages an agent item only when it is set. **Only `factory accept` on the CLI starts a run** (decision 24); the accepter becomes requester.

**3.2 Evidence re-run.** A fixed check of the `raise` module, never a run; one at a time; stopped by pause and kill.

| Kind | Check | `checked` when |
|---|---|---|
| `command {script ≤ 4000}` | A fresh sandbox at the app's protected head; `sh -e`, 5-minute limit *(ours)*, no harness, an empty environment, no run token and no MCP config; output discarded | Exit code 1 to 125. `0`, `126`, `127`, a signal or a timeout is `unverified` |
| `run {runId}` | The run log | The run is not the raiser's own and holds a `failed` or `refused` row |
| `quote {path, quote}` | `Forge.readProtected`: the protected head only *(ours)*. The path passes `pathSegments` and is not under `dataBoundaries.deny` or a forbidden path | The quote is 40 to 1000 characters *(ours)* and is found verbatim. A shorter quote would match any file |

The sandbox seam needs IDs: `Sandbox.create(<raiser's run ID>, <new UUID>)`, with no `run_steps` row *(ours)*. A check cut short by pause, kill or the reaper leaves `evidence` unset and is tried again; after three tries it is `unverified`. The raiser never learns the result.

Anything else is `unverified`: admitted and triaged, but never a `needsYou` or digest row, only v0.4's count.

**3.3 Dedupe, caps, expiry.**
- **Item states.** No new state: *undecided* is `created` or `triaged`; *open* is every state but `merged` and `cancelled` (a `failed` item can be retried, so it stays open); *closed* is `cancelled` with a `close_reason`. A `cancelled` item with no reason blocks nothing.
- The key is opaque and matched per `(app, private)`: a private item and a public one never share an occurrence (agent requests, "Security privacy"). A match on an **open** item adds an occurrence and uses no cap. On a **closed** item inside its block (`wrong`, `not-worth-it`, `duplicate`: 90 days; `later`: 14) it is refused `key-blocked`. On a **merged** item it opens a new item with `regression_of`.
- `maxRaisedPerDay` counts admitted raises per agent per UTC day; `maxOpenRaised` counts undecided agent items. Private items have their own tally against the same numbers. Built-in defaults are Solo's: 2 and 3.
- `close {key, reason}` is a new action on all three doors, for undecided agent-raised items; it moves the item to `cancelled`. A person cannot pass `expired`. A daily tick closes non-private ones after 14 days as `expired`.

**3.4 Code health.** The gate is client CI; the service adds no judgement.
1. **Template** `packs/core/templates/ci/code-health/`: `workflow.yml` (no path filter, always reports) and `compare.mjs` (Node, no dependency). The owner copies them under `.github/`.
2. **`compare.mjs`** checks out the merge base in a `git worktree`, runs each pinned tool on base and head with the config **and the ignore files (`.gitignore`, the tool's own) from the merge base** *(ours)* and discovery off, so a head cannot hide files from the count. The workflow installs the tools itself, never from the app's manifest (code health §1). It prints base → head per rule, and fails under inv-44. Ring 0 ships adapters for Biome (warnings and suppressions) and jscpd; clones are report-only for a month (Solo default).
3. **Service.** `code-health` is an ordinary name in `approveMerge.require` and `autoMerge.require`, added by the owner's merged Policy change. v0.1's tier function does the rest, unchanged.
4. **Onboarding.** Three gap codes, `code-health-job-missing`, `code-health-not-required`, `diff-coverage-missing`, are **computed by the service** from `readProtected` (the two workflow files) and `branchRules.requiredChecks`, and rendered beside the agent's `gaps`. They are never read from the step's `OnboardReport`: an agent cannot report a gate as present. The service-written Policy never holds `autoMerge.apps`.
5. **Heartbeat number 8** is read with `Forge.checks` from check runs named `code-health` on the final head of each pull request the service holds a row for (runs and sessions) *(ours: the seam lists no other pull request)*; none in the window reads "not measured".

**3.5 Diff coverage (decision 44).** v0.1 D3 stays the only source: a status the repo's own CI posts, else `unknown`. v0.5 adds the job that posts it and the rule that reads it.
- **Template** `packs/core/templates/ci/diff-coverage/`: a workflow that feeds the test job's coverage file to `diff-cover` (Apache-2.0), pinned, and always reports as `diff-coverage`.
- **Assumed rule, pending §12** *(ours)*: red when a changed code file has measurable changed lines and none was executed, or is missing from the report, or the change adds a coverage-ignore comment (the suppression rule of code health, applied here). Later added: red when a function the change added or edited never ran, whatever ran beside it; with no function data, when more changed lines were missed than run. Green when no changed file is code. **Known limit:** the tests that write the coverage file are head code, so the status is evidence, not proof; it is one more reason for §13 call 1 and for report-only.
- **The service's rule is built in** *(ours)*: `diff-coverage` must be `success` for "would auto-merge", listed in `require` or not. Missing is `coverage-unknown`; anything else `coverage-red`. It never changes the tier.

**3.6 Auto-merge, report only.** One pure function, `autoMergeReport`, called when the tier is chosen and again at merge.
- It returns `{would, blockers[]}`; `would` needs no blocker. Blockers: `no-auto-merge-tier`, `not-approve-merge`, `app-not-listed`, `path-outside`, `too-many-lines`, `required-status-missing`, `required-status-not-green`, `verify-not-pass`, `coverage-unknown`, `coverage-red`, `dependency-manifest`, `agent-raised`, `not-a-run`, `diff-truncated`, `data-unavailable`.
- `dependency-manifest`: security lets manifests and lockfiles auto-merge only on the `dependency-update` and `security-update` triggers, and v0.1's never-auto-merge list leaves them out because approve-merge may hold them. No such trigger exists yet, so a built-in list `DEPENDENCY_MANIFEST_PATHS` always blocks.
- `verify-not-pass` is any `factory/verify` status but `success`, a missing one included.
- Its inputs are service-computed facts, plus the `factory/verify` status, which can add a blocker and remove none.
- **Nothing merges.** `TIERS` and the `runs.tier` check keep two values. The merge path is v0.1's: the owner's approval on the head. `AUTO_MERGE_MODE = 'report-only'` is a constant with no config or flag behind it.
- **Seen in** `status`, the log, and the digest: `would: n of m`, counts per blocker, and how many `would` changes later got "changes requested", a fix step or a revert. Not on the pull request *(ours)*.

## 4. Changes per package

Paths under `core/` unless they start with `packs/`. `sandbox-poc`, `launcher`, `telemetry-otlp` and `spec/schemas` do not change.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts`, `packages/store/migrations` | §5, §6 |
| `packages/spec/src/subset-table.ts` | `ceilings.{maxRaisedPerDay, maxOpenRaised}` inert → enforced; `ceilings.tools` and Agent `tools`: refused → enforced for the name `raise` only (any other name stays refused); `mergeTiers.autoMerge` refused → new class `report-only` |
| `packages/service/src` | New `raise/**` and `gates/automerge*.ts`; changes in `{review,intake,onboard,run}/**` and `observe/digest*.ts` |
| `packs/core` | `skills/raise/SKILL.md`; `raise` in the implementer's `tools`; `templates/ci/{code-health,diff-coverage}/**` |
| `mcp`, `harness-claude`, `forge-github`, `cli`, `slack`, `store/src`, `e2e`, `scripts` | §8 |

## 5. Contract deltas (wave A, one agent, applied first)

All additive to `api` as extended by v0.4 §5.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `raise.ts` (new) | `RaiseInputSchema` (limits and key pattern of 3.1), `EvidenceSchema` (3.2), `RAISE_LOCK`, `EVIDENCE_TRIES = 3`, `RAISE_REFUSALS` (`not-allowed`, `raise-paused`, `one-per-run`, `bad-app`, `hidden-text`, `key-blocked`, `cap-per-day`, `cap-open`), `EVIDENCE_STATES`, `CLOSE_REASONS`, `KEY_BLOCK_DAYS`, `RAISED_EXPIRY_DAYS = 14`, `RAISE_DEFAULTS = {perDay: 2, open: 3}` |
| `states.ts` | `AUTO_MERGE_BLOCKERS` (3.6); `AUTO_MERGE_MODE = 'report-only' as const`; `ITEM_ORIGINS`; `CODE_HEALTH_STATUS`, `DIFF_COVERAGE_STATUS`. `RUN_TEXT_KINDS` gains `raised`. `TIERS` unchanged |
| `harness.ts`, `pack.ts`, `paths.ts` | `RAISE_TOOL = 'raise'`, `RAISE_TOOL_ID`; `STEP_TOOLS` is unchanged (the tool is added per launch). `CorePack.skills` gains `raise`. `DEPENDENCY_MANIFEST_PATHS` (3.6) |
| `config.ts` | `EffectivePolicy.autoMerge: {apps: string[] \| null; paths: string[]; maxLines: number; require: string[]} \| null`; `ceilings` gains `maxRaisedPerDay`, `maxOpenRaised`, `tools`. `EffectiveLane.agentTools: string[]` |
| `events.ts` | `raise.admitted {evidence, private, occurrence}`, `raise.refused {check}`, `raise.cap_hit {cap}`, `evidence.checked {kind, result}`, `raise.closed {reason}`, `automerge.report {would, blockers[], at: 'tier' \| 'merge'}`. Codes and counts only |
| `export.ts` | `EXPORT_MAP` entries for the six; `raise.cap_hit` is a `guardrail` span |
| `actions.ts` | New `close {key, reason}`, all doors, `mutates: true`. `status` rows gain `wouldAutoMerge`, `autoMergeBlockers`, `origin`, `evidence`, `occurrences`. `needsYou` gains row kind `raised {key, app, raisedBy, evidence: 'checked', occurrences}`: checked, undecided and not private; private items are one count. `ONBOARD_GAP_CODES` (3.4). `DigestView` gains `raised[]` (per agent) and `autoMerge {would, total, byBlocker[], laterChanged}`. Errors: `not-agent-raised`, `already-decided` |
| `mcp.ts` | `RaiseSink.raise(tokenHash, input)` → `{key} \| {refused}`; `McpDoorOptions.raises` |
| `store.ts` | `admitRaise`, `addOccurrence`, `raiseCounts`, `setEvidence`, `closeRaised`, `expireRaised`, `setAutoMergeReport`, `raisedDigestRows` |

**`packages/seams/src/`**
```ts
interface BranchRules { /* v0.1's four */ requiredChecks: string[] | null }   // null: the forge does not say, a gap
```
`LaunchInput` gains `raise?: boolean`: the harness adds `RAISE_TOOL_ID` to `--allowedTools` for `build` and `fix` and throws for any other kind. No new `Forge` method. `FakeForge` gains a `mergeGuard` that throws when `merge` is called on a head with no owner approval, whatever its rules (today's ruleset check passes under `OPEN_RULES`). `fake-claude` gains a `raise` case.

**`packages/service/src/context.ts`**
```ts
interface AutoMergeReport { would: boolean; blockers: AutoMergeBlocker[] }
interface Gates { /* ciCheck, tier unchanged */
  autoMergeReport(i: { app: string; pr: Pr; checks: { name: string; status: string }[]; config: EffectiveConfig;
                       diffTruncated: boolean; tier: TierDecision; origin: ItemOrigin; isRun: boolean }): AutoMergeReport }
interface Raises extends RaiseSink { checkEvidence(): Promise<void>; sweep(): Promise<{ expired: number }> }  // never throw
// ModuleName gains 'raise'; ACTION_OWNERS.close = 'raise'; ServiceContext gains `raises`
```

## 6. Data model

One forward-only migration (`-- Up Migration` on line 1, as v0.4 §6).
```
20261204000000000_gates.sql
  work_items:  origin text NOT NULL DEFAULT 'person' CHECK (origin IN ('person','agent'))
               requester_id, requester_login: NULL allowed; CHECK (origin = 'agent' OR requester_id IS NOT NULL)
               raised_by text NULL, raised_run_id uuid NULL REFERENCES runs, dedupe_key text NULL,
               private boolean NOT NULL DEFAULT false, evidence text NULL, occurrences int NOT NULL DEFAULT 1,
               close_reason text NULL, closed_at timestamptz NULL, regression_of uuid NULL REFERENCES work_items
               CHECK: the three raise columns are set exactly when origin = 'agent'
               UNIQUE (raised_run_id)
               UNIQUE (app, private, dedupe_key) WHERE dedupe_key IS NOT NULL AND state NOT IN ('merged','cancelled')
               CHECK (close_reason IS NULL OR state = 'cancelled')
               TRIGGER: origin never changes; private never goes true -> false
  raise_occurrences: work_item_id, run_id, at; PRIMARY KEY (work_item_id, run_id); UNIQUE (run_id)
                     GRANT SELECT, INSERT TO asf_service
  runs:        would_auto_merge boolean NULL, auto_merge_blockers text[] NULL
  run_text:    kind CHECK gains 'raised'
```
Caps and blocks are counted on read, under `RAISE_LOCK` (3.1). `runs.tier` keeps its two-value check. The `run_text` check is dropped and re-added by its name, `run_text_kind_check` (v0.3 §6).

## 7. Safety invariants

Tests are `inv-NN`, continuing v0.4 §7.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 38 | An agent-raised item starts no run except triage until a person accepts, and its fix never auto-merges (agent requests 1, 2) | `origin`; accept is CLI-only; the `agent-raised` blocker | Unit: no trigger or `retry` queues it. E (av) |
| 39 | Raise caps hold with no skill loaded | 3.1 order; counts read in the admitting transaction under `RAISE_LOCK`; the unique indexes | Table per check. Concurrent raises at the cap admit exactly the remainder. A run that added an occurrence cannot raise again. 100 refused calls write one row per code. E (aw) |
| 40 | Evidence is re-run, never believed | 3.2; the label is set only by the check | Unit per kind and exit code; a 39-character quote, a denied path and `../` are `unverified`; the script's sandbox holds no token; an `unverified` item is in no row or post. E (ax) |
| 41 | Raised text is data | Mask and hidden-text scan; the fix starts from the accepted brief | Canary: raised title, text, script and key are in no argv, log row, span or post; a key outside the pattern is refused by the schema |
| 42 | **A model can raise a change to more review, never lower it** | `tier` and `autoMergeReport` take no model output but the verify status; `private` and `origin` are one-way in the database | Property test: for fixed facts, every verify outcome gives a blocker set ⊇ the `pass` set and never a lower tier. A green status outside `require`, such as a vendor's approval (decision 45), removes no blocker. A missing verify status blocks. A `package.json` or lockfile change under `autoMerge.paths: ['**']` reports `dependency-manifest`. `private = false` is refused |
| 43 | **Report-only never merges** | No `auto-merge` in `TIERS` or the column check; one `merge` call site behind the owner's approval; `AUTO_MERGE_MODE` has no setter | Type test on `TIERS`. `mergeGuard` in all e2e. `forge.merge(` appears once in the service source. E (az) |
| 44 | The ratchet fails closed and cannot be moved from the change | `compare.mjs`; config from the merge base | Fixture repos. Red: a head that adds a `.gitignore` or tool-ignore entry over a file with warnings; a rule's head count above base; a new rule above 0; one rule down and another up; an added suppression; a tool crash, unparsable output or no base. Green: equal or lower; nothing relevant changed. A head that edits the config or `package.json` changes no result |
| 45 | Red or absent `code-health` is full review | v0.1's tier function with the name in `require` | Table: missing, pending, neutral, failure → `full-review`. E (ay) |
| 46 | A change whose changed lines no test runs is never "would auto-merge" (decision 44) | The built-in `diff-coverage` rule; the job's fail rules | Table: missing, pending, neutral, failure → blocker. Job fixtures: an untested file, a file absent from the report, docs only. E (ba) |

## 8. Work packages

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V5-0** Contracts | `packages/api/**`, `packages/seams/**`, `packages/service/src/context.ts`, `packages/store/migrations/**`, throwing stubs where a widened type breaks a package | §5, §6 | v0.4 done; S5 | `tsc`, gates. The migration applies over a v0.4 database with rows. Human-merged |
| **V5-1** Store | `packages/store/src/**` | §5's queries | V5-0 | inv-39 concurrency; the one-way trigger; block windows by fake clock |
| **V5-2** Spec | `packages/spec/src/**` (not `generated/`) | Subset moves, effective fields, gap lines; `validate` notes "report-only" | V5-0 | The unclassified-leaf test. A pack policy can only lower either cap and shrink `tools` (inv-25) |
| **V5-3** MCP and harness | `packages/mcp/**`, `packages/harness-claude/**` | The `raise` tool; argv | V5-0 | A session token, an ended step, triage and verify cannot raise. Argv snapshots |
| **V5-4** Forge | `packages/forge-github/**` | `BranchRules.requiredChecks` | V5-0 | `forgeContract`; an unreadable ruleset is `null` |
| **V5-5** CLI and Slack | `packages/cli/**`, `packages/slack/**` | `close`; new fields | V5-0 | No post holds raised text; private is a count |
| **V5-6** Raise | `packages/service/src/{raise,run}/**` | 3.1 to 3.3; in `run/**`: `LaunchInput.raise` from the effective config, and the new `status` fields | V5-0 | inv-38 to inv-41 on fakes. A launch without `raise` in both `tools` lists carries no raise tool |
| **V5-7** Gates and review | `packages/service/src/{gates,review}/**` | `autoMergeReport`; the two call points | V5-0 | inv-42, 43, 45, 46: one test per blocker |
| **V5-8** Intake and onboard | `packages/service/src/{intake,onboard}/**` | Agent-origin items; the `raised` row; service-computed gaps | V5-0 | Accept sets the requester once. No triage before `evidence` is set. A step report that claims the job exists changes no gap. No rendered Policy holds `autoMerge.apps` |
| **V5-9** Digest | `packages/service/src/observe/digest*.ts` | Number 8; the two blocks | V5-0 | Table tests; "not measured" with no check |
| **V5-10** Pack | `packs/core/**` (not `package.json`) | The `raise` skill; both CI templates and fixtures | V5-0; S5 | Pack lint (it allows `templates/ci/**`; `loadPack` executes none of it). inv-44 and the inv-46 job fixtures. `actionlint` |
| **V5-11** Wiring, e2e, runbook | `packages/service/src/{wiring,loop,health}.ts`, `e2e/**`, `scripts/**`, `README.md` | Ticks; §9; §11 | V5-1 to V5-10 | Every scenario, v0.1 to v0.5, green locally and in CI |

| Wave | Who | Rule |
|---|---|---|
| S5 | The owner, and the diff-coverage design (§12) | Results in `core/spikes/s5/RESULTS.md` before V5-0 |
| A | V5-0 | Merged by the owner before wave B |
| B | V5-1 to V5-10, in parallel | Cross-module calls go through `context.ts` |
| C | V5-11 | Fixes go back to the owning package |
| D | The owner's manual run (§10) | Closes v0.5 |

## 9. End-to-end scenarios

After v0.4's (au):
- **(av)** A build step raises with a failing script. The item is `checked`, triaged, in `needsYou`; no run exists. `factory accept` starts one; its pull request reports `agent-raised` and merges only on approval.
- **(aw)** Caps: a second raise in one run, a third in a day and, two days on, a fourth open item are each refused with their code; the two cap refusals write `raise.cap_hit`. A repeat key adds an occurrence. `close --reason wrong` blocks the key; day 91 admits it.
- **(ax)** A raise with `exit 0` evidence and one with none: both `unverified`, the digest says `unverified: 2` and shows no row. Day 15: both `expired`; a private one stays.
- **(ay)** `code-health` red, then absent: full review each time. The owner merges over red; number 8 counts one trip, marked.
- **(az)** A `docs/**` change, all checks green: `would auto-merge: yes` in `status` and the digest; no merge call for 50 ticks; the owner approves and it merges.
- **(ba)** The same with `diff-coverage` missing, red, and one file outside `docs/**`: `coverage-unknown`, `coverage-red`, `path-outside`.
- **(bb)** Verify answers `concerns` on a green docs change: `verify-not-pass`. A change to `AGENTS.md` under `autoMerge.paths: ['**']`: full review, `not-approve-merge`.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. On ring 0 (the roadmap's exit):
   - **A red `code-health` forces full review**: one real pull request that adds a lint warning shows `required-status-not-green`.
   - **A change whose changed lines no test runs is never reported as "would auto-merge"**: one real code change with no test, and one in a repo without the job.
   - **A raise past its cap is refused**: a third real raise in a day returns `cap-per-day`, with its `guardrail` span in Langfuse.
3. One real agent-raised item reached a merged fix through `factory accept`; one real `docs/**` change was reported `would` and merged on the owner's approval.
4. S5 is recorded. A run-log query over `merge.decision` shows no merge without the owner's approval.

## 11. What stays manual

- Pushing `packs/core` under a new tag and merging the `factory.lock` change (v0.3 §11): until then no run has the `raise` skill or the tool.
- Committing both workflows and their config under `.github/` in each app repo (the App has no `workflows` permission).
- Setting `code-health` as a required status and the bypass list, where the forge plan allows.
- Merging the Policy change that adds `code-health` to `require`, an `autoMerge` block for `docs/**`, and `raise` to `ceilings.tools`.
- Deciding agent-raised items; reading the would-auto-merge counts (decision 46's calibration input); turning the clone ratchet on after a month.

## 12. Spike S5 and the short design (before wave A)

| # | Question | If "no" |
|---|---|---|
| CH-1 | Does the comparison step work for Biome and jscpd on this repo, with discovery off and the base config and ignore files, and how long does it take? | Over 5 minutes: only changed packages. No way to switch discovery off: not a ratchet. jscpd unclear: clones stay report-only |
| S5-2 | Can the App read the default branch's rulesets? | `requiredChecks` is `null`; the gap reads "check by hand" |
| DC-1 (design) | The diff-coverage rule: which lines count, the floor, a file absent from the report, coverage-ignore comments, a repo with no coverage tool | The plan's assumed rule (3.5) stands; a repo with no coverage keeps `coverage-unknown` |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | `diff-coverage` as a built-in rule, or only a name the Policy lists in `autoMerge.require` (business T3's wording) | Built in: decision 44 says "never", and a forgotten line must not open the door (value 5). Confirm before v0.7 |
| 2 | Showing "would auto-merge" on the pull request | No: `status` and the digest only, so the review is not biased |
| 3 | Every evidence kind proves little: "runs and fails", "that run failed", "this text is in the file". None proves the finding | Accept; a person still reads the brief, and caps bound the noise. Tighten a kind only on seen abuse |
| 4 | The evidence script runs in the PoC VM, which holds the login (decision 55) | Accept inside decision 47's scope: the agent that wrote it ran there already. Revisit with v0.6 |
| 5 | `private` cannot be cleared in v0.5 | Keep one-way until levels exist (v0.8) |
| 6 | Private items never expire, but v0.4 deletes their text after 30 days | Keep both: the item, key and count stay |
| 7 | The other *(ours)* choices; v0.6 before v0.5 | Keep. Only call 4 changes with v0.6 |
| 8 | An absent `ceilings.tools` allows no `raise` (3.1), though the spec reads an absent ceiling as no bound | Keep: raising starts only by the owner's merged line (value 6) |
| 9 | A `failed` agent item stays open, so its key adds occurrences until a person retries or kills it | Keep; `kill` frees the key with no block |

## Review changes

Review of 2026-11-30 against the roadmap, agent requests, code health, the spec's merge tiers, security (never-auto-merge, Solo), decisions 24 to 26, 34 and 44 to 46, the reviewed v0.1 to v0.4 plans and the code under `core/` (`api`, `seams`, the initial migration, `context.ts`). Numbering was checked and stands (see the note at the top).

| Issue | Fix |
|---|---|
| **Blocker, safety.** A `package.json` or lockfile change could be reported "would auto-merge": v0.1's never-auto-merge list omits manifests, and security allows them only on two triggers that do not exist | 3.6, §5: the `dependency-manifest` blocker; inv-42 |
| **Blocker, safety.** A one-character quote made any raise `checked`, so it was pushed to the owner; the path was unchecked | 3.2: 40 to 1000 characters, path guard; inv-40; §13 call 3 |
| **Blocker, safety.** `dedupeKey` and `title` had no bound: free text could ride the key into rows and logs | 3.1 step 2: a pattern, never shown; title capped, masked and scanned; inv-41 |
| **Blocker, safety.** "One per run" did not cover occurrences, refusals logged without bound, and two raises at the cap could both pass | 3.1 step 3: one admitted call, one row per code, `RAISE_LOCK`; §6; inv-39 |
| **Blocker, safety.** The ratchet took its config from the base but ignore files from the head; coverage-ignore comments and a missing verify status were unstated | 3.4, 3.5, 3.6; inv-44; CH-1, DC-1 |
| **Blocker, safety.** The gate gaps were added to `OnboardReport.gaps`, which is the agent's free text | 3.4 step 4: service-computed codes; V5-8 |
| **Blocker, build.** "Open", "undecided" and "closed" had no item state, and the unique index no predicate; private and public items shared a key | 3.3; §6; §13 call 9 |
| **Blocker, build.** Missing contracts: the tool ID, the launch flag, `CorePack.skills`, the `needsYou` row, grants, the Agent `tools` leaf | §4, §5, §6 |
| **Blocker, build.** No package owned `service/src/run/**` (the launch flag, `status`); the locked pack needs a tag and a lock change | §8 V5-6; §11 |
| **Blocker, build.** `Sandbox.create` needs a run and a step ID; intake could triage before the evidence check | 3.1 step 5; 3.2 |
| Raises ignored the app's `request` trigger gate; number 8's source was wider than the seam; `ceilings.tools` absent was undefined | 3.1; 3.4 step 5; §13 call 8 |
| The numbering note said "provisional" | The note at the top |
