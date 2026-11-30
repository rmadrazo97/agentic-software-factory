// `request` (plan §10, §12; invariants 1 and 6). Creates an item in `created` from the owner's
// text. The text is untrusted input whichever door sent it (decision 23): it is masked here,
// stored only as `run_text` (kind `request`), and read again only by triage, as data.
import { type ActionInput, type ActionOutput, ApiError } from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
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
