// The digest's v0.8 fields (plan-v0.8 3.4, §5; V8-6) and v0.7's month line:
// - `heartbeats`: one block per app, eight rows at most, each with its count, and the miss line,
//   by `@asf/heartbeat`'s week mode over the facts `value/facts.ts` gathers (inv-74). The "before"
//   of 3, 4 and 7 comes from the committed `baseline.csv`, under the same rule IDs only.
// - `noOwner`: the no-owner rule holds (`gates/owner.ts`; unreadable facts read as "no owner").
// - `valueNote`: the newest `value.note` row (value §4: one digest line).
// - `operatorSessions`: the window's `operator.access` rows, paired (scenario (cb): two events, one line).
// - `budget`: v0.7's month at digest time (`Budget.view`), the budget queue now, the runs it
//   cancelled in the window and the notices sent in it. The month is the ledger's; number 6 reads
//   each run's dollars from one source (`value/facts.ts`'s `runUsd`), so no dollar is counted twice
//   and the two lines are never added together.
// - `mergeAuto` (decisions 68 and 75): the switch, the review-optional repos and every `merge.auto`
//   row of the window (`digest-merge-auto.ts`).
// Each part is read on its own: one that fails is left out of the view (the doors print what is
// there), logged, and never guessed as zero.
import {
  AppHeartbeatSchema,
  BUDGET_NOTICE_KINDS,
  type BudgetNoticeKind,
  type DigestView,
  type IsoWeek,
  type OperatorAccessData,
  type RunLogEntry,
} from '@asf/api';
import { visibleBlocks, weekHeartbeat } from '@asf/heartbeat';
import { pairSessions } from '@asf/operator-access';
import type { ServiceContext } from '../context.js';
import { readOwnerStatus } from '../gates/owner.js';
import { gatherFacts, teamSize } from '../value/facts.js';
import { committedBaseline } from '../value/files.js';
import { mergeAutoDigest } from './digest-merge-auto.js';

const DAY_MS = 86_400_000;
/** Week mode reads this far back: Solo's four-week window and the miss line's window before it. */
export const HEARTBEAT_FACT_WEEKS = 8;
const OPERATOR_ROWS_MAX = 200;
const LIMIT = 50_000;

export type LaunchDigestContext = Pick<
  ServiceContext,
  'store' | 'forge' | 'tracker' | 'factory' | 'clock' | 'config' | 'log' | 'budget'
>;

export type LaunchDigestFields = Pick<
  DigestView,
  'heartbeats' | 'noOwner' | 'valueNote' | 'operatorSessions' | 'budget' | 'mergeAuto'
>;

async function part<T>(ctx: LaunchDigestContext, name: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    ctx.log.warn('observe.digest.part_unavailable', { part: name });
    return undefined;
  }
}

async function rows(
  ctx: LaunchDigestContext,
  from: Date,
  to: Date,
  events: readonly RunLogEntry['event'][],
): Promise<RunLogEntry[]> {
  const out = await ctx.store.digestRows({ from, to, events, limit: LIMIT });
  if (out.length >= LIMIT) throw new Error('digest: too many rows');
  return out;
}

/** The v0.8 fields and the month line for the week `[start, end)`. */
export async function launchDigest(
  ctx: LaunchDigestContext,
  week: IsoWeek,
  start: Date,
  end: Date,
): Promise<LaunchDigestFields> {
  const now = ctx.clock.now();
  const out: LaunchDigestFields = {};
  // AU-12 (#22): the parts are read at once; each still fails on its own.
  const [heartbeats, owner, note, sessions, budget, mergeAuto] = await Promise.all([
    part(ctx, 'heartbeats', () => heartbeatBlocks(ctx, week, end, now)),
    readOwnerStatus(ctx),
    part(ctx, 'valueNote', () => newestValueNote(ctx, end)),
    part(ctx, 'operatorSessions', () => operatorSessions(ctx, start, end)),
    part(ctx, 'budget', () => budgetLine(ctx, start, end, now)),
    part(ctx, 'mergeAuto', () => mergeAutoDigest(ctx, start, end)),
  ]);
  if (heartbeats !== undefined) out.heartbeats = heartbeats;
  if (owner.status.noOwner && owner.status.reason !== null) out.noOwner = { reason: owner.status.reason };
  if (note) out.valueNote = note;
  if (sessions !== undefined) out.operatorSessions = sessions;
  if (budget !== undefined) out.budget = budget;
  if (mergeAuto !== undefined) out.mergeAuto = mergeAuto;
  return out;
}

