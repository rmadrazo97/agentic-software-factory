// v0.8 (V8-13): `replay`, `kill {app}` and the digest's new fields on the MCP door. One catalogue:
// each tool's schema is the catalogue's; the answers are checked again against the strict output,
// so no title or person field reaches the caller, and masked once more.
import {
  ACTIONS,
  type ActionOutput,
  type DigestView,
  DigestViewSchema,
  MCP_SESSION_ACTION_NAMES,
  type VerifiedUser,
} from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from './authorize.js';
import { CHECKED_OUTPUT_ACTIONS, callTool } from './calls.js';
import { StubInvoker } from './testing/fakes.js';
import { annotationsOf, type DoorTool, findTool, toolInputJsonSchema, toolsFor } from './tools.js';

const OWNER: VerifiedUser = { login: 'owner', id: 4242 };
const owner: Principal = { kind: 'owner', user: OWNER };
const GH_TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;
const RUN_ID = '0b0d7a52-4f7c-4e43-9a51-6f1d2c3b4a59';
const SET_ID = 'c'.repeat(64);
const source = { forRunToken: async () => null, forSession: async () => null };

const REPLAY: ActionOutput<'replay'> = {
  phase: 'planned',
  setId: SET_ID,
  runner: 'next',
  incumbent: 'pinned',
  fixedAt: '2026-12-01T09:00:00.000Z',
  items: 4,
  runs: 24,
  graded: 0,
  worstCaseUsd: 48,
  advisory: true,
  tooFewItems: true,
  excluded: [],
  waiting: 'live-work',
  ended: null,
  table: null,
};

const DIGEST: DigestView = DigestViewSchema.parse({
  window: {
    week: '2026-W49',
    start: '2026-11-30T00:00:00.000Z',
    end: '2026-12-07T00:00:00.000Z',
    weeks: 1,
    countsOnly: false,
    early: false,
  },
  heartbeat: [],
  needsYou: [],
  needsYouMore: 0,
  limitFailures: [],
  refusals: [],
  unverified: 0,
  export: { on: true, backlog: 0, oldestAgeSeconds: null },
  heartbeats: [
    {
      app: 'shop',
      week: '2026-W49',
      rows: [
        {
          n: 5,
          label: 'Merge rate',
          state: 'value',
          unit: 'percent',
          value: 80,
          count: 10,
          totals: { numerator: 8, denominator: 10 },
          window: 'week',
          before: null,
          notes: [],
        },
      ],
      miss: [],
    },
  ],
  noOwner: { reason: 'inactive' },
  valueNote: { app: 'shop', week: 12, governing: 'cannot tell', prUrl: 'https://github.com/acme/shop/pull/41' },
  operatorSessions: [
    {
      account: 'operator-write',
      service: 'sshd',
      openedAt: '2026-12-01T10:00:00.000Z',
      closedAt: null,
      minutes: null,
      unreadable: false,
    },
  ],
});

let invoker: StubInvoker;
beforeEach(() => {
  invoker = new StubInvoker();
  invoker.answers.replay = () => structuredClone(REPLAY);
  invoker.answers.kill = () => ({ cancelled: [{ key: 'GH-3', runId: RUN_ID }], paused: false, killedLiveStep: true });
  invoker.answers.digest = () => structuredClone(DIGEST);
});

function tool(name: string, endpoint: 'mcp' | 'session' = 'mcp'): DoorTool | null {
  return findTool(toolsFor(owner, endpoint, invoker), name);
}

async function call(name: string, args: unknown) {
  const t = tool(name);
  if (!t) throw new Error(`no ${name} tool`);
  return callTool(owner, t, args, { source, invoke: invoker });
}

