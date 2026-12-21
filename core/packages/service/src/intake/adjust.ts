// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `adjust`, the owner's change to a draft
// brief, on the CLI and the console.
//
// - `mode: 'accept'` is an accept (decision: "adjust-accept is an accept"): `handleAccept` runs every
//   accept check of the door in that door's order, owner only, and refuses with `decision.refused`.
//   After every check, each of the draft's questions must be answered exactly once
//   (`answers-incomplete`). The masked answers are stored with the accept as the run's `question`
//   and `answer` rows, so the run's first step reads them as settled answers, as after `answer`.
//   On the CLI an answer may say `remember`: the answer row keeps that beside it, for the publisher
//   (`publish/memory.ts`); no step reads it (`ParkedAnswersSchema` leaves it out).
// - `mode: 'triage'`: the item must be `triaged` on draft `version`. The note goes through the
//   redactor and the mask before it is used (it is never stored), and triage runs again with one
//   settled round, the draft's questions and the owner's note (`retriageWithAnswer`, which frames
//   it as data under the settled heading). The re-triage is queued for the intake tick, so it never
//   runs beside the tick's own triage; a restart loses a queued note (the owner sends it again).
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  type CliAdjustAnswer,
  type SpecQuestion,
  STEP_LIMITS,
  StoredAnswersSchema,
  type WorkItem,
} from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import { type AcceptAnswers, type AcceptAs, handleAccept } from './accept.js';
import {
  cliOwnerOnly,
  consoleOwnerProof,
  DECISION_REFUSALS,
  type DecisionRefusal,
  decisionDoorIsOn,
  refuseDecision,
  refuseUnverified,
} from './decision.js';
import { maskCapped, resolveAnswers } from './parked.js';
import { type AnswerRound, redactTriageText, retriageWithAnswer } from './triage.js';

const NOTE_UNREDACTED: DecisionRefusal = {
  check: 'note-unredacted',
  code: 'unavailable',
  rule: 'note-unredacted',
  message: 'the note could not be redacted; nothing was changed',
};

export async function handleAdjust(
  ctx: ServiceContext,
  input: ActionInput<'adjust'>,
  caller: Caller,
): Promise<ActionOutput<'adjust'>> {
  if (input.mode === 'accept') return adjustAccept(ctx, input, caller);
  return adjustTriage(ctx, input, caller);
}

// ---- accept mode ----

/**
 * The owner's answers against the draft's questions: every question once, by its 1-based `n`;
 * masked and capped as a parked run's (`resolveAnswers`). Null: missing, repeated or unknown `n`, or
 * a sentence to remember of which the mask leaves nothing.
 */
export function adjustAnswers(
  questions: readonly string[],
  answers: readonly CliAdjustAnswer[],
  mask: ServiceContext['mask'],
): AcceptAnswers | null {
  if (questions.length === 0) return null;
  // The parked question format; the owner's answer is the settled one, so it is also the recommendation.
  const byN = new Map(answers.map((a) => [a.n, a.text]));
  const parked: SpecQuestion[] = questions.map((q, i) => ({
    text: maskCapped(mask, q, STEP_LIMITS.question),
    recommended: maskCapped(mask, byN.get(i + 1) ?? q, STEP_LIMITS.question),
  }));
  const resolved = resolveAnswers(parked, answers, mask);
  if (!resolved) return null;
  const sentences = new Map(answers.map((a) => [a.n, a.remember]));
  const stored = StoredAnswersSchema.safeParse(
    resolved.map((a) => {
      const s = sentences.get(a.n);
      if (s === undefined) return a;
      return {
        ...a,
        remember: typeof s === 'string' ? mask(s).trim() && maskCapped(mask, s, STEP_LIMITS.remember) : s,
      };
    }),
  );
  if (!stored.success) return null;
  return {
    maskedQuestionsJson: JSON.stringify(parked),
    maskedAnswersJson: JSON.stringify(stored.data),
    count: stored.data.length,
  };
}

async function adjustAccept(
  ctx: ServiceContext,
  input: Extract<ActionInput<'adjust'>, { mode: 'accept' }>,
  caller: Caller,
): Promise<ActionOutput<'adjust'>> {
  const as: AcceptAs = {
    ownerOnly: true,
    refuse: (actor, workItemId, r, extra) => refuseDecision(ctx, 'adjust', actor, workItemId, r, extra),
    answers: (questions) => adjustAnswers(questions, input.answers, ctx.mask),
  };
  const { mode: _mode, answers: _answers, ...accept } = input;
  return handleAccept(ctx, accept, caller, as);
}

// ---- triage mode ----

interface QueuedRetriage {
  itemId: string;
  version: number;
  round: AnswerRound;
}

const queues = new WeakMap<object, QueuedRetriage[]>();

function queueOf(ctx: Pick<ServiceContext, 'store'>): QueuedRetriage[] {
  let q = queues.get(ctx.store);
  if (q === undefined) {
    q = [];
    queues.set(ctx.store, q);
  }
  return q;
}

