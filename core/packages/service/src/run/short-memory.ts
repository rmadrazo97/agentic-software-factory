// Short memory: what a later step of the same run is told about it. Each build and fix leaves its masked
// report; a fix gets the newest of them and the owner's answers, a verify the answers. It is a help, never
// a gate: what cannot be stored or read is left out, and the run goes on.
//
// A step's text comes from the locked pack, so a field is sent only when that text holds the line that
// explains it (`FIELD_LABELS`): an older pack's step gets exactly the input it got before.
import {
  type EarlierOutcome,
  type EarlierStep,
  EarlierStepSchema,
  type EffectiveConfig,
  earlierChars,
  FIELD_LABELS,
  type FixCause,
  type FixInput,
  isUnsafeForTerminal,
  mask,
  notesPutBackFact,
  type Run,
  STEP_LIMITS,
  type StepReport,
  TEXT_TTL_DAYS,
  type VerifyInput,
  type WorkItem,
} from '@asf/api';
import type { PublishResult, ServiceContext } from '../context.js';
import { lockedPack } from './checks.js';
import { answersFor } from './parked.js';
import { cut, maskPlain } from './untrusted-text.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** The newest fixes a fix step is told of, beside the build. */
const EARLIER_FIXES = STEP_LIMITS.earlierMax - 1;

/**
 * A report's text, masked and without the characters nobody sees (a bell, a backspace, a bare return).
 * Masked again once they are gone, as `maskPlain` does for terminal codes.
 */
const plain = (text: string) =>
  mask([...maskPlain(text)].filter((ch) => !isUnsafeForTerminal(ch.codePointAt(0) ?? 0)).join('')).trim();

const errorOf = (err: unknown) => (err instanceof Error ? err.name : 'unknown');

/**
 * Keeps what a build or fix reported, once its work was published or found unchanged (a lost step leaves
 * nothing). `service` is what the service knows itself: the outcome, and why a fix ran. `notesPutBack`:
 * said before the step's own summary, so the next step does not try the same again. Never throws.
 */
export async function keepReport(
  ctx: Pick<ServiceContext, 'store' | 'clock' | 'log'>,
  runId: string,
  stepId: string,
  report: StepReport,
  service: { outcome: PublishResult['kind']; cause?: FixCause },
  notesPutBack?: number,
): Promise<void> {
  if (service.outcome !== 'published' && service.outcome !== 'unchanged') return;
  try {
    await ctx.store.setStepReport({
      runId,
      stepId,
      maskedReport: JSON.stringify({
        summary: `${notesPutBack ? `(${notesPutBackFact(notesPutBack)}) ` : ''}${plain(report.summary)}`,
        testsRun: report.testsRun.map((t) => ({ command: plain(t.command), passed: t.passed })),
        ...service,
      }),
      expiresAt: new Date(ctx.clock.now().getTime() + TEXT_TTL_DAYS * DAY_MS),
    });
  } catch (err) {
    ctx.log.warn('run.report_not_kept', { runId, stepId, error: errorOf(err) });
  }
}

/** How many of the service's own notes the step changed, and the publish put back. */
export const putBackIn = (p: PublishResult): number | undefined =>
  p.kind === 'published' || p.kind === 'unchanged' ? p.notesPutBack : undefined;

/** A stored report as a fix step sees it, masked again and cut; null for one that cannot be read. */
function earlierStep(kind: string, body: string): EarlierStep | null {
  try {
    const r = JSON.parse(body) as StepReport & { outcome: EarlierOutcome; cause?: FixCause };
    const step = EarlierStepSchema.safeParse({
      kind,
      ...(r.cause !== undefined ? { cause: r.cause } : {}),
      outcome: r.outcome,
      summary: cut(plain(r.summary), STEP_LIMITS.earlierSummary) || '(no summary)',
      testsRun: r.testsRun.slice(0, STEP_LIMITS.earlierTestsMax).map((t) => ({
        command: cut(plain(t.command), STEP_LIMITS.earlierCommand) || '(no command)',
        passed: t.passed,
      })),
    });
    return step.success ? step.data : null;
  } catch {
    return null;
  }
}

/** The run's last build and its newest fixes, oldest first, within `earlierTotal`. */
async function readEarlier(ctx: Pick<ServiceContext, 'store'>, runId: string): Promise<EarlierStep[]> {
  const read = (await ctx.store.listStepReports(runId)).flatMap((r) => earlierStep(r.kind, r.body) ?? []);
  // A build redone after a crash may find its work already published: the try that published it counts.
  const builds = read.filter((s) => s.kind === 'build');
  const build = [builds.findLast((s) => s.outcome === 'published') ?? builds.at(-1)];
  const fixes = read.filter((s) => s.kind === 'fix').slice(-EARLIER_FIXES);
  const steps = read.filter((s) => build.includes(s) || fixes.includes(s));
  // Over the total, the oldest step's commands go first: the summaries alone always fit.
  while (earlierChars(steps) > STEP_LIMITS.earlierTotal) {
    const oldest = steps.find((s) => s.testsRun.length > 0);
    if (!oldest) return [];
    oldest.testsRun.pop();
  }
  return steps;
}

/**
 * The owner's settled answers, for a run whose build got them: on the other routes they went into the
 * spec. None when their text is gone: only the build fails for that.
 */
async function readAnswers(
  ctx: Pick<ServiceContext, 'store'>,
  run: Run,
  item: WorkItem,
): Promise<NonNullable<FixInput['answers']>> {
  if (run.answerTextId === null || (item.route !== 'direct' && item.route !== 'brief')) return [];
  return (await answersFor(ctx, run))?.answers ?? [];
}

export interface MemoryOf {
  run: Run;
  item: WorkItem;
  config: EffectiveConfig;
}

type MemoryContext = Pick<ServiceContext, 'store' | 'packSource' | 'log'>;

/** `read`'s list for the field, or nothing: no label line in `kit`, nothing to tell, or a failed read. */
async function labelled<T>(
  ctx: MemoryContext,
  runId: string,
  kit: string,
  field: 'earlier' | 'answers',
  read: () => Promise<T[]>,
): Promise<T[] | null> {
  if (!kit.includes(FIELD_LABELS[field])) return null;
  try {
    const found = await read();
    return found.length > 0 ? found : null;
  } catch (err) {
    ctx.log.warn('run.memory_unreadable', { runId, field, error: errorOf(err) });
    return null;
  }
}

/** What a fix (a conflict fix too) is told of its run: the fields to spread into its input. */
export async function memoryForFix(ctx: MemoryContext, m: MemoryOf): Promise<Pick<FixInput, 'earlier' | 'answers'>> {
  const locked = await lockedPack(ctx, m.config);
  if ('rules' in locked) return {};
  const kit = locked.pack.kitText.fix;
  const earlier = await labelled(ctx, m.run.id, kit, 'earlier', () => readEarlier(ctx, m.run.id));
  const answers = await labelled(ctx, m.run.id, kit, 'answers', () => readAnswers(ctx, m.run, m.item));
  return { ...(earlier ? { earlier } : {}), ...(answers ? { answers } : {}) };
}

/** What a run's verify is told: the answers only. It judges the work, not what the steps said of it. */
export async function memoryForVerify(ctx: MemoryContext, m: MemoryOf): Promise<Pick<VerifyInput, 'answers'>> {
  const locked = await lockedPack(ctx, m.config);
  if ('rules' in locked) return {};
  const kit = locked.pack.kitText.verify;
  const answers = await labelled(ctx, m.run.id, kit, 'answers', () => readAnswers(ctx, m.run, m.item));
  return answers ? { answers } : {};
}
