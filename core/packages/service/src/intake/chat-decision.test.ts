// GH-115 part 5 (specs/GH-115/5-chat-decision-commands.md): the owner's decisions on the team chat
// door, over a small in-memory context (no database). The HTTP guards (team token, unlinked) are in
// `http-chat-decisions.test.ts`; the full accept, adjust, cancel and answer on the real store in
// `chat-decisions.test.ts`.
// - With `chat` off every chat decision is refused `door-off` and changes nothing.
// - A linked non-owner's accept gets the accept-page hand-over; their adjust, cancel, confirm and
//   answer are refused `not-owner`. Nothing changes.
// - accept, adjust and cancel decide only items a person requested (owner or a level origin);
//   every other item gets the hand-over to the CLI or console, even for the owner.
// - accept posts the whole brief; confirm needs the posted key, the shown version and an unchanged brief.
// Each test asserts the run-log row's event, its door and identity (`person:<id>@slack`).
import type { Brief, LogEntryInput, RequestOrigin, WorkItem } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import {
  type ChatDecider,
  chatAccept,
  chatAdjust,
  chatAnswer,
  chatCancel,
  chatConfirm,
  chatDecidable,
  chatDecisionDoor,
} from './chat-decision.js';

const OWNER = { login: 'owner', id: 1001 };
const OWNER_PERSON = '00000000-0000-4000-8000-00000000000a';
const MEMBER_PERSON = '00000000-0000-4000-8000-00000000000b';
const OWNER_CHAT: ChatDecider = { chatUser: 'T0TEAM001:U0OWNER01', person: OWNER_PERSON, forgeId: OWNER.id };
const MEMBER_CHAT: ChatDecider = { chatUser: 'T0TEAM001:U0MEMBER1', person: MEMBER_PERSON, forgeId: 2002 };
const NOW = new Date('2026-12-13T10:00:00Z');
const SHA = 'a'.repeat(64);

interface World {
  ctx: ServiceContext;
  /** Sign-in plan item 7: `access.fromGitHub` on, and each forge ID's role (absent: none; `down`: unreadable). */
  roles: { on: boolean; byId: Map<number, string>; down: boolean; asked: number };
  items: Map<string, WorkItem>;
  briefs: Map<string, Brief>;
  log: LogEntryInput[];
  doors: string[];
  moved: string[];
}

