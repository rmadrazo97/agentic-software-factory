// `accept` (plan §10, §12; security 5, decisions 24 and 47; invariant 13). Completes only on the
// CLI door, in a forge-authenticated session: the user token is checked with one `GET /user`
// and never stored or logged. The run reads the stored snapshot (`brief_id`), never a later draft.
// v0.2 §3.5: the run's start commit comes from `Handover` (the requester's open session pull
// request head, else the default branch head); a refused hand-over creates nothing.
// v0.3 (§3.8): the MCP and Slack doors get `AcceptHandover` and call nothing; this handler refuses
// them (`forbidden`). It takes routes Spec and Program, an onboarding estimate (§3.4 step 2: the
// new repo's protected head, no hand-over) and a waiting run's changed-criteria version (§3.1
// step 6: `resumeWithBrief`, the same run queued).
// v0.5 3.1 step 5: an agent-raised item (no requester) is accepted the same way, by the owner on
// the CLI only; the forge-verified login becomes its requester, once (inv-38).
import {
  type AcceptHandover,
  AcceptHandoverSchema,
  type AccessData,
  type ActionInput,
  type ActionOutput,
  type Actor,
  ApiError,
  acceptCommand,
  type Brief,
  type DecisionRefusalCheck,
  type DoorKind,
  decisionDoorOn,
  type EffectiveConfig,
  factoryBranch,
  isAcceptableRoute,
  type NewRun,
  ownerActor,
  type PeopleRefusal,
  personActor,
  type Repo,
  SESSION_HEAD_REFUSAL_RULES,
  type ServedBriefBody,
  StoreConflictError,
  V03_ACTION_ERRORS,
  type WorkItem,
} from '@asf/api';
import { ForgeError } from '@asf/seams';
import { inLinkedAccount } from '../account.js';
import { startClassOf } from '../budget/start-class.js';
import { type Caller, HandoverRefused, type HandoverStart, NotWired, type ServiceContext } from '../context.js';
import { newRunRoute } from '../run/key-route.js';
import { type BriefRefusalCheck, DAY_MS, displayLine, REQUEST_TEXT_DAYS, refuseAccept, requestApp } from './common.js';
import { decisionNoncesOf, nonceFitsPerson } from './decision-nonce.js';
import { decisionRole, type RoleRefusal, refusedActor, roleActor, rolesOn } from './decision-role.js';
import { suggestedAnswers } from './parked.js';
import { GATED_HANDOVER_TITLE, isUnacceptedAgentItem, isUnacceptedGatedItem, mayAccept } from './raised.js';

/** The key and the command a refusal names (decision 24); the doors' full shape is `AcceptHandover`. */
export interface AcceptHandOver {
  key: string;
  /** The command that completes accept in the forge-authenticated CLI session. */
  command: string;
}

/** The hand-over title of an agent item nobody accepted yet (fixed service text). */
export const AGENT_HANDOVER_TITLE = 'Raised by an agent: read the brief on the CLI before you accept';

export function acceptHandOver(key: string): AcceptHandOver {
  return { key, command: acceptCommand(key) };
}

/**
 * The hand-over of §3.8 for `key` (MCP and Slack): the latest draft's summary as counts, a masked
 * title and the CLI command. Reads only; accepts nothing. It covers a first accept, a waiting
 * run's changed-criteria version, an onboarding estimate and each Program child. No draft waiting
 * for accept is `not-found` (nothing to hand over).
 */
export async function buildAcceptHandover(ctx: ServiceContext, key: string): Promise<AcceptHandover> {
  const item = await ctx.store.getWorkItemByKey(key);
  const brief = item ? await ctx.store.getLatestBrief(item.id) : null;
  if (!item || brief?.status !== 'draft' || brief.redactedAt || !(await acceptMode(ctx, item))) {
    throw new ApiError('not-found', 'no brief is waiting for accept');
  }
  return AcceptHandoverSchema.parse({
    key: item.key,
    // inv-41: an unaccepted agent item's brief is read on the CLI's accept screen, by choice; the
    // hand-over (posted by Slack, answered on MCP) carries a fixed title, never its brief's.
    title: isUnacceptedAgentItem(item)
      ? AGENT_HANDOVER_TITLE
      : isUnacceptedGatedItem(item)
        ? GATED_HANDOVER_TITLE
        : displayLine(brief.body.title),
    route: brief.body.route,
    criteria: brief.body.acceptance.length,
    questions: brief.body.questions.length,
    command: acceptCommand(item.key),
  });
}

/**
 * Only the CLI door completes accept: Slack identity (and the MCP door's token) is never a forge
 * identity. Returns null when `door` may accept, else the hand-over.
 *
 * GH-115 (decision 24a, amending 24; security 5 as amended 2026-12-12): accept is a human owner
 * decision with proof on the doors the owner turned on in `decisionDoors` (`decisionDoorOn`), and
 * over MCP and chat only for items a person requested. No other door is wired yet, so this check
 * is unchanged: every door but `cli` gets the hand-over.
 */
