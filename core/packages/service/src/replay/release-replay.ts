// VENDORED: a copy of `packages/release/src/replay.ts` at v08-wave-a b33e1d1 (git blob 36358adf),
// changed only in its one import line. `@asf/release` is not a dependency of the service in this
// tree; V8-0 adds it (ahead-v08-release.md §1), and then this file is deleted and the replay module
// imports the same names from `@asf/release`. Do not edit it here.
//
// `replay --runner <name>` planning and scoring as pure functions (plan-v0.8 3.6; agents "Scoring:
// replay"; cost "Benchmarks"). V8-10 (`service/src/replay/**`) reads the run log into
// `ReplayCandidate`s, stores the plan's set, hands each run to `StepExecutor` after
// `checkReplayRun`, and feeds the grader's results to `scoreReplay`. Rules:
// - The set is fixed first: the newest merged items of 30 days with an accepted brief and merged
//   test files; private and cancelled items left out. Same inputs give the same plan and set ID.
// - Read-only by type: every run has no work item, no publish, no `raise`, no branch; the grader
//   has no model and `egress: none`. A run that says otherwise is refused (inv-80).
// - Inputs that expired (the brief's retention ended or its stored body is gone) or changed (the
//   stored body no longer hashes to the accepted snapshot) are refused, at planning and again just
//   before each run starts.
// - At most 200 runs per set (items × 3 × 2 runners); a bigger request is refused, not trimmed.
// - Replays wait behind live work and queue at 80% of the monthly budget.

import { createHash } from 'node:crypto';
import {
  AppNameSchema,
  canonicalJson,
  forbiddenClass,
  hasHiddenPathCodePoint,
  matchAny,
  pathSegments,
  Sha256HexSchema,
  ShaSchema,
  TimestampSchema,
  UuidSchema,
} from '@asf/api';
import { z } from 'zod';
import { type ReleaseLevel as Level, TrackerKeySchema } from './proposed-ids.js';

export const REPLAY_WINDOW_DAYS = 30;
export const REPLAY_REPEATS = 3;
export const REPLAY_MAX_RUNS = 200;
/** Under ten compared items the table is advisory; under five, keep the pin (agents). */
export const REPLAY_ADVISORY_BELOW = 10;
export const REPLAY_KEEP_PIN_BELOW = 5;
/** Cost: from 80% of the monthly budget replay runs queue. */
export const REPLAY_BUDGET_QUEUE_AT = 0.8;

const DAY_MS = 86_400_000;
export const RunnerNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** One merged item as the run log holds it. */
export interface ReplayCandidate {
  readonly key: string;
  readonly app: string;
  readonly agent: 'implementer' | 'sre';
  readonly mergedAt: Date | null;
  readonly private: boolean;
  readonly cancelled: boolean;
  readonly brief: {
    readonly id: string;
    readonly status: string;
    /** The snapshot hash `accept` named. */
    readonly acceptedSha256: string;
    /** The hash of the body as stored now; null when the body is gone. */
    readonly storedSha256: string | null;
    readonly expiresAt: Date;
  } | null;
  /** `factory.app_commit` the original run started from. */
  readonly appCommit: string | null;
  /** The merge commit that holds the merged test files. */
  readonly mergeCommit: string | null;
  readonly mergedTestFiles: readonly string[];
}

export interface ReplayRequest {
  readonly runner: string;
  readonly incumbent: string;
  /** Registered runners and their per-run dollar limit. */
  readonly runners: Readonly<Record<string, { readonly maxBudgetUsd: number }>>;
  /** The caller's level, read now; replay needs Ship. */
  readonly callerLevel: Level | null;
  /** Items wanted (defaults per size: 10, 20, 30). */
  readonly setSize: number;
  /** Apps in scope; null for every app the caller may read. */
  readonly apps: readonly string[] | null;
  /** `dataBoundaries.deny`. */
  readonly deny: readonly string[];
  readonly candidates: readonly ReplayCandidate[];
  readonly now: Date;
}

