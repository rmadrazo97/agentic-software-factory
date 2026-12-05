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
import { fitsBudget, startFix } from './fix.js';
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

/** Whether `run` already has a `review.agent` row for `headSha` (the agent runs once per head). */
export async function reviewedByAgent(ctx: ServiceContext, runId: string, headSha: string): Promise<boolean> {
  return (await latestAgentRow(ctx, runId, headSha)) !== null;
}

/** The latest `review.agent` row of `run` for `headSha`, or null. */
export async function latestAgentRow(
  ctx: ServiceContext,
  runId: string,
  headSha: string,
): Promise<Extract<LogEntryInput, { event: 'review.agent' }>['data'] | null> {
  let found: Extract<LogEntryInput, { event: 'review.agent' }>['data'] | null = null;
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({ runId, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
    for (const e of page) if (e.event === 'review.agent' && e.data.headSha === headSha) found = e.data;
    if (page.length < 1000) return found;
    afterId = page[page.length - 1]?.id;
  }
}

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

async function logAgent(
  ctx: ServiceContext,
  run: Run,
  stepId: string | null,
  data: Extract<LogEntryInput, { event: 'review.agent' }>['data'],
): Promise<void> {
  await ctx.store.appendLog({ ...runRow(run, stepId), event: 'review.agent', data, decision: 'info' });
}

/**
 * Runs the review agent on the run's head when the switch is on and it has not run on this head.
 * Fails closed: a step it cannot run or an output it cannot read is logged with verdict null
 * (which `agent-reviewed` auto-merge never takes for an approval) and the run waits for the owner.
 */
export async function reviewAgentPhase(ctx: ServiceContext, f: VerifyRequest): Promise<ReviewAgentNext> {
  const settings = f.config.policy.reviewAgent;
  if (!settings) return 'merge-check';
  const { run, pr, item } = f;
  // Onboarding and Program pull requests are only ever merged by a person (§4): no agent review.
  if (item.route === 'onboard' || item.route === 'program') return 'merge-check';
  if (await reviewedByAgent(ctx, run.id, pr.headSha)) return 'merge-check';
  if (await ctx.control.paused()) return 'wait';
  const none = { headSha: pr.headSha, verdict: null, high: 0, medium: 0, low: 0, posted: false, fix: false };
  const budgetMs = budgetLeftMs(run, f.config.runner.timeoutMinutes);
  const brief = await ctx.store.getBrief(run.briefId);
  if (budgetMs <= 0 || !brief) {
    await logAgent(ctx, run, null, none);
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
    await logAgent(ctx, run, null, none);
    return 'merge-check';
  }
  const { result } = outcome;
  if (result.killed || !(await runIs(ctx, run.id, 'waiting'))) return 'wait';
  const out = result.timedOut ? null : parseReviewAgent(result);
  if (!out) {
    await logAgent(ctx, run, result.stepId, none);
    return 'merge-check';
  }
  const fixOn = settings.fixOn.length > 0 ? settings.fixOn : REVIEW_FIX_ON_DEFAULT;
  const fix = reviewWantsFix(out, fixOn) && (await fitsBudget(ctx, run, fixBudget(f.config.policy), 'review'));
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
  if (!fix) return 'merge-check';
  await startFix(ctx, { ...f, cause: 'review', failedChecks: [], agentText: agentFixText(out, fixOn) });
  return 'wait';
}
