// The session-review tick (v0.2 §3.2 step 4, §3.3; invariants 8 and 19 extended). Each tick, per
// app: read the lane, set `factory/review-slot` where it changed, then pick at most one slotted
// session head that is due a review brief and hand it to the `Reviewer`. A waiting pull request
// gets no step, no comment and no `factory/verify`. Nothing runs while the factory is paused.

import {
  type EffectiveConfig,
  isFactoryStatusContext,
  type LogEntryInput,
  REVIEW_SLOT_STATUS_CONTEXT,
  type Repo,
  type RunLogEntry,
  type RunStep,
  ShaSchema,
  type WorkItem,
} from '@asf/api';
import type { ForgeCheckStatus } from '@asf/seams';
import { inLinkedAccount } from '../account.js';
import {
  type LaneReads,
  type NotReviewedReason,
  type ServiceContext,
  type SessionLanePr,
  type SessionLaneSnapshot,
  StepPaused,
} from '../context.js';
import { NO_CHECKS_GRACE_MS } from '../review/rules.js';
import { dailyRunCapOf, utcDayStart } from '../run/limits.js';
import { laneReads } from './lane.js';
import { slotStatus } from './templates.js';

/** A head must be this old (since the service first saw it as the head) before its review (§3.3, ours). */
export const HEAD_SETTLE_MS = 2 * 60 * 1000;
/** Review attempts per head (§3.3). A new push is a new head. */
export const MAX_ATTEMPTS_PER_HEAD = 2;
/**
 * Review M2: tries per head that end with no step at all (the reviewer could not read what the
 * step needs). After these the head is given up, like a head out of attempts, with a visible
 * status; a new push is a new head. Between tries the head waits, doubling from one poll.
 */
export const MAX_NO_STEP_TRIES = 3;
/** Review M3: the default time between session-lane polls (the config's `sessionPollSeconds`). */
export const DEFAULT_SESSION_POLL_MS = 60_000;

const SERVICE = 'service' as const;
const LOG_PAGE = 1000;

export type SessionTickCtx = Pick<
  ServiceContext,
  'config' | 'store' | 'forge' | 'factory' | 'clock' | 'control' | 'gates' | 'reviewer' | 'sessionLane' | 'log'
>;

/**
 * In-memory tick state. Losing it (a restart) restarts the 2-minute and no-checks waits and may
 * write a slot status once more; it never grants a review early.
 */
export interface SessionMemory {
  /** `<app>#<pr>@<sha>` → when the service first saw that SHA as the pull request's head. */
  firstSeen: Map<string, number>;
  /** `<app>#<pr>@<sha>` → when the head was first seen with no check at all. */
  noChecksSince: Map<string, number>;
  /** `<owner>/<repo>@<sha>` → the slot status description this process last wrote there. */
  written: Map<string, string>;
  /** Review M2: `<app>#<pr>@<sha>` → tries that made no step, and when the head may be tried again. */
  noStep: Map<string, { tries: number; retryAt: number }>;
  /** Review M3: when the module last polled the lane (ms since the epoch); null before the first poll. */
  lastPollAt: number | null;
}

export function newSessionMemory(): SessionMemory {
  return { firstSeen: new Map(), noChecksSince: new Map(), written: new Map(), noStep: new Map(), lastPollAt: null };
}

export interface SessionTickOptions {
  settleMs?: number;
  noChecksGraceMs?: number;
  /**
   * Review M3: the module polls the lane at most this often (default: the config's
   * `sessionPollSeconds`, else 60 s). `sessionTick` itself always polls; tests call it directly.
   */
  pollMs?: number;
}

/** Whether the module's tick polls the lane now (review M3): the first time, then once per interval. */
export function pollDue(mem: SessionMemory, now: number, pollMs: number): boolean {
  return mem.lastPollAt === null || now - mem.lastPollAt >= pollMs || now < mem.lastPollAt;
}

type Checks = { name: string; status: ForgeCheckStatus }[];

/** Why a slotted head gets no step this tick (for tests and the operator log). */
export type SkipReason =
  | 'no-item'
  | 'no-accepted-brief'
  | 'has-brief'
  | 'too-new'
  | 'attempts-exhausted'
  | 'checks-pending'
  | 'no-checks-yet'
  | 'checks-unreadable'
  | 'backing-off'
  | 'no-step-exhausted';

