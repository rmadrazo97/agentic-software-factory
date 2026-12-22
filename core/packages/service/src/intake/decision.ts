// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): the checks the owner's decisions besides
// `accept` share (`adjust`, `cancel`, `answer`) on the CLI and the console, and their refusal rows.
//
// - Door on: a decision door not in `decisionDoors` refuses `door-off` (the CLI is always on).
// - Owner only. CLI: the owner, by their verified GitHub sign-in (signin 0.2: the HTTP API refuses a
//   CLI decision that carries no user token, rule `sign-in-again`; another person's own user token
//   through the CLI door is refused `not-owner`). Console: change 2's order after the action's own pre-checks:
//   the decision nonce, the user token (one `GET /user` through the identity-only client), the nonce
//   names that person (GitHub sign-in plan item 15), and the verified forge ID is the configured owner's.
//   Plan item 15 retired the proof age: `signedInAt` is still accepted and no longer read.
// - Every refusal writes `decision.refused { action, check }`. A console refusal before the token
//   check is the `service`'s, with `unverified: true` and `door: 'console'`, never the owner's; a
//   `not-owner` after it names the verified identity at `@console`.
import {
  type Actor,
  ApiError,
  type ApiErrorCode,
  type DecisionRefusalCheck,
  decisionDoorOn,
  type LogEventData,
  type OwnerDecisionAction,
  personActor,
} from '@asf/api';
import { ForgeError } from '@asf/seams';
import type { Caller, ServiceContext } from '../context.js';
import { decisionNoncesOf, type NonceBinding, nonceFitsPerson } from './decision-nonce.js';
import { decisionRole, refusedActor, roleActor, rolesOn } from './decision-role.js';

/** One refusal: its check (the log row's), the error code, rule and fixed text. */
export interface DecisionRefusal {
  check: DecisionRefusalCheck;
  code: ApiErrorCode;
  rule: string;
  message: string;
}

/** The fixed refusals every decision shares. */
export const DECISION_REFUSALS = {
  doorOff: {
    check: 'door-off',
    code: 'forbidden',
    rule: 'door-off',
    message: 'decisions are turned off on the console (decisionDoors); decide on the CLI',
  },
  notOwner: { check: 'not-owner', code: 'refused', rule: 'not-owner', message: 'only the configured owner can decide' },
  badNonce: {
    check: 'bad-nonce',
    code: 'refused',
    rule: 'bad-nonce',
    message: 'the decision nonce is missing, expired, used or for another item; show the item again',
  },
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
} as const satisfies Record<string, DecisionRefusal>;

/** GH-115 part 5: `chat` is not in the decision doors (the chat owner's row names the door). */
export const CHAT_DOOR_OFF = {
  check: 'door-off',
  code: 'forbidden',
  rule: 'door-off',
  message: 'decisions are turned off in chat (decisionDoors); decide on the CLI',
} as const satisfies DecisionRefusal;

/** Writes `decision.refused { action, check }` and returns the `ApiError` to throw. Nothing else is written. */
export async function refuseDecision(
  ctx: ServiceContext,
  action: OwnerDecisionAction,
  actor: Actor,
  workItemId: string | null,
  r: DecisionRefusal,
  extra: Omit<LogEventData<'decision.refused'>, 'action' | 'check'> = {},
): Promise<ApiError> {
  await ctx.store.appendLog({
    event: 'decision.refused',
    data: { action, check: r.check, ...extra },
    workItemId,
    runId: null,
    stepId: null,
    decision: 'refused',
    reason: null,
    actor,
  });
  ctx.log.warn('intake.decision.refused', { action, check: r.check, rule: r.rule });
  return new ApiError(r.code, r.message, r.rule);
}

/** A console refusal before the user token is verified: the service's row, never the owner's. */
export function refuseUnverified(
  ctx: ServiceContext,
  action: OwnerDecisionAction,
  workItemId: string | null,
  r: DecisionRefusal,
): Promise<ApiError> {
  return refuseDecision(ctx, action, 'service', workItemId, r, { unverified: true, door: 'console' });
}

/**
 * GH-115 part 5: a decision made on the team chat door by the configured owner. The chat decision
 * routes (`intake/chat-decision.ts`) pass it only after the service resolved the chat account through
 * the link book to the owner's person; the HTTP catalogue's handlers never get it.
 */
