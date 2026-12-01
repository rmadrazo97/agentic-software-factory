# Requests from ahead-v08-replay (`service/src/replay/**`, V8-10, built ahead)

Status: open, for V8-0 (wave A), V8-1 (store), V8-2 (spec), V8-8 (people), V8-9 (`run/**`) and V8-14
(wiring). Everything below is defined locally in `packages/service/src/replay/proposed-contract.ts`
(and `proposed-ids.ts`), and the module is built and tested against it. When V8-0 lands, delete both
files and `release-replay.ts`, and import the same names from `@asf/api`, `@asf/seams`, `@asf/release`
and `../context.js`.

Base: this branch was fast-forwarded to `0332e34` (v0.7 fix round), so `service/src/budget` (v0.7) is
real here and replay calls `Budget.mayStart` and `startClassOf` directly. The one commit on top touches
only `packages/service/src/replay/**` and this file and its notes: cherry-pick it onto whatever v0.7 /
v0.8 head the coordinator has.

## 0. Manifests (V8-0; already in `ahead-v08-release.md` §1)

- `service/package.json` dependencies gain `"@asf/release": "workspace:*"`; `service/tsconfig.json`
  references gain `{ "path": "../release" }`. Then:
  ```diff
  -// replay/release-replay.ts (vendored copy of packages/release/src/replay.ts @ b33e1d1, blob 36358adf)
  +(deleted)
  -import { checkReplayRun, planReplay, … } from './release-replay.js';
  +import { checkReplayRun, planReplay, … } from '@asf/release';
  ```
  The only change to the vendored copy is its import line (`proposed-ids.js` instead of release's own
  `proposed-contract.js`). Do not change `release` for replay: its rules are used unchanged.

## 1. `packages/api/src/states.ts`

```diff
+export const RELEASE_LEVELS = ['ship', 'build', 'propose'] as const;   // collision 2 of ahead-v0.8-merge.md
+export type ReleaseLevel = (typeof RELEASE_LEVELS)[number];
-export const RUN_TRIGGERS = ['request', 'retry'] as const;
+export const RUN_TRIGGERS = ['request', 'retry', ...EVENT_KINDS, 'replay'] as const;
+/** A replay run's grade; `infra` is shown apart, never a fail (agents "Scoring: replay"). */
+export const REPLAY_OUTCOMES = ['passed', 'failed', 'infra'] as const;
+export type ReplayOutcome = (typeof REPLAY_OUTCOMES)[number];
+export const REPLAY_END_REASONS = ['scored', 'inputs-expired', 'set-changed', 'killed'] as const;
+export type ReplayEndReason = (typeof REPLAY_END_REASONS)[number];
```
`startClassOf` already maps trigger `replay` to `background` (budget/start-class.ts); replay passes
`acceptedByLevelHolder: false` always, so a Ship caller's replay still queues at 80%.

## 2. `packages/api/src/ids.ts`

`WorkItemKeySchema` widened to `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$` (as release 3 / tracker 2).
`BuildInput.key` must accept it, since a replay run's input carries the original item's key.

## 3. `packages/api/src/actions.ts`: `replay`

```ts
replay: {
  input: z.object({ runner: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
                    set: z.string().regex(/^[0-9a-f]{64}$/).optional() }).strict(),
  output: ReplayView,
}
interface ReplayView {
  phase: 'planned' | 'running' | 'scored' | 'ended';
  setId: string; runner: string; incumbent: string; fixedAt: string;
  items: number; runs: number; graded: number;
  worstCaseUsd: number;            // the first line a door prints
  advisory: boolean; tooFewItems: boolean;
  excluded: { reason: string; count: number }[];   // planner's ExclusionReason + 'no-test-command' | 'no-build-brief'
  waiting: 'paused' | 'live-work' | 'budget' | 'month-unknown' | 'unpriced' | 'runner-gone' | null;
  ended: 'inputs-expired' | 'set-changed' | 'killed' | null;
  table: ReplayTable | null;       // release/src/replay.ts, set when scored or ended
}
```
This replaces release 6's "returns `ReplayTable` with a `phase`": the door gets one shape for the
planned view (worst case first) and the table. Behaviour: Ship level only (`forbidden`, rule `level`;
a people error is a non-member); with `set`, that set's view; else the runner's open set; else a new
set is fixed. Another runner's open set refuses `conflict` / `replay-open`. Planner refusals are
`refused` with the codes joined in `rule` (`set-too-large`, `unknown-runner`, `no-items`, …).
`ACTION_OWNERS.replay = 'replay'`; `ModuleName` gains `'replay'`.

## 4. `packages/api/src/store.ts` and the first migration (V8-1)

Plan §6 lists `replay_sets (id, runner, items jsonb, fixed_at)` and `replay_results (set_id, item,
runner, n, passed, usd)`. Proposed instead (still one migration, `20261207000000000_launch.sql`):