function headKey(app: string, pr: number, sha: string): string {
  return `${app}#${pr}@${sha}`;
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}

export async function sessionTick(
  ctx: SessionTickCtx,
  mem: SessionMemory,
  opts: SessionTickOptions = {},
): Promise<void> {
  const config = ctx.factory.current();
  if (!config) return;
  // Pause stops session reviews and the slot statuses with them (invariant 16).
  if (await ctx.control.paused()) return;

  // Review M3: each repository's pull requests and branches are read once this tick, and shared
  // by every app's snapshot; checks are read only for a head that needs them.
  const reads = laneReads(ctx.forge);
  let reviewed = false;
  const seen = new Set<string>();
  const seenStatus = new Set<string>();
  for (const app of Object.keys(config.apps).sort()) {
    const repo = config.apps[app]?.repo;
    if (!repo) continue;
    let lane: SessionLaneSnapshot;
    try {
      lane = await ctx.sessionLane.snapshot(app, reads);
    } catch (err) {
      // No slot is granted and no status changes (fail closed).
      ctx.log.warn('session.lane_unreadable', { app, error: errorName(err) });
      continue;
    }
    const checksOf = checksReader(ctx, app, repo);
    for (const p of lane.prs) {
      const k = headKey(app, p.pr.number, p.pr.headSha);
      seen.add(k);
      if (!mem.firstSeen.has(k)) mem.firstSeen.set(k, ctx.clock.now().getTime());
      seenStatus.add(statusKey(repo, p.pr.headSha));
      await syncSlotStatus(ctx, mem, repo, p, lane.max, checksOf, noStepGivenUp(mem, k));
    }
    // One review step per tick: steps take minutes, and the next tick re-reads everything.
    if (reviewed) continue;
    for (const p of lane.prs) {
      if (p.slot !== 'held') continue;
      const outcome = await considerHead(ctx, mem, config, { app, repo, lane: p, checks: checksOf, reads }, opts);
      // `stop` only for what holds for every head: the daily cap, a start check, a pause.
      if (outcome === 'stop') return;
      if (outcome === 'reviewed') {
        reviewed = true;
        break;
      }
    }
  }
  for (const map of [mem.firstSeen, mem.noChecksSince, mem.noStep]) {
    for (const k of map.keys()) if (!seen.has(k)) map.delete(k);
  }
  for (const k of mem.written.keys()) if (!seenStatus.has(k)) mem.written.delete(k);
}

type ChecksOf = (p: SessionLanePr) => Promise<Checks | null>;

/** Checks of a head, read at most once per tick and only when asked; null when unreadable. */
function checksReader(ctx: SessionTickCtx, app: string, repo: Repo): ChecksOf {
  const cache = new Map<string, Promise<Checks | null>>();
  return (p) => {
    let c = cache.get(p.pr.headSha);
    if (!c) {
      c = ctx.forge.checks(repo, p.pr.headSha).catch((err: unknown) => {
        ctx.log.warn('session.checks_unreadable', { app, prNumber: p.pr.number, error: errorName(err) });
        return null;
      });
      cache.set(p.pr.headSha, c);
    }
    return c;
  };
}

/** Review M2: the head made no step `MAX_NO_STEP_TRIES` times and is given up until a new push. */
function noStepGivenUp(mem: SessionMemory, k: string): boolean {
  return (mem.noStep.get(k)?.tries ?? 0) >= MAX_NO_STEP_TRIES;
}

function statusKey(repo: Repo, sha: string): string {
  return `${repo.owner}/${repo.name}@${sha}`;
}

/**
 * Writes `factory/review-slot` on the head only when it differs from what this process last wrote
 * there (review M3: no read for a head it already set) or, after a restart, from what `checks`
 * returns. Review nit: `checks` carries no description, so after a restart a `pending` status
 * ("n ahead") is written once more; a `success` one, whose text never changes, is not.
 */