export interface ChatOwnerCall {
  readonly chat: 'owner';
}

/**
 * Whether the caller's door is a decision door that is on (`decisionDoorOn`; the CLI always is).
 * GH-115 part 5: a chat owner's call is on only on the `slack` door with `chat` in the decision doors.
 */
export function decisionDoorIsOn(ctx: ServiceContext, caller: Pick<Caller, 'door'>, chat?: ChatOwnerCall): boolean {
  if (chat) return caller.door === 'slack' && decisionDoorOn(ctx.factory.current(), 'slack');
  return caller.door === 'cli' || (caller.door === 'console' && decisionDoorOn(ctx.factory.current(), 'console'));
}

/**
 * CLI: the caller must be the configured owner, signed in (signin 0.2: the HTTP API has already
 * refused the CLI's token alone). A person's own user token through the CLI door (a v0.8
 * level-holder) is not the owner: refused `not-owner`, nothing changes.
 */
export async function cliOwnerOnly(
  ctx: ServiceContext,
  action: OwnerDecisionAction,
  caller: Caller,
  item: DecisionItem,
): Promise<Caller> {
  const workItemId = item.id;
  // Sign-in plan item 7: with `access.fromGitHub` on, the verified person's GitHub role on the
  // item's repository decides (the table's `write`), read live. Off: the owner check below, unchanged.
  if (rolesOn(ctx)) return cliRoleGate(ctx, action, caller, item);
  const owner = ctx.config.owner;
  // A verified person who is not the owner is never the owner, whatever the door's level check gave
  // (sign-in plan item 7: a call the door let through while the switch was on, if it went off since).
  let isOwner = caller.owner.id === owner.id && (caller.user === undefined || caller.user.id === owner.id);
  if (isOwner && caller.person) {
    isOwner = caller.person.opaqueId === (await ctx.store.personId(owner.id)).id;
  }
  if (!isOwner) throw await refuseDecision(ctx, action, caller.actor, workItemId, DECISION_REFUSALS.notOwner);
  return caller;
}

/** The item a decision gate judges: its ID for the rows, its app (and onboarding repo) for the role. */
export type DecisionItem = { id: string } & Parameters<typeof decisionRole>[3];

/**
 * CLI, `access.fromGitHub` on: the person is the CLI's verified user token (`caller.user`; the HTTP
 * API refused the door token alone, `sign-in-again`). Their role on the item's repository must meet
 * the table's need. On a pass the caller's rows name that person (the owner keeps `owner:<id>@cli`).
 */
async function cliRoleGate(
  ctx: ServiceContext,
  action: OwnerDecisionAction,
  caller: Caller,
  item: DecisionItem,
): Promise<Caller> {
  const forgeId = caller.user?.id ?? null;
  if (forgeId === null) {
    throw await refuseDecision(ctx, action, 'service', item.id, DECISION_REFUSALS.notOwner, { door: caller.door });
  }
  const r = await decisionRole(ctx, action, forgeId, item);
  if (!r.ok) {
    const actor = await refusedActor(ctx, forgeId, caller.door);
    throw await refuseDecision(ctx, action, actor, item.id, r.refusal, {
      access: r.access,
      ...(actor === 'service' ? { door: caller.door } : {}),
    });
  }
  const { person: _levelPerson, ...rest } = caller;
  return { ...rest, actor: await roleActor(ctx, forgeId, caller.door) };
}

/**
 * The console fields of a decision's input. `signedInAt` (retired in GitHub sign-in plan item 15) may
 * still come from an older console and is not read.
 */
export interface ConsoleProofInput {
  nonce?: string | undefined;
  userToken?: string | undefined;
}

/**
 * Console: the nonce, the user token, the nonce's person and the owner, in change 2's order (the
 * door and the action's own pre-checks come first, in the caller). The nonce is consumed whatever
 * follows. `fits` says whether the nonce's binding is for this decision. GitHub sign-in plan item 15:
 * the nonce must name the verified person (`nonceFitsPerson`; one bound to nobody passes only while
 * `access.fromGitHub` is off), else `bad-nonce`; the sign-in age is no longer checked. Returns the
 * caller as the verified owner at `@console` (or, the switch on, the verified person whose role passed).
 */
