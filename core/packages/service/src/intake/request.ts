// `request` (plan §10, §12; invariants 1 and 6). Creates an item in `created` from the owner's
// text. The text is untrusted input whichever door sent it (decision 23): it is masked here,
// stored only as `run_text` (kind `request`), and read again only by triage, as data.
// v0.8 (plan-v0.8 3.2, inv-70): with `DeployConfig.tracker` set, `request` creates the tracker item
// instead (the masked text is its title and body: the member's own words, in their tracker) and
// the service records key, tracker ID, app and requester only. No `run_text` row is written; triage
// reads the text back from the tracker (`items/text.ts`). Without a tracker: v0.7's path, until
// V8-14's second migration ends it.
import { type ActionInput, type ActionOutput, ApiError, maskLine } from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import { serialItems } from '../items/lock.js';
import { DAY_MS, REQUEST_TEXT_DAYS, refuseRequest, requestApp } from './common.js';

export async function handleRequest(
  ctx: ServiceContext,
  input: ActionInput<'request'>,
  caller: Caller,
): Promise<ActionOutput<'request'>> {
  const owner = ctx.config.owner;
  // v0.1 has one requester: the configured owner (decision 47). Decisions use the numeric ID.
  if (caller.owner.id !== owner.id) {
    throw await refuseRequest(ctx, caller.actor, caller.owner.id, 'refused', {
      check: 'not-owner',
      rule: 'not-owner',
      message: 'only the configured owner can request',
    });
  }
  if (await ctx.control.paused()) {
    throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
      check: 'paused',
      rule: 'paused',
      message: 'the factory is paused; run `factory resume` first',
    });
  }
  const target = requestApp(ctx.factory.current(), input.app);
  if (!target.ok) throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', target.refusal);

  // The repo must be in the owner's own account (decision 47's scope). Unreadable: refuse.
  let ownerId: number;
  try {
    ownerId = (await ctx.forge.installation(target.repo)).ownerId;
  } catch {
    ctx.log.warn('intake.request.forge-unavailable', { check: 'installation' });
    throw new ApiError('unavailable', 'the forge could not be read; nothing was created');
  }
  if (ownerId !== owner.id) {
    throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
      check: 'repo-not-owned',
      rule: 'repo-not-owned',
      message: "the app's repository is not in the owner's account",
    });
  }

  // v0.8 (3.2): with the tracker door deployed, the item lives in the tracker (inv-70).
  if (ctx.config.deploy?.tracker) return requestInTracker(ctx, input, caller);

  const now = ctx.clock.now();
  const item = await ctx.store.createWorkItem({
    app: input.app,
    requesterId: owner.id,
    requesterLogin: owner.login,
    maskedRequestText: ctx.mask(input.text),
    textExpiresAt: new Date(now.getTime() + REQUEST_TEXT_DAYS * DAY_MS),
    actor: caller.actor,
  });
  ctx.log.info('intake.request.created', { key: item.key, door: caller.door });
  return { key: item.key, state: 'created' };
}

/** The tracker item's title (ours): the masked text's first line, capped. Never shown by a door. */
export const REQUEST_TITLE_MAX = 120;

/** The first non-blank line of the masked text, one line, at most `REQUEST_TITLE_MAX` code points. */
export function requestTitle(masked: string): string {
  const first = masked.split('\n').find((l) => l.trim() !== '') ?? '';
  const line = maskLine(first, REQUEST_TITLE_MAX);
  return line === '' ? 'Factory request' : line;
}

async function requestInTracker(
  ctx: ServiceContext,
  input: ActionInput<'request'>,
  caller: Caller,
): Promise<ActionOutput<'request'>> {
  const masked = ctx.mask(input.text);
  // The requester's opaque ID first: a store failure leaves no orphan issue behind.
  const requester = caller.person?.opaqueId ?? (await ctx.store.personId(ctx.config.owner.id)).id;
  const ref = await serialItems(ctx.tracker, async () => {
    let facts: Awaited<ReturnType<ServiceContext['tracker']['create']>>;
    try {
      facts = await ctx.tracker.create({ kind: 'request', app: input.app, title: requestTitle(masked), body: masked });
    } catch {
      ctx.log.warn('intake.request.tracker-unavailable', { door: caller.door });
      throw new ApiError('unavailable', 'the tracker could not be written; nothing was created');
    }
    const put = await ctx.store.putItemRef({
      key: facts.key,
      trackerId: facts.trackerId,
      app: input.app,
      gated: false,
      eventKind: null,
      requester,
      actor: caller.actor,
    });
    return put.ref;
  });
  ctx.log.info('intake.request.created', { key: ref.key, door: caller.door, tracker: true });
  let url: string | undefined;
  try {
    url = ctx.tracker.url(ref.key);
  } catch {
    url = undefined;
  }
  return { key: ref.key, state: 'created', ...(url ? { url } : {}) };
}
