// `answer` (plan-v0.3 §3.1 step 3; invariant 21). Takes every open question of the item's parked
// run at once, from the requester only. The texts are masked and stored as one `answer` text row;
// they reach the next `spec` step only through `get_step_input` (V3-10), never a log row or a log
// line here. The run and item go `queued`: the same run, the same branch, the one-slot claim.
// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): on the decision doors (CLI, console) the
// door must be on and the caller the configured owner, who may answer any parked run (`not-owner`);
// the console also needs the decision nonce and the owner's GitHub proof. MCP and Slack keep the
// requester rule whatever the setting. Every refusal writes `decision.refused { action: 'answer' }`.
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
import {
  CHAT_DOOR_OFF,
  type ChatOwnerCall,
  cliOwnerOnly,
  consoleOwnerProof,
  DECISION_REFUSALS,
  decisionDoorIsOn,
  refuseDecision,
  refuseUnverified,
} from './decision.js';
import { parseParkedQuestions, resolveAnswers } from './parked.js';

type AnswerRule = Extract<V03ActionErrorRule, 'not-waiting' | 'answers-incomplete' | 'not-requester'>;

const MESSAGES = {
  'not-requester': 'only the requester can answer',
  'not-waiting': 'the item has no run waiting on answers',
  'answers-incomplete': 'answer every open question exactly once (a text or --recommended each)',
} as const satisfies Record<AnswerRule, string>;

/**
 * Fixed text only: the operator log gets the rule and the key, never a question or an answer.
 * GH-115 part 3: the refusal is also a `decision.refused` row, as the caller.
 */
async function refuse(
  ctx: ServiceContext,
  caller: Caller,
  rule: AnswerRule,
  item: { id: string; key: string },
  detail?: string,
): Promise<ApiError> {
  ctx.log.warn('intake.answer.refused', { key: item.key, rule, ...(detail ? { detail } : {}) });
  await refuseDecision(ctx, 'answer', caller.actor, item.id, {
    check: rule,
    code: V03_ACTION_ERRORS[rule],
    rule,
    message: MESSAGES[rule],
  });
  return new ApiError(V03_ACTION_ERRORS[rule], MESSAGES[rule], rule);
}

export async function handleAnswer(
  ctx: ServiceContext,
  input: ActionInput<'answer'>,
  callerIn: Caller,
  /**
   * GH-115 part 5: the owner on the team chat door, resolved through the link book. With it, `chat`
   * must be a decision door and the owner may answer any parked run, as on the CLI.
   */
  chat?: ChatOwnerCall,
): Promise<ActionOutput<'answer'>> {
  let caller = callerIn;
  const item = await ctx.store.getWorkItemByKey(input.key);
  const decisionDoor = caller.door === 'cli' || caller.door === 'console';
  // GH-115 part 3: a decision door must be on (the CLI always is).
  if (decisionDoor && !decisionDoorIsOn(ctx, caller)) {
    throw await refuseUnverified(ctx, 'answer', item?.id ?? null, DECISION_REFUSALS.doorOff);
  }
  if (chat && !decisionDoorIsOn(ctx, caller, chat)) {
    throw await refuseDecision(ctx, 'answer', caller.actor, item?.id ?? null, CHAT_DOOR_OFF);
  }
  if (!item) throw new ApiError('not-found', 'no such item');
  if (caller.door === 'console') {
    // The nonce is for this item (a parked run has no draft: `(key, null, null)`; with a draft
    // shown, it must still be the latest), then the token, the nonce's person and the owner.
    const latest = await ctx.store.getLatestBrief(item.id);
    const draft = latest?.status === 'draft' ? latest : null;
    caller = (
      await consoleOwnerProof(
        ctx,
        'answer',
        caller,
        item,
        input,
        (b) =>
          (b.version === null && b.sha256 === null) ||
          (draft !== null && b.version === draft.version && b.sha256 === draft.sha256),
      )
    ).caller;
  } else if (caller.door === 'cli') {
    // The configured owner, by the CLI API token, may answer any parked run.
    caller = await cliOwnerOnly(ctx, 'answer', caller, item);
  } else if (!chat && (caller.owner.id !== item.requesterId || caller.owner.id !== ctx.config.owner.id)) {
    // MCP and Slack: the requester only (and v0.1's one requester is the configured owner, decision 47).
    // GH-115 part 5: a chat owner (checked by the chat decision route) may answer any parked run.
    throw await refuse(ctx, caller, 'not-requester', item);
  }

  const run = await ctx.store.getActiveRun(item.id);
  if (run?.state !== 'waiting' || run.waitKind !== 'answer') throw await refuse(ctx, caller, 'not-waiting', item);
  const now = ctx.clock.now();
  // Past its 14 days the run is expired by the run module's sweep; never resumed here.
  if (run.expiresAt !== null && run.expiresAt.getTime() <= now.getTime()) {
    throw await refuse(ctx, caller, 'not-waiting', item, 'expired');
  }
  // The questions are read back to resolve `--recommended` and to count them. Unreadable: fail
  // closed (no guessed count), nothing written.
  const questions = parseParkedQuestions(run.questionTextId ? await ctx.store.getText(run.questionTextId) : null);
  if (!questions) throw await refuse(ctx, caller, 'not-waiting', item, 'questions-unreadable');

  const answers = resolveAnswers(questions, input.answers, ctx.mask);
  if (!answers) throw await refuse(ctx, caller, 'answers-incomplete', item);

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
    throw await refuse(ctx, caller, e.code === 'incomplete' ? 'answers-incomplete' : 'not-waiting', item);
  }
}