/** Week mode over every configured app (the doors' reader is the owner, who reads every app). */
export async function heartbeatBlocks(
  ctx: LaunchDigestContext,
  week: IsoWeek,
  end: Date,
  now: Date,
): Promise<NonNullable<DigestView['heartbeats']>> {
  const config = ctx.factory.current();
  if (!config) return [];
  const apps = Object.entries(config.apps).map(([app, a]) => ({ app, repo: a.repo }));
  if (apps.length === 0) return [];
  const asOf = end.getTime() < now.getTime() ? end : now;
  // AU-12 (#22): the facts and the committed baseline are read at once.
  const [{ input }, baseline] = await Promise.all([
    gatherFacts(ctx, {
      config,
      apps,
      from: new Date(end.getTime() - HEARTBEAT_FACT_WEEKS * 7 * DAY_MS),
      asOf,
      phase: 'install',
    }),
    committedBaseline(ctx.forge, ctx.config.controlRepo).then(
      (b): Awaited<ReturnType<typeof committedBaseline>>['rows'] => b.rows,
      () => {
        ctx.log.warn('observe.digest.baseline_unreadable', {});
        return null;
      },
    ),
  ]);
  const blocks = weekHeartbeat(input, {
    week,
    asOf,
    size: teamSize(config),
    ...(baseline ? { baseline } : {}),
  });
  // Strict shapes: a block out of shape is dropped, never passed on.
  const readable = new Set(apps.map((a) => a.app));
  return visibleBlocks(blocks, readable).flatMap((b) => {
    const p = AppHeartbeatSchema.safeParse(b);
    return p.success ? [p.data] : [];
  });
}

/** The newest note opened up to the week's end: its app, week, governing word and link. */
export async function newestValueNote(
  ctx: Pick<ServiceContext, 'store'>,
  end: Date,
): Promise<DigestView['valueNote'] | undefined> {
  const notes = await ctx.store.digestRows({ from: new Date(0), to: end, events: ['value.note'], limit: LIMIT });
  const last = notes.at(-1);
  if (last?.event !== 'value.note') return undefined;
  return { app: last.data.app, week: last.data.week, governing: last.data.governing, prUrl: last.data.prUrl };
}

/** Host sessions the hook reported in the window, one line each (the pairing is operator-access's). */
export async function operatorSessions(
  ctx: LaunchDigestContext,
  start: Date,
  end: Date,
): Promise<NonNullable<DigestView['operatorSessions']>> {
  const events: OperatorAccessData[] = [];
  for (const r of await rows(ctx, start, end, ['operator.access'])) {
    if (r.event === 'operator.access') events.push(r.data);
  }
  return pairSessions(events).slice(0, OPERATOR_ROWS_MAX);
}

/** v0.7's month line: null on `seat` or with no applied config (the budget's own view says which). */
export async function budgetLine(
  ctx: LaunchDigestContext,
  start: Date,
  end: Date,
  now: Date,
): Promise<DigestView['budget']> {
  const view = ctx.budget.view?.(now) ?? null;
  if (view === null || view === undefined || view.monthlyBudgetUsd === null) return null;
  const window = await rows(ctx, start, end, ['run.transition', 'budget.notice']);
  const expired = new Set<string>();
  const notices: BudgetNoticeKind[] = [];
  for (const r of window) {
    if (r.event === 'run.transition' && r.data.to === 'cancelled' && r.reason === 'budget' && r.runId !== null) {
      expired.add(r.runId);
    } else if (r.event === 'budget.notice' && (BUDGET_NOTICE_KINDS as readonly string[]).includes(r.data.kind)) {
      notices.push(r.data.kind);
    }
  }
  return {
    monthlyBudgetUsd: view.monthlyBudgetUsd,
    monthSpentUsd: view.monthSpentUsd,
    monthCounted: view.monthCounted,
    queued: (await ctx.store.budgetQueued()).length,
    expired: expired.size,
    notices: notices.slice(0, 64),
  };
}