async function syncSlotStatus(
  ctx: SessionTickCtx,
  mem: SessionMemory,
  repo: Repo,
  p: SessionLanePr,
  max: number,
  checksOf: ChecksOf,
  givenUp: boolean,
): Promise<void> {
  const want = slotStatus(p, max, givenUp ? { noBrief: true } : {});
  const k = statusKey(repo, p.pr.headSha);
  const last = mem.written.get(k);
  if (last === want.description) return;
  if (last === undefined) {
    const checks = await checksOf(p);
    if (checks === null) return; // unreadable: change nothing
    const current = checks.find((c) => c.name === REVIEW_SLOT_STATUS_CONTEXT)?.status;
    // Only the plain "in review" text is known from the state alone.
    const fixedText = want.state === 'success' && !givenUp;
    if (current === want.state && fixedText) {
      mem.written.set(k, want.description);
      return;
    }
  }
  try {
    await ctx.forge.setStatus(repo, p.pr.headSha, want.context, want.state, want.description);
    mem.written.set(k, want.description);
  } catch (err) {
    ctx.log.warn('session.status_failed', { prNumber: p.pr.number, error: errorName(err) });
  }
}

interface Candidate {
  app: string;
  repo: Repo;
  lane: SessionLanePr;
  /** The head's checks, read on first use (review M3). */
  checks: ChecksOf;
  /** The tick's shared forge reads (review M3), for the slot recheck before posting. */
  reads?: LaneReads;
}

/**
 * Decides one slotted head. `stop`: nothing more this tick (daily cap, a start check that holds
 * for every head, or a pause that landed); `reviewed`: a review step ran; `skip`: next head.
 * Review M2: a head that gets no step is `skip`, never `stop`, so it cannot hold up the other
 * heads and apps; it backs off and is given up after `MAX_NO_STEP_TRIES`.
 */
async function considerHead(
  ctx: SessionTickCtx,
  mem: SessionMemory,
  config: EffectiveConfig,
  c: Candidate,
  opts: SessionTickOptions,
): Promise<'stop' | 'reviewed' | 'skip'> {
  const { pr } = c.lane;
  const why = await skipReason(ctx, mem, c, opts);
  if (why.reason !== null) return 'skip';
  const { item, briefId } = why;

  // The start checks a run has before its first step (v0.1 §12), those not run by the executor.
  if (!(await startAllowed(ctx, config, c.app, c.repo))) return 'stop';

  const before = await ctx.store.listSessionVerifySteps(item.id, pr.headSha);
  const newStep = async (): Promise<RunStep | null> =>
    newestNew(before, await ctx.store.listSessionVerifySteps(item.id, pr.headSha));
  let recorded = false;
  let result: Awaited<ReturnType<ServiceContext['reviewer']['reviewHead']>> | null = null;
  let threw = false;
  try {
    result = await ctx.reviewer.reviewHead({
      workItemId: item.id,
      repo: c.repo,
      pr,
      briefId,
      // §3.3: a slot lost during the step means nothing is posted for this head.
      stillWanted: () => stillSlotted(ctx, c.app, pr),
      // Review m7: the brief is recorded right after its comment, not after the whole call.
      onPosted: async (verdict) => {
        const step = await newStep();
        await ctx.store.appendLog(
          sessionReviewRow(item.id, step?.id ?? null, {
            prNumber: pr.number,
            headSha: pr.headSha,
            outcome: 'posted',
            verdict,
          }),
        );
        recorded = true;
      },
    });
  } catch (err) {
    if (err instanceof StepPaused) return 'stop';
    threw = true;
    ctx.log.warn('session.review_failed', { prNumber: pr.number, error: errorName(err) });
  }
  const step = await newStep();
  // A pause that landed before the step holds for every head.
  if (!step && result?.reason === 'paused') return 'stop';
  if (!step) {
    // No step row: nothing ran and no attempt was used. Back off this head only (review M2).
    await noStepTried(ctx, mem, c, item.id, threw ? 'unreadable' : (result?.reason ?? 'unreadable'));
    return 'skip';
  }
  mem.noStep.delete(headKey(c.app, pr.number, pr.headSha));
  if (recorded) return 'reviewed';
  const posted = result?.posted === true && result.verdict !== null;
  await ctx.store.appendLog(
    sessionReviewRow(item.id, step.id, {
      prNumber: pr.number,
      headSha: pr.headSha,
      outcome: posted ? 'posted' : 'failed',
      verdict: posted ? (result?.verdict ?? null) : null,
    }),
  );
  return 'reviewed';
}

