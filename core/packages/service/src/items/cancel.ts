// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `cancel`, the owner's one act to stop an
// item, on the CLI and the console. The service works out which existing path applies:
// - an active run: cancelled as `kill { key }` does it (`RunControl.kill`, reason `killed`), and the
//   item with it; `item.cancelled { via: 'run' }`.
// - an undecided item (`created` or `triaged`), whoever raised it: closed, state `cancelled`, with
//   `reason` (default `not-worth-it`). An agent item goes through `closeRaised` and keeps its key
//   block; a person's item is moved alone and gets none (the block only stops agents re-raising).
//   `item.cancelled { via: 'close', reason }`.
// - a `failed` item (its run or its triage failed; no run is active): closed the same way, so it
//   leaves "needs you" (`failed-run`, `failed-triage`, also one whose pull request was merged all the
//   same). Its failed run stays `failed`. An agent item nobody accepted (its triage failed:
//   `isUndecidedItem`) goes through `closeRaised` and keeps its key block, exactly as `close` does;
//   an item a person accepted (person's or agent's) is moved alone and gets none: accepting it was
//   the decision, so its key is no rejected finding. `item.cancelled { via: 'close', reason }`.
// - anything else (merged, already cancelled, in review with no run): `already-decided`.
// Door on, owner only and, on the console, the nonce and the owner's GitHub proof first
// (`intake/decision.ts`). Every refusal writes `decision.refused { action: 'cancel', check }`.
// GH-115 part 5: the team chat door's owner (`ChatOwnerCall`) with `chat` in the decision doors.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  CANCEL_DEFAULT_REASON,
  isUndecidedItem,
  type LogEventData,
  StoreConflictError,
  V05_ACTION_ERRORS,
  type WorkItem,
} from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import {
  CHAT_DOOR_OFF,
  type ChatOwnerCall,
  cliOwnerOnly,
  consoleOwnerProof,
  DECISION_REFUSALS,
  type DecisionRefusal,
  decisionDoorIsOn,
  refuseDecision,
  refuseUnverified,
} from '../intake/decision.js';

const ALREADY_DECIDED: DecisionRefusal = {
  check: 'already-decided',
  code: V05_ACTION_ERRORS['already-decided'],
  rule: 'already-decided',
  message: 'the item is already decided',
};

/** The undecided states `cancel` closes an item from (no run yet). */
const UNDECIDED: readonly WorkItem['state'][] = ['created', 'triaged'];
/** Every state `cancel` closes an item from when no run is active: undecided, or ended `failed`. */
const CLOSABLE: readonly WorkItem['state'][] = [...UNDECIDED, 'failed'];

export async function handleCancel(
  ctx: ServiceContext,
  input: ActionInput<'cancel'>,
  callerIn: Caller,
  /** GH-115 part 5: the owner on the team chat door, resolved through the link book. */
  chat?: ChatOwnerCall,
): Promise<ActionOutput<'cancel'>> {
  let caller = callerIn;
  const item = await ctx.store.getWorkItemByKey(input.key);
  // 1. The door is on (a console refusal before the token check is the service's row).
  if (!decisionDoorIsOn(ctx, caller, chat)) {
    if (chat) throw await refuseDecision(ctx, 'cancel', caller.actor, item?.id ?? null, CHAT_DOOR_OFF);
    throw await refuseUnverified(ctx, 'cancel', item?.id ?? null, DECISION_REFUSALS.doorOff);
  }
  if (!item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  // 2. The owner: by the CLI API token, or on the console by the nonce and the GitHub proof. The
  // nonce is for this item; it holds a version and hash only when the item had a draft, and then
  // they must still be the latest draft's.
  let signedInAt: Date | undefined;
  if (caller.door === 'console') {
    const latest = await ctx.store.getLatestBrief(item.id);
    const draft = latest?.status === 'draft' ? latest : null;
    const p = await consoleOwnerProof(
      ctx,
      'cancel',
      caller,
      item,
      input,
      (b) =>
        (b.version === null && b.sha256 === null) ||
        (draft !== null && b.version === draft.version && b.sha256 === draft.sha256),
    );
    caller = p.caller;
    signedInAt = p.signedInAt;
  } else if (!chat) {
    caller = await cliOwnerOnly(ctx, 'cancel', caller, item);
  }
  // GH-115 part 5: a chat owner was checked by the chat decision route (link book → owner's person).
  const proof = signedInAt ? { signedInAt: signedInAt.toISOString() } : {};

  // 3. An active run: cancelled as `kill { key }` does it.
  const active = await ctx.store.getActiveRun(item.id);
  if (active) {
    await ctx.control.kill(active.id, 'killed', caller.actor);
    await logCancelled(ctx, caller, item.id, active.id, { via: 'run', ...proof });
    ctx.log.info('items.cancel.run', { key: item.key, door: caller.door });
    return { key: item.key, state: 'cancelled', runId: active.id };
  }

  // 4. An undecided or failed item: closed with the reason.
  if (!CLOSABLE.includes(item.state)) throw await refuseDecision(ctx, 'cancel', caller.actor, item.id, ALREADY_DECIDED);
  const reason = input.reason ?? CANCEL_DEFAULT_REASON;
  // Only an agent item nobody accepted takes the raise path (undecided, or its triage failed).
  const raisePath =
    item.origin === 'agent' && isUndecidedItem({ state: item.state, accepted: item.requesterId !== null });
  try {
    const closed = await ctx.store.tx(async (q) => {
      if (raisePath) {
        // The raise path: `cancelled` with its close reason, so its key stays blocked.
        const r = await q.closeRaised({ key: item.key, reason, now: ctx.clock.now(), actor: caller.actor });
        if (!r.ok) return false;
      } else {
        // A person's item, or one a person accepted: no close reason is stored, so no key is blocked.
        // A failed item is expected still failed, so one retried meanwhile is refused, not closed.
        const from = item.state === 'failed' ? 'failed' : UNDECIDED;
        await q.moveItem(item.id, { from, to: 'cancelled', actor: caller.actor });
      }
      await q.appendLog({
        event: 'item.cancelled',
        data: { via: 'close', reason, ...proof },
        workItemId: item.id,
        runId: null,
        stepId: null,
        decision: 'ok',
        reason: null,
        actor: caller.actor,
      });
      return true;
    });
    if (!closed) throw await refuseDecision(ctx, 'cancel', caller.actor, item.id, ALREADY_DECIDED);
  } catch (e) {
    // The item moved meanwhile (a triage drafted, an accept or a retry queued it): nothing was written.
    if (!(e instanceof StoreConflictError)) throw e;
    throw await refuseDecision(ctx, 'cancel', caller.actor, item.id, ALREADY_DECIDED);
  }
  ctx.log.info('items.cancel.closed', { key: item.key, door: caller.door, reason });
  return { key: item.key, state: 'cancelled' };
}

async function logCancelled(
  ctx: ServiceContext,
  caller: Caller,
  workItemId: string,
  runId: string | null,
  data: LogEventData<'item.cancelled'>,
): Promise<void> {
  await ctx.store.appendLog({
    event: 'item.cancelled',
    data,
    workItemId,
    runId,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: caller.actor,
  });
}
