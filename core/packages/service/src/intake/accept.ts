// `accept` (plan §10, §12; security 5, decisions 24 and 47; invariant 13). Completes only on the
// CLI door, in a forge-authenticated session: the user token is checked with one `GET /user`
// and never stored or logged. The run reads the stored snapshot (`brief_id`), never a later draft.
import {
  ACCEPTABLE_ROUTES,
  type ActionInput,
  type ActionOutput,
  ApiError,
  type DoorKind,
  type EffectiveConfig,
  factoryBranch,
  type NewRun,
  StoreConflictError,
} from '@asf/api';
import { ForgeError } from '@asf/seams';
import type { Caller, ServiceContext } from '../context.js';
import { type BriefRefusalCheck, refuseAccept, requestApp } from './common.js';

/** What a door other than the CLI gives the owner instead of accepting (decision 24). */
export interface AcceptHandOver {
  key: string;
  /** The command that completes accept in the forge-authenticated CLI session. */
  command: string;
}

export function acceptHandOver(key: string): AcceptHandOver {
  return { key, command: `factory accept ${key}` };
}

/**
 * Only the CLI door completes accept: Slack identity (and the MCP door's token) is never a forge
 * identity. Returns null when `door` may accept, else the hand-over.
 */
export function acceptDoorCheck(door: DoorKind, key: string): AcceptHandOver | null {
  return door === 'cli' ? null : acceptHandOver(key);
}

type Refusal = { check: BriefRefusalCheck; code: ApiError['code']; rule: string; message: string };

const R = {
  door: (key: string): Refusal => ({
    check: 'door',
    code: 'forbidden',
    rule: 'door',
    message: `accept completes only on the CLI: run \`${acceptHandOver(key).command}\``,
  }),
  keyMismatch: {
    check: 'key-mismatch',
    code: 'refused',
    rule: 'key-mismatch',
    message: 'the typed key is not the key',
  },
  notOwner: { check: 'not-owner', code: 'refused', rule: 'not-owner', message: 'only the configured owner can accept' },
  badToken: {
    check: 'bad-token',
    code: 'refused',
    rule: 'bad-token',
    message: 'the forge did not accept the user session; sign in again',
  },
  stale: {
    check: 'stale-version',
    code: 'conflict',
    rule: 'stale-version',
    message: 'that brief version is no longer the draft; show the brief again',
  },
  sha: {
    check: 'sha-mismatch',
    code: 'conflict',
    rule: 'sha-mismatch',
    message: 'the brief changed since it was shown; show it again',
  },
  expired: { check: 'expired', code: 'refused', rule: 'expired', message: 'the draft brief has expired' },
  repoNotOwned: {
    check: 'repo-not-owned',
    code: 'refused',
    rule: 'repo-not-owned',
    message: "the app's repository is not in the owner's account",
  },
  route: {
    check: 'route-unsupported',
    code: 'refused',
    rule: 'route-unsupported',
    message: 'this route needs v0.3 and cannot be accepted',
  },
} as const satisfies Record<string, Refusal | ((key: string) => Refusal)>;

