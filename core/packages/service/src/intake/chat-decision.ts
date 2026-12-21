// GH-115 part 5 (specs/GH-115/5-chat-decision-commands.md): the owner's decisions on the team chat
// door (`TEAM_CHAT_DECISION_ACTIONS`). The HTTP layer serves these on the team door's own token only,
// while `DeployConfig.chat` is set, and resolves the chat account through the link book first
// (`unlinked`: no row, no handler). Here, for a chat account that resolved to a person:
//
// 1. `chat` must be in the decision doors (`door-off`).
// 2. The account must resolve to the configured owner's person. A linked non-owner's `accept` gets
//    today's hand-over to the accept page; their adjust, cancel, confirm and answer are refused
//    `not-owner`. Nothing changes in either case.
// 3. accept, adjust and cancel decide only items a person requested: `originOf(item)` is `person`
//    and `requestOrigin` is in `CHAT_DECIDABLE_ORIGINS`. Every other item gets the hand-over to the
//    CLI or console, even for the owner, and decides nothing.
// 4. Accept in two messages: `accept <KEY>` posts the whole brief and records the sha256 of the
//    version posted, for that key and chat account; `confirm <KEY> v<n>` accepts only when the key
//    is the posted one (`key-mismatch`), the version is the posted one and still the draft
//    (`stale-version`) and the brief is unchanged since (`sha-mismatch`).
//
// Every call here writes a run-log row naming the resolved person at `@slack`, made or refused: a
// refused accept (or its confirm) `brief.refused`, a refused adjust (its confirm too), cancel or
// answer `decision.refused`. A successful post decides nothing and writes no row; its confirm does.
import {
  type AccessData,
  type Actor,
  type AdjustAnswer,
  ApiError,
  acceptCommand,
  CHAT_DECIDABLE_ORIGINS,
  type ChatBriefView,
  DECISION_NONCE_TTL_MS,
  type DecisionRefusalCheck,
  decisionDoorOn,
  personActor,
  STEP_LIMITS,
  type TeamChatDecisionInput,
  type TeamChatDecisionOutput,
  type WorkItem,
} from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import { handleCancel } from '../items/cancel.js';
import { originOf } from '../review/verify.js';
import { type AcceptAs, acceptMode, handleChatAccept, unshownField } from './accept.js';
import { adjustAnswers, handleChatAdjustTriage } from './adjust.js';
import { handleAnswer } from './answer.js';
import { type BriefRefusalCheck, displayLine, refuseAccept } from './common.js';
import { CHAT_DOOR_OFF, type ChatOwnerCall, type DecisionRefusal, refuseDecision } from './decision.js';
import { decisionRole, type RoleRefusal, rolesOn } from './decision-role.js';
import { maskCapped } from './parked.js';

/** The person a chat account resolved to through the link book (the HTTP guard did it). */
export interface ChatDecider {
  chatUser: string;
  person: string;
  forgeId: number;
}

type ChatAction = 'accept' | 'adjust' | 'cancel' | 'answer';
type ChatRefusal = DecisionRefusal & { check: BriefRefusalCheck & DecisionRefusalCheck };

const CHAT_OWNER: ChatOwnerCall = { chat: 'owner' };

const REFUSALS = {
  notOwner: {
    check: 'not-owner',
    code: 'refused',
    rule: 'not-owner',
    message: 'only the configured owner decides in chat',
  },
  /** An item that is not a person's request, or a brief chat does not show whole (the hand-over). */
  handover: {
    check: 'door',
    code: 'forbidden',
    rule: 'door',
    message: 'this item is not decided in chat',
  },
  keyMismatch: {
    check: 'key-mismatch',
    code: 'refused',
    rule: 'key-mismatch',
    message: 'confirm must repeat the key of the brief posted here last (in the last 10 minutes); send accept again',
  },
  stale: {
    check: 'stale-version',
    code: 'conflict',
    rule: 'stale-version',
    message: 'that brief version is no longer the draft; send accept again',
  },
} as const satisfies Record<string, ChatRefusal>;

/** A brief posted to one chat account, waiting for its `confirm`. */
interface Posting {
  key: string;
  version: number;
  sha256: string;
  /** `adjust`: the owner's answers, accepted with the confirm. */
  answers: AdjustAnswer[] | null;
  at: number;
}

const POSTINGS_MAX = 5000;
const postingsByStore = new WeakMap<object, Map<string, Posting>>();

/** The postings of this service (one per chat account: the last brief posted there). */
function postingsOf(ctx: Pick<ServiceContext, 'store'>): Map<string, Posting> {
  let m = postingsByStore.get(ctx.store);
  if (m === undefined) {
    m = new Map();
    postingsByStore.set(ctx.store, m);
  }
  return m;
}