export function acceptDoorCheck(door: DoorKind, key: string): AcceptHandOver | null {
  // GH-115 part 2: the console door has its own path (`handleConsoleAccept`), which checks
  // `decisionDoorOn(config, 'console')` first; MCP and Slack still get the hand-over.
  return door === 'cli' || door === 'console' ? null : acceptHandOver(key);
}

/** Where a person accepts a brief they were shown. `issue`: `/accept` or the label on its tracker issue. */
export type AcceptPlace = 'cli' | 'page' | 'console' | 'chat' | 'issue';

/** The parts only some briefs have. `crossApp` is left out: its own check refuses it everywhere. */
type OptionalBriefField = Exclude<
  { [K in keyof ServedBriefBody]-?: undefined extends ServedBriefBody[K] ? K : never }[keyof ServedBriefBody],
  'crossApp'
>;

/**
 * Which of those parts each place shows before the accept. A person accepts what they read, so a place
 * that does not show a part refuses a brief that has it. Every field and place is named: a new optional
 * field does not compile until someone decides it here. The page cannot import this table: what it does
 * not show is also named in `notAcceptable` (accept-screen/src/routes.ts), so change the two together.
 */
const SHOWS: Readonly<Record<OptionalBriefField, Readonly<Record<AcceptPlace, boolean>>>> = {
  network: { cli: true, page: true, console: false, chat: false, issue: false },
  // V1 plan, item 7: only the CLI shows what goes away.
  undo: { cli: true, page: false, console: false, chat: false, issue: false },
  // GH-193: the console lists them above its Accept.
  assumptions: { cli: true, page: false, console: true, chat: false, issue: false },
  // An onboarding's colour and related apps: only the CLI shows them (onboarding is accepted there).
  onboardApp: { cli: true, page: false, console: false, chat: false, issue: false },
};

/** The first part of this brief that `place` does not show, or null when it shows them all. */
export function unshownField(place: AcceptPlace, body: Brief['body']): OptionalBriefField | null {
  const fields = Object.keys(SHOWS) as OptionalBriefField[];
  return fields.find((f) => body[f] !== undefined && !SHOWS[f][place]) ?? null;
}

type Refusal = { check: BriefRefusalCheck; code: ApiError['code']; rule: string; message: string };

/**
 * GH-115 part 3: an accept made as another decision (`adjust { mode: 'accept' }`). It runs every
 * accept check of its door in that door's order; `refuse` writes its refusal rows instead of
 * `brief.refused` (`decision.refused`); `ownerOnly` refuses a v0.8 level-holder who is not the
 * configured owner on the CLI too; `answers` checks the owner's answers against the draft's
 * questions after every accept check (null: `answers-incomplete`) and gives the masked texts the
 * run stores. Absent: a plain `accept`, unchanged.
 */
export interface AcceptAs {
  refuse(
    actor: Actor,
    workItemId: string | null,
    r: { check: DecisionRefusalCheck; code: ApiError['code']; rule: string; message: string },
    extra: { unverified?: true; door?: DoorKind; access?: AccessData },
  ): Promise<ApiError>;
  ownerOnly: true;
  answers(questions: readonly string[]): AcceptAnswers | null;
}

/** The answers an accept stores: an adjust's own, or the suggested ones (masked JSON, as a parked run's). */
export interface AcceptAnswers {
  maskedQuestionsJson: string;
  maskedAnswersJson: string;
  count: number;
}

/** A caller of the accept checks, with the decision it is made as (GH-115 part 3). */
type AcceptCaller = Caller & { as?: AcceptAs };

const answersIncomplete = {
  check: 'answers-incomplete',
  code: 'invalid-input',
  rule: 'answers-incomplete',
  message: "answer each of the draft's questions exactly once",
} as const;

/** v0.8 (inv-78): the fixed text of a person rule at accept. */
const PEOPLE_LINES: Readonly<Record<PeopleRefusal, string>> = {
  'not-a-member': 'you hold no level in this factory',
  'level-too-low': 'your level does not allow accepting a brief',
  'level-unreadable': 'levels could not be read; nothing was accepted',
};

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
    message: "the app's repository is not in this install's account",
  },
  route: {
    check: 'route-unsupported',
    code: 'refused',
    rule: 'route-unsupported',
    message: 'this brief cannot be accepted on its route',
  },
  // GH-115 part 2: the console door's own refusals.
  doorOff: {
    check: 'door-off',
    code: 'forbidden',
    rule: 'door-off',
    message: 'accept is turned off on the console (decisionDoors); accept on the CLI',
  },
  badNonce: {
    check: 'bad-nonce',
    code: 'refused',
    rule: 'bad-nonce',
    message: 'the decision nonce is missing, expired, used or for another brief; show the brief again',
  },
  // v1.x MAP (wave 2 wiring): cross-app items (linked legs, decision 21) are not wired; a brief that
  // carries a cross-app plan is refused, never accepted as a single-app item (fail closed).
  crossApp: {
    check: 'cross-app-plan',
    code: 'refused',
    rule: 'cross-app-plan',
    message: 'cross-app items are not enabled in this install; split the change into one item per app',
  },
} as const satisfies Record<string, Refusal | ((key: string) => Refusal)>;

