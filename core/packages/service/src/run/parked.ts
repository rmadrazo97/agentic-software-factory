// Parked runs (plan-v0.3 §3.1 steps 2 to 4, invariant 21). A `spec` step's questions park the
// run: masked, stored as one `question` text row (`store.parkRun`), no sandbox held. `answer`
// (V3-9, intake) stores the requester's masked answers as one `answer` row and queues the run;
// the next `spec` step reads them back here, and they reach the agent only through
// `get_step_input` (`SpecInput.answers`). One round: a run that was parked once never parks again.
//
// The two text rows are masked JSON, in the format V3-9's `intake/parked.ts` reads and writes:
//   question row: `SpecQuestion[]` in order, `n` the 1-based position (`{ questions }` read too)
//   answer row:   exactly `SpecInput.answers`, `[{ n, question, answer }]`, recommended resolved
import {
  ANSWER_WAIT_EXPIRY_DAYS,
  canMoveItem,
  maskLine,
  ParkedAnswersSchema,
  ParkedQuestionsSchema,
  type Run,
  type SpecInput,
  type SpecQuestion,
  STEP_LIMITS,
  StoreConflictError,
} from '@asf/api';
import { z } from 'zod';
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
    const questions: SpecQuestion[] = q.map((x) => ({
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

// The shared formats (api `ParkedQuestionsSchema`, `ParkedAnswersSchema`; request V3-9).
const QuestionsTextSchema = z.union([ParkedQuestionsSchema, z.object({ questions: ParkedQuestionsSchema }).strict()]);
const AnswersTextSchema = ParkedAnswersSchema;

function parseJson(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The stored questions, numbered, or null when the row is gone or not in the shape above. */
export function parseQuestions(text: string | null): ParkedQuestion[] | null {
  const r = QuestionsTextSchema.safeParse(parseJson(text));
  if (!r.success) return null;
  const list = Array.isArray(r.data) ? r.data : r.data.questions;
  return list.map((q, i) => ({ n: i + 1, text: q.text, recommended: q.recommended }));
}

/**
 * The stored answers against the stored questions: valid `SpecInput.answers`, every question
 * answered exactly once, else null (fail closed: the step does not run on a partial answer).
 */
export function pairAnswers(questions: readonly ParkedQuestion[], text: string | null): SpecInput['answers'] | null {
  const r = AnswersTextSchema.safeParse(parseJson(text));
  if (!r.success || r.data.length !== questions.length) return null;
  const ns = new Set(r.data.map((a) => a.n));
  if (ns.size !== questions.length || !questions.every((q) => ns.has(q.n))) return null;
  return [...r.data].sort((x, y) => x.n - y.n);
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
 * Runs parked on `answer`, `accept` or (GH-143) `blocked` past their deadline end `expired` (§3.1
 * step 7, runtime 8: 14 days). The review module expires the `ci` and `review` waits. Lifecycle review L6: the run
 * is re-read under its row lock and cancelled in the same transaction, only while it still waits
 * on that kind past its deadline, so an answer or accept that queued it meanwhile always wins
 * (`answerRun` and `resumeWithBrief` take the same lock). A parked run holds no step or sandbox.
 */
export async function expireParked(ctx: ServiceContext): Promise<number> {
  const now = ctx.clock.now().getTime();
  let n = 0;
  for (const kind of ['answer', 'accept', 'blocked'] as const) {
    for (const listed of await ctx.store.listRuns({ states: ['waiting'], waitKind: kind })) {
      if (!listed.expiresAt || listed.expiresAt.getTime() > now) continue;
      const cancelled = await ctx.store
        .tx(async (q) => {
          const run = await q.lockRun(listed.id);
          if (run?.state !== 'waiting' || run.waitKind !== kind) return false;
          if (!run.expiresAt || run.expiresAt.getTime() > now) return false;
          const item = await q.getWorkItem(run.workItemId);
          await q.moveRun(run.id, {
            from: 'waiting',
            to: 'cancelled',
            reason: 'expired',
            actor: 'service',
            // An item with a live run is never `failed` (a new run always moves its item to `queued` first), so
            // `failed -> cancelled` (allowed for the owner's `cancel` since #239) is unreachable here.
            ...(item && canMoveItem(item.state, 'cancelled') ? { item: { from: item.state, to: 'cancelled' } } : {}),
          });
          return true;
        })
        .catch((err: unknown) => {
          if (err instanceof StoreConflictError) return false;
          throw err;
        });
      if (cancelled) n += 1;
    }
  }
  return n;
}