/** Is `chat` a decision door now (`decisionDoorOn`; the setting `chat` is door kind `slack`)? */
export function chatDecisionDoorOn(ctx: Pick<ServiceContext, 'factory'>): boolean {
  return decisionDoorOn(ctx.factory.current(), 'slack');
}

/**
 * May the owner decide this item in chat (accept, adjust, cancel)? Only items a person requested:
 * `originOf(item)` is `person` and `requestOrigin` is `owner` or a level origin. Gated items (no
 * requester) and event items never are.
 */
export function chatDecidable(
  item: Pick<WorkItem, 'origin' | 'raise' | 'requesterId' | 'requestOrigin' | 'eventKind' | 'gated'>,
): boolean {
  if (item.eventKind != null || item.gated === true || item.requesterId === null) return false;
  if (originOf(item) !== 'person') return false;
  const o = item.requestOrigin ?? null;
  return o !== null && (CHAT_DECIDABLE_ORIGINS as readonly string[]).includes(o);
}

/** Does the chat account resolve to the configured owner's person? */
async function isOwner(ctx: ServiceContext, who: ChatDecider): Promise<boolean> {
  const owner = ctx.config.owner;
  if (who.forgeId !== owner.id) return false;
  return who.person === (await ctx.store.personId(owner.id)).id;
}

function refuse(
  ctx: ServiceContext,
  action: ChatAction,
  actor: Actor,
  workItemId: string | null,
  r: ChatRefusal | RoleRefusal,
  access?: AccessData,
): Promise<ApiError> {
  const extra = access ? { access } : {};
  if (action === 'accept') {
    return refuseAccept(ctx, actor, workItemId, r.check, { code: r.code, rule: r.rule, message: r.message }, extra);
  }
  return refuseDecision(ctx, action, actor, workItemId, r, extra);
}

interface Gated {
  caller: Caller;
  actor: Actor;
  /** May decide: the configured owner's person, or (`access.fromGitHub` on) a role that meets the table's need. */
  owner: boolean;
  item: WorkItem | null;
  /** `access.fromGitHub` on and refused: the role refusal and its row's `access`. */
  role?: { refusal: RoleRefusal; access: AccessData };
  /** `access.fromGitHub` on (read once, in `gate`) and the role passed: the decider's forge ID. */
  decider?: number;
}

/** The refusal of a caller who may not decide: the role's when the switch is on, else `not-owner`. */
function refuseNotDecider(ctx: ServiceContext, g: Gated, action: ChatAction): Promise<ApiError> {
  if (g.role) return refuse(ctx, action, g.actor, g.item?.id ?? null, g.role.refusal, g.role.access);
  return refuse(ctx, action, g.actor, g.item?.id ?? null, REFUSALS.notOwner);
}

/**
 * Sign-in plan item 7, `access.fromGitHub` on: the linked person's GitHub role on the item's
 * repository, read live, meets the table's need for the action (`write`). The link must name the
 * person the forge ID resolves to. No item: refused (nothing to judge a role on).
 */
async function chatRole(
  ctx: ServiceContext,
  who: ChatDecider,
  action: ChatAction,
  item: WorkItem | null,
): Promise<Pick<Gated, 'owner' | 'role' | 'decider'>> {
  if (item === null || who.person !== (await ctx.store.personId(who.forgeId)).id) return { owner: false };
  const r = await decisionRole(ctx, action, who.forgeId, item);
  return r.ok
    ? { owner: true, decider: who.forgeId }
    : { owner: false, role: { refusal: r.refusal, access: r.access } };
}

/** Steps 1 and 2's facts: the door is on (else refused), whether the account is the owner's, the item. */
async function gate(ctx: ServiceContext, who: ChatDecider, action: ChatAction, key: string): Promise<Gated> {
  const actor = personActor(who.person, 'slack');
  const item = await ctx.store.getWorkItemByKey(key);
  if (!chatDecisionDoorOn(ctx)) throw await refuse(ctx, action, actor, item?.id ?? null, CHAT_DOOR_OFF);
  const caller: Caller = { door: 'slack', owner: { ...ctx.config.owner }, actor };
  if (rolesOn(ctx)) return { caller, actor, item, ...(await chatRole(ctx, who, action, item)) };
  const owner = await isOwner(ctx, who);
  return { caller, actor, owner, item };
}