describe('the replay tool (v0.8 3.6, inv-80)', () => {
  it('its schema is the catalogue’s; it mutates and is not on /session; a run token never sees it', () => {
    const t = tool('replay');
    expect(t).toMatchObject({ kind: 'action', action: 'replay', description: ACTIONS.replay.summary });
    expect(t?.inputSchema).toEqual(toolInputJsonSchema(ACTIONS.replay.input));
    expect(t && annotationsOf(t)).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(MCP_SESSION_ACTION_NAMES).not.toContain('replay');
    expect(tool('replay', 'session')).toBeNull();
    expect(findTool(toolsFor({ kind: 'run', token: 'asfr.x' }, 'mcp', invoker), 'replay')).toBeNull();
  });

  it('calls replay once as the mcp door and answers the view', async () => {
    const r = await call('replay', { runner: 'next', set: SET_ID });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual(REPLAY);
    expect(invoker.calls).toEqual([{ name: 'replay', input: { runner: 'next', set: SET_ID }, door: 'mcp' }]);
  });

  it('a bad runner or set calls nothing', async () => {
    for (const args of [{}, { runner: 'Next!' }, { runner: 'next', set: 'abc' }, { runner: 'next', all: true }]) {
      const r = await call('replay', args);
      expect(r.structuredContent, JSON.stringify(args)).toMatchObject({ error: { code: 'invalid-input' } });
    }
    expect(invoker.calls).toEqual([]);
  });

  it('an answer with a title or person field is not passed on', async () => {
    invoker.answers.replay = () => ({ ...REPLAY, title: 'SECRET-TITLE' }) as never;
    expect(await call('replay', { runner: 'next' })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'refused: unavailable' }],
    });
    invoker.answers.replay = () => ({ ...REPLAY, excluded: [{ reason: 'private', count: 1, by: 'SECRET' }] }) as never;
    expect(JSON.stringify(await call('replay', { runner: 'next' }))).not.toContain('SECRET');
  });
});

describe('kill {app} (v0.8 3.1, inv-83)', () => {
  it('the tool takes the app form and is marked destructive', async () => {
    const t = tool('kill');
    expect(t?.inputSchema).toEqual(toolInputJsonSchema(ACTIONS.kill.input));
    expect(t && annotationsOf(t)).toMatchObject({ destructiveHint: true });
    const r = await call('kill', { app: 'shop' });
    expect(r.isError).toBeUndefined();
    expect(invoker.calls).toEqual([{ name: 'kill', input: { app: 'shop' }, door: 'mcp' }]);
  });

  it('one target only; a bad app name calls nothing', async () => {
    for (const args of [{ app: 'shop', all: true }, { app: 'shop', key: 'GH-1' }, { app: 'bad name!' }]) {
      const r = await call('kill', args);
      expect(r.structuredContent, JSON.stringify(args)).toMatchObject({ error: { code: 'invalid-input' } });
    }
    expect(invoker.calls).toEqual([]);
  });

  it('an answer with an unknown field is not passed on', async () => {
    invoker.answers.kill = () => ({ cancelled: [], paused: false, killedLiveStep: false, title: 'SECRET' }) as never;
    expect(JSON.stringify(await call('kill', { app: 'shop' }))).not.toContain('SECRET');
  });
});

describe('the digest’s v0.8 fields', () => {
  it('pass through the strict view, masked again', async () => {
    invoker.answers.digest = () => ({
      ...structuredClone(DIGEST),
      heartbeats: DIGEST.heartbeats?.map((b) => ({
        ...b,
        rows: b.rows.map((r) => ({ ...r, label: `x ${GH_TOKEN}` })),
      })),
    });
    const r = await call('digest', {});
    expect(r.isError).toBeUndefined();
    const s = r.structuredContent as DigestView;
    expect(s.noOwner).toEqual({ reason: 'inactive' });
    expect(s.valueNote?.governing).toBe('cannot tell');
    expect(s.operatorSessions).toEqual(DIGEST.operatorSessions);
    expect(JSON.stringify(r)).not.toContain(GH_TOKEN);
  });

  it('a login in a host session or a title in the value note is not passed on (inv-31, inv-84)', async () => {
    invoker.answers.digest = () =>
      ({
        ...DIGEST,
        operatorSessions: DIGEST.operatorSessions?.map((o) => ({ ...o, login: 'SECRET-LOGIN' })),
      }) as never;
    expect(JSON.stringify(await call('digest', {}))).not.toContain('SECRET');
    invoker.answers.digest = () => ({ ...DIGEST, valueNote: { ...DIGEST.valueNote, title: 'SECRET-TITLE' } }) as never;
    expect(JSON.stringify(await call('digest', {}))).not.toContain('SECRET');
  });

  it('digest, replay and kill are the actions whose answers are checked again', () => {
    expect([...CHECKED_OUTPUT_ACTIONS].sort()).toEqual(['digest', 'kill', 'replay']);
  });
});
