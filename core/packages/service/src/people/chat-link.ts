// v1.x CHT, the service side of the team chat door (plan-v1.x §4 "CHT"; decisions 64, 65, 71, 73;
// wave 2 wiring). Off while `DeployConfig.chat` is absent: `wiring.ts` loads `@asf/chat-team` (by
// a dynamic import) and binds these only when it is set (inv-X-1, X-2). This module imports no
// optional package: it takes the link book (`ChatLinks`) as a port.
//
// - The link book's ports: a link names the person's v0.8 opaque ID (`personOf`), and only a person
//   who holds a level now may link (`isMember`, read from the forge at confirm).
// - `chatWhoami`, `chatLinkCode`, `chatUnlink`: the `slack` door's optional actions (the door
//   token's own calls; the person is the chat account they name).
// - The team routes (`TEAM_CHAT_ACTIONS`): `resolve` maps a chat account to the linked person and
//   their forge ID (CHT-1: unlinked → `forbidden`, rule `unlinked`); `status` and `needsYou` show
//   only that person's own items, narrower than the owner's views (key, app, state, brief title).
//
// The forge login a team `ask` needs (ASK reads repos the asker can read, by login) is never
// stored: it is remembered in memory when the person confirms a link or signs in on the link page,
// for this process only. After a restart, a team `ask` answers `refused` (rule `sign-in-again`) until
// the person opens the link page once (open owner call, recorded in the wave notes).
import {
  ApiError,
  type ChatUserKey,
  ChatUserKeySchema,
  type ItemState,
  type LinkLabels,
  maskLine,
  STEP_LIMITS,
  type TeamChatOutput,
  type TeamItemView,
  type VerifiedUser,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { rolesOn, standingOnApp } from '../intake/decision-role.js';
import { handOverOf } from '../review/hand-over.js';
import { plainFields } from '../run/status.js';

/** The link book as the service uses it (`@asf/chat-team`'s `ChatLinks`, the same shape). */
export interface ChatLinkBook {
  issueCode(chat: { workspace: string; user: string }, labels: LinkLabels): { code: string; expiresAt: Date };
  resolve(chatUser: string): Promise<string | null>;
  unlink(chatUser: string): Promise<boolean>;
}

/** The most items a team `status` or `needsYou` lists (the output schemas' cap). */
const TEAM_LIST_MAX = 500;

/** Open item states a team member's `status` lists (the owner's list has every open item). */
const OPEN_STATES: readonly ItemState[] = ['created', 'triaged', 'queued', 'running', 'in_review'];

/** The forge logins of people seen on the link page or at a link, this process only (never stored). */
export class LinkedLogins {
  private readonly byId = new Map<number, string>();
  remember(u: { id: number; login: string }): void {
    if (!Number.isSafeInteger(u.id) || u.id <= 0 || !/^[A-Za-z0-9-]{1,39}$/.test(u.login)) return;
    if (this.byId.size >= 5000 && !this.byId.has(u.id)) this.byId.clear();
    this.byId.set(u.id, u.login);
  }
  loginOf(id: number): string | null {
    return this.byId.get(id) ?? null;
  }
}

export type TeamLinkDeps = ServiceContext;

/** `ChatLinks`' `personOf`: the person's opaque ID, made on first use (a link never names a forge ID). */
export function personOfFor(ctx: Pick<ServiceContext, 'store'>): (forgeId: number) => Promise<string> {
  return async (forgeId) => (await ctx.store.personId(forgeId)).id;
}

/**
 * `ChatLinks`' `isMember` (security review 9): a forge login with a level now. A forge outage or an
 * unreadable policy is no member (fail closed: nothing is linked).
 *
 * With `access.fromGitHub` on (SW-3): someone who may read `status` on at least one app, their role
 * read live on each app's repository until one passes. A link only opens per-app actions, each
 * checked again, so a role on the control repository alone links nobody; an app whose role cannot be
 * read counts as none.
 */
export function isMemberFor(
  ctx: Pick<ServiceContext, 'people' | 'log' | 'config' | 'factory' | 'forge'>,
): (forgeId: number) => Promise<boolean> {
  return async (forgeId) => {
    try {
      if (rolesOn(ctx)) {
        for (const app of Object.keys(ctx.factory.current()?.apps ?? {})) {
          if ((await standingOnApp(ctx, 'status', forgeId, app)).ok) return true;
        }
        return false;
      }
      return (await ctx.people.levelOf(forgeId)).kind === 'level';
    } catch {
      ctx.log.warn('chat.member_unreadable');
      return false;
    }
  };
}

/** The chat account of a call, checked again (the schema did, a store row must not be trusted blindly). */
function chatUserOf(raw: string): ChatUserKey {
  if (!ChatUserKeySchema.safeParse(raw).success) throw new ApiError('invalid-input', 'not a chat account', 'schema');
  return raw as ChatUserKey;
}

/** The `slack` door's three optional link actions over the link book (the door token's calls). */
export function linkActionsFor(
  book: ChatLinkBook,
  workspace: string,
): {
  chatWhoami(i: { chatUser: string }): Promise<{ linked: boolean }>;
  chatLinkCode(i: { chatUser: string; shown: LinkLabels }): Promise<{ code: string; expiresAt: string }>;
  chatUnlink(i: { chatUser: string }): Promise<{ unlinked: boolean }>;
} {
  const split = (k: ChatUserKey) => {
    const [ws = '', user = ''] = k.split(':');
    if (ws !== workspace) throw new ApiError('forbidden', 'another workspace', 'workspace');
    return { workspace: ws, user };
  };
  return {
    async chatWhoami(i) {
      const k = chatUserOf(i.chatUser);
      split(k);
      return { linked: (await book.resolve(k)) !== null };
    },
    async chatLinkCode(i) {
      const k = chatUserOf(i.chatUser);
      const issued = book.issueCode(split(k), i.shown);
      return { code: issued.code, expiresAt: issued.expiresAt.toISOString() };
    },
    async chatUnlink(i) {
      const k = chatUserOf(i.chatUser);
      split(k);
      return { unlinked: await book.unlink(k) };
    },
  };
}

/** The person behind a chat account: opaque ID and forge ID, or null when it is not linked. */
export interface TeamPerson {
  person: string;
  forgeId: number;
}

export interface TeamRoutes {
  /** CHT-1: the linked person, or null (the HTTP guard refuses `forbidden`, rule `unlinked`). */
  resolve(chatUser: string): Promise<TeamPerson | null>;
  /** The verified identity the catalogue's person path takes (the login only when known; see header). */
  userOf(p: TeamPerson): VerifiedUser | null;
  status(p: TeamPerson, i: { key?: string | undefined }): Promise<TeamChatOutput<'status'>>;
  needsYou(p: TeamPerson): Promise<TeamChatOutput<'needsYou'>>;
}

async function teamView(ctx: TeamLinkDeps, item: WorkItem): Promise<TeamItemView> {
  const latest = await ctx.store.getLatestBrief(item.id).catch(() => null);
  const brief = latest?.redactedAt ? null : latest;
  const t = (brief?.body as { title?: unknown } | undefined)?.title;
  const title = typeof t === 'string' && t.trim() !== '' ? maskLine(t, STEP_LIMITS.title) : null;
  const run = (await ctx.store.listRuns({ workItemId: item.id, limit: 1 }))[0] ?? null;
  const plain = await plainFields(ctx, item, run, brief);
  return { key: item.key, app: item.app, state: item.state, title, ...plain };
}

/** The team routes over the store: a person sees and is asked about their own items only. */
export function teamRoutesFor(ctx: TeamLinkDeps, book: ChatLinkBook, logins: LinkedLogins): TeamRoutes {
  return {
    async resolve(chatUser) {
      if (!ChatUserKeySchema.safeParse(chatUser).success) return null;
      const person = await book.resolve(chatUser);
      if (person === null) return null;
      const forgeId = await ctx.store.forgeIdOf(person);
      // A forgotten person (`factory-admin forget`) drops the link with the row: nothing resolves.
      return forgeId === null ? null : { person, forgeId };
    },
    userOf(p) {
      const login = logins.loginOf(p.forgeId);
      return login === null ? null : { id: p.forgeId, login };
    },
    async status(p, i) {
      if (i.key !== undefined) {
        const item = await ctx.store.getWorkItemByKey(i.key);
        // Another person's item reads as no item at all (no key oracle).
        if (!item || item.requester !== p.person) throw new ApiError('not-found', 'no such item of yours');
        return { kind: 'item', item: await teamView(ctx, item) };
      }
      // fix-cht-shd (correctness w23 #7): filtered by requester in the query, so a busy install's
      // newest 500 open items of everyone never hide this person's older ones.
      const items = (
        await ctx.store.listWorkItems({ states: OPEN_STATES, requester: p.person, limit: TEAM_LIST_MAX })
      ).filter((w) => w.requester === p.person);
      const views: TeamItemView[] = [];
      for (const w of items.slice(0, TEAM_LIST_MAX)) views.push(await teamView(ctx, w));
      return { kind: 'mine', items: views };
    },
    async needsYou(p) {
      const items = (
        await ctx.store.listWorkItems({ states: ['triaged', 'in_review'], requester: p.person, limit: TEAM_LIST_MAX })
      ).filter((w) => w.requester === p.person);
      const out: TeamChatOutput<'needsYou'>['items'] = [];
      for (const w of items) {
        if (w.state === 'in_review') {
          // V1 plan, item 4: nobody is asked before the factory handed the change over.
          const [run] = await ctx.store.listRuns({ workItemId: w.id, limit: 1 });
          if (run && (await handOverOf(ctx, ctx.factory.current(), w, run))) out.push({ key: w.key, what: 'review' });
        } else {
          // fix-cht-shd (correctness w23 #4): the accept page is owner-only (ACC), so a draft
          // brief needs the owner, not a team member: only the owner is offered `accept`.
          // (Letting level-authorized members accept on the page is an open owner call.)
          if (p.forgeId !== ctx.config.owner.id) continue;
          const b = await ctx.store.getLatestBrief(w.id).catch(() => null);
          if (b?.status === 'draft') out.push({ key: w.key, what: 'accept' });
        }
      }
      return { items: out.slice(0, TEAM_LIST_MAX) };
    },
  };
}