```sql
CREATE TABLE replay_sets (
  id          text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),   -- replaySetId(plan)
  runner      text NOT NULL,
  incumbent   text NOT NULL,
  fixed_at    timestamptz NOT NULL,
  plan        jsonb NOT NULL,          -- the whole ReplayPlan; runs are re-derived and re-hashed on read
  service_excluded jsonb NOT NULL DEFAULT '[]',
  ended_at    timestamptz NULL,
  ended       text NULL CHECK (ended IN ('scored','inputs-expired','set-changed','killed')),
  CHECK ((ended IS NULL) = (ended_at IS NULL))
);
CREATE TABLE replay_results (
  set_id      text NOT NULL REFERENCES replay_sets(id),
  plan_run_id text NOT NULL,           -- ReplayRun.id
  run_id      uuid NOT NULL REFERENCES runs(id),
  item        text NOT NULL,           -- the key
  runner      text NOT NULL,
  n           smallint NOT NULL CHECK (n BETWEEN 1 AND 3),
  outcome     text NOT NULL CHECK (outcome IN ('passed','failed','infra')),   -- was `passed boolean`
  usd         numeric(12,6) NOT NULL CHECK (usd >= 0),
  PRIMARY KEY (set_id, plan_run_id)
);
-- runs: as §6 (trigger 'replay', replay_set_id NULL, work_item_id and brief_id NULL only with it), plus
ALTER TABLE runs ADD COLUMN replay_plan_run_id text NULL;
CREATE UNIQUE INDEX runs_replay_plan_run ON runs (replay_set_id, replay_plan_run_id) WHERE trigger = 'replay';
```
Store methods (`ReplayStoreAdditions` in proposed-contract.ts, with doc comments):
```ts
replayCandidates(i: { since: Date; limit: number }): Promise<ReplayCandidateRow[]>;  // merged items, newest first
putReplaySet(plan: ReplayPlan, serviceExcluded: ServiceExclusion[]): Promise<{ created: boolean }>;
getReplaySet(setId: string): Promise<StoredReplaySet | null>;
openReplaySets(): Promise<StoredReplaySet[]>;                       // ended IS NULL, oldest first
endReplaySet(setId: string, reason: ReplayEndReason, at: Date): Promise<void>;   // first reason kept
createReplayRun(r: NewReplayRun): Promise<{ runId: string } | null>;  // runs row, state running; null on repeat
replayRunsOf(setId: string): Promise<{ planRunId: string; runId: string; state: RunState }[]>;
endReplayRun(runId: string, state: 'done' | 'failed'): Promise<void>;
putReplayResult(r: StoredReplayResult): Promise<{ added: boolean }>;
replayResults(setId: string): Promise<StoredReplayResult[]>;
```
`ReplayCandidateRow = { key, app, agent, mergedAt, private, cancelled, briefId, appCommit, mergeCommit,
mergedFiles }`: the merging run's accepted brief, `app_commit`, the merge commit and the merged PR's
changed paths (record them at merge, V8-6 "Merged at merge"); the service picks test files itself
(`isTestPath`). `createReplayRun` fixes route, tier, model and harness from `ReplayRunnerFacts` (as
v0.7 fixes them per run, inv-67), `agent`, `app`, `app_commit`, `lane` = the app's lane, `branch` = ''
(no branch). Replay rows never enter `claimNextRun` (state is `running` from creation, and the worker
must skip trigger `replay` if it ever sees one queued). `failInterrupted` may fail them on restart:
replay then records `infra` for a row with no result. The digest's replay spend (agents: "the digest
shows their spend") reads `replay_results.usd`; that line is V8-6's.

`ReplayStore` = these plus v0.7's `listRuns`, `getBrief`, `spendOf`, `withSandboxSlot`.

## 5. `service/src/context.ts`: the replay form of `RunStepRequest` (V8-0 type, V8-9 executor)

```ts
export interface ReplayStepRequest extends Omit<RunStepRequest, 'workItemId'|'input'|'kitFiles'|'writeScope'> {
  workItemId: null; runId: string; kind: 'build'; input: BuildInput; replay: ReplayRun;
}
export type AnyStepRequest = RunStepRequest | ReplayStepRequest;
interface StepExecutor { runStep(i: AnyStepRequest): Promise<RunStepResult>; … }
```
Executor obligations for the replay form (V8-9, `run/**`; replay edits nothing there):
1. Read the run row by `runId`; refuse unless `trigger = 'replay'` and `replay_set_id` = `replay.setId`.
2. Mint the run token with an MCP tool set that has no `raise` (and no other write tool); the step's
   `get_step_input` serves `input` only.
3. Check out `replay.start.appCommit` minus `replay.deny` ∪ the applied deny lists; never the merge commit.
4. Budget: step start is `mayStart(kind 'step')`; the run's meter `budgetUsd` = min(`replay.maxBudgetUsd`,
   the current ceiling); `startClass` `background`.
5. Spans carry `factory.trigger: replay`. Never call `holdLive`, `publishStep`, a forge write or `raise`.
6. Return the worktree tar (also at timeout; replay fails a timed-out run without grading it).

## 6. `ServiceContext` / wiring (V8-14)

Register `createReplay(replayDepsFromContext(ctx, extras))` as module `replay` (tick from the loop;
action `replay`). `replayDepsFromContext` takes from the context only `sandbox`, `proxy`,
`publisher.checkout`, `budget.mayStart`, `control.paused`, `clock`, `log`. `extras`:
- `store`: `ctx.store` once V8-1 lands.
- `steps`: `ctx.steps` once §5 lands.
- `people`: V8-8's level read (`ReplayPeople.levelOf(caller)`).
- `runners()`: `{ default, next? }` from the applied config (V8-2 `runners.next`) as `ReplayRunnerFacts`
  (route, tier, model ID, harness, meter mode, `maxBudgetUsd` under the ceiling, `timeoutMs`).
- `apps()`: each app's repo and baseline test command. **Open:** the plan has no stored test command;
  onboarding step 2's `OnboardReport.commands` (kind `test`) is an agent claim until the control PR
  merges. Proposed: read it from the merged control repo (`.factory/apps/<name>` or the report V8-7
  writes), never from the run's own report. An app without one is left out (`no-test-command`).
- `deny()`: `dataBoundaries.deny` ∪ `policy.deny`. `setSize()`: per size (Solo 10). `stdin(agent)`:
  the locked pack's `stdin.build`.
