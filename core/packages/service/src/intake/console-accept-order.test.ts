// GH-115 part 2: the console accept's refusals and their order, without Postgres. The store and the
// forge are small stand-ins that record what was written and how often the token was checked; the
// whole accept, success included, runs on the real store in console-accept.test.ts.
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
let users: Record<string, { login: string; id: number }>;
let levelHolders: Set<number>;
let ctx: ServiceContext;

const console_: Caller = { door: 'console', owner: { ...OWNER }, actor: ownerActor(OWNER.id, 'console') };

beforeEach(() => {
  rows = [];
  verifyCalls = 0;
  doors = ['cli', 'console'];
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
    factory: { current: () => ({ policy: { decisionDoors: doors } }) },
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

function input(more: Record<string, unknown> = {}) {
  const nonce = decisionNoncesOf(ctx).issue({ key: KEY, version: 2, sha256: SHA, door: 'console' }, NOW);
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
    ['stale-proof', () => input({ signedInAt: STALE })],
    ['stale-proof', () => input({ signedInAt: new Date(NOW.getTime() + 1000).toISOString() })],
    ['stale-proof', () => input({ signedInAt: undefined })],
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
    ['stale-proof', () => input({ signedInAt: STALE, userToken: 'ghu_unknown' })],
    ['bad-token', () => input({ userToken: 'ghu_unknown' })],
  ])('the earlier check wins: %s', async (check, make) => {
    expect((await refused(make())).rule).toBe(check);
  });
});