export const EXCLUSION_REASONS = [
  'malformed',
  'duplicate-key',
  'other-app',
  'private',
  'cancelled',
  'not-merged',
  'outside-window',
  'no-accepted-brief',
  'inputs-expired',
  'brief-changed',
  'no-merged-tests',
  'test-in-denied-path',
  'unsafe-test-path',
  'over-set-size',
] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export type PlanRefusal =
  | 'caller-not-ship'
  | 'bad-runner-name'
  | 'unknown-runner'
  | 'same-runner'
  | 'bad-runner-limit'
  | 'bad-set-size'
  | 'set-too-large'
  | 'no-items'
  | 'clock-invalid';

export const ReplayItemSchema = z
  .object({
    key: TrackerKeySchema,
    app: AppNameSchema,
    agent: z.enum(['implementer', 'sre']),
    briefId: UuidSchema,
    briefSha256: Sha256HexSchema,
    appCommit: ShaSchema,
    mergeCommit: ShaSchema,
    testFiles: z.array(z.string().min(1)).min(1),
    inputsExpireAt: TimestampSchema,
  })
  .strict();
export type ReplayItem = z.infer<typeof ReplayItemSchema>;

/** One replay run. The literals are the read-only rule: a run that differs is not a replay run. */
export const ReplayRunSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{16}:[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}:[a-z][a-z0-9-]{0,31}:[123]$/),
    setId: Sha256HexSchema,
    trigger: z.literal('replay'),
    key: TrackerKeySchema,
    app: AppNameSchema,
    agent: z.enum(['implementer', 'sre']),
    runner: RunnerNameSchema,
    n: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    workItem: z.null(),
    publish: z.literal(false),
    raise: z.literal(false),
    branch: z.null(),
    start: z.object({ briefId: UuidSchema, briefSha256: Sha256HexSchema, appCommit: ShaSchema }).strict(),
    deny: z.array(z.string()),
    maxBudgetUsd: z.number().positive(),
    grade: z
      .object({
        model: z.null(),
        egress: z.literal('none'),
        fromCommit: ShaSchema,
        addFiles: z.array(z.string().min(1)).min(1),
      })
      .strict(),
    inputsExpireAt: TimestampSchema,
  })
  .strict();
export type ReplayRun = z.infer<typeof ReplayRunSchema>;

export interface ReplayPlan extends ReplaySet {
  readonly setId: string;
  readonly runs: readonly ReplayRun[];
  /** Printed first: every run at its runner's dollar limit. */
  readonly worstCaseUsd: number;
  /** The earliest expiry among the set's inputs; past it, the set's remaining runs are refused. */
  readonly expiresAt: string;
  readonly advisory: boolean;
  readonly tooFewItems: boolean;
  readonly excluded: readonly { readonly key: string; readonly reason: ExclusionReason }[];
}

export type PlanResult =
  | { readonly ok: true; readonly plan: ReplayPlan }
  | { readonly ok: false; readonly refused: readonly PlanRefusal[] };

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const cents = (usd: number): number => Math.round(usd * 100);