export async function handleAccept(
  ctx: ServiceContext,
  input: ActionInput<'accept'>,
  callerIn: Caller,
  as?: AcceptAs,
): Promise<ActionOutput<'accept'>> {
  const withAs: AcceptCaller = as ? { ...callerIn, as } : callerIn;
  // GH-115 part 2: the console door, in its own order (the CLI's below is unchanged).
  if (callerIn.door === 'console') return handleConsoleAccept(ctx, input, withAs);
  let caller: AcceptCaller = withAs;
  // The door is checked first: from any other door no token is looked at and nothing is read
  // but the item's ID for the refusal row (§3.8: MCP and Slack answer the hand-over instead).
  if (acceptDoorCheck(caller.door, input.key)) {
    const item = await ctx.store.getWorkItemByKey(input.key);
    throw await refuse(ctx, caller, item?.id ?? null, R.door(input.key));
  }
  if (input.confirmKey !== input.key) {
    // GH-115 part 3: an adjust's refusal row names the item when the key is one (as the console's
    // does), so every adjust refusal is on the item's log. A plain accept's row is unchanged.
    const named = caller.as ? ((await ctx.store.getWorkItemByKey(input.key))?.id ?? null) : null;
    throw await refuse(ctx, caller, named, R.keyMismatch);
  }
  const owner = ctx.config.owner;
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item');
  // v0.5 3.1 step 5: an agent item has no requester until this accept; the owner may accept it,
  // and becomes its requester (once: the store keeps a requester that is set).
  if (caller.owner.id !== owner.id || !mayAccept(item, owner.id)) {
    throw await refuse(ctx, caller, item.id, R.notOwner);
  }

  // The snapshot: the latest brief must be the draft the person saw (version and hash), on an
  // item waiting for a first accept or on a run waiting `(accept)` for a changed version.
  const brief = await ctx.store.getLatestBrief(item.id);
  if (brief?.status !== 'draft' || brief.version !== input.version) throw await refuse(ctx, caller, item.id, R.stale);
  const mode = await acceptMode(ctx, item);
  if (!mode) throw await refuse(ctx, caller, item.id, R.stale);
  if (brief.sha256 !== input.sha256) throw await refuse(ctx, caller, item.id, R.sha);
  const now = ctx.clock.now();
  if (brief.expiresAt.getTime() <= now.getTime()) throw await refuse(ctx, caller, item.id, R.expired);
  const place = caller.via === 'page' ? 'page' : 'cli';
  if (unshownField(place, brief.body)) throw await refuse(ctx, caller, item.id, R.door(item.key));
  const onboarding = brief.body.route === 'onboard';
  // A changed version keeps its run's route; an onboarding estimate is only ever a first accept.
  if (!isAcceptableRoute(brief.body.route) || (onboarding && mode.kind !== 'new')) {
    throw await refuse(ctx, caller, item.id, R.route);
  }
  if (brief.body.crossApp !== undefined) throw await refuse(ctx, caller, item.id, R.crossApp);

  const config = ctx.factory.current();
  const target = onboarding
    ? await onboardTarget(ctx, caller, item, config)
    : await appTarget(ctx, caller, item, config);

  // The forge session: one `GET /user`. The token goes nowhere else.
  let user: { login: string; id: number };
  try {
    user = await ctx.forge.verifyUserSession(input.userToken);
  } catch (e) {
    if (e instanceof ForgeError && e.code !== 'bad-token') ctx.log.warn('intake.accept.forge-error', { code: e.code });
    throw await refuse(ctx, caller, item.id, R.badToken);
  }
  if (rolesOn(ctx)) {
    // Sign-in plan item 7: with `access.fromGitHub` on, the verified person's GitHub role on the
    // item's repository decides (the table's `write`), read live, in place of levels and the owner
    // check. On a pass their rows name them (the owner keeps `owner:<id>@<door>`).
    const r = await decisionRole(ctx, caller.as ? 'adjust' : 'accept', user.id, item);
    if (!r.ok) throw await refuseRole(ctx, caller, await refusedActor(ctx, user.id, caller.door), item.id, r);
    const { person: _levelPerson, ...rest } = caller;
    caller = { ...rest, actor: await roleActor(ctx, user.id, caller.door) };
  } else if (config) {
    // v0.8 (3.5, inv-78): any level-holder may accept, at the level read just now from the forge
    // (decision 60: the configured owner Ship, the control repository's writers Build; sign-in plan
    // item 9 removed the host-team `levels`); a non-member, a level too low or an unreadable read
    // refuses (nothing created).
    const a = await ctx.people.authorize(user.id, 'accept');
    if (!a.ok) throw await refuse(ctx, caller, item.id, { ...R.notOwner, rule: a.rule, message: PEOPLE_LINES[a.rule] });
    // The accept is the person's act: their opaque ID is the actor of what it writes.
    caller = { ...caller, actor: personActor(a.person.opaqueId, caller.door), person: a.person };
    // GH-115 part 3: an adjust is the configured owner's only, whatever level another person holds.
    if (caller.as?.ownerOnly && user.id !== owner.id) throw await refuse(ctx, caller, item.id, R.notOwner);
    // GH-115 part 3: from here an adjust is the verified owner's act, and its rows name the owner at
    // the door (`owner:<id>@<door>`), as the owner's other decisions (and the console's accept) do.
    if (caller.as?.ownerOnly) caller = { ...caller, actor: ownerActor(owner.id, caller.door) };
  } else if (user.id !== owner.id) {
    throw await refuse(ctx, caller, item.id, R.notOwner);
  } else if (user.login.toLowerCase() !== owner.login.toLowerCase()) {
    // R-L (owner rename): the forge ID is authoritative; the login is only checked for a warning.
    ctx.log.warn('owner.login-mismatch', { key: item.key, fix: 'update-owner-login-in-service-yaml' });
  }

  return completeAccept(ctx, caller, { place, item, brief, mode, target, onboarding, now }, input, user.id);
}