let n = 0;
function item(over: Partial<WorkItem> = {}): WorkItem {
  n += 1;
  return {
    id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`,
    key: `GH-${n}`,
    app: 'my-app',
    requesterId: OWNER.id,
    state: 'triaged',
    route: 'direct',
    reason: null,
    parentId: null,
    createdAt: NOW,
    updatedAt: NOW,
    origin: 'person',
    requestOrigin: 'owner',
    ...over,
  };
}

function brief(workItemId: string, over: Partial<Brief> = {}): Brief {
  return {
    id: `00000000-0000-4000-a000-${workItemId.slice(-12)}`,
    workItemId,
    version: 3,
    status: 'draft',
    body: {
      route: 'direct',
      title: 'Add a <@U0EVIL> --json flag & more',
      intent: 'The export prints JSON.',
      acceptance: ['`export --json` prints JSON'],
      questions: ['Lines or one array?'],
    },
    sha256: SHA,
    acceptedBy: null,
    acceptedAt: null,
    expiresAt: new Date(NOW.getTime() + 7 * 24 * 3600 * 1000),
    redactedAt: null,
    ...over,
  } as Brief;
}

function world(): World {
  const items = new Map<string, WorkItem>();
  const briefs = new Map<string, Brief>();
  const log: LogEntryInput[] = [];
  const moved: string[] = [];
  const roles = { on: false, byId: new Map<number, string>(), down: false, asked: 0 };
  const w = { items, briefs, log, moved, roles, doors: ['cli', 'console', 'chat'] } as Omit<World, 'ctx'> & {
    doors: string[];
  };
  const store = {
    getWorkItemByKey: async (key: string) => items.get(key) ?? null,
    getLatestBrief: async (id: string) => briefs.get(id) ?? null,
    getActiveRun: async () => null,
    personId: async (forgeId: number) => ({ id: forgeId === OWNER.id ? OWNER_PERSON : MEMBER_PERSON }),
    appendLog: async (e: LogEntryInput) => {
      log.push(e);
    },
    tx: async <T>(fn: (q: unknown) => Promise<T>) =>
      fn({
        moveItem: async (id: string) => {
          moved.push(id);
        },
        closeRaised: async () => ({ ok: true }),
        appendLog: async (e: LogEntryInput) => {
          log.push(e);
        },
      }),
  };
  const ctx = {
    config: { owner: { ...OWNER } },
    store,
    factory: {
      current: () => ({
        policy: { decisionDoors: w.doors, ...(roles.on ? { access: { fromGitHub: true } } : {}) },
        apps: { 'my-app': { repo: { owner: 'acme', name: 'my-app' } } },
      }),
    },
    forge: {
      permission: async (_repo: unknown, id: number) => {
        roles.asked += 1;
        if (roles.down) throw new Error('forge down');
        const r = roles.byId.get(id) ?? null;
        return { permission: r === null ? 'none' : 'read', roleName: r };
      },
    },
    clock: { now: () => NOW },
    log: { info() {}, warn() {}, error() {} },
    mask: (s: string) => s,
  } as unknown as ServiceContext;
  return { ...w, ctx } as World;
}

function add(w: World, over: Partial<WorkItem> = {}, b: Partial<Brief> = {}): WorkItem {
  const i = item(over);
  w.items.set(i.key, i);
  w.briefs.set(i.id, brief(i.id, b));
  return i;
}

async function refusal(p: Promise<unknown>): Promise<{ code: string; rule?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; rule?: string };
  }
  throw new Error('expected a refusal');
}

const ownerActor = `person:${OWNER_PERSON}@slack`;
const memberActor = `person:${MEMBER_PERSON}@slack`;

let w: World;
beforeEach(() => {
  w = world();
});

describe('GH-115 part 5: the decision door setting', () => {
  it('tells the door whether chat is on and whether the account is the owner’s; writes no row', async () => {
    expect(await chatDecisionDoor(w.ctx, OWNER_CHAT)).toEqual({ on: true, owner: true });
    expect(await chatDecisionDoor(w.ctx, MEMBER_CHAT)).toEqual({ on: true, owner: false });
    w.doors.splice(0, w.doors.length, 'cli', 'console');
    expect(await chatDecisionDoor(w.ctx, OWNER_CHAT)).toEqual({ on: false, owner: true });
    expect(w.log).toEqual([]);
  });

  it('an owner account is the owner’s forge ID and the owner’s person, both', async () => {
    const forged = { ...MEMBER_CHAT, forgeId: OWNER.id };
    expect(await chatDecisionDoor(w.ctx, forged)).toEqual({ on: true, owner: false });
  });
});

describe('GH-115 part 5: chat off', () => {
  beforeEach(() => {
    w.doors.splice(0, w.doors.length, 'cli', 'console');
  });

  it('every chat decision is refused door-off; the row names the person @slack; nothing changes', async () => {
    const i = add(w);
    const calls: [string, () => Promise<unknown>, string][] = [
      ['accept', () => chatAccept(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key }), 'brief.refused'],
      [
        'adjust',
        () => chatAdjust(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key, mode: 'triage', note: 'x' }),
        'decision.refused',
      ],
      [
        'cancel',
        () => chatCancel(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key }),
        'decision.refused',
      ],
      [
        'answer',
        () =>
          chatAnswer(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key, answers: [{ n: 1, text: 'a' }] }),
        'decision.refused',
      ],
      [
        'confirm',
        () => chatConfirm(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key, version: 3 }),
        'brief.refused',
      ],
    ];
    for (const [name, p, event] of calls) {
      const e = await refusal(p());
      expect([name, e.code, e.rule]).toEqual([name, 'forbidden', 'door-off']);
      expect(w.log.at(-1)).toMatchObject({ event, actor: ownerActor, workItemId: i.id, data: { check: 'door-off' } });
    }
    expect(w.moved).toEqual([]);
    expect(w.items.get(i.key)?.state).toBe('triaged');
  });
});

describe('GH-115 part 5: a linked non-owner', () => {
  it('accept keeps the hand-over to the accept page; the row is brief.refused not-owner naming them', async () => {
    const i = add(w);
    const out = await chatAccept(w.ctx, MEMBER_CHAT, { chatUser: MEMBER_CHAT.chatUser, key: i.key });
    expect(out).toEqual({ kind: 'handover', key: i.key, to: 'page' });
    expect(w.log).toEqual([
      expect.objectContaining({ event: 'brief.refused', actor: memberActor, data: { check: 'not-owner' } }),
    ]);
  });

  it('adjust, cancel, confirm and answer are refused not-owner; nothing changes', async () => {
    const i = add(w);
    const u = MEMBER_CHAT.chatUser;
    const calls: [string, () => Promise<unknown>, Record<string, unknown>][] = [
      [
        'adjust',
        () => chatAdjust(w.ctx, MEMBER_CHAT, { chatUser: u, key: i.key, mode: 'triage', note: 'x' }),
        { event: 'decision.refused', data: { action: 'adjust', check: 'not-owner' } },
      ],
      [
        'cancel',
        () => chatCancel(w.ctx, MEMBER_CHAT, { chatUser: u, key: i.key }),
        { event: 'decision.refused', data: { action: 'cancel', check: 'not-owner' } },
      ],
      [
        'answer',
        () => chatAnswer(w.ctx, MEMBER_CHAT, { chatUser: u, key: i.key, answers: [{ n: 1, text: 'a' }] }),
        { event: 'decision.refused', data: { action: 'answer', check: 'not-owner' } },
      ],
      [
        'confirm',
        () => chatConfirm(w.ctx, MEMBER_CHAT, { chatUser: u, key: i.key, version: 3 }),
        { event: 'brief.refused', data: { check: 'not-owner' } },
      ],
    ];
    for (const [name, p, row] of calls) {
      const e = await refusal(p());
      expect([name, e.code, e.rule]).toEqual([name, 'refused', 'not-owner']);
      expect(w.log.at(-1)).toMatchObject({ ...row, actor: memberActor, workItemId: i.id });
    }
    expect(w.moved).toEqual([]);
  });
});

describe('GH-115 part 5: which items the owner decides in chat', () => {
  const handedOver: [string, Partial<WorkItem>][] = [
    ['raised', { origin: 'agent', requestOrigin: 'raised' }],
    ['follow-up', { requestOrigin: 'follow-up' }],
    ['other', { requestOrigin: 'other' }],
    ['owner-agent', { requestOrigin: 'owner-agent' }],
    ['null origin', { requestOrigin: null }],
    ['gated', { gated: true, requesterId: null, requestOrigin: 'other' }],
    ['event', { eventKind: 'alert' as WorkItem['eventKind'], requestOrigin: 'other' }],
  ];

  for (const [label, over] of handedOver) {
    it(`${label}: the owner's accept, adjust and cancel get the hand-over and change nothing`, async () => {
      const i = add(w, over);
      const u = OWNER_CHAT.chatUser;
      expect(chatDecidable(i)).toBe(false);
      expect(await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: i.key })).toEqual({
        kind: 'handover',
        key: i.key,
        to: 'cli',
        command: `factory accept ${i.key}`,
      });
      expect(w.log.at(-1)).toMatchObject({ event: 'brief.refused', actor: ownerActor, data: { check: 'door' } });
      expect(await chatAdjust(w.ctx, OWNER_CHAT, { chatUser: u, key: i.key, mode: 'triage', note: 'x' })).toMatchObject(
        {
          kind: 'handover',
          to: 'cli',
        },
      );
      expect(w.log.at(-1)).toMatchObject({
        event: 'decision.refused',
        actor: ownerActor,
        data: { action: 'adjust', check: 'door' },
      });
      expect(await chatCancel(w.ctx, OWNER_CHAT, { chatUser: u, key: i.key })).toMatchObject({
        kind: 'handover',
        to: 'cli',
      });
      expect(w.log.at(-1)).toMatchObject({
        event: 'decision.refused',
        actor: ownerActor,
        data: { action: 'cancel', check: 'door' },
      });
      // Nothing was posted, so nothing can be confirmed; nothing moved.
      const e = await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: i.key, version: 3 }));
      expect(e.rule).toBe('door');
      expect(w.moved).toEqual([]);
      expect(w.log.some((r) => r.event === 'brief.adjusted' || r.event === 'item.cancelled')).toBe(false);
    });
  }

  for (const origin of ['owner', 'level:ship', 'level:build', 'level:propose'] as RequestOrigin[]) {
    it(`${origin}: the owner's accept posts the whole brief, escaped by the door, and cancel decides`, async () => {
      const i = add(w, { requestOrigin: origin });
      expect(chatDecidable(i)).toBe(true);
      const out = await chatAccept(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key });
      expect(out).toEqual({
        kind: 'brief',
        brief: {
          key: i.key,
          version: 3,
          route: 'direct',
          title: 'Add a <@U0EVIL> --json flag & more',
          intent: 'The export prints JSON.',
          acceptance: ['`export --json` prints JSON'],
          questions: ['Lines or one array?'],
        },
      });
      // A post decides nothing and writes no row; its confirm does.
      expect(w.log).toEqual([]);
      expect(await chatCancel(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key })).toEqual({
        kind: 'decided',
        key: i.key,
        state: 'cancelled',
      });
      expect(w.moved).toEqual([i.id]);
      expect(w.log.at(-1)).toMatchObject({ event: 'item.cancelled', actor: ownerActor, data: { via: 'close' } });
    });
  }
});