function exclusion(c: ReplayCandidate, req: ReplayRequest): ExclusionReason | null {
  if (
    !TrackerKeySchema.safeParse(c.key).success ||
    !AppNameSchema.safeParse(c.app).success ||
    (c.agent !== 'implementer' && c.agent !== 'sre')
  )
    return 'malformed';
  if (req.apps !== null && !req.apps.includes(c.app)) return 'other-app';
  if (c.private) return 'private';
  if (c.cancelled) return 'cancelled';
  if (!c.mergedAt || Number.isNaN(c.mergedAt.getTime())) return 'not-merged';
  const age = req.now.getTime() - c.mergedAt.getTime();
  if (age < 0 || age > REPLAY_WINDOW_DAYS * DAY_MS) return 'outside-window';
  const b = c.brief;
  if (b === null || b.status !== 'accepted' || !UuidSchema.safeParse(b.id).success) return 'no-accepted-brief';
  if (!Sha256HexSchema.safeParse(b.acceptedSha256).success) return 'malformed';
  if (b.storedSha256 === null || Number.isNaN(b.expiresAt.getTime()) || b.expiresAt <= req.now) return 'inputs-expired';
  if (b.storedSha256 !== b.acceptedSha256) return 'brief-changed';
  if (!c.appCommit || !c.mergeCommit) return 'inputs-expired';
  if (!ShaSchema.safeParse(c.appCommit).success || !ShaSchema.safeParse(c.mergeCommit).success) return 'malformed';
  if (c.mergedTestFiles.length === 0) return 'no-merged-tests';
  for (const p of c.mergedTestFiles) {
    if (!pathSegments(p) || hasHiddenPathCodePoint(p)) return 'unsafe-test-path';
    if (matchAny(req.deny, p)) return 'test-in-denied-path';
    if (forbiddenClass(p, []) !== null) return 'unsafe-test-path';
  }
  return null;
}

/** Fixes the replay set and its runs. Deterministic: candidate order does not matter. */
export function planReplay(req: ReplayRequest): PlanResult {
  const refused: PlanRefusal[] = [];
  if (!(req.now instanceof Date) || Number.isNaN(req.now.getTime())) return { ok: false, refused: ['clock-invalid'] };
  if (req.callerLevel !== 'ship') refused.push('caller-not-ship');
  if (!RunnerNameSchema.safeParse(req.runner).success || !RunnerNameSchema.safeParse(req.incumbent).success)
    refused.push('bad-runner-name');
  else if (req.runner === req.incumbent) refused.push('same-runner');
  const limits = [req.runner, req.incumbent].map((r) => (Object.hasOwn(req.runners, r) ? req.runners[r] : undefined));
  if (limits.some((l) => l === undefined)) refused.push('unknown-runner');
  else if (limits.some((l) => !(Number.isFinite(l?.maxBudgetUsd) && (l?.maxBudgetUsd ?? 0) > 0)))
    refused.push('bad-runner-limit');
  if (!Number.isSafeInteger(req.setSize) || req.setSize < 1) refused.push('bad-set-size');
  else if (req.setSize * REPLAY_REPEATS * 2 > REPLAY_MAX_RUNS) refused.push('set-too-large');
  if (refused.length > 0) return { ok: false, refused: [...new Set(refused)].sort() };

  const excluded: { key: string; reason: ExclusionReason }[] = [];
  const byKey = new Map<string, ReplayCandidate[]>();
  for (const c of req.candidates) byKey.set(c.key, [...(byKey.get(c.key) ?? []), c]);
  const eligible: ReplayCandidate[] = [];
  for (const [key, rows] of byKey) {
    if (rows.length > 1) {
      excluded.push({ key, reason: 'duplicate-key' });
      continue;
    }
    const c = rows[0] as ReplayCandidate;
    const why = exclusion(c, req);
    if (why) excluded.push({ key, reason: why });
    else eligible.push(c);
  }
  eligible.sort(
    (a, b) =>
      (b.mergedAt as Date).getTime() - (a.mergedAt as Date).getTime() || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  for (const c of eligible.slice(req.setSize)) excluded.push({ key: c.key, reason: 'over-set-size' });
  const chosen = eligible.slice(0, req.setSize);
  if (chosen.length === 0) return { ok: false, refused: ['no-items'] };

  const items: ReplayItem[] = chosen.map((c) =>
    ReplayItemSchema.parse({
      key: c.key,
      app: c.app,
      agent: c.agent,
      briefId: c.brief?.id,
      briefSha256: c.brief?.acceptedSha256,
      appCommit: c.appCommit,
      mergeCommit: c.mergeCommit,
      testFiles: [...new Set(c.mergedTestFiles)].sort(),
      inputsExpireAt: c.brief?.expiresAt.toISOString(),
    }),
  );
  const fixedAt = req.now.toISOString();
  const limitsUsd = {
    [req.incumbent]: (req.runners[req.incumbent] as { maxBudgetUsd: number }).maxBudgetUsd,
    [req.runner]: (req.runners[req.runner] as { maxBudgetUsd: number }).maxBudgetUsd,
  };
  const fixed: ReplaySet = {
    runner: req.runner,
    incumbent: req.incumbent,
    fixedAt,
    deny: [...req.deny],
    limitsUsd,
    items,
  };
  const setId = replaySetId(fixed);
  const runs = deriveRuns(fixed, setId);
  const worstCents = runs.reduce((a, r) => a + cents(r.maxBudgetUsd), 0);
  const expiresAt = items.map((i) => i.inputsExpireAt).sort((a, b) => Date.parse(a) - Date.parse(b))[0] as string;
  excluded.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    ok: true,
    plan: {
      ...fixed,
      setId,
      runs,
      worstCaseUsd: worstCents / 100,
      expiresAt,
      advisory: items.length < REPLAY_ADVISORY_BELOW,
      tooFewItems: items.length < REPLAY_KEEP_PIN_BELOW,
      excluded,
    },
  };
}

