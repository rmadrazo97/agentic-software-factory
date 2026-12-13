// Autonomy AU-4 (docs/poc/plan-autonomy.md §3, §4): the independent review agent. Once a run waits
// on review and the owner has not acted on its head, a read-only step of the verify kind, in its
// own session with the `core:review` skill, reviews the diff and returns a verdict (approve or
// request-changes) with findings (severity, file, line). The service masks it, posts it on the pull
// request as a COMMENT review by the App (never an approval: it counts for no branch rule and no
// owner decision), and logs `review.agent` once per head. A request for changes with a finding of a
// severity in `reviewAgent.fixOn` (default high, medium) starts a fix step within the run's fix
// budget (AU-3); past it, nothing starts and the owner decides. The acceptance criteria verify did
// not find met (`verify.done.open`) go into that same fix, and start it on their own when the agent
// has no finding (not over an approval the owner gave meanwhile): one such round per run, a second
// never starts by itself. The row and the fix start are one write, so no row names a fix that never
// started; a fix lost to a crash opens the head to the agent again. A pause that stops the start keeps
// a request for changes (its row holds the merge for the owner); a round for open criteria alone
// leaves no row and starts after `resume`. Off (`policy.reviewAgent` absent): nothing here runs, as
// before. The agent's words are data: they reach the fix step only as its masked review text, never
// as an instruction to the service.

import {
  type DraftBrief,
  type LogEntryInput,
  mask,
  maskDeep,
  REVIEW_FIX_ON_DEFAULT,
  type ReviewAgentOutput,
  ReviewAgentOutputSchema,
  type ReviewFinding,
  type RunLogEntry,
  reviewWantsFix,
} from '@asf/api';
import type { RunStepResult, ServiceContext } from '../context.js';
import { recordReviewFindings } from '../learn/record.js';
// Q-M6
import { agentDone, agentGaveUp } from './agent-tries.js';
import { type FixNotStarted, fitsBudget, startFix } from './fix.js';
import { reviewKitNoticeNow } from './kit-notice.js';
import { code, inline } from './render.js';
import { fixBudget, reviewAction } from './rules.js';
import { budgetLeftMs, errorName, runIs, runRow } from './steps.js';
import { type HeadReview, launchFacts, originOf, runVerifyStep, type VerifyRequest } from './verify.js';

/**
 * What the poller does next: `merge-check` goes on to the auto-merge check (the agent has a row for
 * this head, or is off); `wait` does nothing more this tick (paused, deferred, a fix started, or
 * the run moved).
 */
export type ReviewAgentNext = 'merge-check' | 'wait';

/** The review agent's output, validated and masked; null for a bad or missing output. */
export function parseReviewAgent(result: RunStepResult): ReviewAgentOutput | null {
  const parsed = result.result.ok ? ReviewAgentOutputSchema.safeParse(result.result.structured) : null;
  return parsed?.success ? maskDeep(parsed.data) : null;
}

type AgentRow = Extract<LogEntryInput, { event: 'review.agent' }>['data'];

export { agentDone, agentGaveUp, REVIEW_AGENT_TRIES } from './agent-tries.js';

