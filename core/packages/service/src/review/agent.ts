// Autonomy AU-4 (docs/poc/plan-autonomy.md §3, §4): the independent review agent. Once a run waits
// on review and the owner has not acted on its head, a read-only step of the verify kind, in its
// own session with the `core:review` skill, reviews the diff and returns a verdict (approve or
// request-changes) with findings (severity, file, line). The service masks it, posts it on the pull
// request as a COMMENT review by the App (never an approval: it counts for no branch rule and no
// owner decision), and logs `review.agent` once per head. A request for changes with a finding of a
// severity in `reviewAgent.fixOn` (default high, medium) starts a fix step within the run's fix
// budget (AU-3); past it, nothing starts and the owner decides. Off (`policy.reviewAgent` absent):
// nothing here runs, as before. The agent's words are data: they reach the fix step only as its
// masked review text, never as an instruction to the service.

import {
  type LogEntryInput,
  maskDeep,
  REVIEW_FIX_ON_DEFAULT,
  type ReviewAgentOutput,
  ReviewAgentOutputSchema,
  type ReviewFinding,
  type Run,
  reviewWantsFix,
} from '@asf/api';
import type { RunStepResult, ServiceContext } from '../context.js';
import { recordReviewFindings } from '../learn/record.js';
// Q-M6
import { agentDone, agentGaveUp } from './agent-tries.js';
import { type FixNotStarted, fitsBudget, startFix } from './fix.js';
import { reviewKitNoticeNow } from './kit-notice.js';
import { code, inline } from './render.js';
import { fixBudget } from './rules.js';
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

/**
 * Whether the review agent is done with `headSha` on `run`: it gave a verdict, or (Q-M6) it was
 * tried `REVIEW_AGENT_TRIES` times with none. Before Q-M6 any row counted (one try per head).
 */
export async function reviewedByAgent(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  headSha: string,
): Promise<boolean> {
  return agentDone(await agentRowsOf(ctx, runId, headSha));
}

/** Q-M6: every `review.agent` row of `run` for `headSha`, in log order. */
export async function agentRowsOf(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  headSha: string,
): Promise<AgentRow[]> {
  const found: AgentRow[] = [];
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({ runId, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
    for (const e of page) if (e.event === 'review.agent' && e.data.headSha === headSha) found.push(e.data);
    if (page.length < 1000) return found;
    afterId = page[page.length - 1]?.id;
  }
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
 * config, its latest `review.agent` row for the head says `request-changes` with a finding of a
 * `fixOn` severity, whether or not a fix step could start (budget used, a level gate, a kill). The
 * owner decides then. Off, or no row for the head (the agent has not run or approved): null.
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
  const row = await latestAgentRow(ctx, runId, headSha).catch(() => 'unreadable' as const);
  if (row === 'unreadable') return 'unreadable';
  if (row?.verdict !== 'request-changes') return null;
  const hit = (['high', 'medium', 'low'] as const).some((s) => fixOn.has(s) && row[s] > 0);
  return hit ? 'changes-requested' : null;
}

/**
 * The review agent asked for changes on `headSha` and no fix step started for it (`budget`: the
 * review budget is used; `level`, `app-killed`: a start gate). The run keeps waiting; the merge is
 * held (`agentHoldsMerge`) and the owner decides on the pull request.
 */
function needsOwner(ctx: ServiceContext, runId: string, headSha: string, why: FixNotStarted): void {
  ctx.log.warn('review.agent_needs_owner', {
    runId,
    headSha,
    why,
    message:
      why === 'budget'
        ? 'review agent asked for changes; budget used'
        : 'review agent asked for changes; the fix step could not start',
  });
}
// ---- end C-M2 ----

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

function where(f: ReviewFinding): string {
  return f.line === null ? code(f.file) : `${code(f.file)} line ${f.line}`;
}

/** The COMMENT review's body: the verdict, the summary and each finding, all inline-safe. */
export function renderAgentReview(out: ReviewAgentOutput, i: { key: string; runId: string; fix: boolean }): string {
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
    ...(i.fix ? ['', 'A fix step starts for the findings the Policy names (`reviewAgent.fixOn`).'] : []),
  ].join('\n');
}