/** What fixes a set: everything its runs are derived from. */
export interface ReplaySet {
  readonly runner: string;
  readonly incumbent: string;
  readonly fixedAt: string;
  readonly deny: readonly string[];
  readonly limitsUsd: Readonly<Record<string, number>>;
  readonly items: readonly ReplayItem[];
}

/** The set ID: SHA-256 of the canonical set. A plan whose set was edited no longer matches it. */
export function replaySetId(s: ReplaySet): string {
  const { runner, incumbent, fixedAt, deny, limitsUsd, items } = s;
  return sha256(canonicalJson({ runner, incumbent, fixedAt, deny, limitsUsd, items }));
}

/** The runs of a stored plan whose set ID matches, or null when the set does not hash or derive. */
function safeDeriveRuns(plan: ReplayPlan): ReplayRun[] | null {
  try {
    if (replaySetId(plan) !== plan.setId) return null;
    return deriveRuns(plan, plan.setId);
  } catch {
    return null;
  }
}

/** Every run of a set, in a fixed order: item, repeat, then incumbent before candidate. */
function deriveRuns(s: ReplaySet, setId: string): ReplayRun[] {
  const runs: ReplayRun[] = [];
  for (const item of s.items) {
    for (const n of [1, 2, 3] as const) {
      for (const runner of [s.incumbent, s.runner]) {
        runs.push(
          ReplayRunSchema.parse({
            id: `${setId.slice(0, 16)}:${item.key}:${runner}:${n}`,
            setId,
            trigger: 'replay',
            key: item.key,
            app: item.app,
            agent: item.agent,
            runner,
            n,
            workItem: null,
            publish: false,
            raise: false,
            branch: null,
            start: { briefId: item.briefId, briefSha256: item.briefSha256, appCommit: item.appCommit },
            deny: [...s.deny],
            maxBudgetUsd: s.limitsUsd[runner],
            grade: { model: null, egress: 'none', fromCommit: item.mergeCommit, addFiles: item.testFiles },
            inputsExpireAt: item.inputsExpireAt,
          }),
        );
      }
    }
  }
  return runs;
}

export type RunCheck =
  | { readonly ok: true; readonly run: ReplayRun }
  | { readonly ok: false; readonly refused: 'not-read-only' | 'set-changed' | 'not-in-set' | 'inputs-expired' };

/**
 * The last check before a replay run starts. The run must be read-only by schema, belong to an
 * unedited set exactly as planned, and its inputs must not have expired since the set was fixed.
 */
