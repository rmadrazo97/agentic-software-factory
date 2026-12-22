// GH-115 part 2: the console accept's refusals and their order, without Postgres. The store and the
// forge are small stand-ins that record what was written and how often the token was checked; the
// whole accept, success included, runs on the real store in console-accept.test.ts.
// GitHub sign-in plan item 15: the sign-in age (`signedInAt`) is no longer read, and the nonce names
// the person whose token asked for it: another verified person presenting it is refused `bad-nonce`
// (after the token check), and with `access.fromGitHub` on a nonce bound to nobody is too.
import {
  ApiError,
  type Brief,
  CONSOLE_PROOF_MAX_AGE_MS,
  type LogEntryInput,
  ownerActor,
  type WorkItem,
} from '@asf/api';
import { ForgeError } from '@asf/seams';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Caller, ServiceContext } from '../context.js';
import { handleAccept } from './accept.js';
import { decisionNoncesOf } from './decision-nonce.js';

const OWNER = { login: 'owner', id: 1001 };
const NOW = new Date('2026-12-12T09:00:00Z');
const KEY = 'GH-7';
const SHA = 'a'.repeat(64);
const OPAQUE = '0b1e5c3a-7d2f-4e8a-9c61-5f0a2b3c4d5e';
const ITEM = { id: '00000000-0000-4000-8000-0000000000a1', key: KEY, state: 'triaged', app: 'my-app' } as WorkItem;
const BRIEF = {
  id: '00000000-0000-4000-8000-0000000000b1',
  version: 2,
  status: 'draft',
  sha256: SHA,
  expiresAt: new Date(NOW.getTime() + 86_400_000),
  body: { route: 'direct' },
} as unknown as Brief;

let rows: LogEntryInput[];
let verifyCalls: number;
let doors: string[];
let rolesOn: boolean;
let users: Record<string, { login: string; id: number }>;
let levelHolders: Set<number>;
let ctx: ServiceContext;

const console_: Caller = { door: 'console', owner: { ...OWNER }, actor: ownerActor(OWNER.id, 'console') };

beforeEach(() => {
  rows = [];
  verifyCalls = 0;
  doors = ['cli', 'console'];
  rolesOn = false;
  users = {
    ghu_owner: { ...OWNER },
    ghu_holder: { login: 'holder', id: 5005 },
    ghu_stranger: { login: 'x', id: 6006 },
  };
  levelHolders = new Set([5005]);
  ctx = {
    config: { owner: { ...OWNER } },
    clock: { now: () => new Date(NOW) },
    log: { info() {}, warn() {}, error() {} },
    factory: {
      current: () => ({ policy: { decisionDoors: doors, ...(rolesOn ? { access: { fromGitHub: true } } : {}) } }),
    },
    store: {
      getWorkItemByKey: async (k: string) => (k === KEY ? ITEM : null),
      getLatestBrief: async () => BRIEF,
      getActiveRun: async () => null,
      appendLog: async (e: LogEntryInput) => {
        rows.push(e);
      },
    },
    forge: {
      verifyUserSession: async (t: string) => {
        verifyCalls++;
        const u = users[t];
        if (!u) throw new ForgeError('bad-token', 'no');
        return u;
      },
    },
    people: {
      authorize: async (id: number) =>
        levelHolders.has(id)
          ? { ok: true, person: { opaqueId: OPAQUE, level: 'ship' } }
          : { ok: false, rule: 'not-a-member' },
    },
  } as unknown as ServiceContext;
});

/** An accept with a fresh nonce bound to `person` (the forge ID that asked `status`; default nobody). */
function input(more: Record<string, unknown> = {}, person: number | null = null) {
  const nonce = decisionNoncesOf(ctx).issue(
    { key: KEY, version: 2, sha256: SHA, door: 'console', head: null },
    NOW,
    person,
  );
  return {
    key: KEY,
    confirmKey: KEY,
    version: 2,
    sha256: SHA,
    userToken: 'ghu_owner',
    nonce,
    signedInAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
    ...more,
  };
}