/**
 * GH-115 part 2 (specs/GH-115/2-console-accept-door.md): `accept` on the console door. The checks
 * run in this order: the door is on (`decisionDoors`), the typed key, the version, sha256 and
 * expiry, the decision nonce, the user token, the nonce names that person (GitHub sign-in plan item
 * 15: `bad-nonce` otherwise; one bound to nobody passes only while `access.fromGitHub` is off), and
 * the verified forge ID is the configured owner's (owner only: a v0.8 level-holder is refused). Plan
 * item 15 retired the proof age: `signedInAt` is accepted and not read. Each refusal creates
 * nothing. Refusals before the token check are written as `service` with `unverified: true` and
 * `door: 'console'`, never as the owner; `not-owner` names the verified identity at `@console`.
 */
async function handleConsoleAccept(
  ctx: ServiceContext,
  input: ActionInput<'accept'>,
  callerIn: AcceptCaller,
): Promise<ActionOutput<'accept'>> {
  // Sign-in plan item 7: a collaborator's rows name them once their role passes (step 7).
  let caller = callerIn;
  const unverified = (workItemId: string | null, r: Refusal) =>
    caller.as
      ? caller.as.refuse('service', workItemId, r, { unverified: true, door: 'console' })
      : refuseAccept(
          ctx,
          'service',
          workItemId,
          r.check,
          { code: r.code, rule: r.rule, message: r.message },
          {
            unverified: true,
            door: 'console',
          },
        );
  const config = ctx.factory.current();
  // 1. The door is on.
  if (!decisionDoorOn(config, 'console')) {
    const item = await ctx.store.getWorkItemByKey(input.key);
    throw await unverified(item?.id ?? null, R.doorOff);
  }
  // 2. The typed key. The refusal row names the item when the key is one (as `door-off` does).
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (input.confirmKey !== input.key) throw await unverified(item?.id ?? null, R.keyMismatch);
  if (!item) throw new ApiError('not-found', 'no such item');
  // 3. The version, sha256 and expiry of the latest draft.
  const brief = await ctx.store.getLatestBrief(item.id);
  if (brief?.status !== 'draft' || brief.version !== input.version) throw await unverified(item.id, R.stale);
  const mode = await acceptMode(ctx, item);
  if (!mode) throw await unverified(item.id, R.stale);
  if (brief.sha256 !== input.sha256) throw await unverified(item.id, R.sha);
  const now = ctx.clock.now();
  if (brief.expiresAt.getTime() <= now.getTime()) throw await unverified(item.id, R.expired);
  // Before the nonce is used, so the person can go on from the same view.
  if (unshownField('console', brief.body)) throw await unverified(item.id, R.door(item.key));
  // 4. The decision nonce: consumed here, whatever follows.
  const taken =
    input.nonce === undefined
      ? null
      : decisionNoncesOf(ctx).take(
          input.nonce,
          now,
          (b) => b.key === item.key && b.version === input.version && b.sha256 === input.sha256 && b.door === 'console',
        );
  if (taken === null) throw await unverified(item.id, R.badNonce);
  // 5. The proof age: retired in GitHub sign-in plan item 15 (`signedInAt` is accepted, not read).
  // 6. The user token: one `GET /user` through the identity-only client. The token goes nowhere else.
  let user: { login: string; id: number };
  try {
    user = await ctx.forge.verifyUserSession(input.userToken);
  } catch (e) {
    if (e instanceof ForgeError && e.code !== 'bad-token') ctx.log.warn('intake.accept.forge-error', { code: e.code });
    throw await unverified(item.id, R.badToken);
  }
  const on = rolesOn(ctx);
  // 6b. GitHub sign-in plan item 15: the nonce names this verified person (with the switch off, a nonce
  // bound to nobody passes as before). The nonce is gone already: the person shows the brief again.
  if (!nonceFitsPerson(taken.person, user.id, on)) {
    const actor = await refusedActor(ctx, user.id, 'console');
    throw caller.as
      ? await caller.as.refuse(actor, item.id, R.badNonce, actor === 'service' ? { door: 'console' } : {})
      : await refuseAccept(
          ctx,
          actor,
          item.id,
          R.badNonce.check,
          { code: R.badNonce.code, rule: R.badNonce.rule, message: R.badNonce.message },
          actor === 'service' ? { door: 'console' } : {},
        );
  }
  const owner = ctx.config.owner;
  if (on) {
    // 7. Sign-in plan item 7: with `access.fromGitHub` on, the verified person's GitHub role on the
    // item's repository decides (the table's `write`), read live, in place of the owner check. The
    // item must still be one the owner may accept (`mayAccept`: a requester-coupled rule kept).
    if (!mayAccept(item, owner.id)) {
      const actor = await refusedActor(ctx, user.id, 'console');
      throw caller.as
        ? await caller.as.refuse(actor, item.id, R.notOwner, actor === 'service' ? { door: 'console' } : {})
        : await refuseAccept(
            ctx,
            actor,
            item.id,
            R.notOwner.check,
            { code: R.notOwner.code, rule: R.notOwner.rule, message: R.notOwner.message },
            actor === 'service' ? { door: 'console' } : {},
          );
    }
    const r = await decisionRole(ctx, caller.as ? 'adjust' : 'accept', user.id, item);
    if (!r.ok) throw await refuseRole(ctx, caller, await refusedActor(ctx, user.id, 'console'), item.id, r);
    if (user.id !== owner.id) {
      const { person: _levelPerson, ...rest } = caller;
      caller = { ...rest, actor: await roleActor(ctx, user.id, 'console') };
    }
  } else if (user.id !== owner.id || !mayAccept(item, owner.id)) {
    // 7. The verified forge ID is the configured owner's (owner only on the console).
    const actor = user.id === owner.id ? caller.actor : await verifiedActor(ctx, user.id);
    throw caller.as
      ? await caller.as.refuse(actor, item.id, R.notOwner, actor === 'service' ? { door: 'console' } : {})
      : await refuseAccept(
          ctx,
          actor,
          item.id,
          R.notOwner.check,
          { code: R.notOwner.code, rule: R.notOwner.rule, message: R.notOwner.message },
          actor === 'service' ? { door: 'console' } : {},
        );
  }
  if (user.id === owner.id && user.login.toLowerCase() !== owner.login.toLowerCase()) {
    // R-L (owner rename): the forge ID is authoritative; the login is only checked for a warning.
    ctx.log.warn('owner.login-mismatch', { key: item.key, fix: 'update-owner-login-in-service-yaml' });
  }
  // From here the caller is the verified owner at `@console` (`caller.actor`), as on the CLI, or
  // (`access.fromGitHub` on) a verified person whose role passed, named by their opaque ID.
  const onboarding = brief.body.route === 'onboard';
  if (!isAcceptableRoute(brief.body.route) || (onboarding && mode.kind !== 'new')) {
    throw await refuse(ctx, caller, item.id, R.route);
  }
  if (brief.body.crossApp !== undefined) throw await refuse(ctx, caller, item.id, R.crossApp);
  const target = onboarding
    ? await onboardTarget(ctx, caller, item, config)
    : await appTarget(ctx, caller, item, config);
  return completeAccept(ctx, caller, { place: 'console', item, brief, mode, target, onboarding, now }, input, user.id);
}