/** Step 2 for adjust, cancel, confirm and answer: the owner only (`not-owner`), and a known item. */
async function ownerItem(ctx: ServiceContext, g: Gated, action: ChatAction): Promise<WorkItem> {
  if (!g.owner) throw await refuseNotDecider(ctx, g, action);
  if (!g.item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  return g.item;
}

/** Step 3: an item chat does not decide gets the hand-over (and a refusal row). */
async function handover(
  ctx: ServiceContext,
  g: Gated,
  action: ChatAction,
  item: WorkItem,
): Promise<{ kind: 'handover'; key: string; to: 'cli'; command: string }> {
  await refuse(ctx, action, g.actor, item.id, REFUSALS.handover);
  const command = action === 'accept' ? acceptCommand(item.key) : `factory ${action} ${item.key}`;
  return { kind: 'handover', key: item.key, to: 'cli', command };
}

/**
 * The whole draft brief, masked, as posted; null when no draft waits for accept; `unshown` when it has
 * a part this view does not hold: nothing is posted, so nothing can be confirmed.
 */
async function postBrief(
  ctx: ServiceContext,
  who: ChatDecider,
  item: WorkItem,
  answers: AdjustAnswer[] | null,
): Promise<ChatBriefView | 'unshown' | null> {
  const brief = await ctx.store.getLatestBrief(item.id);
  if (brief?.status !== 'draft' || brief.redactedAt || !(await acceptMode(ctx, item))) return null;
  if (unshownField('chat', brief.body)) return 'unshown';
  const postings = postingsOf(ctx);
  if (postings.size >= POSTINGS_MAX && !postings.has(who.chatUser)) postings.clear();
  postings.set(who.chatUser, {
    key: item.key,
    version: brief.version,
    sha256: brief.sha256,
    answers,
    at: ctx.clock.now().getTime(),
  });
  const b = brief.body;
  return {
    key: item.key,
    version: brief.version,
    route: b.route,
    title: displayLine(b.title),
    intent: maskCapped(ctx.mask, b.intent, STEP_LIMITS.intent),
    acceptance: b.acceptance
      .slice(0, STEP_LIMITS.acceptanceMax)
      .map((c) => maskCapped(ctx.mask, c, STEP_LIMITS.criterion)),
    questions: b.questions.slice(0, STEP_LIMITS.questionsMax).map((q) => maskCapped(ctx.mask, q, STEP_LIMITS.question)),
    ...(answers
      ? { answers: answers.map((a) => ({ n: a.n, text: maskCapped(ctx.mask, a.text, STEP_LIMITS.answer) })) }
      : {}),
  };
}

/** Is `chat` on, and is this account the owner's? A read: no row. */
export async function chatDecisionDoor(
  ctx: ServiceContext,
  who: ChatDecider,
): Promise<TeamChatDecisionOutput<'decisionDoor'>> {
  return { on: chatDecisionDoorOn(ctx), owner: await isOwner(ctx, who) };
}

/** `accept <KEY>`: the owner gets the whole brief posted; a non-owner the accept page's hand-over. */
export async function chatAccept(
  ctx: ServiceContext,
  who: ChatDecider,
  input: TeamChatDecisionInput<'accept'>,
): Promise<TeamChatDecisionOutput<'accept'>> {
  const g = await gate(ctx, who, 'accept', input.key);
  if (!g.owner) {
    // Today's hand-over to the accept page; the refusal is on the run log.
    await refuseNotDecider(ctx, g, 'accept');
    return { kind: 'handover', key: input.key, to: 'page' };
  }
  if (!g.item) throw new ApiError('not-found', 'no such item', 'unknown-key');
  if (!chatDecidable(g.item)) return handover(ctx, g, 'accept', g.item);
  const brief = await postBrief(ctx, who, g.item, null);
  if (!brief) throw await refuse(ctx, 'accept', g.actor, g.item.id, REFUSALS.stale);
  if (brief === 'unshown') return handover(ctx, g, 'accept', g.item);
  ctx.log.info('intake.chat.brief-posted', { key: g.item.key, version: brief.version });
  return { kind: 'brief', brief };
}

/** `adjust <KEY> note <text>` (triage) or `adjust <KEY> answers …` (posts the brief with the answers). */
export async function chatAdjust(
  ctx: ServiceContext,
  who: ChatDecider,
  input: TeamChatDecisionInput<'adjust'>,
): Promise<TeamChatDecisionOutput<'adjust'>> {
  const g = await gate(ctx, who, 'adjust', input.key);
  const item = await ownerItem(ctx, g, 'adjust');
  if (!chatDecidable(item)) return handover(ctx, g, 'adjust', item);
  if (input.mode === 'triage') {
    const out = await handleChatAdjustTriage(ctx, item, input.note, g.caller);
    return { kind: 'triage', key: out.key, state: 'created' };
  }
  const latest = await ctx.store.getLatestBrief(item.id);
  // Every question answered exactly once, checked before the brief is posted (and again at confirm).
  if (
    latest?.status === 'draft' &&
    !latest.redactedAt &&
    !adjustAnswers(latest.body.questions, input.answers, ctx.mask)
  ) {
    throw await refuseDecision(ctx, 'adjust', g.actor, item.id, {
      check: 'answers-incomplete',
      code: 'invalid-input',
      rule: 'answers-incomplete',
      message: "answer each of the draft's questions exactly once",
    });
  }
  const brief = await postBrief(ctx, who, item, input.answers);
  if (!brief) throw await refuse(ctx, 'adjust', g.actor, item.id, REFUSALS.stale);
  if (brief === 'unshown') return handover(ctx, g, 'adjust', item);
  ctx.log.info('intake.chat.brief-posted', { key: item.key, version: brief.version, answers: input.answers.length });
  return { kind: 'brief', brief };
}

/**
 * `confirm <KEY> v<n>`: accepts the brief posted to this chat account last. The posting is used once
 * (whatever follows); an `adjust … answers` posting is an adjust (its refusals `decision.refused`).
 */
export async function chatConfirm(
  ctx: ServiceContext,
  who: ChatDecider,
  input: TeamChatDecisionInput<'confirm'>,
): Promise<TeamChatDecisionOutput<'confirm'>> {
  // Take the posting and drop it before any await, so two confirms racing on one posting cannot
  // both pass this layer: the second finds nothing posted (key-mismatch).
  const postings = postingsOf(ctx);
  const posted = postings.get(who.chatUser) ?? null;
  postings.delete(who.chatUser);
  const live = posted !== null && ctx.clock.now().getTime() - posted.at <= DECISION_NONCE_TTL_MS ? posted : null;
  const action: ChatAction = live?.answers ? 'adjust' : 'accept';
  const g = await gate(ctx, who, action, input.key);
  const item = await ownerItem(ctx, g, action);
  if (!chatDecidable(item)) throw await refuse(ctx, action, g.actor, item.id, REFUSALS.handover);
  if (live === null || live.key !== item.key) throw await refuse(ctx, action, g.actor, item.id, REFUSALS.keyMismatch);
  if (input.version !== live.version) throw await refuse(ctx, action, g.actor, item.id, REFUSALS.stale);
  const answers = live.answers;
  const as: AcceptAs | undefined = answers
    ? {
        ownerOnly: true,
        refuse: (actor, workItemId, r, extra) => refuseDecision(ctx, 'adjust', actor, workItemId, r, extra),
        answers: (questions) => adjustAnswers(questions, answers, ctx.mask),
      }
    : undefined;
  // Sign-in plan item 7: with `access.fromGitHub` on, the accept is the linked decider's whose role passed.
  const out = await handleChatAccept(
    ctx,
    { key: item.key, version: live.version, sha256: live.sha256 },
    g.caller,
    as,
    g.decider,
  );
  ctx.log.info('intake.chat.accepted', { key: item.key, version: live.version, adjust: answers !== null });
  return { kind: 'decided', key: out.key, runId: out.runId, state: 'queued' };
}

/** `cancel <KEY> [reason]`. */
export async function chatCancel(
  ctx: ServiceContext,
  who: ChatDecider,
  input: TeamChatDecisionInput<'cancel'>,
): Promise<TeamChatDecisionOutput<'cancel'>> {
  const g = await gate(ctx, who, 'cancel', input.key);
  const item = await ownerItem(ctx, g, 'cancel');
  if (!chatDecidable(item)) return handover(ctx, g, 'cancel', item);
  const out = await handleCancel(
    ctx,
    { key: item.key, ...(input.reason ? { reason: input.reason } : {}) },
    g.caller,
    CHAT_OWNER,
  );
  return { kind: 'decided', ...out };
}

/** `answer <KEY> <n>: <text>…`: the owner answers a parked run (any item, as on the CLI). */
export async function chatAnswer(
  ctx: ServiceContext,
  who: ChatDecider,
  input: TeamChatDecisionInput<'answer'>,
): Promise<TeamChatDecisionOutput<'answer'>> {
  const g = await gate(ctx, who, 'answer', input.key);
  const item = await ownerItem(ctx, g, 'answer');
  const out = await handleAnswer(ctx, { key: item.key, answers: input.answers }, g.caller, CHAT_OWNER);
  return { kind: 'decided', ...out };
}