/** Every row of the run's log, in log order. */
async function runLog(ctx: Pick<ServiceContext, 'store'>, runId: string): Promise<RunLogEntry[]> {
  const rows: RunLogEntry[] = [];
  for (;;) {
    const afterId = rows.at(-1)?.id;
    const page = await ctx.store.listLog({ runId, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

/**
 * Whether the review agent is done with `headSha` on `run`: it gave a verdict, or (Q-M6) it was
 * tried `REVIEW_AGENT_TRIES` times with none. Before Q-M6 any row counted (one try per head).
 */
export async function reviewedByAgent(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  headSha: string,
): Promise<boolean> {
  return agentDone(await countedRows(ctx, runId, headSha));
}

/** Q-M6: every `review.agent` row of `run` for `headSha`, in log order. */
export async function agentRowsOf(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  headSha: string,
): Promise<AgentRow[]> {
  return (await runLog(ctx, runId)).flatMap((e) =>
    e.event === 'review.agent' && e.data.headSha === headSha ? [e.data] : [],
  );
}

/**
 * The rows that count toward the agent being done with `headSha`. Two things open a head again, so
 * that its findings and the open criteria can still start their round: the fix the agent started was
 * lost to a crash (as `fix.lost` reopens an owner's review), or a person retried verify and it left
 * criteria open that the agent's row could not know.
 */
async function countedRows(ctx: Pick<ServiceContext, 'store'>, runId: string, headSha: string): Promise<AgentRow[]> {
  let rows: AgentRow[] = [];
  let byAgent = false;
  let retried = false;
  for (const e of await runLog(ctx, runId)) {
    if (e.event === 'review.agent' && e.data.headSha === headSha) rows.push(e.data);
    else if (e.event === 'fix.started') byAgent = e.data.by === 'agent';
    else if (e.event === 'fix.lost' && byAgent) rows = [];
    else if (e.event === 'verify.retry') retried = true;
    else if (e.event === 'verify.done') {
      if (retried && openOf(e.data).length > 0) rows = [];
      retried = false;
    }
  }
  return rows;
}

/** The latest `review.agent` row of `run` for `headSha`, or null. */
export async function latestAgentRow(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  headSha: string,
): Promise<AgentRow | null> {
  return (await agentRowsOf(ctx, runId, headSha)).at(-1) ?? null;
}

// ---- autonomy review fixes (C-M2) ----
/** Why the review agent holds a merge: it asked for changes on the head, or its row cannot be read. */
export type AgentHold = 'changes-requested' | 'unreadable';

/**
 * Whether the review agent holds the merge of `headSha`: with `policy.reviewAgent` on in any judging
 * config, a `review.agent` row for the head says `request-changes` with a finding of a `fixOn`
 * severity, whether or not a fix step could start (budget used, a level gate, a kill, a pause). A
 * second look at the same head (its fix was lost) never takes the request back. The owner decides then.
 * Off, or no such row for the head (the agent has not run or approved): null.
 */
export async function agentHoldsMerge(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  headSha: string,
  configs: readonly ({ policy: { reviewAgent?: { fixOn: readonly string[] } } } | null)[],
): Promise<AgentHold | null> {
  const settings = configs.map((c) => c?.policy.reviewAgent).filter((s) => s !== undefined);
  if (settings.length === 0) return null;
  // Any judging config's `fixOn` counts (the widest hold).
  const fixOn = new Set(settings.flatMap((s) => (s.fixOn.length > 0 ? s.fixOn : REVIEW_FIX_ON_DEFAULT)));
  const rows = await agentRowsOf(ctx, runId, headSha).catch(() => null);
  if (rows === null) return 'unreadable';
  const hit = rows.some(
    (row) =>
      row.verdict === 'request-changes' && (['high', 'medium', 'low'] as const).some((s) => fixOn.has(s) && row[s] > 0),
  );
  return hit ? 'changes-requested' : null;
}

/**
 * The review agent asked for changes on `headSha`, or verify left criteria open, and no fix step
 * started for it (`round`: the run had its one round; `budget`: the review budget is used; `level`,
 * `app-killed`: a start gate; `paused`: the factory was paused before the start). The run keeps
 * waiting; the merge is held (`agentHoldsMerge`, or the failed `factory/verify`) and the owner
 * decides on the pull request.
 */
function needsOwner(ctx: ServiceContext, runId: string, headSha: string, why: RoundNotStarted): void {
  ctx.log.warn('review.agent_needs_owner', {
    runId,
    headSha,
    why,
    message: `review agent or verify asked for changes; ${NOT_STARTED[why] ?? 'the fix step could not start'}`,
  });
}

type RoundNotStarted = FixNotStarted | 'round' | 'paused';

const NOT_STARTED: Partial<Record<RoundNotStarted, string>> = {
  budget: 'budget used',
  round: 'the run had its one automatic round',
  paused: 'the factory was paused',
};
// ---- end C-M2 ----

/**
 * Whether the owner approved this head by now (the agent's step took minutes). Unreadable counts as
 * no: the fix then starts, and at worst its push makes the owner approve again.
 */
async function ownerApproved(ctx: ServiceContext, f: VerifyRequest): Promise<boolean> {
  try {
    const reviews = await ctx.forge.reviews(f.repo, f.pr.number);
    const handled = new Set<number>();
    return reviewAction({ reviews, ownerId: ctx.config.owner.id, headSha: f.pr.headSha, handled }).kind === 'merge';
  } catch {
    return false;
  }
}

/** What the run's log says about its round of fixes (the review agent's findings and the open criteria). */
export interface RoundFacts {
  /** The criteria verify left open on the head under review (`verify.done.open`). */
  open: number[];
  /** The run already had its round: a fix step `by: 'agent'` that was not lost to a crash. */
  used: boolean;
}

/**
 * The criteria a `verify.done` row asks a fix for. None when the diff was cut: verify then did not
 * see the whole change, and a fix cannot help.
 */
function openOf(d: Extract<RunLogEntry, { event: 'verify.done' }>['data']): number[] {
  return d.diffTruncated ? [] : (d.open ?? []);
}

/**
 * Reads `RoundFacts`. A run reaches its review wait only through a verify of its current head, so
 * the latest `verify.done` or `verify.incomplete` row is that head's. No open criterion counts after
 * an incomplete verify: a fix cannot help it.
 */
export async function roundFacts(ctx: Pick<ServiceContext, 'store'>, runId: string): Promise<RoundFacts> {
  let open: number[] = [];
  // One entry per started fix, as `fixCountsOf`: a `fix.lost` row takes back the latest one.
  const fixes: boolean[] = [];
  for (const e of await runLog(ctx, runId)) {
    if (e.event === 'verify.done') open = openOf(e.data);
    else if (e.event === 'verify.incomplete') open = [];
    else if (e.event === 'fix.started' && e.data.cause !== 'conflict') fixes.push(e.data.by === 'agent');
    else if (e.event === 'fix.lost' && e.data.cause !== 'conflict') fixes.pop();
  }
  return { open, used: fixes.includes(true) };
}

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

function where(f: ReviewFinding): string {
  return f.line === null ? code(f.file) : `${code(f.file)} line ${f.line}`;
}

/** `promise 2`, `promises 1 and 3`: the acceptance criteria by number, in the owner's words. */
function promises(open: readonly number[]): string {
  return `promise${open.length === 1 ? '' : 's'} ${new Intl.ListFormat('en').format(open.map(String))}`;
}

/** The COMMENT review's body: the verdict, the summary and each finding, all inline-safe. */
export function renderAgentReview(
  out: ReviewAgentOutput,
  i: {
    key: string;
    runId: string;
    /** A fix step starts: whether it takes the findings, and the open criteria's numbers. Null: none does. */
    fix: { findings: boolean; open: readonly number[] } | null;
  },
): string {
  const findings = [...out.findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const verdict = out.verdict === 'approve' ? 'approve' : 'request changes';
  // AU-14 (top-down): the verdict line also says how many findings follow, by severity.
  const bySeverity = new Map<string, number>();
  for (const f of findings) bySeverity.set(f.severity, (bySeverity.get(f.severity) ?? 0) + 1);
  const counted =
    findings.length === 0
      ? ' · no findings'
      : ` · ${findings.length} finding${findings.length === 1 ? '' : 's'} (${[...bySeverity].map(([k, n]) => `${n} ${k}`).join(', ')})`;
  return [
    `### Review agent · ${i.key} · run ${i.runId}`,
    `Verdict: **${verdict}**${counted} (an agent's review: it approves nothing and requests nothing on the forge).`,
    '',
    `> ${inline(out.summary, 1500)}`,
    ...(findings.length > 0
      ? [
          '',
          ...findings.map(
            (f) =>
              `- **${f.severity}** ${where(f)}: ${inline(f.title, 200)}${f.detail ? `. ${inline(f.detail, 600)}` : ''}`,
          ),
        ]
      : []),
    ...(i.fix
      ? [
          '',
          `A fix step starts for ${[
            ...(i.fix.findings ? ['the findings the Policy names (`reviewAgent.fixOn`)'] : []),
            ...(i.fix.open.length > 0
              ? [`${promises(i.fix.open)} of the request, which the check of the change did not find kept`]
              : []),
          ].join(' and ')}.`,
        ]
      : []),
  ].join('\n');
}

/** An open criterion's length in the fix text: the fix's input already holds the whole brief. */
const OPEN_CRITERION_MAX = 120;

/** A criterion as the agent reads it: masked, on one line and cut, but not escaped as for a comment. */
function criterionLine(text: string): string {
  const cps = [...mask(text).replace(/\s+/g, ' ').trim()];
  return cps.length <= OPEN_CRITERION_MAX ? cps.join('') : `${cps.slice(0, OPEN_CRITERION_MAX - 1).join('')}…`;
}

/**
 * The fix step's review text: the criteria verify left open, then the findings (masked and cut
 * again by `startFix`). `out` null: the agent gave no verdict, so only the criteria.
 */
export function agentFixText(
  out: ReviewAgentOutput | null,
  fixOn: readonly string[],
  open: readonly number[] = [],
  acceptance: DraftBrief['acceptance'] = [],
): string {
  // First and short, so the cut never drops one.
  const criteria =
    open.length > 0
      ? [
          'Verify did not find these acceptance criteria of the brief met. For each: make the change do it, or add the test that shows it does.',
          ...open.map((n) => `- criterion ${n}: ${criterionLine(acceptance[n - 1] ?? '')}`),
        ]
      : [];
  if (!out) return criteria.join('\n');
  const lines = out.findings
    .filter((f) => fixOn.includes(f.severity))
    .map(
      (f) =>
        `- ${f.severity}: ${f.file}${f.line === null ? '' : `:${f.line}`}: ${f.title}${f.detail ? `. ${f.detail}` : ''}`,
    );
  return [...criteria, `Review agent: ${out.summary}`, ...lines].join('\n');
}

function counts(out: ReviewAgentOutput) {
  const n = (s: ReviewFinding['severity']) => out.findings.filter((f) => f.severity === s).length;
  return { high: n('high'), medium: n('medium'), low: n('low') };
}

/** What the agent's end on a head starts: the round's one fix for `open` (and its findings), or why not. */
interface RoundPlan {
  /** The agent asked for changes with a finding in `fixOn`. */
  findings: boolean;
  open: number[];
  fix: boolean;
  blocked: RoundNotStarted | null;
}

/**
 * Runs the review agent on the run's head when the switch is on and it is not done with this head.
 * Fails closed: a step it cannot run or an output it cannot read is logged with verdict null
 * (which `agent-reviewed` auto-merge never takes for an approval). Q-M6: such a try is made once
 * more on the next poll (`REVIEW_AGENT_TRIES`); after that the run waits for the owner.
 */
export async function reviewAgentPhase(ctx: ServiceContext, f: VerifyRequest): Promise<ReviewAgentNext> {
  const settings = f.config.policy.reviewAgent;
  if (!settings) return 'merge-check';
  const { run, pr, item } = f;
  // Onboarding and Program pull requests are only ever merged by a person (§4): no agent review.
  if (item.route === 'onboard' || item.route === 'program') return 'merge-check';
  if (await reviewedByAgent(ctx, run.id, pr.headSha)) return 'merge-check';
  if (await ctx.control.paused()) return 'wait';
  const budgetMs = budgetLeftMs(run, f.config.runner.timeoutMinutes);
  const brief = await ctx.store.getBrief(run.briefId);
  const fixOn = settings.fixOn.length > 0 ? settings.fixOn : REVIEW_FIX_ON_DEFAULT;
  /**
   * Whether the round's fix starts (one round per run, within the review fix budget), and what blocks
   * it. Open criteria alone start none on a head the owner approved meanwhile: a push would end that
   * approval. Paused meanwhile: a request for changes is recorded with no fix, because a second look
   * may not repeat it. With open criteria only, null: nothing is recorded and the agent runs again
   * after `resume`.
   */
  const planRound = async (findings: boolean): Promise<RoundPlan | null> => {
    const { open, used } = await roundFacts(ctx, run.id);
    const no = (blocked: RoundNotStarted | null) => ({ findings, open, fix: false, blocked });
    if (!findings && open.length === 0) return no(null);
    if (used) return no('round');
    if (!(await fitsBudget(ctx, run, fixBudget(f.config.policy), 'review'))) return no('budget');
    if (!findings && (await ownerApproved(ctx, f))) return no(null);
    if (await ctx.control.paused()) return findings ? no('paused') : null;
    return { findings, open, fix: true, blocked: null };
  };
  /**
   * Ends the agent's try: logs its row and starts the planned fix. Both are one write (`extraLog`),
   * so a pause or a crash that lands first leaves neither. After a pause a request for changes still
   * gets its row, with no fix; otherwise the agent runs again on a later tick.
   */
  const finish = async (
    stepId: string | null,
    row: Omit<AgentRow, 'headSha' | 'fix'>,
    out: ReviewAgentOutput | null,
    plan: RoundPlan,
  ): Promise<ReviewAgentNext> => {
    const entry = (fix: boolean): LogEntryInput => ({
      ...runRow(run, stepId),
      event: 'review.agent',
      data: { headSha: pr.headSha, ...row, fix },
      decision: 'info',
    });
    let { blocked } = plan;
    if (plan.fix) {
      // GH-104: the agent's own step added to the run's wall time, so the fix's time budget is checked
      // against the run as it is now (a parked run with no time left starts nothing), not as it was read.
      const current = (await ctx.store.getRun(run.id)) ?? run;
      const before = (await agentRowsOf(ctx, run.id, pr.headSha)).length;
      await startFix(ctx, {
        ...f,
        run: current,
        cause: 'review',
        failedChecks: [],
        agentText: agentFixText(out, fixOn, plan.open, brief?.body.acceptance),
        extraLog: [entry(true)],
        onNotStarted: (why) => {
          blocked = why;
        },
      });
      if (!blocked) {
        // The row is written only with the start, so a new one says the fix started. None: the store
        // refused the move, for a pause (the run still waits) or because the run was killed or moved.
        if ((await agentRowsOf(ctx, run.id, pr.headSha)).length > before) return 'wait';
        if (!plan.findings || !(await runIs(ctx, run.id, 'waiting'))) return 'wait';
        blocked = 'paused';
      }
    }
    await ctx.store.appendLog(entry(false));
    // Autonomy review fixes (C-M2): a request no fix can take holds the merge (`agentHoldsMerge`) and
    // is named, so the owner decides; never a silent merge-check.
    if (blocked) needsOwner(ctx, run.id, pr.headSha, blocked);
    return 'merge-check';
  };
  /**
   * A try with no verdict. Q-M6: after the last one the agent gives up on the head and the run waits
   * for a person (the status sweep, `items/updates.ts`, posts "stuck, needs you"); the criteria
   * verify left open still get their fix first.
   */
  const noVerdict = async (stepId: string | null): Promise<ReviewAgentNext> => {
    const row = { verdict: null, high: 0, medium: 0, low: 0, posted: false };
    const tries = [...(await countedRows(ctx, run.id, pr.headSha)), row];
    const gaveUp = agentGaveUp(tries);
    const plan = gaveUp && brief ? await planRound(false) : { findings: false, open: [], fix: false, blocked: null };
    if (!plan) return 'wait';
    if (gaveUp) ctx.log.warn('review.agent_gave_up', { runId: run.id, headSha: pr.headSha, tries: tries.length });
    return finish(stepId, row, null, plan);
  };
  if (budgetMs <= 0 || !brief) return noVerdict(null);
  const head: HeadReview = {
    key: item.key,
    workItemId: run.workItemId,
    app: run.app,
    runId: run.id,
    repo: f.repo,
    pr,
    config: f.config,
    checks: f.checks,
    baseSha: pr.baseSha,
    brief: brief.body,
    budgetMs,
    route: item.route,
    origin: originOf(item),
    launch: launchFacts(item),
  };
  let ran: Awaited<ReturnType<typeof runVerifyStep>>;
  try {
    ran = await runVerifyStep(ctx, head, { reviewAgent: true });
  } catch (err) {
    // The diff could not be read: tried again next tick.
    ctx.log.warn('review.agent_failed', { runId: run.id, error: errorName(err) });
    return 'wait';
  }
  const { outcome } = ran;
  if (outcome.kind === 'paused' || outcome.kind === 'deferred') return 'wait';
  if (outcome.kind === 'refused') {
    // Autonomy review fixes (C-L5): a locked pack without the review kit is named, not just refused.
    const notice = await reviewKitNoticeNow(ctx, f.config);
    if (notice) ctx.log.warn('review.agent_refused', { runId: run.id, ...notice });
    return noVerdict(null);
  }
  const { result } = outcome;
  if (result.killed || !(await runIs(ctx, run.id, 'waiting'))) return 'wait';
  const out = result.timedOut ? null : parseReviewAgent(result);
  if (!out) return noVerdict(result.stepId);
  const findings = reviewWantsFix(out, fixOn);
  const plan = await planRound(findings);
  if (!plan) return 'wait';
  const body = renderAgentReview(out, {
    key: item.key,
    runId: run.id,
    fix: plan.fix ? { findings, open: plan.open } : null,
  });
  let posted = false;
  try {
    if (ctx.forge.postReview) await ctx.forge.postReview(f.repo, pr.number, { commitSha: pr.headSha, body });
    else await ctx.forge.comment(f.repo, pr.number, body);
    posted = true;
  } catch {
    ctx.log.warn('review.comment_failed', { runId: run.id });
  }
  // AU-17: the findings become fixed-field lessons (only while `learn` is on; never text).
  // AU fixes S-L7 (agent Y): the pull request's changed paths bound the lesson's area.
  await recordReviewFindings(ctx, { ...run, headSha: pr.headSha }, out.findings, pr.files);
  return finish(result.stepId, { verdict: out.verdict, ...counts(out), posted }, out, plan);
}