/**
 * GH-115 part 5 (specs/GH-115/5-chat-decision-commands.md): the `confirm` of a chat accept (or of
 * an `adjust … answers`, with `as`). The chat decision route checked first, in this order: the team
 * door's token, the chat account linked (the proof: no user token goes through chat), `chat` in the
 * decision doors, the account is the configured owner's person, the item is a person's request, and
 * the confirm repeats the posted key and version. Here: the version is still the draft
 * (`stale-version`), the brief is the one posted (`posted`, its sha256: `sha-mismatch`), not expired,
 * then the same route, app and repo checks and writes as every door. The owner is the acceptor.
 */
export async function handleChatAccept(
  ctx: ServiceContext,
  input: { key: string; version: number; sha256: string },
  caller: Caller,
  as?: AcceptAs,
  /**
   * Sign-in plan item 7: the forge ID of the person who accepts, the linked decider whose role the
   * chat route checked (`access.fromGitHub` on). Absent: the configured owner, as before.
   */
  acceptorId?: number,
): Promise<ActionOutput<'accept'>> {
  const withAs: AcceptCaller = as ? { ...caller, as } : caller;
  const owner = ctx.config.owner;
  const item = await ctx.store.getWorkItemByKey(input.key);
  if (!item) throw new ApiError('not-found', 'no such item');
  if (!mayAccept(item, owner.id)) throw await refuse(ctx, withAs, item.id, R.notOwner);
  const brief = await ctx.store.getLatestBrief(item.id);
  if (brief?.status !== 'draft' || brief.version !== input.version || brief.redactedAt) {
    throw await refuse(ctx, withAs, item.id, R.stale);
  }
  const mode = await acceptMode(ctx, item);
  if (!mode) throw await refuse(ctx, withAs, item.id, R.stale);
  if (brief.sha256 !== input.sha256) throw await refuse(ctx, withAs, item.id, R.sha);
  const now = ctx.clock.now();
  if (brief.expiresAt.getTime() <= now.getTime()) throw await refuse(ctx, withAs, item.id, R.expired);
  if (unshownField('chat', brief.body)) throw await refuse(ctx, withAs, item.id, R.door(item.key));
  const onboarding = brief.body.route === 'onboard';
  if (!isAcceptableRoute(brief.body.route) || (onboarding && mode.kind !== 'new')) {
    throw await refuse(ctx, withAs, item.id, R.route);
  }
  if (brief.body.crossApp !== undefined) throw await refuse(ctx, withAs, item.id, R.crossApp);
  const config = ctx.factory.current();
  const target = onboarding
    ? await onboardTarget(ctx, withAs, item, config)
    : await appTarget(ctx, withAs, item, config);
  return completeAccept(
    ctx,
    withAs,
    { place: 'chat', item, brief, mode, target, onboarding, now },
    input,
    acceptorId ?? owner.id,
  );
}