export async function consoleOwnerProof(
  ctx: ServiceContext,
  action: OwnerDecisionAction,
  caller: Caller,
  item: DecisionItem & { key: string },
  input: ConsoleProofInput,
  fits: (b: Readonly<NonceBinding>) => boolean,
): Promise<{ caller: Caller }> {
  const now = ctx.clock.now();
  // The nonce: live, unused and bound to this item on the console door.
  const taken =
    input.nonce === undefined
      ? null
      : decisionNoncesOf(ctx).take(input.nonce, now, (b) => b.key === item.key && b.door === 'console' && fits(b));
  if (taken === null) throw await refuseUnverified(ctx, action, item.id, DECISION_REFUSALS.badNonce);
  // The user token: one `GET /user` through the identity-only client. The token goes nowhere else.
  if (input.userToken === undefined) throw await refuseUnverified(ctx, action, item.id, DECISION_REFUSALS.badToken);
  let user: { login: string; id: number };
  try {
    user = await ctx.forge.verifyUserSession(input.userToken);
  } catch (e) {
    if (e instanceof ForgeError && e.code !== 'bad-token')
      ctx.log.warn('intake.decision.forge-error', { code: e.code });
    throw await refuseUnverified(ctx, action, item.id, DECISION_REFUSALS.badToken);
  }
  const on = rolesOn(ctx);
  // Plan item 15: the nonce names this verified person (with the switch off, a nonce bound to nobody
  // passes as before). The nonce is gone already, so a mismatch means showing the item again.
  if (!nonceFitsPerson(taken.person, user.id, on)) throw await refuseNonceTaker(ctx, action, item.id, user.id);
  const owner = ctx.config.owner;
  // Sign-in plan item 7: with `access.fromGitHub` on, the verified person's GitHub role on the
  // item's repository decides (the table's `write`), read live, in place of the owner check.
  if (on) {
    const r = await decisionRole(ctx, action, user.id, item);
    if (!r.ok) {
      const actor = await refusedActor(ctx, user.id, 'console');
      throw await refuseDecision(ctx, action, actor, item.id, r.refusal, {
        access: r.access,
        ...(actor === 'service' ? { door: 'console' as const } : {}),
      });
    }
    if (user.id === owner.id) return { caller };
    const { person: _levelPerson, ...rest } = caller;
    return { caller: { ...rest, actor: await roleActor(ctx, user.id, 'console') } };
  }
  // The verified forge ID is the configured owner's (owner only on the console).
  if (user.id !== owner.id) {
    const actor = await verifiedActor(ctx, user.id);
    throw await refuseDecision(
      ctx,
      action,
      actor,
      item.id,
      DECISION_REFUSALS.notOwner,
      actor === 'service' ? { door: 'console' } : {},
    );
  }
  if (user.login.toLowerCase() !== owner.login.toLowerCase()) {
    // R-L (owner rename): the forge ID is authoritative; the login is only checked for a warning.
    ctx.log.warn('owner.login-mismatch', { key: item.key, fix: 'update-owner-login-in-service-yaml' });
  }
  return { caller };
}

/**
 * GitHub sign-in plan item 15: a verified person presented a nonce issued to someone else (or, the
 * switch on, to nobody). `bad-nonce`, as the owner's row when it is the owner, the person's when they
 * already have an opaque ID (SA-7), else the service's at `@console` (no opaque ID is made for it).
 */
export async function refuseNonceTaker(
  ctx: ServiceContext,
  action: OwnerDecisionAction,
  workItemId: string,
  forgeId: number,
): Promise<ApiError> {
  const actor = await refusedActor(ctx, forgeId, 'console');
  return refuseDecision(
    ctx,
    action,
    actor,
    workItemId,
    DECISION_REFUSALS.badNonce,
    actor === 'service' ? { door: 'console' } : {},
  );
}

/**
 * The run-log actor of a verified forge user who is not the owner, at `@console`: their opaque ID
 * when they hold a level; a stranger never gets one (inv-78), so the row is the service's.
 */
async function verifiedActor(ctx: ServiceContext, forgeId: number): Promise<Actor> {
  try {
    const a = await ctx.people.authorize(forgeId, 'accept');
    if (a.ok) return personActor(a.person.opaqueId, 'console');
  } catch {
    // People not wired or unreadable: no opaque ID is made here.
  }
  return 'service';
}
