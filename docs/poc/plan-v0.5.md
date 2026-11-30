# v0.5 Gates build plan

> **Status: v1 — 2026-11-30.** It extends the [v0.1 plan](plan.md) ("v0.1 §n"), and the [v0.2](plan-v0.2.md), [v0.3](plan-v0.3.md) and [v0.4](plan-v0.4.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [agent requests](../agent-requests/README.md), [code health](../code-health/README.md), the [spec](../factory-as-code/README.md), [security](../security/README.md) (Solo default, invariant 3), [business](../business/README.md) §1 (T3) and decisions 34, 44, 45 and 46. Its own choices are marked *(ours)*; see §13.
>
> **Provisional numbering.** v0.4 is under review. The migration prefix, invariant numbers (38 on), scenario letters ((av) on) and pack paths follow the plans as they read today; V5-0 renumbers them.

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
| `raise` as a run-token MCP tool in `build` and `fix` steps; one per run; both caps; dedupe; 14-day expiry; `private` as a flag and a separate count | Scans and cleanup campaigns (they need `schedule`, an open roadmap item). Factory-change patches. Near-duplicate suggestions |
| The evidence re-run: a command, a run ID, a quoted path | Trigger-event IDs (v1.x). Pages for a private raise (v0.8) |
| `code-health` in `mergeTiers.*.require`: the job template, the comparison step (spike CH-1), the onboarding gap lines, heartbeat number 8 | Architecture and dead-code ratchets; OpenRewrite |
| The `diff-coverage` job template, after its short design (§12) | Coverage read from anything but a CI status (v0.1 D3 stands) |
| The auto-merge **report**: `mergeTiers.autoMerge` is read, "would auto-merge" is recorded with its blockers | A merge with no human, on any path, by any switch. Dependency-update triggers. Levels; clearing `private` (v0.8) |

**New surface, counted (value 1).** One agent tool (`raise`); one action (`close`); one seam field; one migration; one service module (`raise`) and one pure function; six log events; two CI job templates. No new `.factory/` field: four leaves move in the subset table. No `auto-merge` value joins `TIERS`.

## 3. How each part works

**3.1 `raise`.** A second tool on the run-token MCP endpoint, beside `get_step_input`.
1. The harness lists `mcp__factory__raise` for `build` and `fix` only when the effective agent's `tools` holds `raise` and `ceilings.tools` allows it. Triage and verify never get it.
2. Input: `{app, title, text ≤ 4000, dedupeKey, private, evidence?}`. The service stamps `raisedBy` (the agent name) and the run from the token.
3. Checks, in order, each refusal a code and one log row: token and running step; tool allowed; `maxRaisedPerDay: 0`; one per run; app known; hidden text; dedupe (3.3); the per-agent day cap; the open cap. A cap refusal writes `raise.cap_hit {cap}`.
4. An admitted raise is a `work_items` row with `origin = 'agent'` and no requester. The agent gets `{key}` or the code.
5. The item follows v0.1 intake: the evidence check, triage (no tools), a draft brief. **Only `factory accept` on the CLI starts a run** (decision 24); the accepter becomes requester.

**3.2 Evidence re-run.** A fixed check of the `raise` module, never a run; one at a time; stopped by pause and kill.

| Kind | Check | `checked` when |
|---|---|---|
| `command {script}` | A fresh sandbox at the app's protected head; `sh -e`, 5-minute limit *(ours)*, no harness, output discarded | Exit code 1 to 125. `0`, `126`, `127`, a signal or a timeout is `unverified` |
| `run {runId}` | The run log | The run is not the raiser's own and holds a `failed` or `refused` row |
| `quote {path, quote}` | `Forge.readProtected`: the protected head only *(ours)* | The quote is found verbatim |

Anything else is `unverified`: admitted and triaged, but never a `needsYou` or digest row, only v0.4's count.

**3.3 Dedupe, caps, expiry.**
- The key is opaque. A match on an **open** item adds an occurrence and uses no cap. On a **closed** item inside its block (`wrong`, `not-worth-it`, `duplicate`: 90 days; `later`: 14) it is refused `key-blocked`. On a **merged** item it opens a new item with `regression_of`.
- `maxRaisedPerDay` counts admitted raises per agent per UTC day; `maxOpenRaised` counts undecided agent items. Private items have their own tally against the same numbers. Built-in defaults are Solo's: 2 and 3.
- `close {key, reason}` is a new action on all three doors, for undecided agent-raised items. A daily tick closes non-private ones after 14 days as `expired`.

**3.4 Code health.** The gate is client CI; the service adds no judgement.
1. **Template** `packs/core/templates/ci/code-health/`: `workflow.yml` (no path filter, always reports) and `compare.mjs` (Node, no dependency). The owner copies them under `.github/`.
2. **`compare.mjs`** checks out the merge base in a `git worktree`, runs each pinned tool on base and head with the config **from the merge base** *(ours)* and discovery off, prints base → head per rule, and fails under inv-44. Ring 0 ships adapters for Biome (warnings and suppressions) and jscpd; clones are report-only for a month (Solo default).
3. **Service.** `code-health` is an ordinary name in `approveMerge.require` and `autoMerge.require`, added by the owner's merged Policy change. v0.1's tier function does the rest, unchanged.
4. **Onboarding.** `OnboardReport.gaps` gains `code-health-job-missing`, `code-health-not-required`, `diff-coverage-missing`. The service-written Policy never holds `autoMerge.apps`.
5. **Heartbeat number 8** is read from check runs named `code-health` on each pull request's final head; none in the window reads "not measured".

**3.5 Diff coverage (decision 44).** v0.1 D3 stays the only source: a status the repo's own CI posts, else `unknown`. v0.5 adds the job that posts it and the rule that reads it.
- **Template** `packs/core/templates/ci/diff-coverage/`: a workflow that feeds the test job's coverage file to `diff-cover` (Apache-2.0), pinned, and always reports as `diff-coverage`.
- **Assumed rule, pending §12** *(ours)*: red when a changed code file has measurable changed lines and none was executed, or is missing from the report. Green when no changed file is code.
- **The service's rule is built in** *(ours)*: `diff-coverage` must be `success` for "would auto-merge", listed in `require` or not. Missing is `coverage-unknown`; anything else `coverage-red`. It never changes the tier.

**3.6 Auto-merge, report only.** One pure function, `autoMergeReport`, called when the tier is chosen and again at merge.
- It returns `{would, blockers[]}`; `would` needs no blocker. Blockers: `no-auto-merge-tier`, `not-approve-merge`, `app-not-listed`, `path-outside`, `too-many-lines`, `required-status-missing`, `required-status-not-green`, `verify-not-pass`, `coverage-unknown`, `coverage-red`, `agent-raised`, `not-a-run`, `diff-truncated`, `data-unavailable`.
- Its inputs are service-computed facts, plus the `factory/verify` status, which can add a blocker and remove none.
- **Nothing merges.** `TIERS` and the `runs.tier` check keep two values. The merge path is v0.1's: the owner's approval on the head. `AUTO_MERGE_MODE = 'report-only'` is a constant with no config or flag behind it.
- **Seen in** `status`, the log, and the digest: `would: n of m`, counts per blocker, and how many `would` changes later got "changes requested", a fix step or a revert. Not on the pull request *(ours)*.

## 4. Changes per package

Paths under `core/` unless they start with `packs/`. `sandbox-poc`, `launcher`, `telemetry-otlp` and `spec/schemas` do not change.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts`, `packages/store/migrations` | §5, §6 |
| `packages/spec/src/subset-table.ts` | `ceilings.{maxRaisedPerDay, maxOpenRaised}` inert → enforced; `ceilings.tools` refused → enforced for the name `raise`; `mergeTiers.autoMerge` refused → new class `report-only` |
| `packages/service/src` | New `raise/**` and `gates/automerge*.ts`; changes in `{review,intake,onboard}/**` and `observe/digest*.ts` |
| `packs/core` | `skills/raise/SKILL.md`; `raise` in the implementer's `tools`; `templates/ci/{code-health,diff-coverage}/**` |
| `mcp`, `harness-claude`, `forge-github`, `cli`, `slack`, `store/src`, `e2e`, `scripts` | §8 |

## 5. Contract deltas (wave A, one agent, applied first)

All additive to `api` as extended by v0.4 §5.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `raise.ts` (new) | `RaiseInputSchema`, `EvidenceSchema` (3.2), `RAISE_REFUSALS` (`not-allowed`, `raise-paused`, `one-per-run`, `bad-app`, `hidden-text`, `key-blocked`, `cap-per-day`, `cap-open`), `EVIDENCE_STATES`, `CLOSE_REASONS`, `KEY_BLOCK_DAYS`, `RAISED_EXPIRY_DAYS = 14`, `RAISE_DEFAULTS = {perDay: 2, open: 3}` |
| `states.ts` | `AUTO_MERGE_BLOCKERS` (3.6); `AUTO_MERGE_MODE = 'report-only' as const`; `ITEM_ORIGINS`; `CODE_HEALTH_STATUS`, `DIFF_COVERAGE_STATUS`. `RUN_TEXT_KINDS` gains `raised`. `TIERS` unchanged |
| `config.ts` | `EffectivePolicy.autoMerge: {apps: string[] \| null; paths: string[]; maxLines: number; require: string[]} \| null`; `ceilings` gains `maxRaisedPerDay`, `maxOpenRaised`, `tools`. `EffectiveLane.agentTools: string[]` |
| `events.ts` | `raise.admitted {evidence, private, occurrence}`, `raise.refused {check}`, `raise.cap_hit {cap}`, `evidence.checked {kind, result}`, `raise.closed {reason}`, `automerge.report {would, blockers[], at: 'tier' \| 'merge'}`. Codes and counts only |
| `export.ts` | `EXPORT_MAP` entries for the six; `raise.cap_hit` is a `guardrail` span |
| `actions.ts` | New `close {key, reason}`, all doors, `mutates: true`. `status` rows gain `wouldAutoMerge`, `autoMergeBlockers`, `origin`, `evidence`, `occurrences`. `DigestView` gains `raised[]` (per agent) and `autoMerge {would, total, byBlocker[], laterChanged}`. Errors: `not-agent-raised`, `already-decided` |
| `mcp.ts` | `RaiseSink.raise(tokenHash, input)` → `{key} \| {refused}`; `McpDoorOptions.raises` |
| `store.ts` | `admitRaise`, `addOccurrence`, `raiseCounts`, `setEvidence`, `closeRaised`, `expireRaised`, `setAutoMergeReport`, `raisedDigestRows` |

**`packages/seams/src/`**
```ts
interface BranchRules { /* v0.1's four */ requiredChecks: string[] | null }   // null: the forge does not say, a gap
```
No new `Forge` method. `FakeForge` gains a `mergeGuard` that throws when `merge` is called on a head with no owner approval. `fake-claude` gains a `raise` case.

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

One forward-only migration; the prefix is provisional.
```
20261204000000000_gates.sql
  work_items:  origin text NOT NULL DEFAULT 'person' CHECK (origin IN ('person','agent'))
               requester_id, requester_login: NULL allowed; CHECK (origin = 'agent' OR requester_id IS NOT NULL)
               raised_by text NULL, raised_run_id uuid NULL REFERENCES runs, dedupe_key text NULL,
               private boolean NOT NULL DEFAULT false, evidence text NULL, occurrences int NOT NULL DEFAULT 1,
               close_reason text NULL, closed_at timestamptz NULL, regression_of uuid NULL REFERENCES work_items
               CHECK ((origin = 'agent') = (raised_by IS NOT NULL AND raised_run_id IS NOT NULL AND dedupe_key IS NOT NULL))
               UNIQUE (raised_run_id)                                   -- one raise per run
               UNIQUE (app, dedupe_key) WHERE state IN ('created','triaged','queued','running','in_review')
               TRIGGER: origin never changes; private never goes true -> false
  raise_occurrences: work_item_id, run_id, at; PRIMARY KEY (work_item_id, run_id)
  runs:        would_auto_merge boolean NULL, auto_merge_blockers text[] NULL
  run_text:    kind CHECK gains 'raised'