export function checkReplayRun(plan: ReplayPlan, run: unknown, now: Date): RunCheck {
  const parsed = ReplayRunSchema.safeParse(run);
  if (!parsed.success) return { ok: false, refused: 'not-read-only' };
  if (replaySetId(plan) !== plan.setId || parsed.data.setId !== plan.setId)
    return { ok: false, refused: 'set-changed' };
  // Compare against runs derived from the hashed set, not the plan's stored list, which could be edited.
  const derived = safeDeriveRuns(plan);
  if (!derived) return { ok: false, refused: 'set-changed' };
  const planned = derived.find((r) => r.id === parsed.data.id);
  if (!planned || canonicalJson(planned) !== canonicalJson(parsed.data)) return { ok: false, refused: 'not-in-set' };
  if (Number.isNaN(now.getTime()) || now.getTime() >= Date.parse(parsed.data.inputsExpireAt))
    return { ok: false, refused: 'inputs-expired' };
  return { ok: true, run: parsed.data };
}

/** Replays wait behind live work and queue from 80% of the monthly budget; unknown spend queues. */
export function replayMayStart(input: {
  readonly liveWaiting: number;
  readonly budgetUsedFraction: number | null;
}): { readonly start: true } | { readonly start: false; readonly reason: 'live-work' | 'budget' | 'budget-unknown' } {
  if (!Number.isSafeInteger(input.liveWaiting) || input.liveWaiting !== 0) return { start: false, reason: 'live-work' };
  const f = input.budgetUsedFraction;
  if (f === null || !Number.isFinite(f) || f < 0) return { start: false, reason: 'budget-unknown' };
  if (f >= REPLAY_BUDGET_QUEUE_AT) return { start: false, reason: 'budget' };
  return { start: true };
}

/** A grader result for one run. Only the service's grader writes these (agents invariant 4). */
export interface ReplayResult {
  readonly runId: string;
  readonly source: 'grader';
  /** `infra`: a sandbox or install failure, shown apart and never counted as a fail. */
  readonly outcome: 'passed' | 'failed' | 'infra';
  readonly usd: number;
}

export interface RunnerColumn {
  readonly itemsPassed3of3: number;
  /** Mean dollars per run over items passed 3 of 3. */
  readonly usdPerPassedRun: number | null;
  readonly usdOnFailedItems: number;
  /** The highest single-run cost on a passed item: it sizes `maxBudgetUsd` (cost). */
  readonly highestPassedRunUsd: number | null;
  readonly infraFailures: number;
}

export interface ReplayTable {
  readonly setId: string;
  readonly runner: string;
  readonly incumbent: string;
  readonly itemsCompared: number;
  readonly columns: Readonly<Record<string, RunnerColumn>>;
  /** Items the incumbent passed 3 of 3 and the candidate did not; a person reads each. */
  readonly regressions: readonly string[];
  /** Items left out of the comparison: a missing result or an infra failure on either side. */
  readonly incomplete: readonly string[];
  readonly worstCaseUsd: number;
  readonly advisory: boolean;
  /** "No regressions in N items still allows about 1 in M" (95% bound). */
  readonly bound: string;
  /** Our default rule; a person promotes by merging, never this function. */
  readonly recommendation: 'promote' | 'keep' | 'read-regressions';
}

export type ScoreResult =
  | { readonly ok: true; readonly table: ReplayTable }
  | {
      readonly ok: false;
      readonly refused: 'not-graded-by-service' | 'unknown-run' | 'duplicate-result' | 'bad-result' | 'set-changed';
    };