/** The findings as the fix step's review text (masked and cut again by `startFix`). */
export function agentFixText(out: ReviewAgentOutput, fixOn: readonly string[]): string {
  const lines = out.findings
    .filter((f) => fixOn.includes(f.severity))
    .map(
      (f) =>
        `- ${f.severity}: ${f.file}${f.line === null ? '' : `:${f.line}`}: ${f.title}${f.detail ? `. ${f.detail}` : ''}`,
    );
  return [`Review agent: ${out.summary}`, ...lines].join('\n');
}

function counts(out: ReviewAgentOutput | null) {
  const n = (s: ReviewFinding['severity']) => out?.findings.filter((f) => f.severity === s).length ?? 0;
  return { high: n('high'), medium: n('medium'), low: n('low') };
}

async function logAgent(ctx: ServiceContext, run: Run, stepId: string | null, data: AgentRow): Promise<void> {
  await ctx.store.appendLog({ ...runRow(run, stepId), event: 'review.agent', data, decision: 'info' });
}

/**
 * Q-M6: logs a try that gave no verdict. When it was the last try, the agent gives up on the head:
 * the run waits for a person, and the status sweep (`items/updates.ts`) posts "stuck, needs you".
 */
async function logNoVerdict(ctx: ServiceContext, run: Run, stepId: string | null, headSha: string): Promise<void> {
  const none: AgentRow = { headSha, verdict: null, high: 0, medium: 0, low: 0, posted: false, fix: false };
  await logAgent(ctx, run, stepId, none);
  const rows = await agentRowsOf(ctx, run.id, headSha).catch(() => null);
  if (rows && agentGaveUp(rows)) ctx.log.warn('review.agent_gave_up', { runId: run.id, headSha, tries: rows.length });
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
  if (budgetMs <= 0 || !brief) {
    await logNoVerdict(ctx, run, null, pr.headSha);
    return 'merge-check';
  }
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
    await logNoVerdict(ctx, run, null, pr.headSha);
    return 'merge-check';
  }
  const { result } = outcome;
  if (result.killed || !(await runIs(ctx, run.id, 'waiting'))) return 'wait';
  const out = result.timedOut ? null : parseReviewAgent(result);
  if (!out) {
    await logNoVerdict(ctx, run, result.stepId, pr.headSha);
    return 'merge-check';
  }
  const fixOn = settings.fixOn.length > 0 ? settings.fixOn : REVIEW_FIX_ON_DEFAULT;
  const wants = reviewWantsFix(out, fixOn);
  const fix = wants && (await fitsBudget(ctx, run, fixBudget(f.config.policy), 'review'));
  const body = renderAgentReview(out, { key: item.key, runId: run.id, fix });
  let posted = false;
  try {
    if (ctx.forge.postReview) await ctx.forge.postReview(f.repo, pr.number, { commitSha: pr.headSha, body });
    else await ctx.forge.comment(f.repo, pr.number, body);
    posted = true;
  } catch {
    ctx.log.warn('review.comment_failed', { runId: run.id });
  }
  await logAgent(ctx, run, result.stepId, { headSha: pr.headSha, verdict: out.verdict, ...counts(out), posted, fix });
  // AU-17: the findings become fixed-field lessons (only while `learn` is on; never text).
  // AU fixes S-L7 (agent Y): the pull request's changed paths bound the lesson's area.
  await recordReviewFindings(ctx, { ...run, headSha: pr.headSha }, out.findings, pr.files);
  // Autonomy review fixes (C-M2): a request the budget cannot take holds the merge (`agentHoldsMerge`)
  // and is named, so the owner decides; never a silent merge-check.
  if (wants && !fix) needsOwner(ctx, run.id, pr.headSha, 'budget');
  if (!fix) return 'merge-check';
  // GH-104: the agent's own step added to the run's wall time, so the fix's time budget is checked
  // against the run as it is now (a parked run with no time left starts nothing), not as it was read.
  const current = (await ctx.store.getRun(run.id)) ?? run;
  await startFix(ctx, {
    ...f,
    run: current,
    cause: 'review',
    failedChecks: [],
    agentText: agentFixText(out, fixOn),
    onNotStarted: (why) => needsOwner(ctx, run.id, pr.headSha, why),
  });
  return 'wait';
}
