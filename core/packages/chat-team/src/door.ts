// The team door: gate → once per envelope → who (Slack: a full member of the workspace) → linked?
// → at most one action as that person → a fixed-template reply in the person's own DM.
//
// CHT-1: another workspace, a guest, a bot or an account Slack cannot vouch for is dropped before
//        anything is read; an unlinked member gets one fixed DM and nothing else (only `link`).
// CHT-3: the door posts only through `TeamPoster.dm`, which opens the person's DM and refuses any
//        conversation that is not a DM. Nothing is ever posted to a channel.
// CHT-5: only mentions and the slash command are read (`channels.ts`); their text becomes a
//        `request` or `ask` body unchanged, and nothing in it is fetched. Decision 65: with history
//        off (the default), only the slash command in a DM; mentions and channels need history on.
import { ApiError, mask, SlackUserIdSchema } from '@asf/api';
import { addressedText, checkTeamMessage, SeenIds, type TeamDropReason, type TeamIgnoreReason } from './channels.js';
import { parseTeamCommand, type TeamCommand } from './commands.js';
import type { ResolvedChat } from './config.js';
import { type ChatCaller, type ChatUserRef, chatUserKey, type TeamApi } from './contract.js';
import type { TeamInbound } from './inbound.js';
import type { SlackUser, SlackWeb } from './slack-web.js';
import { SlackWebError } from './slack-web.js';
import * as t from './templates.js';

export type UserDropReason = 'guest' | 'not-a-person' | 'other-workspace-user' | 'user-check-failed';

export type TeamOutcome =
  | { kind: 'dropped'; reason: TeamDropReason | UserDropReason }
  | { kind: 'ignored'; reason: TeamIgnoreReason }
  | { kind: 'unlinked'; command: TeamCommand['kind'] }
  | { kind: 'handled'; command: TeamCommand['kind'] };

/** Posts to one person's own DM. Never throws; false when nothing was posted. */
export interface TeamPoster {
  dm(userId: string, text: string): Promise<boolean>;
}

export interface TeamDoorOptions {
  chat: Pick<ResolvedChat, 'workspace' | 'history' | 'channels' | 'linkUrl' | 'origin'>;
  /** The app's bot user (from `auth.test` at start): the mention the door answers. */
  botUserId: string;
  /** The workspace's name (from `auth.test` at start): the link page's label. */
  workspaceName: string;
  lookupUser: (userId: string) => Promise<SlackUser>;
  api: TeamApi;
  poster: TeamPoster;
  /** Counts and codes only: no IDs, no text. */
  log?: (line: string) => void;
}

export interface TeamDoor {
  handle(m: TeamInbound): Promise<TeamOutcome>;
  counters(): Record<string, number>;
}