export function scoreReplay(plan: ReplayPlan, results: readonly ReplayResult[]): ScoreResult {
  if (replaySetId(plan) !== plan.setId) return { ok: false, refused: 'set-changed' };
  const derived = safeDeriveRuns(plan);
  if (!derived) return { ok: false, refused: 'set-changed' };
  const runs = new Map(derived.map((r) => [r.id, r]));
  const got = new Map<string, ReplayResult>();
  for (const r of results) {
    if (r.source !== 'grader') return { ok: false, refused: 'not-graded-by-service' };
    if (!runs.has(r.runId)) return { ok: false, refused: 'unknown-run' };
    if (got.has(r.runId)) return { ok: false, refused: 'duplicate-result' };
    if (!['passed', 'failed', 'infra'].includes(r.outcome) || !Number.isFinite(r.usd) || r.usd < 0)
      return { ok: false, refused: 'bad-result' };
    got.set(r.runId, r);
  }

  const runners = [plan.incumbent, plan.runner];
  const outcomes = (key: string, runner: string) =>
    derived.filter((r) => r.key === key && r.runner === runner).map((r) => got.get(r.id));
  const infra: Record<string, number> = Object.fromEntries(runners.map((r) => [r, 0]));
  for (const r of got.values()) {
    if (r.outcome !== 'infra') continue;
    const rn = (runs.get(r.runId) as ReplayRun).runner;
    infra[rn] = (infra[rn] ?? 0) + 1;
  }

  const incomplete: string[] = [];
  const compared: string[] = [];
  for (const item of plan.items) {
    const all = runners.flatMap((rn) => outcomes(item.key, rn));
    if (all.some((r) => r === undefined || r.outcome === 'infra')) incomplete.push(item.key);
    else compared.push(item.key);
  }

  const passedAll = (key: string, runner: string) => outcomes(key, runner).every((r) => r?.outcome === 'passed');
  const columns: Record<string, RunnerColumn> = {};
  for (const rn of runners) {
    const passed = compared.filter((k) => passedAll(k, rn));
    const passedRuns = passed.flatMap((k) => outcomes(k, rn)) as ReplayResult[];
    const failedRuns = compared.filter((k) => !passedAll(k, rn)).flatMap((k) => outcomes(k, rn)) as ReplayResult[];
    const passedCents = passedRuns.map((r) => cents(r.usd));
    columns[rn] = {
      itemsPassed3of3: passed.length,
      usdPerPassedRun:
        passedCents.length === 0 ? null : Math.round(passedCents.reduce((a, b) => a + b, 0) / passedCents.length) / 100,
      usdOnFailedItems: failedRuns.reduce((a, r) => a + cents(r.usd), 0) / 100,
      highestPassedRunUsd: passedCents.length === 0 ? null : Math.max(...passedCents) / 100,
      infraFailures: infra[rn] ?? 0,
    };
  }
  const regressions = compared.filter((k) => passedAll(k, plan.incumbent) && !passedAll(k, plan.runner)).sort();
  const inc = columns[plan.incumbent] as RunnerColumn;
  const cand = columns[plan.runner] as RunnerColumn;

  let recommendation: ReplayTable['recommendation'] = 'keep';
  if (compared.length < REPLAY_KEEP_PIN_BELOW) recommendation = 'keep';
  else if (regressions.length > 0) recommendation = 'read-regressions';
  else if (cand.itemsPassed3of3 >= inc.itemsPassed3of3 + 3) recommendation = 'promote';
  else if (
    Math.abs(cand.itemsPassed3of3 - inc.itemsPassed3of3) <= 2 &&
    cand.usdPerPassedRun !== null &&
    inc.usdPerPassedRun !== null &&
    cand.usdPerPassedRun < inc.usdPerPassedRun
  )
    recommendation = 'promote';

  const n = compared.length;
  const bound =
    n === 0
      ? 'No items compared'
      : `No regressions in ${n} items still allows about 1 in ${Math.max(1, Math.round(1 / (1 - 0.05 ** (1 / n))))}`;
  return {
    ok: true,
    table: {
      setId: plan.setId,
      runner: plan.runner,
      incumbent: plan.incumbent,
      itemsCompared: n,
      columns,
      regressions,
      incomplete: incomplete.sort(),
      worstCaseUsd: derived.reduce((a, r) => a + cents(r.maxBudgetUsd), 0) / 100,
      advisory: n < REPLAY_ADVISORY_BELOW,
      bound,
      recommendation,
    },
  };
}