export async function handleAccept(
  ctx: ServiceContext,
  input: ActionInput<'accept'>,
  caller: Caller,
): Promise<ActionOutput<'accept'>> {
  // The door is checked first: from any other door no token is looked at and nothing is read.
  if (acceptDoorCheck(caller.door, input.key)) {
    const item = await ctx.store.getWorkItemByKey(input.key);
    throw await refuse(ctx, caller, item?.id ?? null, R.door(input.key));
  }
  if (input.confirmKey !== input.key) throw await refuse(ctx, caller, null, R.keyMismatch);
  const owner = ctx.config.owner;
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item');
  if (caller.owner.id !== owner.id || item.requesterId !== owner.id) {
    throw await refuse(ctx, caller, item.id, R.notOwner);
  }

  // The snapshot: the latest brief must be the draft the person saw (version and hash).
  const brief = await ctx.store.getLatestBrief(item.id);
  if (brief?.status !== 'draft' || item.state !== 'triaged' || brief.version !== input.version) {
    throw await refuse(ctx, caller, item.id, R.stale);
  }
  if (brief.sha256 !== input.sha256) throw await refuse(ctx, caller, item.id, R.sha);
  const now = ctx.clock.now();
  if (brief.expiresAt.getTime() <= now.getTime()) throw await refuse(ctx, caller, item.id, R.expired);
  if (!ACCEPTABLE_ROUTES.includes(brief.body.route)) throw await refuse(ctx, caller, item.id, R.route);

  const config = ctx.factory.current();
  const target = requestApp(config, item.app);
  if (!config || !target.ok) {
    const check = target.ok ? 'config-invalid' : target.refusal.check;
    throw await refuse(ctx, caller, item.id, {
      check,
      code: 'refused',
      rule: target.ok ? 'config-invalid' : target.refusal.rule,
      message: 'the app cannot take runs',
    });
  }

  // The forge session: one `GET /user`. The token goes nowhere else.
  let user: { login: string; id: number };
  try {
    user = await ctx.forge.verifyUserSession(input.userToken);
  } catch (e) {
    if (e instanceof ForgeError && e.code !== 'bad-token') ctx.log.warn('intake.accept.forge-error', { code: e.code });
    throw await refuse(ctx, caller, item.id, R.badToken);
  }
  if (user.id !== owner.id || user.login.toLowerCase() !== owner.login.toLowerCase()) {
    throw await refuse(ctx, caller, item.id, R.notOwner);
  }

  // The repo must still be in the owner's account (decision 47's scope); the run starts from
  // the default branch head as it is now.
  let appCommit: string;
  let repoOwnerId: number;
  try {
    repoOwnerId = (await ctx.forge.installation(target.repo)).ownerId;
    appCommit = (await ctx.forge.defaultBranch(target.repo)).sha;
  } catch {
    throw new ApiError('unavailable', 'the forge could not be read; nothing was accepted');
  }
  if (repoOwnerId !== owner.id) throw await refuse(ctx, caller, item.id, R.repoNotOwned);
  const run = newRunFields(ctx, { workItemId: item.id, app: item.app, appCommit, config });
  try {
    const accepted = await ctx.store.tx(async (q) => {
      const r = await q.acceptBrief({
        briefId: brief.id,
        version: input.version,
        sha256: input.sha256,
        acceptedBy: user.id,
        at: now,
        run: { ...run, branch: `factory/${item.key}-pending` },
        actor: caller.actor,
      });
      // The branch is named from the run (signals: never from the item title); its ID exists only now.
      return q.updateRun(r.run.id, { branch: factoryBranch(item.key, r.run.id) });
    });
    ctx.log.info('intake.accept.accepted', { key: item.key, version: brief.version });
    return { key: item.key, runId: accepted.id, state: 'queued' };
  } catch (e) {
    if (!(e instanceof StoreConflictError)) throw e;
    if (e.code === 'sha') throw await refuse(ctx, caller, item.id, R.sha);
    if (e.code === 'version' || e.code === 'state') throw await refuse(ctx, caller, item.id, R.stale);
    throw new ApiError('conflict', 'the item changed; show it again');
  }
}

async function refuse(ctx: ServiceContext, caller: Caller, workItemId: string | null, r: Refusal): Promise<ApiError> {
  return refuseAccept(ctx, caller.actor, workItemId, r.check, { code: r.code, rule: r.rule, message: r.message });
}

/** The run's fixed fields, from the applied config and the adapters. Missing data refuses. */
function newRunFields(
  ctx: ServiceContext,
  i: { workItemId: string; app: string; appCommit: string; config: EffectiveConfig },
): Omit<NewRun, 'briefId' | 'trigger'> {
  const { config } = i;
  const modelId = Object.hasOwn(config.models.tiers, config.runner.model)
    ? config.models.tiers[config.runner.model]
    : undefined;
  if (!modelId) throw new ApiError('refused', 'the Runner model tier has no model ID', 'model-not-mapped');
  if (ctx.route.name !== 'seat') throw new ApiError('refused', 'only route seat exists in v0.1', 'route-not-seat');
  const delivered = ctx.sandbox.delivers();
  return {
    workItemId: i.workItemId,
    app: i.app,
    lane: 'development',
    agent: config.lane.agent,
    route: 'seat',
    spendNote: 'seat, uncounted',
    isolationDelivered: delivered.isolation,
    egressDelivered: delivered.egress,
    harnessType: config.runner.harness.type,
    harnessVersion: config.runner.harness.version,
    modelTier: config.runner.model,
    modelId,
    factoryCommit: config.commit,
    appCommit: i.appCommit,
    branch: '',
  };
}