```
Caps and blocks are counted on read. `runs.tier` keeps its two-value check.

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.4 §7 and are provisional.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 38 | An agent-raised item starts no run except triage until a person accepts, and its fix never auto-merges (agent requests 1, 2) | `origin`; accept is CLI-only; the `agent-raised` blocker | Unit: no trigger or `retry` queues it. E (av) |
| 39 | Raise caps hold with no skill loaded | 3.1 order; counts read in the admitting transaction; the unique indexes | Table per check. Concurrent raises at the cap admit exactly the remainder. `0` refuses all. An occurrence uses no cap. E (aw) |
| 40 | Evidence is re-run, never believed | 3.2; the label is set only by the check | Unit per kind and exit code; an `unverified` item is in no row or post. E (ax) |
| 41 | Raised text is data | Mask and hidden-text scan; the fix starts from the accepted brief | Canary: raised text is in no argv, file, log row or span |
| 42 | **A model can raise a change to more review, never lower it** | `tier` and `autoMergeReport` take no model output but the verify status; `private` and `origin` are one-way in the database | Property test: for fixed facts, every verify outcome gives a blocker set ⊇ the `pass` set and never a lower tier. A green status outside `require`, such as a vendor's approval (decision 45), removes no blocker. `private = false` is refused |
| 43 | **Report-only never merges** | No `auto-merge` in `TIERS` or the column check; one `merge` call site behind the owner's approval; `AUTO_MERGE_MODE` has no setter | Type test on `TIERS`. `mergeGuard` in all e2e. `forge.merge(` appears once in the service source. E (az) |
| 44 | The ratchet fails closed and cannot be moved from the change | `compare.mjs`; config from the merge base | Fixture repos. Red: a rule's head count above base; a new rule above 0; one rule down and another up; an added suppression; a tool crash, unparsable output or no base. Green: equal or lower; nothing relevant changed. A head that edits the config or `package.json` changes no result |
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
| **V5-6** Raise | `packages/service/src/raise/**` | 3.1 to 3.3 | V5-0 | inv-38 to inv-41 on fakes |
| **V5-7** Gates and review | `packages/service/src/{gates,review}/**` | `autoMergeReport`; the two call points | V5-0 | inv-42, 43, 45, 46: one test per blocker |
| **V5-8** Intake and onboard | `packages/service/src/{intake,onboard}/**` | Agent-origin items; gaps | V5-0 | Accept sets the requester once. No rendered Policy holds `autoMerge.apps` |
| **V5-9** Digest | `packages/service/src/observe/digest*.ts` | Number 8; the two blocks | V5-0 | Table tests; "not measured" with no check |
| **V5-10** Pack | `packs/core/**` (not `package.json`) | The `raise` skill; both CI templates and fixtures | V5-0; S5 | Pack lint. inv-44 and the inv-46 job fixtures. `actionlint` |
| **V5-11** Wiring, e2e, runbook | `packages/service/src/{wiring,loop,health}.ts`, `e2e/**`, `scripts/**`, `README.md` | Ticks; §9; §11 | V5-1 to V5-10 | Every scenario, v0.1 to v0.5, green locally and in CI |

| Wave | Who | Rule |
|---|---|---|
| S5 | The owner, and the diff-coverage design (§12) | Results in `core/spikes/s5/RESULTS.md` before V5-0 |
| A | V5-0 | Merged by the owner before wave B |
| B | V5-1 to V5-10, in parallel | Cross-module calls go through `context.ts` |
| C | V5-11 | Fixes go back to the owning package |
| D | The owner's manual run (§10) | Closes v0.5 |

## 9. End-to-end scenarios

After v0.4's (an) to (au), on the fakes with real Postgres:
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
3. One real agent-raised item went from raise to merged fix through `factory accept`. One real `docs/**` change was reported `would` and merged by the owner's approval.
4. S5 is recorded. A run-log query over `merge.decision` shows no merge without the owner's approval.

## 11. What stays manual

- Committing both workflows and their config under `.github/` in each app repo (the App has no `workflows` permission), and pinning tool versions.
- Setting `code-health` as a required status and the bypass list, where the forge plan allows.
- Merging the Policy change that adds `code-health` to `require`, an `autoMerge` block for `docs/**`, and `raise` to `ceilings.tools`.
- Deciding agent-raised items; reading the would-auto-merge counts (decision 46's calibration input); turning the clone ratchet on after a month.

## 12. Spike S5 and the short design (before wave A)

| # | Question | If "no" |
|---|---|---|
| CH-1 | Does the comparison step work for Biome and jscpd on this repo, with discovery off and the base config, and how long does it take? | Over 5 minutes: only changed packages. No way to switch discovery off: not a ratchet. jscpd unclear: clones stay report-only |
| S5-2 | Can the App read the default branch's rulesets? | `requiredChecks` is `null`; the gap reads "check by hand" |
| DC-1 (design) | The diff-coverage rule: which lines count, the floor, a file absent from the report, a repo with no coverage tool | The plan's assumed rule (3.5) stands; a repo with no coverage keeps `coverage-unknown` |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | `diff-coverage` as a built-in rule, or only a name the Policy lists in `autoMerge.require` (business T3's wording) | Built in: decision 44 says "never", and a forgotten line must not open the door (value 5). Confirm before v0.7 |
| 2 | Showing "would auto-merge" on the pull request | No: `status` and the digest only, so the review is not biased and the comparison in decision 46 stays clean |
| 3 | The command check proves "runs and fails", not "the finding is true" | Accept; a person still reads the brief |
| 4 | The evidence script runs in the PoC VM, which holds the login (decision 55) | Accept inside decision 47's scope: the agent that wrote it ran there already. Revisit with v0.6 |
| 5 | `private` cannot be cleared in v0.5 | Keep one-way until levels exist (v0.8) |
| 6 | Private items never expire, but v0.4 deletes their text after 30 days | Keep both: the item, key and count stay |
| 7 | The other *(ours)* choices; v0.6 before v0.5 | Keep. Only call 4 changes with v0.6 |