/**
 * Review M2: one try with no step. The head waits one poll, then two, then four; after
 * `MAX_NO_STEP_TRIES` it is given up: `session.review` `attempts-exhausted` (no step), and its
 * slot status says it gets no brief, until a new push. The reason is logged each time.
 */
async function noStepTried(
  ctx: SessionTickCtx,
  mem: SessionMemory,
  c: Candidate,
  workItemId: string,
  reason: NotReviewedReason,
): Promise<void> {
  const k = headKey(c.app, c.lane.pr.number, c.lane.pr.headSha);
  const tries = (mem.noStep.get(k)?.tries ?? 0) + 1;
  const wait = NO_STEP_BACKOFF_MS * 2 ** (tries - 1);
  mem.noStep.set(k, { tries, retryAt: ctx.clock.now().getTime() + wait });
  ctx.log.warn('session.review_no_step', { app: c.app, prNumber: c.lane.pr.number, reason, tries });
  if (tries < MAX_NO_STEP_TRIES) return;
  await ctx.store.appendLog(
    sessionReviewRow(workItemId, null, {
      prNumber: c.lane.pr.number,
      headSha: c.lane.pr.headSha,
      outcome: 'attempts-exhausted',
      verdict: null,
    }),
  );
}

/** Review M2: the first wait after a try with no step (it doubles each try). */
export const NO_STEP_BACKOFF_MS = DEFAULT_SESSION_POLL_MS;

function newestNew(before: readonly RunStep[], after: readonly RunStep[]): RunStep | null {
  const old = new Set(before.map((s) => s.id));
  const fresh = after.filter((s) => !old.has(s.id));
  return fresh[fresh.length - 1] ?? null;
}

type Due = { reason: SkipReason } | { reason: null; item: WorkItem; briefId: string };

/**
 * Whether `pr` still holds a slot at the same head (§3.3: nothing is posted for a head that moved
 * or lost its slot during the step). False on any read failure. The tick passes it to the
 * `Reviewer` as `stillWanted`, which calls it just before it posts.
 */
export async function stillSlotted(
  ctx: Pick<SessionTickCtx, 'sessionLane'>,
  app: string,
  pr: { number: number; headSha: string },
): Promise<boolean> {
  try {
    // A fresh read, never the tick's shared one: the step took minutes.
    const lane = await ctx.sessionLane.snapshot(app);
    return lane.prs.some((p) => p.pr.number === pr.number && p.pr.headSha === pr.headSha && p.slot === 'held');
  } catch {
    return false;
  }
}

