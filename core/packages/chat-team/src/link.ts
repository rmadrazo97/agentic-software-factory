// Linking a chat account to a forge login (CHT-2; plan path `service/src/people/chat-link.ts`).
//
// 1. In chat, a person sends `link`. The door has checked the workspace and that they are a full
//    member (not a guest), then asks for a code; it posts the code to that person's own DM only.
//    The code is single-use, expires in 10 minutes, and is stored only as its digest. A new code for
//    the same account replaces the old one.
// 2. On ACC's page, in a forge session, the person types the code. It is never in a URL, so a link
//    passed to someone else carries nothing. The first session that presents it claims it; another
//    session gets the same "bad code" answer as an unknown one.
// 3. The page names the chat account and the workspace (labels and IDs) and the forge login, and
//    asks to confirm. Confirm carries a nonce bound to the session and the code; "not my account"
//    burns the code. So a person handed someone else's code sees whose account it is before
//    anything binds, and a confirm needs their own session's CSRF token.
// 4. On confirm the row `chat_links (chat_user, person, linked_at)` is written (the person's v0.8
//    opaque ID: forgetting the person drops the link) and the chat
//    account gets a DM naming the forge login, so a link nobody meant is seen at once.
//
// Five wrong codes in one session lock it out for the code lifetime.
import type { ChatLinkRow, ChatUserRef, ForgeSession, LinkLabels, LinkStore } from './contract.js';
import { ChatUserKeySchema, chatUserKey, LinkConflict } from './contract.js';
import { digest, isSecretShape, newLinkCode, newSecret, normaliseLinkCode, sameSecret } from './secrets.js';

export const LINK_CODE_TTL_MS = 10 * 60_000;
export const LINK_MAX_FAILURES = 5;
const MAX_CODES = 1000;
const MAX_NONCES = 1000;

interface CodeRecord {
  chatUser: string;
  ref: ChatUserRef;
  labels: LinkLabels;
  expiresAt: number;
  /** The forge session that first presented the code; no other session may use it. */
  claimedBy: string | null;
}

interface NonceRecord {
  session: string;
  code: string;
  expiresAt: number;
}

export type PreviewRefusal = 'csrf' | 'locked' | 'bad-code' | 'already-linked' | 'forge-taken';
export type ConfirmRefusal = 'csrf' | 'bad-nonce' | 'bad-code' | 'already-linked' | 'forge-taken' | 'not-member';

/** What the confirm page shows (CHT-2): the chat account and workspace, and the forge login. */
export interface LinkPreview {
  nonce: string;
  chat: ChatUserRef;
  labels: LinkLabels;
  forgeLogin: string;
  expiresAt: number;
}

export interface ChatLinksOptions {
  workspace: string;
  store: LinkStore;
  /**
   * The v0.8 person ID (`person_ids.opaque_id`) of a forge user, made on first use: what a link
   * names, never a forge ID or login (V1x contracts design §2, "CHT link key").
   */
  personOf: (forgeId: number) => Promise<string>;
  now?: () => number;
  /**
   * v0.8 members: a forge login with no level gains nothing from a link, so none is made. Required
   * (v1.x wave 1 fix, security review 9): without it any forge login could link.
   */
  isMember: (forgeId: number) => Promise<boolean>;
  /** Posts a fixed text to the chat account's own DM (the door's `TeamPoster`). Never throws. */
  notify?: (chat: ChatUserRef, forgeLogin: string) => Promise<void>;
  /** Counts and reason codes only. */
  log?: (line: string) => void;
}

function putCapped<V>(m: Map<string, V>, k: string, v: V, cap: number): void {
  m.delete(k);
  while (m.size >= cap) {
    const oldest = m.keys().next();
    if (oldest.done) break;
    m.delete(oldest.value);
  }
  m.set(k, v);
}

