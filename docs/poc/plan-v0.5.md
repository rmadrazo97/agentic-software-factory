# v0.5 Gates build plan

> **Status: v1 — 2026-11-30.** It extends the [v0.1 plan](plan.md) ("v0.1 §n"), and the [v0.2](plan-v0.2.md), [v0.3](plan-v0.3.md) and [v0.4](plan-v0.4.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md) (v0.5), [agent requests](../agent-requests/README.md), [code health](../code-health/README.md), the [spec](../factory-as-code/README.md) (merge tiers, built-in lists), [security](../security/README.md) (Solo default, invariant 3), [business](../business/README.md) §1 (T3) and decisions 34, 44, 45 and 46. Its own choices are marked *(ours)*; see [§13](#13-owner-choices).
>
> **Provisional numbering.** v0.4 is under review. The migration prefix, invariant numbers (38 on), scenario letters ((av) on) and pack paths follow the plans as they read today; V5-0 renumbers them against the built v0.4.

## 1. Goal and "you can now"

**Goal.** Agents may report what they find, under caps and with evidence the service re-runs. A change that makes the code worse gets full review. The owner sees which changes *would* have merged alone, and nothing merges alone.

```
#   during a build or fix step the agent may call the tool `raise` once
factory needs-you               # agent-raised briefs with checked evidence; "unverified: 2" as a count
factory close ASF-31 --reason not-worth-it     # blocks that dedupe key for 90 days
factory status ASF-27           # ... tier approve-merge · would auto-merge: no (coverage-unknown)
factory digest                  # raised per agent; number 8 (health-gate trips); would-auto-merge counts
#   in the app repo's CI: `code-health` and `diff-coverage` report on every pull request
```

## 2. Scope

| In v0.5 | Out (rung) |
|---|---|
| `raise` as a run-token MCP tool in `build` and `fix` steps; one per run; both caps; dedupe; 14-day expiry; `private` as a flag and a separate count | Scans and cleanup campaigns on a `schedule` trigger, `migrate` sweeps (open: "is a home desktop a server"; v1.x). Factory-change proposals with a patch. Near-duplicate suggestions |
| The evidence re-run: a command, a run ID, a quoted path | Trigger-event IDs (`alert`, `ci-failure`: v1.x). Pages for a private raise (v0.8) |
| `code-health` in `mergeTiers.*.require`: the job template, the comparison step (spike CH-1), the onboarding gap lines, heartbeat number 8 | Architecture and dead-code ratchets; OpenRewrite; a forge required status set by the service (a person sets it, §11) |
| The `diff-coverage` job template, after its short design (§12) | Coverage read from anything but a CI status (v0.1 D3 stands) |
| The auto-merge **report**: `mergeTiers.autoMerge` is read, "would auto-merge" is recorded with its blockers | A merge with no human, on any path, by any switch. Dependency-update triggers. Levels; clearing `private` (v0.8) |

**New surface, counted (value 1).** One agent tool (`raise`); one action (`close`); one seam method; one migration; one service module (`raise`) and one pure function; six log events; two CI job templates. No new `.factory/` field: four leaves move in the subset table. No `auto-merge` value joins `TIERS`.

## 3. How each part works

**3.1 `raise`.** A second tool on the run-token MCP endpoint, beside `get_step_input`.
1. The harness lists `mcp__factory__raise` for `build` and `fix` only when the effective agent's `tools` holds `raise` and `ceilings.tools` allows it. Triage and verify never get it.
2. Input: `{app, title ≤ 120, text ≤ 4000, dedupeKey, private, evidence?, sources[≤ 5]}`. The service stamps `raisedBy` (the agent name) and the run from the token; the tool takes neither.
3. Checks, in order; each refusal is a code and one log row: token and running step; tool allowed; `raise-paused` (`maxRaisedPerDay: 0`); `one-per-run`; app known and `request` allowed on it; hidden text; dedupe (3.3); `maxRaisedPerDay` for that agent; `maxOpenRaised`. A cap refusal writes `raise.cap_hit {cap}`.
4. An admitted raise is a `work_items` row with `origin = 'agent'` and no requester. Text is masked and stored as `run_text` kind `raised`. The agent gets back `{key}` or the code, nothing else.
5. The item then follows v0.1 intake: the evidence check (3.2), triage (no tools), a draft brief. **Only `factory accept` on the CLI starts a run** (decision 24); the accepter becomes requester. Its pull request is never reported as "would auto-merge" (3.6).

**3.2 Evidence re-run.** A fixed check of the `raise` module, never a run, one at a time, stopped by pause and kill.

| Kind | Check | `checked` when |
|---|---|---|
| `command {script ≤ 4000}` | A fresh sandbox at the app's protected head; `sh -e` on the script, 5-minute limit *(ours)*, no harness, output discarded | Exit code 1 to 125. `0`, `126`, `127`, a signal or a timeout is `unverified` |
| `run {runId}` | The run log | The run exists, is not the raiser's own, and holds a `failed` or `refused` row |
| `quote {path, commit, quote ≤ 500}` | `Forge.readFile` at that commit, which must be on the default branch | The quote is found verbatim |

No evidence, or a failed check, labels the item `unverified`. It is still admitted and triaged; `needsYou` and the digest never give it a row, only the count that v0.4 already prints.

**3.3 Dedupe, caps, expiry.**
- The key is opaque: 1 to 200 printable characters. A match on an **open** item adds an occurrence (count and run link) and uses no cap. On a **closed** item inside its block (`wrong`, `not-worth-it`, `duplicate`: 90 days; `later`: 14) it is refused `key-blocked`. On a **merged** item it opens a new item with `regression_of`.
- `maxRaisedPerDay` counts admitted raises per agent name per UTC day. `maxOpenRaised` counts agent items in `created` or `triaged`. Private items count against the same numbers in their own tally. Built-in defaults are Solo's: 2 and 3.
- `close {key, reason}` is a new action on all three doors, for undecided agent-raised items only. A daily tick closes non-private ones older than 14 days as `expired` (no block).

**3.4 Code health.** The gate is client CI; the service adds no judgement.
1. **Template** `packs/core/templates/ci/code-health/`: `workflow.yml` (no path filter, always reports), `compare.mjs` (Node, no dependency), and example configs. The owner copies them to `.github/workflows/code-health.yml` and `.github/code-health/`.
2. **`compare.mjs`** checks out the merge base in a `git worktree`, runs each pinned tool on base and head with the config **from the merge base** *(ours)* and discovery off, parses counts per rule, prints base → head, and exits non-zero under the fail rules of inv-44. Ring 0 ships adapters for Biome (warnings and suppressions per rule) and jscpd; clones are report-only for a month (Solo default).
3. **Service.** `code-health` is an ordinary name in `approveMerge.require` and `autoMerge.require`, added by the owner's merged Policy change. Missing, pending, neutral or red gives full review through v0.1's tier function, unchanged.
4. **Onboarding.** `OnboardReport.gaps` gains `code-health-job-missing`, `code-health-not-required` and `diff-coverage-missing`. The service-written Policy text adds `code-health` to `require` only when the job exists, and never writes `autoMerge.apps`.
5. **Number 8** is computed on read from check runs named `code-health` on each pull request's final head; a merge while failed is marked. No such check in the window reads "not measured".

**3.5 Diff coverage (decision 44, after v0.1 D3).** D3 stays the only source: a status the repo's own CI posts, else `unknown`. v0.5 adds the job that posts it and the rule that reads it.
- **Template** `packs/core/templates/ci/diff-coverage/`: a workflow that takes the test job's lcov or Cobertura file and runs `diff-cover` (Apache-2.0), pinned, config under `.github/diff-coverage/`. It always reports as `diff-coverage`.
- **Assumed rule, pending §12** *(ours)*: red when a changed file matched by the config's `code` globs has measurable changed lines and none was executed, or is missing from the report. Green with the note `no-code-lines` when no changed file is code.
- **The service's rule is built in** *(ours)*: `diff-coverage` must be `success` for "would auto-merge", whether or not `autoMerge.require` lists it. Missing is `coverage-unknown`; anything else is `coverage-red`. It never changes the tier.

**3.6 Auto-merge, report only.** One pure function, `autoMergeReport`, called where `tier.chosen` is written and again at merge.
- It returns `{would, blockers[]}`. `would` is true only with no blocker: `no-auto-merge-tier`, `not-approve-merge` (the tier is full review, whatever the reason), `app-not-listed`, `path-outside`, `too-many-lines`, `required-status-missing`, `required-status-not-green`, `verify-not-pass`, `coverage-unknown`, `coverage-red`, `agent-raised`, `not-a-run` (session pull requests), `diff-truncated`, `data-unavailable`.
- Its inputs are service-computed facts. The only model-derived input is the `factory/verify` status, which can add a blocker and remove none.
- **Nothing merges.** `TIERS` and the `runs.tier` check keep two values. The merge path is v0.1's: the owner's approval on the head, then `merge`. `AUTO_MERGE_MODE = 'report-only'` is a constant with no config, environment or flag behind it.
- **Seen in** `status`, the digest (`would: n of m`, counts per blocker, and of the `would` ones how many later got "changes requested", a fix step or a revert) and the log (`automerge.report`). It is **not** written on the pull request *(ours)*: the reviewer should not be told the answer.

## 4. Changes per package

Paths under `core/` unless they start with `packs/`. `sandbox-poc`, `launcher`, `telemetry-otlp` and `spec/schemas` do not change.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts` | §5 |
| `packages/store` | Migration (§6); the queries of §5 |
| `packages/spec` | `src/subset-table.ts`: `ceilings.{maxRaisedPerDay, maxOpenRaised}` inert → enforced; `ceilings.tools` refused → enforced for the name `raise`; `mergeTiers.autoMerge` refused → new class `report-only`. `src/{resolve,combine,onboard}/**` |
| `packages/mcp`, `packages/harness-claude` | The `raise` tool on the run-token endpoint; `mcp__factory__raise` in the closed argv set |
| `packages/forge-github` | `requiredChecks(repo)` |
| `packages/cli`, `packages/slack` | `close`; the new fields. Slack shows private items as a count |
| `packages/service` | New `src/raise/**`; `src/gates/automerge*.ts`; changes in `src/{review,intake,onboard}/**` and `src/observe/digest*.ts` |
| `packs/core` | `skills/raise/SKILL.md`; `raise` in the implementer's `tools`; `templates/ci/{code-health,diff-coverage}/**` |
| `scripts/`, `README.md`, `e2e` | Runbook for §11; §9 |

## 5. Contract deltas (wave A, one agent, applied first)

All additive to `api` as extended by v0.4 §5.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `raise.ts` (new) | `RaiseInputSchema`, `EvidenceSchema` (3.2), `RAISE_REFUSALS` (`not-allowed`, `raise-paused`, `one-per-run`, `bad-app`, `hidden-text`, `key-blocked`, `cap-per-day`, `cap-open`), `EVIDENCE_STATES`, `CLOSE_REASONS`, `KEY_BLOCK_DAYS`, `RAISED_EXPIRY_DAYS = 14`, `RAISE_DEFAULTS = {perDay: 2, open: 3}` |
| `states.ts` | `AUTO_MERGE_BLOCKERS` (3.6); `AUTO_MERGE_MODE = 'report-only' as const`; `ITEM_ORIGINS = ['person', 'agent']`; `CODE_HEALTH_STATUS = 'code-health'`, `DIFF_COVERAGE_STATUS = 'diff-coverage'`. `RUN_TEXT_KINDS` gains `raised`. `TIERS` unchanged |
| `config.ts` | `EffectivePolicy.autoMerge: {apps: string[] \| null; paths: string[]; maxLines: number; require: string[]} \| null`; `ceilings` gains `maxRaisedPerDay`, `maxOpenRaised`, `tools`. `EffectiveLane.agentTools: string[]` |
| `events.ts` | `raise.admitted {evidence, private, occurrence}`, `raise.refused {check}`, `raise.cap_hit {cap}`, `evidence.checked {kind, result}`, `raise.closed {reason}`, `automerge.report {would, blockers[], at: 'tier' \| 'merge'}`. Codes and counts only |
| `export.ts` | `EXPORT_MAP` entries for the six; `raise.cap_hit` is a `guardrail` span at `WARNING` (telemetry) |
| `actions.ts` | New `close {key, reason}`, all doors, `mutates: true`. `status` rows gain `wouldAutoMerge`, `autoMergeBlockers`, `origin`, `evidence`, `occurrences`. `DigestView` gains `raised[]` (per agent) and `autoMerge {would, total, byBlocker[], laterChanged}`. Errors: `not-agent-raised`, `already-decided` |
| `mcp.ts` | `RaiseSink.raise(tokenHash, input)` → `{key} \| {refused}`; `McpDoorOptions.raises` |
| `store.ts` | `admitRaise`, `addOccurrence`, `raiseCounts`, `setEvidence`, `closeRaised`, `expireRaised`, `setAutoMergeReport`, `raisedDigestRows` |

**`packages/seams/src/`**
```ts
interface Forge { /* unchanged */ requiredChecks(repo: Repo): Promise<string[] | null> }   // null: unreadable, a gap
```
`FakeForge` gains it, and a `mergeGuard` that throws when `merge` is called on a head with no owner approval (on in every e2e run). `fake-claude` gains a `raise` case; `fixtures/claude/success-build-raise.json`.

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
Caps and blocks are counted on read from `work_items`. `runs.tier` keeps its two-value check.

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.4 §7 and are provisional.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 38 | An agent-raised item starts no run except triage until a person accepts (agent requests 1) | `origin` column; the worker claims only accepted briefs; accept is CLI-only | Unit: no trigger or `retry` queues it. E (av) |
| 39 | Raise caps hold with no skill loaded | 3.1 order; counts read in the admitting transaction; the unique indexes | Table per check. Concurrent raises at the cap admit exactly the remainder. `maxRaisedPerDay: 0` refuses all. An occurrence uses no cap. Private noise cannot fill the public tally, nor the reverse. E (aw) |
| 40 | Evidence is re-run, never believed | 3.2; the label is set only by the check | Unit per kind and exit code; the raiser's own run ID is `unverified`; an `unverified` item is in no `needsYou` row or post. E (ax) |
| 41 | Raised text is data | Mask and hidden-text scan at admission; text reaches triage only as its input; the fix starts from the accepted brief | Canary: raised text is in no argv, file, log row or span |
| 42 | **A model can raise a change to more review, never lower it** | `tier` and `autoMergeReport` take no model output but the verify status; `private` and `origin` are one-way in the database | Property test: for fixed facts, every verify outcome gives a blocker set ⊇ the `pass` set, and never a lower tier. A green status outside `require`, or a vendor's approval status (decision 45), removes no blocker. The trigger refuses `private = false` |
| 43 | **Report-only never merges** | No `auto-merge` in `TIERS` or the column check; one `merge` call site behind the owner's approval; `AUTO_MERGE_MODE` has no setter | Type test on `TIERS`. `mergeGuard` on in all e2e. Source test: `forge.merge(` appears once in `packages/service/src`. E (az): a `would` pull request stays open for 50 ticks |
| 44 | The ratchet fails closed and cannot be moved from the change | `compare.mjs`; config from the merge base | Fixture repos: red when any rule's head count exceeds base; when a rule is new with a count above 0; when one rule falls and another rises; when a suppression is added; when a tool crashes, prints unparsable output, or the base cannot be checked out. Green when equal or lower, and when nothing relevant changed. A head that edits `.github/code-health/` or `package.json` changes no result |
| 45 | Red or absent `code-health` is full review | v0.1's tier function with the name in `require` | Table: missing, pending, neutral, failure → `full-review`. E (ay) |
| 46 | A change whose changed lines no test runs is never "would auto-merge" (decision 44) | The built-in `diff-coverage` rule; the job's fail rules | Table: missing, pending, neutral, failure → blocker. Job fixtures: an untested file, a file absent from the report, docs only. E (ba) |
| 47 | An agent-raised fix never auto-merges (agent requests 2) | `agent-raised` blocker from `origin` | Unit; E (av) |
| 12, 15, 16 (extended) | Built-in lists still win; new events hold no text; missing data fails closed | A never-auto-merge path is full review, so `not-approve-merge`; event shapes; `data-unavailable` | Unit per reader |

## 8. Work packages

Rules as v0.1 §14 and v0.2 §8.

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V5-0** Contracts | `packages/api/**`, `packages/seams/**`, `packages/service/src/context.ts`, `packages/store/migrations/**`, throwing stubs where a widened type breaks a package | §5, §6 | v0.4 done; S5 | `tsc`, licence gate, dependency-cruiser. The migration applies over a v0.4 database with rows. Human-merged |
| **V5-1** Store | `packages/store/src/**` | §4's queries | V5-0 | inv-39 concurrency; the one-way trigger; block windows by fake clock |
| **V5-2** Spec | `packages/spec/src/**` (not `generated/`) | Subset moves, effective fields, gap lines, the `validate` note | V5-0 | The unclassified-leaf test. A pack policy can only lower either cap and shrink `tools` (inv-25) |
| **V5-3** MCP and harness | `packages/mcp/**`, `packages/harness-claude/**` | The `raise` tool; argv | V5-0 | A session token, an ended step and a triage or verify step cannot raise. Argv snapshots |
| **V5-4** Forge | `packages/forge-github/**` | `requiredChecks` | V5-0 | `forgeContract`; an unreadable ruleset is `null` |
| **V5-5** CLI and Slack | `packages/cli/**`, `packages/slack/**` | `close`; new fields | V5-0 | No post holds raised text; private is a count |
| **V5-6** Raise | `packages/service/src/raise/**` | 3.1 to 3.3 | V5-0 | inv-38 to inv-41 on fakes |
| **V5-7** Gates and review | `packages/service/src/{gates,review}/**` | `autoMergeReport`; the two call points | V5-0 | inv-42, 43, 45, 46, 47: one test per blocker |
| **V5-8** Intake and onboard | `packages/service/src/{intake,onboard}/**` | Agent-origin items; gaps | V5-0 | Accept sets the requester once. No rendered Policy holds `autoMerge.apps` |
| **V5-9** Digest | `packages/service/src/observe/digest*.ts` | Number 8; the two blocks | V5-0 | Table tests; "not measured" with no check |
| **V5-10** Pack | `packs/core/**` (not `package.json`) | The `raise` skill; both CI templates and fixtures | V5-0; S5 | Pack lint. inv-44 and the inv-46 job fixtures. `actionlint` |
| **V5-11** Wiring, e2e, runbook | `packages/service/src/{wiring,loop,health}.ts`, `e2e/**`, `scripts/**`, `README.md` | Ticks; §9; §11 | V5-1 to V5-10 | Every scenario, v0.1 to v0.5, green locally and in CI |

| Wave | Who | Rule |
|---|---|---|
| S5 | The owner, and the diff-coverage design (§12) | Results in `core/spikes/s5/RESULTS.md` before V5-0 |
| A | V5-0 | Merged by the owner before wave B |
| B | V5-1 to V5-10, in parallel | Cross-module calls go through `context.ts`, stubbed in unit tests |
| C | V5-11 | Fixes go back to the owning package |
| D | The owner's manual run (§10) | Closes v0.5 |

## 9. End-to-end scenarios

After v0.4's (an) to (au), on the fakes with real Postgres:
- **(av)** A build step raises with a failing script. The item is `checked`, triaged, in `needsYou`; no run exists. `factory accept` starts one; its pull request reports `agent-raised` and merges only on approval.
- **(aw)** Caps: a second raise in one run, a third in a day, and a fourth open item are each refused with their code and one `raise.cap_hit`. A repeat key adds an occurrence. `close --reason wrong` blocks the key; day 91 admits it.
- **(ax)** A raise with `exit 0` evidence and one with none: both `unverified`, the digest says `unverified: 2` and shows no row. Day 15: both `expired`; a private one stays.
- **(ay)** `code-health` red, then absent: full review each time. The owner merges over red; number 8 counts one trip, marked.
- **(az)** A `docs/**` change, all checks green: `would auto-merge: yes` in `status` and the digest; no merge call for 50 ticks; the owner approves and it merges.
- **(ba)** The same change with `diff-coverage` missing, red, and with one file outside `docs/**`: `coverage-unknown`, `coverage-red`, `path-outside`.
- **(bb)** Verify answers `concerns` on a green docs change: `verify-not-pass`. A change to `AGENTS.md` under `autoMerge.paths: ['**']`: full review, `not-approve-merge`.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. On ring 0 (the roadmap's exit):
   - **A red `code-health` forces full review**: one real pull request that adds a lint warning shows `required-status-not-green`.
   - **A change whose changed lines no test runs is never reported as "would auto-merge"**: one real code change with no test, and one in a repo without the job.
   - **A raise past its cap is refused**: a third real raise in a day returns `cap-per-day`, with its `guardrail` span in Langfuse.
3. One real agent-raised item went from raise to merged fix through `factory accept`. One real `docs/**` change was reported `would` and merged by the owner's approval.
4. Spike CH-1 and the diff-coverage design are recorded. The subset table shows the four moved leaves.
5. The service has made no merge without the owner's approval since the rung began (a run-log query over `merge.decision`).

## 11. What stays manual

- Committing both workflows and their config under `.github/` in each app repo (the App has no `workflows` permission), and pinning tool versions.
- Setting `code-health` as a required status and the bypass list, where the forge plan allows.
- Merging the Policy change that adds `code-health` to `require`, an `autoMerge` block for `docs/**`, and `raise` to `ceilings.tools`.
- Deciding agent-raised items; reading the would-auto-merge counts (decision 46's calibration input); turning the clone ratchet on after a month.

## 12. Spike S5 and the short design (before wave A)

| # | Question | If "no" |
|---|---|---|
| CH-1 | Does the comparison step work for Biome on this repo, with discovery off and the base config, and how long does it take? | Over 5 minutes: lint only changed packages on the base. Discovery cannot be switched off: that tool is not a ratchet |
| CH-1b | Does jscpd's from-ref mode report only new clones? | Clones stay report-only |
| DC-1 (design) | The diff-coverage rule: which lines count, the floor, a file absent from the report, a repo with no coverage tool | The plan's assumed rule (3.5) stands; a repo with no coverage keeps `coverage-unknown` |
| S5-3 | Can the App read the default branch's rulesets? | `requiredChecks` returns `null`; the gap reads "check by hand" |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | `diff-coverage` as a built-in rule, or only a name the Policy lists in `autoMerge.require` (business T3's wording) | Built in: decision 44 says "never", and a forgotten line must not open the door (value 5). It gates only the report today; confirm before v0.7 |
| 2 | Showing "would auto-merge" on the pull request | No: `status` and the digest only, so the review is not biased and the comparison in decision 46 stays clean |
| 3 | The command check proves "runs and fails", not "the finding is true" | Accept; a person still reads the brief. The digest names the evidence kind |
| 4 | The evidence script runs in the PoC VM, which holds the login (decision 55) | Accept inside decision 47's scope: the agent that wrote it ran there already. Revisit with v0.6 |
| 5 | `private` cannot be cleared in v0.5 | Keep one-way; at Solo it hides nothing from the only reader. Add clearing with levels (v0.8) |
| 6 | Private items never expire, but v0.4 deletes their text after 30 days | Keep both: the item, key and count stay; the owner re-reads the source. Decide before day 30 of the first private item |
| 7 | The other *(ours)* choices (config from the merge base, raising in `build` and `fix` only, the 5-minute limit); v0.6 before v0.5 | Keep. This plan needs nothing from v0.6; call 4 is the only part v0.6 changes |