/**
 * The run-log actor of a verified forge user who is not the owner, at `@console`: their opaque ID
 * when they hold a level (a v0.8 level-holder). A stranger never gets an opaque ID (inv-78), so the
 * row is the service's, with `door: 'console'`; it is never the owner.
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

/** What the accept checks established, for `completeAccept`. */
interface CheckedAccept {
  /** Where the person read the brief (`unshownField`). Required, so no door can skip that check. */
  place: AcceptPlace;
  item: WorkItem;
  brief: Pick<Brief, 'id' | 'version' | 'body'>;
  mode: AcceptMode;
  target: Target;
  onboarding: boolean;
  now: Date;
}

/**
 * The accept's last check and its writes, the same on every door: the repo must still be in the
 * linked account; then the run is queued (a first accept) or resumed (a changed version).
 * GitHub sign-in plan item 15: `brief.accepted.signedInAt` is no longer written (stored rows keep it).
 */
async function completeAccept(
  ctx: ServiceContext,
  caller: AcceptCaller,
  c: CheckedAccept,
  input: Pick<ActionInput<'accept'>, 'version' | 'sha256'>,
  acceptedBy: number,
): Promise<ActionOutput<'accept'>> {
  const { item, brief, mode, target, onboarding, now } = c;
  const owner = ctx.config.owner;
  // Every door ends here: one that did not look earlier is stopped now.
  if (unshownField(c.place, brief.body)) throw await refuse(ctx, caller, item.id, R.door(item.key));
  // GH-115 part 3: an adjust's answers, after every accept check and before anything is written.
  // Its answers are stored with a first accept; a waiting run's changed version is accepted with
  // `accept` (its run already holds its own questions), so an adjust of one is refused.
  let answers: AcceptAnswers | undefined;
  if (caller.as) {
    if (mode.kind !== 'new') throw await refuse(ctx, caller, item.id, R.stale);
    const a = caller.as.answers(brief.body.questions);
    if (!a) throw await caller.as.refuse(caller.actor, item.id, answersIncomplete, {});
    answers = a;
  } else if (mode.kind === 'new' && (brief.body.route === 'direct' || brief.body.route === 'brief')) {
    // A plain accept takes the suggestions, so the build knows what was asked. Only where the build is the
    // first step: on the other routes a stored answer means the step before it had its round of questions.
    answers = suggestedAnswers(brief.body.questions, ctx.mask) ?? undefined;
  }
  // The repo must still be in the linked account (decision 47's scope; v0.8: a client organisation).
  let repoOwnerId: number;
  try {
    repoOwnerId = (await ctx.forge.installation(target.repo)).ownerId;
  } catch {
    throw new ApiError('unavailable', 'the forge could not be read; nothing was accepted');
  }
  if (!inLinkedAccount(ctx.config, target.repo, repoOwnerId)) throw await refuse(ctx, caller, item.id, R.repoNotOwned);

  const accept = {
    briefId: brief.id,
    version: input.version,
    sha256: input.sha256,
    acceptedBy,
    at: now,
  };
  const withAnswers = answers
    ? { answers: { ...answers, textExpiresAt: new Date(now.getTime() + REQUEST_TEXT_DAYS * DAY_MS) } }
    : {};
  try {
    if (mode.kind === 'resume') {
      // §3.1 step 6: the stored draft supersedes the accepted version and the same run is queued,
      // on its own branch from its own head: no hand-over, no new run.
      const r = await ctx.store.resumeWithBrief({ ...accept, runId: mode.runId, actor: caller.actor });
      ctx.log.info('intake.accept.resumed', { key: item.key, version: brief.version });
      return { key: item.key, runId: r.run.id, state: 'queued' };
    }
    // Where the run starts. A first accept: v0.2 §3.5's hand-over (read once, scanned). An
    // onboarding run (§3.4 step 2): the new repo's protected head, never a session pull request. An undo
    // (V1 plan, item 7): the head it was worked out on, whatever was merged since.
    const undo = brief.body.undo;
    const start: HandoverStart = onboarding
      ? await repoHead(ctx, target.repo)
      : undo
        ? { startFrom: 'base', commit: undo.head, sessionPr: null }
        : await resolveStart(ctx, caller, { id: item.id, key: item.key, app: item.app }, owner.id);
    const run = newRunFields(ctx, {
      workItemId: item.id,
      app: item.app,
      appCommit: start.commit,
      config: target.config,
    });
    const accepted = await ctx.store.tx(async (q) => {
      const r = await q.acceptBrief({
        // An agent item's requester is the forge-verified accepter (`accept.acceptedBy`; inv-38: only
        // this CLI accept starts it). V8-14: no login is stored.
        ...accept,
        ...withAnswers,
        run: { ...run, branch: `factory/${item.key}-pending` },
        actor: caller.actor,
        // v1.x ACC: the accept page's in-process call (ACC-1: in a forge session, checked above).
        ...(caller.via === 'page' ? { via: 'page' as const } : {}),
        startFrom: start.startFrom,
        sessionPr: start.sessionPr,
      });
      // The branch is named from the run (signals: never from the item title); its ID exists only now.
      return q.updateRun(r.run.id, { branch: factoryBranch(item.key, r.run.id) });
    });
    ctx.log.info('intake.accept.accepted', { key: item.key, version: brief.version, startFrom: start.startFrom });
    return { key: item.key, runId: accepted.id, state: 'queued' };
  } catch (e) {
    if (!(e instanceof StoreConflictError)) throw e;
    if (e.code === 'sha') throw await refuse(ctx, caller, item.id, R.sha);
    if (e.code === 'version' || e.code === 'state') throw await refuse(ctx, caller, item.id, R.stale);
    throw new ApiError('conflict', 'the item changed; show it again');
  }
}