export class ChatLinks {
  private readonly codes = new Map<string, CodeRecord>();
  private readonly codeOfUser = new Map<string, string>();
  private readonly nonces = new Map<string, NonceRecord>();
  private readonly failures = new Map<string, { count: number; until: number }>();
  private readonly now: () => number;

  constructor(private readonly o: ChatLinksOptions) {
    this.now = o.now ?? Date.now;
  }

  /** Step 1: a code for this chat account. The caller posts it to that account's own DM, nowhere else. */
  issueCode(chat: ChatUserRef, labels: LinkLabels): { code: string; expiresAt: Date } {
    if (chat.workspace !== this.o.workspace) throw new Error('not this workspace');
    const chatUser = chatUserKey(chat);
    const old = this.codeOfUser.get(chatUser);
    if (old !== undefined) this.codes.delete(old);
    const code = newLinkCode();
    const d = digest(code);
    const expiresAt = this.now() + LINK_CODE_TTL_MS;
    putCapped(
      this.codes,
      d,
      {
        chatUser,
        ref: { ...chat },
        labels: { user: labels.user.slice(0, 80), workspace: labels.workspace.slice(0, 80) },
        expiresAt,
        claimedBy: null,
      },
      MAX_CODES,
    );
    this.codeOfUser.set(chatUser, d);
    this.o.log?.('link code issued');
    return { code, expiresAt: new Date(expiresAt) };
  }

  private csrfOk(session: ForgeSession, csrf: string | undefined): boolean {
    return typeof csrf === 'string' && sameSecret(session.csrf, csrf);
  }

  private locked(session: ForgeSession): boolean {
    const f = this.failures.get(session.id);
    return f !== undefined && f.count >= LINK_MAX_FAILURES && f.until > this.now();
  }

  private fail(session: ForgeSession): void {
    const f = this.failures.get(session.id);
    const live = f !== undefined && f.until > this.now();
    putCapped(
      this.failures,
      session.id,
      { count: live ? f.count + 1 : 1, until: this.now() + LINK_CODE_TTL_MS },
      MAX_NONCES,
    );
  }

  private liveCode(d: string): CodeRecord | null {
    const r = this.codes.get(d);
    if (!r) return null;
    if (r.expiresAt <= this.now()) {
      this.burn(d);
      return null;
    }
    return r;
  }

  private burn(d: string): void {
    const r = this.codes.get(d);
    this.codes.delete(d);
    if (r && this.codeOfUser.get(r.chatUser) === d) this.codeOfUser.delete(r.chatUser);
  }

  /** Step 2 and 3: the typed code → what the confirm page shows, with a nonce for this session. */
  async preview(
    session: ForgeSession,
    form: { code?: string; csrf?: string },
  ): Promise<{ ok: true; preview: LinkPreview } | { ok: false; reason: PreviewRefusal }> {
    if (!this.csrfOk(session, form.csrf)) return { ok: false, reason: 'csrf' };
    if (this.locked(session)) return { ok: false, reason: 'locked' };
    const code = normaliseLinkCode(form.code ?? '');
    const d = code === null ? null : digest(code);
    const r = d === null ? null : this.liveCode(d);
    if (d === null || r === null || (r.claimedBy !== null && !sameSecret(r.claimedBy, session.id))) {
      this.fail(session);
      this.o.log?.('link preview refused (bad-code)');
      return { ok: false, reason: 'bad-code' };
    }
    r.claimedBy = session.id;
    if (await this.o.store.get(r.chatUser)) return { ok: false, reason: 'already-linked' };
    if (await this.o.store.byPerson(await this.o.personOf(session.user.id)))
      return { ok: false, reason: 'forge-taken' };
    const nonce = newSecret();
    putCapped(this.nonces, digest(nonce), { session: session.id, code: d, expiresAt: r.expiresAt }, MAX_NONCES);
    return {
      ok: true,
      preview: {
        nonce,
        chat: { ...r.ref },
        labels: { ...r.labels },
        forgeLogin: session.user.login,
        expiresAt: r.expiresAt,
      },
    };
  }

