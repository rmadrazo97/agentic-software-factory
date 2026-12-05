// `request` (plan §10, §12; invariants 1 and 6). Creates an item in `created` from the owner's
// text. The text is untrusted input whichever door sent it (decision 23): it is masked here.
// v0.8 (plan-v0.8 3.2, inv-70; decision 56's end): `request` creates the tracker item (the masked
// text is its title and body: the member's own words, in their tracker) and the service records
// key, tracker ID, app and requester only. The service stores no request text; triage reads the
// text back from the tracker (`items/text.ts`). v0.7's local intake is gone (V8-14): an install
// without `deploy.tracker` has nowhere to put an item, so `request` refuses (`config-invalid`,
// rule `no-tracker`) before it reads or writes anything (fail closed).
// R-M4: the item's request origin (AU-1's `requesters`) comes from the verified caller
// (`requestOriginFor`): a member asking through a door is `level:<x>`, never `owner`.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  levelOrigin,
  maskLine,
  PERSON_LEVELS,
  type PersonLevel,
  type RequestOrigin,
} from '@asf/api';
import { inLinkedAccount } from '../account.js';
import type { Caller, ServiceContext } from '../context.js';
import { serialItems } from '../items/lock.js';
import { refuseRequest, requestApp } from './common.js';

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
  // v0.8 (3.2, inv-70): items live in the tracker; with none deployed nothing is created.
  if (!ctx.config.deploy?.tracker) {
    throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
      check: 'config-invalid',
      rule: 'no-tracker',
      message: 'no tracker is configured (deploy.tracker); items live in the tracker, so nothing was created',
    });
  }

  // The repo must be in the linked account (decision 47's scope; v0.8: a client organisation). Unreadable: refuse.
  let ownerId: number;
  try {
    ownerId = (await ctx.forge.installation(target.repo)).ownerId;
  } catch {
    ctx.log.warn('intake.request.forge-unavailable', { check: 'installation' });
    throw new ApiError('unavailable', 'the forge could not be read; nothing was created');
  }
  if (!inLinkedAccount(ctx.config, target.repo, ownerId)) {
    throw await refuseRequest(ctx, caller.actor, owner.id, 'refused', {
      check: 'repo-not-owned',
      rule: 'repo-not-owned',
      message: "the app's repository is not in this install's account",
    });
  }

  return requestInTracker(ctx, input, caller);
}

/** The tracker item's title (ours): the masked text's first line, capped. Never shown by a door. */
export const REQUEST_TITLE_MAX = 120;

/** The first non-blank line of the masked text, one line, at most `REQUEST_TITLE_MAX` code points. */
export function requestTitle(masked: string): string {
  const first = masked.split('\n').find((l) => l.trim() !== '') ?? '';
  const line = maskLine(first, REQUEST_TITLE_MAX);
  return line === '' ? 'Factory request' : line;
}

/**
 * R-M4: the item's request origin, from the verified caller, never from the door alone. No acting
 * person: the configured owner's own door token (no applied configuration, or the v0.7 path). An
 * acting person (the door's people check, from a forge-verified ID) is `owner` only when their
 * opaque ID maps back to the configured owner's forge ID; any other member is `level:<x>` at the
 * level read for this call (a Propose member's `level:propose` is never in a rule). Anything that
 * cannot be read is `other` (no rule names it). The owner from an agent session (the CLI's marker,
 * or the MCP door) is `owner-agent`; a member's agent session keeps the member's level.
 */
export async function requestOriginFor(
  ctx: Pick<ServiceContext, 'store' | 'config'>,
  caller: Pick<Caller, 'person' | 'agentShell' | 'door'>,
): Promise<RequestOrigin> {
  const owner = (): RequestOrigin => (caller.agentShell === true || caller.door === 'mcp' ? 'owner-agent' : 'owner');
  if (caller.person === undefined) return owner();
  let forgeId: number | null;
  try {
    forgeId = await ctx.store.forgeIdOf(caller.person.opaqueId);
  } catch {
    return 'other';
  }
  if (forgeId === null) return 'other';
  if (forgeId === ctx.config.owner.id) return owner();
  const level: unknown = caller.person.level;
  return PERSON_LEVELS.includes(level as PersonLevel) ? levelOrigin(level as PersonLevel) : 'other';
}

async function requestInTracker(
  ctx: ServiceContext,
  input: ActionInput<'request'>,
  caller: Caller,
): Promise<ActionOutput<'request'>> {
  const masked = ctx.mask(input.text);
  // The requester's opaque ID first: a store failure leaves no orphan issue behind.
  const requester = caller.person?.opaqueId ?? (await ctx.store.personId(ctx.config.owner.id)).id;
  const origin = await requestOriginFor(ctx, caller);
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
      // The configured owner's forge ID, as v0.1's items held it (every requester check reads it).
      requesterId: ctx.config.owner.id,
      // AU-1: who asked, from the verified caller (R-M4).
      requestOrigin: origin,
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