async function refused(i: Record<string, unknown>): Promise<ApiError> {
  try {
    await handleAccept(ctx, i as never, console_);
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

/** Turns the console off in `decisionDoors`, and hands back `i`. */
function doorOff<T>(i: T): T {
  doors = ['cli'];
  return i;
}

const STALE = new Date(NOW.getTime() - CONSOLE_PROOF_MAX_AGE_MS - 1000).toISOString();

describe('console accept: each refusal, before the token as the service', () => {
  it.each([
    ['door-off', () => doorOff(input())],
    ['key-mismatch', () => input({ confirmKey: 'GH-8' })],
    ['stale-version', () => input({ version: 1 })],
    ['sha-mismatch', () => input({ sha256: 'b'.repeat(64) })],
    ['bad-nonce', () => input({ nonce: undefined })],
    ['bad-nonce', () => input({ nonce: 'z'.repeat(43) })],
  ])('%s', async (check, make) => {
    const e = await refused(make());
    expect(e.rule).toBe(check);
    expect(verifyCalls).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event: 'brief.refused',
      actor: 'service',
      data: { check, unverified: true, door: 'console' },
    });
    // Every refusal row names the item, the typed-key one included.
    expect(rows[0]?.workItemId).toBe(ITEM.id);
  });

  it('bad-token: one token check, still as the service', async () => {
    const e = await refused(input({ userToken: 'ghu_unknown' }));
    expect(e.rule).toBe('bad-token');
    expect(verifyCalls).toBe(1);
    expect(rows[0]).toMatchObject({
      actor: 'service',
      data: { check: 'bad-token', unverified: true, door: 'console' },
    });
  });

  it('not-owner: a level-holder is refused, named at @console; never the owner', async () => {
    const e = await refused(input({ userToken: 'ghu_holder' }));
    expect(e.rule).toBe('not-owner');
    expect(rows[0]).toMatchObject({ actor: `person:${OPAQUE}@console`, data: { check: 'not-owner' } });
    expect(rows[0]?.data).not.toHaveProperty('unverified');
  });

  it('not-owner: a stranger gets no opaque ID; the row is the service’s, at the console door', async () => {
    const e = await refused(input({ userToken: 'ghu_stranger' }));
    expect(e.rule).toBe('not-owner');
    expect(rows[0]).toMatchObject({ actor: 'service', data: { check: 'not-owner', door: 'console' } });
  });

  it.each([
    ['over 8 hours old', STALE],
    ['in the future', new Date(NOW.getTime() + 1000).toISOString()],
    ['missing', undefined],
  ])('plan item 15: a sign-in time %s is not read; the token is checked next', async (_n, signedInAt) => {
    const e = await refused(input({ signedInAt, userToken: 'ghu_unknown' }));
    expect(e.rule).toBe('bad-token');
    expect(verifyCalls).toBe(1);
    expect(rows.map((r) => (r.data as { check: string }).check)).toEqual(['bad-token']);
  });

  it('a nonce is consumed by the first accept that presents it', async () => {
    const i = input({ userToken: 'ghu_unknown' });
    expect((await refused(i)).rule).toBe('bad-token');
    expect((await refused({ ...i, userToken: 'ghu_owner' })).rule).toBe('bad-nonce');
  });
});

describe('console accept: the order (door, key, version/sha256/expiry, nonce, proof, token, owner)', () => {
  it.each([
    ['door-off', () => doorOff(input({ confirmKey: 'GH-8' }))],
    ['key-mismatch', () => input({ confirmKey: 'GH-8', sha256: 'b'.repeat(64) })],
    ['sha-mismatch', () => input({ sha256: 'b'.repeat(64), nonce: undefined })],
    ['stale-version', () => input({ version: 1, nonce: undefined })],
    ['bad-nonce', () => input({ nonce: undefined, signedInAt: STALE })],
    ['bad-token', () => input({ userToken: 'ghu_unknown' }, OWNER.id)],
    // Plan item 15: the nonce's person after the token, before the owner check.
    ['bad-nonce', () => input({ userToken: 'ghu_stranger' }, OWNER.id)],
  ])('the earlier check wins: %s', async (check, make) => {
    expect((await refused(make())).rule).toBe(check);
  });
});

describe('plan item 15: the nonce is bound to the person who asked for it', () => {
  it('off: a nonce issued to another person is refused bad-nonce after one token check, as the owner; it is gone', async () => {
    const i = input({}, 5005);
    const e = await refused(i);
    expect(e.rule).toBe('bad-nonce');
    expect(verifyCalls).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event: 'brief.refused',
      actor: ownerActor(OWNER.id, 'console'),
      data: { check: 'bad-nonce' },
    });
    expect(rows[0]?.data).not.toHaveProperty('unverified');
    // Consumed: not even the person it was issued to may present it now.
    expect((await refused({ ...i, userToken: 'ghu_holder' })).rule).toBe('bad-nonce');
  });

  it('off: the owner’s nonce presented by someone else is refused bad-nonce, the service’s row at the console door', async () => {
    for (const token of ['ghu_holder', 'ghu_stranger']) {
      rows = [];
      const e = await refused(input({ userToken: token }, OWNER.id));
      expect(e.rule).toBe('bad-nonce');
      expect(rows[0]).toMatchObject({ actor: 'service', data: { check: 'bad-nonce', door: 'console' } });
    }
  });

  it('off: a nonce bound to nobody goes on as before (the owner check is next)', async () => {
    expect((await refused(input({ userToken: 'ghu_holder' }))).rule).toBe('not-owner');
  });

  it('on: a nonce bound to nobody is refused bad-nonce, the owner too, before any role is read', async () => {
    rolesOn = true;
    const e = await refused(input());
    expect(e.rule).toBe('bad-nonce');
    expect(verifyCalls).toBe(1);
    expect(rows[0]).toMatchObject({ actor: ownerActor(OWNER.id, 'console'), data: { check: 'bad-nonce' } });
  });

  it('on: another person’s nonce is refused bad-nonce', async () => {
    rolesOn = true;
    const e = await refused(input({ userToken: 'ghu_holder' }, OWNER.id));
    expect(e.rule).toBe('bad-nonce');
    expect(rows[0]).toMatchObject({ actor: 'service', data: { check: 'bad-nonce', door: 'console' } });
  });
});