type AcceptMode = { kind: 'new' } | { kind: 'resume'; runId: string };

/**
 * `new`: the item waits in `triaged` for its first accept. `resume`: its run waits `(accept)` on
 * a changed-criteria version (§3.1 step 6; the item stays `running`). Anything else: null.
 */
export async function acceptMode(ctx: ServiceContext, item: WorkItem): Promise<AcceptMode | null> {
  if (item.state === 'triaged') return { kind: 'new' };
  if (item.state !== 'running') return null;
  const run = await ctx.store.getActiveRun(item.id);
  return run?.state === 'waiting' && run.waitKind === 'accept' ? { kind: 'resume', runId: run.id } : null;
}

type Target = { repo: Repo; config: EffectiveConfig };

/** A configured app that takes requests (as `request` checks it). Refuses with its check. */
async function appTarget(
  ctx: ServiceContext,
  caller: AcceptCaller,
  item: WorkItem,
  config: EffectiveConfig | null,
): Promise<Target> {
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
  return { repo: target.repo, config };
}

/**
 * An onboarding item's repo (§3.4): read back from the item's request text (the canonical URL the
 * `onboard` action stored), never from the brief. The name must still be free in the applied
 * config: an app added meanwhile refuses (`app-exists`), so two control pull requests never race.
 */
async function onboardTarget(
  ctx: ServiceContext,
  caller: AcceptCaller,
  item: WorkItem,
  config: EffectiveConfig | null,
): Promise<Target> {
  if (!config) {
    throw await refuse(ctx, caller, item.id, {
      check: 'config-invalid',
      code: 'refused',
      rule: 'config-invalid',
      message: 'no valid .factory configuration is applied',
    });
  }
  if (Object.hasOwn(config.apps, item.app)) {
    throw await refuse(ctx, caller, item.id, {
      check: 'app-exists',
      code: V03_ACTION_ERRORS['app-exists'],
      rule: 'app-exists',
      message: 'an app of that name is already configured',
    });
  }
  // v0.8 (inv-70): the item's repository column, set when it was created; no request text.
  const repo = item.onboardRepo ?? null;
  if (!repo) {
    ctx.log.warn('intake.accept.onboard-repo-unreadable', { key: item.key });
    throw new ApiError('unavailable', 'the onboarding repo could not be read; nothing was accepted');
  }
  return { repo, config };
}

/** The new repo's protected (default) branch head: an onboarding run's base. Unreadable refuses. */
async function repoHead(ctx: ServiceContext, repo: Repo): Promise<HandoverStart> {
  try {
    return { startFrom: 'base', commit: (await ctx.forge.defaultBranch(repo)).sha, sessionPr: null };
  } catch {
    throw new ApiError('unavailable', 'the forge could not be read; nothing was accepted');
  }
}

