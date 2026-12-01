// `answer` (plan-v0.3 §3.1 step 3; invariant 21). Takes every open question of the item's parked
// run at once, from the requester only. The texts are masked and stored as one `answer` text row;
// they reach the next `spec` step only through `get_step_input` (V3-10), never a log row or a log
// line here. The run and item go `queued`: the same run, the same branch, the one-slot claim.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  StoreConflictError,
  V03_ACTION_ERRORS,
  type V03ActionErrorRule,
} from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import { DAY_MS, REQUEST_TEXT_DAYS } from './common.js';
import { parseParkedQuestions, resolveAnswers } from './parked.js';

type AnswerRule = Extract<V03ActionErrorRule, 'not-waiting' | 'answers-incomplete' | 'not-requester'>;

const MESSAGES = {
  'not-requester': 'only the requester can answer',
  'not-waiting': 'the item has no run waiting on answers',
  'answers-incomplete': 'answer every open question exactly once (a text or --recommended each)',
} as const satisfies Record<AnswerRule, string>;

/** Fixed text only: the operator log gets the rule and the key, never a question or an answer. */
function refuse(ctx: ServiceContext, rule: AnswerRule, key: string, detail?: string): ApiError {
  ctx.log.warn('intake.answer.refused', { key, rule, ...(detail ? { detail } : {}) });
  return new ApiError(V03_ACTION_ERRORS[rule], MESSAGES[rule], rule);
}

export async function handleAnswer(
  ctx: ServiceContext,
  input: ActionInput<'answer'>,
  caller: Caller,
): Promise<ActionOutput<'answer'>> {
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item');
  // The requester only (and v0.1's one requester is the configured owner, decision 47).
  if (caller.owner.id !== item.requesterId || caller.owner.id !== ctx.config.owner.id) {
    throw refuse(ctx, 'not-requester', item.key);
  }

  const run = await ctx.store.getActiveRun(item.id);
  if (run?.state !== 'waiting' || run.waitKind !== 'answer') throw refuse(ctx, 'not-waiting', item.key);
  const now = ctx.clock.now();
  // Past its 14 days the run is expired by the run module's sweep; never resumed here.
  if (run.expiresAt !== null && run.expiresAt.getTime() <= now.getTime()) {
    throw refuse(ctx, 'not-waiting', item.key, 'expired');
  }
  // The questions are read back to resolve `--recommended` and to count them. Unreadable: fail
  // closed (no guessed count), nothing written.
  const questions = parseParkedQuestions(run.questionTextId ? await ctx.store.getText(run.questionTextId) : null);
  if (!questions) throw refuse(ctx, 'not-waiting', item.key, 'questions-unreadable');

  const answers = resolveAnswers(questions, input.answers, ctx.mask);
  if (!answers) throw refuse(ctx, 'answers-incomplete', item.key);

  try {
    const resumed = await ctx.store.answerRun({
      runId: run.id,
      maskedAnswersJson: JSON.stringify(answers),
      count: answers.length,
      textExpiresAt: new Date(now.getTime() + REQUEST_TEXT_DAYS * DAY_MS),
      actor: caller.actor,
    });
    ctx.log.info('intake.answer.queued', { key: item.key, count: answers.length, door: caller.door });
    return { key: item.key, runId: resumed.id, state: 'queued' };
  } catch (e) {
    if (!(e instanceof StoreConflictError)) throw e;
    // Answered, killed or expired meanwhile: the store wrote nothing.
    throw refuse(ctx, e.code === 'incomplete' ? 'answers-incomplete' : 'not-waiting', item.key);
  }
}