/** Whether a slotted head is due a review brief (§3.3), cheapest checks first. */
export async function skipReason(
  ctx: SessionTickCtx,
  mem: SessionMemory,
  c: Candidate,
  opts: SessionTickOptions = {},
): Promise<Due> {
  const { pr, itemKey } = c.lane;
  if (itemKey === null || !ShaSchema.safeParse(pr.headSha).success) return { reason: 'no-item' };
  const item = await ctx.store.getWorkItemByKey(itemKey);
  // The item must be the owner's, of this app (invariant 1); anything else is a pull request with no item.
  if (!item || item.app !== c.app || item.requesterId !== ctx.config.owner.id) return { reason: 'no-item' };
  const brief = await ctx.store.getAcceptedBrief(item.id);
  // v0.4 §3.4: a redacted brief has no criteria to review against.
  if (!brief || brief.redactedAt) return { reason: 'no-accepted-brief' };

  const rows = await sessionReviewRows(ctx, item.id, pr.headSha);
  if (rows.some((r) => r.data.outcome === 'posted')) return { reason: 'has-brief' };
  // Review M2: a head given up (attempts, or tries with no step) stays given up, after a restart too.
  if (rows.some((r) => r.data.outcome === 'attempts-exhausted')) return { reason: 'attempts-exhausted' };

  const k = headKey(c.app, pr.number, pr.headSha);
  const now = ctx.clock.now().getTime();
  const backoff = mem.noStep.get(k);
  if (backoff && backoff.tries >= MAX_NO_STEP_TRIES) return { reason: 'no-step-exhausted' };
  if (backoff && now < backoff.retryAt) return { reason: 'backing-off' };
  if (now - (mem.firstSeen.get(k) ?? now) < (opts.settleMs ?? HEAD_SETTLE_MS)) return { reason: 'too-new' };

  const attempts = await ctx.store.listSessionVerifySteps(item.id, pr.headSha);
  if (attempts.length >= MAX_ATTEMPTS_PER_HEAD) {
    if (!rows.some((r) => r.data.outcome === 'attempts-exhausted')) {
      const last = attempts[attempts.length - 1];
      await ctx.store.appendLog(
        sessionReviewRow(item.id, last?.id ?? null, {
          prNumber: pr.number,
          headSha: pr.headSha,
          outcome: 'attempts-exhausted',
          verdict: null,
        }),
      );
    }
    return { reason: 'attempts-exhausted' };
  }

  // Checks finish first, `factory/*` contexts aside, as a run's verify waits (v0.1 §12).
  const checks = await c.checks(c.lane);
  if (checks === null) return { reason: 'checks-unreadable' };
  const ci = checks.filter((x) => !isFactoryStatusContext(x.name));
  if (ci.some((x) => x.status === 'pending')) {
    mem.noChecksSince.delete(k);
    return { reason: 'checks-pending' };
  }
  if (ci.length === 0) {
    const since = mem.noChecksSince.get(k) ?? now;
    mem.noChecksSince.set(k, since);
    if (now - since < (opts.noChecksGraceMs ?? NO_CHECKS_GRACE_MS)) return { reason: 'no-checks-yet' };
  }
  return { reason: null, item, briefId: brief.id };
}

/**
 * The run start checks that apply to a session review step and that the executor does not run
 * itself (it checks the harness pin, preflight and the sandbox): a confirmed extra-usage setting,
 * the owner's repo, the daily run cap (session steps count in it), the CI credential check.
 */
async function startAllowed(ctx: SessionTickCtx, config: EffectiveConfig, app: string, repo: Repo): Promise<boolean> {
  if (!ctx.config.extraUsageOffConfirmedAt) return false;
  if (!inLinkedAccount(ctx.config, repo)) return false;
  if (!config.policy.apps[app]) return false;
  const since = utcDayStart(ctx.clock.now());
  const [runs, sessions] = await Promise.all([
    ctx.store.countRunsStartedSince(since),
    ctx.store.countSessionVerifyStepsSince(since),
  ]);
  if (runs + sessions >= dailyRunCapOf(ctx)) {
    ctx.log.info('session.daily_cap', { used: runs + sessions });
    return false;
  }
  try {
    const ci = await ctx.gates.ciCheck(app);
    if (!ci.passed || ci.treeSha === null) return false;
  } catch {
    return false;
  }
  return !(await ctx.control.paused());
}

type SessionReviewEntry = Extract<RunLogEntry, { event: 'session.review' }>;
type SessionReviewData = Extract<LogEntryInput, { event: 'session.review' }>['data'];

function sessionReviewRow(workItemId: string, stepId: string | null, data: SessionReviewData): LogEntryInput {
  return {
    workItemId,
    runId: null,
    stepId,
    event: 'session.review',
    data,
    decision: data.outcome === 'posted' ? 'ok' : data.outcome === 'failed' ? 'failed' : 'refused',
    reason: null,
    actor: SERVICE,
  };
}

/** The item's `session.review` rows for one head. */
async function sessionReviewRows(
  ctx: SessionTickCtx,
  workItemId: string,
  headSha: string,
): Promise<SessionReviewEntry[]> {
  const out: SessionReviewEntry[] = [];
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({
      workItemId,
      ...(afterId !== undefined ? { afterId } : {}),
      limit: LOG_PAGE,
    });
    for (const e of page) if (e.event === 'session.review' && e.data.headSha === headSha) out.push(e);
    if (page.length < LOG_PAGE) return out;
    afterId = page[page.length - 1]?.id;
  }
}
