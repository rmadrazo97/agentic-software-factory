// Parked runs (plan-v0.3 §3.1 steps 2 to 4, invariant 21). A `spec` step's questions park the
// run: masked, stored as one `question` text row (`store.parkRun`), no sandbox held. `answer`
// (V3-9, intake) stores the requester's masked answers as one `answer` row and queues the run;
// the next `spec` step reads them back here, and they reach the agent only through
// `get_step_input` (`SpecInput.answers`). One round: a run that was parked once never parks again.
//
// The two text rows are JSON, shared with intake (`answer` checks every `n`) and `status`:
//   question row: `[{ "n": 1, "text": "…", "recommended": "…" }, …]`   (n = 1..count, in order)
//   answer row:   `[{ "n": 1, "answer": "…" }, …]`   (each open `n` once; `text` is read as
//                 `answer` too, and `{ "n", "recommended": true }` takes the question's
//                 recommended answer)
import {
  ANSWER_WAIT_EXPIRY_DAYS,
  type Run,
  type SpecInput,
  type SpecQuestion,
  STEP_LIMITS,
  StoreConflictError,
  maskLine,
} from '@asf/api';
import type { Parked, ServiceContext } from '../context.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** One parked question as stored and as `status` shows it (masked). */
export interface ParkedQuestion {
  n: number;
  text: string;
  recommended: string;
}

/** A run that was parked on questions before (its one round is used). */
export class SecondRound extends Error {
  override readonly name = 'SecondRound';
  constructor() {
    super('a run is parked on questions at most once');
  }
}

/** `Parked` (context.ts): parks a run whose `spec` step returned questions. */
export class ParkedRuns implements Parked {
  constructor(private readonly ctx: () => ServiceContext) {}

  async park(runId: string, stepId: string, q: SpecQuestion[]): Promise<void> {
    const ctx = this.ctx();
    if (q.length < 1 || q.length > STEP_LIMITS.questionsMax) throw new Error('one to five questions');
    const run = await ctx.store.getRun(runId);
    if (!run) throw new StoreConflictError('not-found', 'run not found');
    const step = await ctx.store.getStep(stepId);
    // Only the run's own ended `spec` step parks it: the sandbox is gone (one step, one lifetime).
    if (!step || step.runId !== runId || step.kind !== 'spec' || step.state === 'running')
      throw new StoreConflictError('state', 'only an ended spec step of this run parks it');
    if (await wasParked(ctx, run)) throw new SecondRound();
    const questions: ParkedQuestion[] = q.map((x, i) => ({
      n: i + 1,
      text: maskLine(x.text, STEP_LIMITS.question),
      recommended: maskLine(x.recommended, STEP_LIMITS.question),
    }));
    await ctx.store.parkRun({
      runId,
      wait: { kind: 'answer', maskedQuestionsJson: JSON.stringify(questions), count: questions.length },
      expiresAt: new Date(ctx.clock.now().getTime() + ANSWER_WAIT_EXPIRY_DAYS * DAY_MS),
      actor: 'service',
    });
  }
}

/** Whether the run was ever parked on questions (its `run.parked` row, or a question row). */
export async function wasParked(ctx: Pick<ServiceContext, 'store'>, run: Run): Promise<boolean> {
  if (run.questionTextId !== null || run.answerTextId !== null) return true;
  return (await ctx.store.listLog({ runId: run.id, limit: 1000 })).some((e) => e.event === 'run.parked');
}

/** The stored questions, or null when the row is gone or not in the shape above. */
export function parseQuestions(json: string | null): ParkedQuestion[] | null {
  if (json === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > STEP_LIMITS.questionsMax) return null;
  const out: ParkedQuestion[] = [];
  for (const [i, x] of raw.entries()) {
    if (typeof x !== 'object' || x === null) return null;
    const { n, text, recommended } = x as Record<string, unknown>;
    if (n !== i + 1 || typeof text !== 'string' || typeof recommended !== 'string') return null;
    out.push({ n, text: text.slice(0, STEP_LIMITS.question), recommended: recommended.slice(0, STEP_LIMITS.question) });
  }
  return out;
}

/**
 * The stored answers against the stored questions: every question answered exactly once, else
 * null (fail closed: the step does not run on a partial answer).
 */
export function pairAnswers(questions: readonly ParkedQuestion[], json: string | null): SpecInput['answers'] | null {
  if (json === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const byN = new Map<number, string>();
  for (const x of raw) {
    if (typeof x !== 'object' || x === null) return null;
    const r = x as Record<string, unknown>;
    const q = questions.find((y) => y.n === r.n);
    if (!q || byN.has(q.n)) return null;
    const text = typeof r.answer === 'string' ? r.answer : typeof r.text === 'string' ? r.text : null;
    if (text !== null) byN.set(q.n, text);
    else if (r.recommended === true) byN.set(q.n, q.recommended);
    else return null;
  }
  if (byN.size !== questions.length) return null;
  return questions.map((q) => ({
    n: q.n,
    question: q.text,
    answer: maskLine(byN.get(q.n) ?? '', STEP_LIMITS.answer),
  }));
}

/**
 * `SpecInput.answers` for the run's next `spec` step: absent before any answer; null when the
 * run was answered but the texts are gone or do not pair (the caller fails the run).
 */
export async function answersFor(
  ctx: Pick<ServiceContext, 'store'>,
  run: Run,
): Promise<{ answers: SpecInput['answers'] | undefined } | null> {
  if (run.answerTextId === null) {
    // Parked and queued again without an answer row is not a state `answer` leaves.
    return (await wasParked(ctx, run)) ? null : { answers: undefined };
  }
  const questions = parseQuestions(run.questionTextId ? await ctx.store.getText(run.questionTextId) : null);
  if (!questions) return null;
  const answers = pairAnswers(questions, await ctx.store.getText(run.answerTextId));
  return answers ? { answers } : null;
}

/** The open questions of a run waiting on `answer` (for `status`); null otherwise. */
export async function openQuestions(ctx: Pick<ServiceContext, 'store'>, run: Run): Promise<ParkedQuestion[] | null> {
  if (run.state !== 'waiting' || run.waitKind !== 'answer' || run.questionTextId === null) return null;
  return parseQuestions(await ctx.store.getText(run.questionTextId));
}

/**
 * Runs parked on `answer` or `accept` past their deadline end `expired` (§3.1 step 7, runtime 8:
 * 14 days). The review module expires the `ci` and `review` waits.
 */
export async function expireParked(ctx: ServiceContext): Promise<number> {
  const now = ctx.clock.now().getTime();
  let n = 0;
  for (const kind of ['answer', 'accept'] as const) {
    for (const run of await ctx.store.listRuns({ states: ['waiting'], waitKind: kind })) {
      if (!run.expiresAt || run.expiresAt.getTime() > now) continue;
      await ctx.control.kill(run.id, 'expired', 'service');
      n += 1;
    }
  }
  return n;
}