export function startTeamDoor(o: TeamDoorOptions): TeamDoor {
  if (!SlackUserIdSchema.safeParse(o.botUserId).success) throw new Error('chat door: the bot user ID is not valid');
  const seen = new SeenIds();
  const counts: Record<string, number> = {};
  const count = (k: string) => {
    counts[k] = (counts[k] ?? 0) + 1;
  };
  const log = o.log ?? (() => {});

  async function reply(userId: string, text: string): Promise<void> {
    if (!(await o.poster.dm(userId, mask(text)))) log('reply not posted');
  }

  async function call<T>(f: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; reply: string }> {
    try {
      return { ok: true, value: await f() };
    } catch (e) {
      if (e instanceof ApiError && e.code !== 'internal') return { ok: false, reply: t.refused(e.code, e.rule) };
      log('service call failed');
      return { ok: false, reply: t.serviceDown() };
    }
  }

  /** A full member of this workspace, or why not. Fails closed: no answer is no member. */
  async function checkUser(
    userId: string,
  ): Promise<{ ok: true; user: SlackUser } | { ok: false; reason: UserDropReason }> {
    let u: SlackUser;
    try {
      u = await o.lookupUser(userId);
    } catch (e) {
      log(`user check failed (${e instanceof SlackWebError ? e.code : 'error'})`);
      return { ok: false, reason: 'user-check-failed' };
    }
    if (u.id !== userId) return { ok: false, reason: 'user-check-failed' };
    if (u.teamId !== o.chat.workspace || u.isStranger) return { ok: false, reason: 'other-workspace-user' };
    if (u.deleted || u.isBot || u.isAppUser) return { ok: false, reason: 'not-a-person' };
    if (u.isRestricted || u.isUltraRestricted) return { ok: false, reason: 'guest' };
    return { ok: true, user: u };
  }

  /**
   * GH-115 part 5: is `chat` a decision door now, and is this account the owner's? Asked of the
   * service for each linked message; no answer is off (today's commands).
   */
  async function decisionDoor(as: ChatCaller): Promise<{ on: boolean; owner: boolean }> {
    try {
      return await o.api.decisionDoor(as);
    } catch {
      log('decision door unreadable');
      return { on: false, owner: false };
    }
  }

  /** GH-115 part 5: a chat decision the service handed over (the accept page, or the CLI and console). */
  function handover(h: { key: string; to: 'page' } | { key: string; to: 'cli'; command: string }): string {
    return h.to === 'page'
      ? t.acceptHandOver(h.key, `${o.chat.origin}/accept/${h.key}`)
      : t.decideElsewhere(h.key, h.command);
  }

  async function run(as: ChatCaller, c: TeamCommand, decisions: { on: boolean; owner: boolean }): Promise<string> {
    switch (c.kind) {
      case 'request': {
        // The text goes to the service unchanged, as untrusted input; it is never echoed.
        const r = await call(() => o.api.request(as, { app: c.app, text: c.text }));
        return r.ok ? t.requestCreated(r.value.key) : r.reply;
      }
      case 'status': {
        const r = await call(() => o.api.status(as, { key: c.key }));
        if (!r.ok) return r.reply;
        return r.value.kind === 'item' ? t.itemStatus(r.value.item) : t.myItems(r.value.items);
      }
      case 'needs-you': {
        const r = await call(() => o.api.needsYou(as));
        return r.ok ? t.needsYou(r.value) : r.reply;
      }
      case 'ask': {
        const r = await call(() => o.api.ask(as, { question: c.question }));
        return r.ok ? t.askReply(r.value) : r.reply;
      }
      case 'accept': {
        // Off: today's hand-over, and the service is not asked.
        if (!decisions.on) return t.acceptHandOver(c.key, `${o.chat.origin}/accept/${c.key}`);
        const r = await call(() => o.api.accept(as, { key: c.key }));
        if (!r.ok) return r.reply;
        return r.value.kind === 'brief' ? t.briefPosted(r.value.brief) : handover(r.value);
      }
      case 'adjust-note': {
        const r = await call(() => o.api.adjust(as, { key: c.key, mode: 'triage', note: c.note }));
        if (!r.ok) return r.reply;
        if (r.value.kind === 'brief') return t.briefPosted(r.value.brief);
        return r.value.kind === 'triage' ? t.adjustQueued(r.value.key) : handover(r.value);
      }
      case 'adjust-answers': {
        const r = await call(() => o.api.adjust(as, { key: c.key, mode: 'answers', answers: c.answers }));
        if (!r.ok) return r.reply;
        if (r.value.kind === 'brief') return t.briefPosted(r.value.brief);
        return r.value.kind === 'triage' ? t.adjustQueued(r.value.key) : handover(r.value);
      }
      case 'confirm': {
        const r = await call(() => o.api.confirm(as, { key: c.key, version: c.version }));
        return r.ok ? t.accepted(r.value.key) : r.reply;
      }
      case 'cancel': {
        const r = await call(() => o.api.cancel(as, { key: c.key, reason: c.reason }));
        if (!r.ok) return r.reply;
        return r.value.kind === 'decided' ? t.cancelled(r.value.key) : handover(r.value);
      }
      case 'answer': {
        const r = await call(() => o.api.answer(as, { key: c.key, answers: c.answers }));
        return r.ok ? t.answered(r.value.key) : r.reply;
      }
      case 'unlink': {
        const r = await call(() => o.api.unlink(as));
        return r.ok ? t.unlinked(r.value.unlinked) : r.reply;
      }
      case 'owner-only':
        return t.ownerOnly(c.name);
      case 'help':
        return t.help(c.problem, o.chat.history, decisions.on && decisions.owner);
      case 'link':
        // Handled before the link check; a linked account must unlink first.
        return 'This chat account is already linked. Type `/factory unlink` first to link it to another login.';
    }
  }

  async function handle(m: TeamInbound): Promise<TeamOutcome> {
    const verdict = checkTeamMessage(m, o.chat);
    if (verdict.kind !== 'accept') {
      count(verdict.reason);
      return verdict.kind === 'drop'
        ? { kind: 'dropped', reason: verdict.reason }
        : { kind: 'ignored', reason: verdict.reason };
    }
    if (!seen.firstTime(`${m.via}:${m.dedupeId}`)) {
      count('duplicate');
      return { kind: 'ignored', reason: 'duplicate' };
    }
    const userId = m.userId as string;
    const text = addressedText(m, o.botUserId);
    if (text === null) {
      count('not-addressed');
      return { kind: 'dropped', reason: 'not-addressed' };
    }
    const who = await checkUser(userId);
    if (!who.ok) {
      count(who.reason);
      log(`dropped (${who.reason})`);
      return { kind: 'dropped', reason: who.reason };
    }
    const command = parseTeamCommand(text);
    const as: ChatCaller = { chatUser: chatUserKey({ workspace: o.chat.workspace, user: userId }) };

    const linked = await call(() => o.api.whoami(as));
    if (!linked.ok) {
      await reply(userId, linked.reply);
      return { kind: 'handled', command: command.kind };
    }
    if (!linked.value.linked) {
      count('unlinked');
      if (command.kind === 'link') {
        const label = who.user.displayName ? `${who.user.displayName} (@${who.user.name})` : `@${who.user.name}`;
        const r = await call(() => o.api.linkCode(as, { user: label, workspace: o.workspaceName }));
        await reply(userId, r.ok ? t.linkCode(r.value.code, o.chat.linkUrl, 10) : r.reply);
        return { kind: 'handled', command: 'link' };
      }
      await reply(userId, t.notLinked());
      return { kind: 'unlinked', command: command.kind };
    }
    // GH-115 part 5: the decision commands exist only while `chat` is a decision door.
    const decisions = await decisionDoor(as);
    const parsed = decisions.on ? parseTeamCommand(text, { decisions: true }) : command;
    count('handled');
    log(`command ${parsed.kind}`);
    await reply(userId, await run(as, parsed, decisions));
    return { kind: 'handled', command: parsed.kind };
  }

  return { handle, counters: () => ({ ...counts }) };
}