async function adjustTriage(
  ctx: ServiceContext,
  input: Extract<ActionInput<'adjust'>, { mode: 'triage' }>,
  callerIn: Caller,
): Promise<ActionOutput<'adjust'>> {
  let caller = callerIn;
  const item = await ctx.store.getWorkItemByKey(input.key);
  // 1. The door is on (a console refusal before the token check is the service's row).
  if (!decisionDoorIsOn(ctx, caller)) {
    throw await refuseUnverified(ctx, 'adjust', item?.id ?? null, DECISION_REFUSALS.doorOff);
  }
  if (!item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  const onConsole = caller.door === 'console';
  const refuse = (r: DecisionRefusal) =>
    onConsole ? refuseUnverified(ctx, 'adjust', item.id, r) : refuseDecision(ctx, 'adjust', caller.actor, item.id, r);
  // 2. CLI: the owner, by the CLI API token.
  if (!onConsole) caller = await cliOwnerOnly(ctx, 'adjust', caller, item);
  // 3. The item is `triaged` on draft `version`.
  const brief = await ctx.store.getLatestBrief(item.id);
  if (item.state !== 'triaged' || brief?.status !== 'draft' || brief.version !== input.version || brief.redactedAt) {
    throw await refuse(DECISION_REFUSALS.stale);
  }
  // 4. Console: the nonce (its version is this draft's), the proof age, the token, the owner.
  let signedInAt: Date | undefined;
  if (onConsole) {
    const p = await consoleOwnerProof(
      ctx,
      'adjust',
      caller,
      item,
      input,
      (b) => b.version === input.version && b.sha256 === brief.sha256,
    );
    caller = p.caller;
    signedInAt = p.signedInAt;
  }
  return queueTriage(ctx, caller, item, brief, input.note, signedInAt);
}

/**
 * GH-115 part 5: `adjust <KEY> note <text>` on the team chat door, for the owner the chat decision
 * route resolved through the link book (its door, owner and item checks came first). The item must
 * be `triaged` on a draft (the latest draft's version is the one sent back); then as on the CLI.
 */
export async function handleChatAdjustTriage(
  ctx: ServiceContext,
  item: WorkItem,
  note: string,
  caller: Caller,
): Promise<ActionOutput<'adjust'>> {
  const brief = await ctx.store.getLatestBrief(item.id);
  if (item.state !== 'triaged' || brief?.status !== 'draft' || brief.redactedAt) {
    throw await refuseDecision(ctx, 'adjust', caller.actor, item.id, DECISION_REFUSALS.stale);
  }
  return queueTriage(ctx, caller, item, brief, note);
}

/** Steps 5 on: the note cleaned, `brief.adjusted` written and the re-triage queued. */
async function queueTriage(
  ctx: ServiceContext,
  caller: Caller,
  item: WorkItem,
  brief: { version: number; sha256: string; body: { questions: string[] } },
  rawNote: string,
  signedInAt?: Date,
): Promise<ActionOutput<'adjust'>> {
  // 5. The note, redacted and masked before it is used. It is never stored.
  const note = await cleanNote(ctx, rawNote);
  if (note === null) throw await refuseDecision(ctx, 'adjust', caller.actor, item.id, NOTE_UNREDACTED);
  await ctx.store.appendLog({
    event: 'brief.adjusted',
    data: {
      mode: 'triage',
      version: brief.version,
      sha256: brief.sha256,
      ...(signedInAt ? { signedInAt: signedInAt.toISOString() } : {}),
    },
    workItemId: item.id,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: caller.actor,
  });
  const queue = queueOf(ctx);
  // One queued note per item: a newer one replaces an older one not yet run.
  const at = queue.findIndex((q) => q.itemId === item.id);
  const entry = { itemId: item.id, version: brief.version, round: { questions: brief.body.questions, answer: note } };
  if (at >= 0) queue[at] = entry;
  else queue.push(entry);
  ctx.log.info('intake.adjust.triage-queued', { key: item.key, version: brief.version, door: caller.door });
  return { key: item.key, state: 'created' };
}

/** The note through the redactor (when one is wired) and the mask; null: the redactor refused. */
async function cleanNote(ctx: ServiceContext, note: string): Promise<string | null> {
  let text = ctx.mask(note);
  if (ctx.redactor) {
    const r = await redactTriageText(ctx.redactor, text);
    if (!r.ok) return null;
    text = ctx.mask(r.text);
  }
  return text;
}

/**
 * The intake tick: runs the queued re-triages, oldest first. One whose item moved on (no longer
 * `triaged` on that draft) is dropped; one deferred (the month, the provider) waits for a later
 * tick. Returns how many ran.
 */
export async function runAdjustRetriages(ctx: ServiceContext): Promise<number> {
  const queue = queueOf(ctx);
  let ran = 0;
  for (const entry of [...queue]) {
    const item: WorkItem | null = await ctx.store.getWorkItem(entry.itemId);
    const brief = item ? await ctx.store.getLatestBrief(item.id) : null;
    if (item?.state !== 'triaged' || brief?.status !== 'draft' || brief.version !== entry.version) {
      queue.splice(queue.indexOf(entry), 1);
      continue;
    }
    const r = await retriageWithAnswer(ctx, item, [entry.round]);
    if (r === 'deferred') continue;
    queue.splice(queue.indexOf(entry), 1);
    if (r === 'unavailable') ctx.log.warn('intake.adjust.triage-unavailable', { key: item.key });
    else ran += 1;
  }
  return ran;
}