describe('GH-115 part 5: accept in two messages', () => {
  const u = OWNER_CHAT.chatUser;

  it('a confirm with another key than the posted one is refused key-mismatch (brief.refused)', async () => {
    const a = add(w);
    const b = add(w);
    await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key });
    const e = await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: b.key, version: 3 }));
    expect(e.rule).toBe('key-mismatch');
    expect(w.log.at(-1)).toMatchObject({
      event: 'brief.refused',
      actor: ownerActor,
      workItemId: b.id,
      data: { check: 'key-mismatch' },
    });
  });

  it('a confirm with nothing posted to this account is refused key-mismatch', async () => {
    const a = add(w);
    const e = await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }));
    expect(e.rule).toBe('key-mismatch');
  });

  it('another account’s post is not this account’s', async () => {
    const a = add(w);
    await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key });
    const other = { ...OWNER_CHAT, chatUser: 'T0TEAM001:U0OTHER01' };
    expect((await refusal(chatConfirm(w.ctx, other, { chatUser: other.chatUser, key: a.key, version: 3 }))).rule).toBe(
      'key-mismatch',
    );
  });

  it('an old version is refused stale-version', async () => {
    const a = add(w);
    await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key });
    const e = await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 2 }));
    expect(e.rule).toBe('stale-version');
    expect(w.log.at(-1)).toMatchObject({ event: 'brief.refused', data: { check: 'stale-version' } });
  });

  it('a newer draft since the post is refused stale-version', async () => {
    const a = add(w);
    await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key });
    w.briefs.set(a.id, brief(a.id, { version: 4, sha256: 'b'.repeat(64) }));
    const e = await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }));
    expect(e.rule).toBe('stale-version');
  });

  it('a brief changed between the post and the confirm is refused sha-mismatch', async () => {
    const a = add(w);
    await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key });
    w.briefs.set(a.id, brief(a.id, { sha256: 'c'.repeat(64) }));
    const e = await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }));
    expect(e.rule).toBe('sha-mismatch');
    expect(w.log.at(-1)).toMatchObject({ event: 'brief.refused', actor: ownerActor, data: { check: 'sha-mismatch' } });
  });

  it('a post is used once: a second confirm finds nothing posted', async () => {
    const a = add(w);
    await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key });
    await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 2 }));
    expect((await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }))).rule).toBe(
      'key-mismatch',
    );
  });

  it('two confirms racing on one post: only one passes the chat layer, the other finds nothing posted', async () => {
    const a = add(w);
    await chatAccept(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key });
    const both = await Promise.allSettled([
      chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }),
      chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }),
    ]);
    const rules = both.map((r) => (r.status === 'rejected' ? (r.reason as { rule?: string }).rule : 'passed'));
    expect(rules.filter((r) => r === 'key-mismatch')).toHaveLength(1);
    expect(rules.filter((r) => r !== 'key-mismatch')).toHaveLength(1);
    expect(w.log.filter((e) => e.data && (e.data as { check?: string }).check === 'key-mismatch')).toHaveLength(1);
  });

  it('adjust … answers posts the brief with the answers; its refused confirm is decision.refused (adjust)', async () => {
    const a = add(w);
    const out = await chatAdjust(w.ctx, OWNER_CHAT, {
      chatUser: u,
      key: a.key,
      mode: 'answers',
      answers: [{ n: 1, text: 'One array' }],
    });
    expect(out).toMatchObject({
      kind: 'brief',
      brief: { key: a.key, version: 3, answers: [{ n: 1, text: 'One array' }] },
    });
    w.briefs.set(a.id, brief(a.id, { sha256: 'd'.repeat(64) }));
    const e = await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }));
    expect(e.rule).toBe('sha-mismatch');
    expect(w.log.at(-1)).toMatchObject({
      event: 'decision.refused',
      actor: ownerActor,
      data: { action: 'adjust', check: 'sha-mismatch' },
    });
  });

  it('adjust … answers that miss a question is refused answers-incomplete and posts nothing', async () => {
    const a = add(w);
    const e = await refusal(
      chatAdjust(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, mode: 'answers', answers: [{ n: 2, text: 'x' }] }),
    );
    expect(e.rule).toBe('answers-incomplete');
    expect(w.log.at(-1)).toMatchObject({
      event: 'decision.refused',
      data: { action: 'adjust', check: 'answers-incomplete' },
    });
    expect((await refusal(chatConfirm(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, version: 3 }))).rule).toBe(
      'key-mismatch',
    );
  });

  it('adjust … note sends the draft back to triage; brief.adjusted carries the version and sha256', async () => {
    const a = add(w);
    expect(
      await chatAdjust(w.ctx, OWNER_CHAT, { chatUser: u, key: a.key, mode: 'triage', note: 'Use one array' }),
    ).toEqual({
      kind: 'triage',
      key: a.key,
      state: 'created',
    });
    expect(w.log.at(-1)).toMatchObject({
      event: 'brief.adjusted',
      actor: ownerActor,
      data: { mode: 'triage', version: 3, sha256: SHA },
    });
  });
});