/**
 * `TeamPoster` over the Web API: `conversations.open` with the one user, then `chat.postMessage`
 * to the conversation it returns, only if that is a DM (`D…`). A channel ID can never reach
 * `chat.postMessage` from here.
 */
export function createSlackPoster(o: { web: SlackWeb; botToken: string; log?: (line: string) => void }): TeamPoster {
  const dms = new Map<string, string>();
  return {
    async dm(userId, text) {
      if (!SlackUserIdSchema.safeParse(userId).success) return false;
      try {
        let channel = dms.get(userId);
        if (channel === undefined) {
          channel = await o.web.conversationsOpen(o.botToken, userId);
          if (!/^D[A-Z0-9]{2,20}$/.test(channel)) {
            o.log?.('refused to post: the opened conversation is not a DM');
            return false;
          }
          if (dms.size >= 5000) dms.clear();
          dms.set(userId, channel);
        }
        await o.web.chatPostMessage(o.botToken, channel, text);
        return true;
      } catch (e) {
        o.log?.(`post failed (${e instanceof SlackWebError ? e.code : 'error'})`);
        return false;
      }
    },
  };
}

/** `ChatLinks`' `notify`: the fixed "now linked" notice, to the linked chat account's own DM. */
export function linkedNotifier(poster: TeamPoster): (chat: ChatUserRef, forgeLogin: string) => Promise<void> {
  return async (chat, forgeLogin) => {
    await poster.dm(chat.user, mask(t.linkedNotice(forgeLogin)));
  };
}