  private takeNonce(session: ForgeSession, nonce: string | undefined): NonceRecord | null {
    if (typeof nonce !== 'string' || !isSecretShape(nonce)) return null;
    const k = digest(nonce);
    const n = this.nonces.get(k);
    this.nonces.delete(k);
    if (!n || n.expiresAt <= this.now() || !sameSecret(n.session, session.id)) return null;
    return n;
  }

  /** Step 4: binds the chat account to this session's forge login. Code and nonce are spent. */
  async confirm(
    session: ForgeSession,
    form: { nonce?: string; csrf?: string },
  ): Promise<{ ok: true; chat: ChatUserRef } | { ok: false; reason: ConfirmRefusal }> {
    const refuse = (reason: ConfirmRefusal) => {
      this.o.log?.(`link confirm refused (${reason})`);
      return { ok: false as const, reason };
    };
    if (!this.csrfOk(session, form.csrf)) return refuse('csrf');
    const n = this.takeNonce(session, form.nonce);
    if (!n) return refuse('bad-nonce');
    const r = this.liveCode(n.code);
    if (!r || r.claimedBy === null || !sameSecret(r.claimedBy, session.id)) return refuse('bad-code');
    this.burn(n.code);
    if (!(await this.o.isMember(session.user.id))) return refuse('not-member');
    const row: ChatLinkRow = {
      chatUser: r.chatUser,
      person: await this.o.personOf(session.user.id),
      linkedAt: new Date(this.now()),
    };
    try {
      await this.o.store.insert(row);
    } catch (e) {
      if (e instanceof LinkConflict) return refuse(e.column === 'chat_user' ? 'already-linked' : 'forge-taken');
      throw e;
    }
    this.o.log?.('linked');
    await this.o.notify?.(r.ref, session.user.login);
    return { ok: true, chat: { ...r.ref } };
  }

  /** "This is not my account": the nonce and its code are spent, nothing binds. */
  cancel(session: ForgeSession, form: { nonce?: string; csrf?: string }): boolean {
    if (!this.csrfOk(session, form.csrf)) return false;
    const n = this.takeNonce(session, form.nonce);
    if (!n) return false;
    this.burn(n.code);
    this.o.log?.('link cancelled');
    return true;
  }

  /** The person behind a chat account, or null when it is not linked. */
  async resolve(chatUser: string): Promise<string | null> {
    if (!ChatUserKeySchema.safeParse(chatUser).success) return null;
    if (!chatUser.startsWith(`${this.o.workspace}:`)) return null;
    return (await this.o.store.get(chatUser))?.person ?? null;
  }

  async unlink(chatUser: string): Promise<boolean> {
    if (!ChatUserKeySchema.safeParse(chatUser).success) return false;
    const code = this.codeOfUser.get(chatUser);
    if (code !== undefined) this.burn(code);
    return this.o.store.delete(chatUser);
  }

  /** Test and ops view: how many codes and nonces are live (counts only). */
  sizes(): { codes: number; nonces: number } {
    return { codes: this.codes.size, nonces: this.nonces.size };
  }
}

/** `chat_links` in memory, with both unique columns, for tests and the door's fake service. */
export class MemoryLinkStore implements LinkStore {
  readonly rows = new Map<string, ChatLinkRow>();

  async get(chatUser: string): Promise<ChatLinkRow | null> {
    return this.rows.get(chatUser) ?? null;
  }
  async byPerson(person: string): Promise<ChatLinkRow | null> {
    for (const r of this.rows.values()) if (r.person === person) return r;
    return null;
  }
  async insert(row: ChatLinkRow): Promise<void> {
    if (this.rows.has(row.chatUser)) throw new LinkConflict('chat_user');
    if (await this.byPerson(row.person)) throw new LinkConflict('person');
    this.rows.set(row.chatUser, { ...row });
  }
  async delete(chatUser: string): Promise<boolean> {
    return this.rows.delete(chatUser);
  }
}