describe('sign-in plan item 7: chat decisions read the role table', () => {
  it('off: the forge is never asked; a linked member is refused not-owner', async () => {
    w.roles.byId.set(MEMBER_CHAT.forgeId, 'admin');
    const i = add(w);
    const e = await refusal(chatCancel(w.ctx, MEMBER_CHAT, { chatUser: MEMBER_CHAT.chatUser, key: i.key }));
    expect(e.rule).toBe('not-owner');
    expect(w.roles.asked).toBe(0);
    expect(w.moved).toEqual([]);
  });

  it('on: a linked member with write cancels; the row names them @slack', async () => {
    w.roles.on = true;
    w.roles.byId.set(MEMBER_CHAT.forgeId, 'write');
    const i = add(w);
    expect(await chatCancel(w.ctx, MEMBER_CHAT, { chatUser: MEMBER_CHAT.chatUser, key: i.key })).toMatchObject({
      key: i.key,
    });
    expect(w.moved).toEqual([i.id]);
    expect(w.roles.asked).toBe(1);
    expect(w.log.find((r) => r.event === 'item.cancelled')).toMatchObject({ actor: memberActor });
  });

  it('on: read is refused role-too-low with access on the row; nothing changes; accept hands over to the page', async () => {
    w.roles.on = true;
    w.roles.byId.set(MEMBER_CHAT.forgeId, 'read');
    const i = add(w);
    const e = await refusal(chatCancel(w.ctx, MEMBER_CHAT, { chatUser: MEMBER_CHAT.chatUser, key: i.key }));
    expect([e.code, e.rule]).toEqual(['refused', 'role-too-low']);
    expect(w.log.at(-1)).toMatchObject({
      event: 'decision.refused',
      actor: memberActor,
      data: { action: 'cancel', check: 'not-owner', access: { scope: 'app', app: 'my-app', role: 'read' } },
    });
    expect(await chatAccept(w.ctx, MEMBER_CHAT, { chatUser: MEMBER_CHAT.chatUser, key: i.key })).toEqual({
      kind: 'handover',
      key: i.key,
      to: 'page',
    });
    expect(w.log.at(-1)).toMatchObject({
      event: 'brief.refused',
      data: { check: 'not-owner', access: { role: 'read' } },
    });
    expect(w.moved).toEqual([]);
  });

  it('on: an unreadable role refuses the owner too (fail closed); a link naming another person is refused', async () => {
    w.roles.on = true;
    w.roles.down = true;
    const i = add(w);
    const e = await refusal(chatCancel(w.ctx, OWNER_CHAT, { chatUser: OWNER_CHAT.chatUser, key: i.key }));
    expect(e.rule).toBe('role-unreadable');
    w.roles.down = false;
    w.roles.byId.set(OWNER.id, 'admin');
    const forged = { ...MEMBER_CHAT, forgeId: OWNER.id };
    expect((await refusal(chatCancel(w.ctx, forged, { chatUser: forged.chatUser, key: i.key }))).rule).toBe(
      'not-owner',
    );
    expect(w.moved).toEqual([]);
  });
});