/** Fixed text per hand-over check; never a path or a title (paths are only counted in the log). */
const HANDOVER_MESSAGES = {
  'forbidden-path': 'your session pull request changes a guardrail path; merge that part yourself, then accept again',
  'hidden-text': 'your session pull request holds hidden text in an instruction file; nothing was accepted',
  unreadable: 'your session pull request could not be read; nothing was accepted',
} as const satisfies Record<keyof typeof SESSION_HEAD_REFUSAL_RULES, string>;

/**
 * `Handover.resolveStart`, failing closed: a refused scan, an unwired part or any other failure
 * logs `handover.refused` and refuses the accept with rule `session-head-*`; nothing is created.
 */
// AU-1: exported for the service's accept on the owner's behalf (`auto-accept.ts`), which logs as `service`.
export async function resolveStart(
  ctx: ServiceContext,
  caller: Pick<Caller, 'actor'>,
  item: { id: string; key: string; app: string },
  requesterId: number,
): Promise<HandoverStart> {
  try {
    return await ctx.handover.resolveStart({ key: item.key, app: item.app, requesterId });
  } catch (e) {
    const refused = e instanceof HandoverRefused ? e : new HandoverRefused('unreadable', null, []); // NotWired or an unexpected failure: no guessed base
    if (!(e instanceof HandoverRefused)) {
      ctx.log.warn('intake.accept.handover-error', { kind: e instanceof NotWired ? 'not-wired' : 'error' });
    }
    await ctx.store.appendLog({
      event: 'handover.refused',
      data: { check: refused.check, sessionPr: refused.sessionPr, paths: refused.paths.length },
      workItemId: item.id,
      runId: null,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: caller.actor,
    });
    const rule = SESSION_HEAD_REFUSAL_RULES[refused.check];
    ctx.log.warn('intake.accept.refused', { check: refused.check, rule });
    throw new ApiError('refused', HANDOVER_MESSAGES[refused.check], rule);
  }
}

/** Sign-in plan item 7: a role refusal, its row carrying `access` (and the door when it is the service's). */
function refuseRole(
  ctx: ServiceContext,
  caller: AcceptCaller,
  actor: Actor,
  workItemId: string,
  r: { refusal: RoleRefusal; access: AccessData },
): Promise<ApiError> {
  const extra = { access: r.access, ...(actor === 'service' ? { door: caller.door } : {}) };
  const { check, code, rule, message } = r.refusal;
  if (caller.as) return caller.as.refuse(actor, workItemId, { check, code, rule, message }, extra);
  return refuseAccept(ctx, actor, workItemId, check, { code, rule, message }, extra);
}

async function refuse(
  ctx: ServiceContext,
  caller: AcceptCaller,
  workItemId: string | null,
  r: Refusal,
): Promise<ApiError> {
  // GH-115 part 3: an adjust writes its own refusal row (`decision.refused`).
  if (caller.as) return caller.as.refuse(caller.actor, workItemId, r, {});
  return refuseAccept(ctx, caller.actor, workItemId, r.check, { code: r.code, rule: r.rule, message: r.message });
}

/**
 * The run's fixed fields, from the applied config and the adapters. Missing data refuses. AU-1:
 * exported for `auto-accept.ts`; `personAccepted` false (a raised item a rule accepted) starts the
 * run in the background class. Default true: a person's accept, as before.
 */
export function newRunFields(
  ctx: ServiceContext,
  i: { workItemId: string; app: string; appCommit: string; config: EffectiveConfig },
  personAccepted = true,
): Omit<NewRun, 'briefId' | 'trigger'> {
  const { config } = i;
  const modelId = Object.hasOwn(config.models.tiers, config.runner.model)
    ? config.models.tiers[config.runner.model]
    : undefined;
  if (!modelId) throw new ApiError('refused', 'the Runner model tier has no model ID', 'model-not-mapped');
  // v0.7 (3.1, 3.6; request V7-6 #4): the run is made on the route the applied model map selects.
  const { route, spendNote } = newRunRoute(ctx, config);
  const delivered = ctx.sandbox.delivers();
  return {
    workItemId: i.workItemId,
    app: i.app,
    lane: 'development',
    agent: config.lane.agent,
    route,
    spendNote,
    isolationDelivered: delivered.isolation,
    egressDelivered: delivered.egress,
    harnessType: config.runner.harness.type,
    harnessVersion: config.runner.harness.version,
    modelTier: config.runner.model,
    modelId,
    factoryCommit: config.commit,
    appCommit: i.appCommit,
    branch: '',
    // v0.8 agentic defence (§4): written at insert. A person's accept; VS-3 adds the security class.
    startClass: startClassOf({ kind: 'run', trigger: 'request', acceptedByLevelHolder: personAccepted }),
  };
}
