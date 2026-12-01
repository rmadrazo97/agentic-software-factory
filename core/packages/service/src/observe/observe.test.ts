// V4-0 scaffold of the `observe` module: `digest` is registered, `claimPost` is Slack's only, a week
// that does not exist is refused, the view is built before the post is claimed, and with nothing
// wired every call fails closed. V4-7 and V4-8 extend these from wave B.
import { ApiError, type DigestView, isoWeekOf } from '@asf/api';
import { FakeClock } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type Caller, NotWired, notWiredObservationParts, type ServiceContext } from '../context.js';
import { MODULE_ORDER } from '../loop.js';
import { handleDigest, observeModule } from './index.js';

const VIEW: DigestView = {
  window: {
    week: '2026-W49',
    start: '2026-11-30T00:00:00.000Z',
    end: '2026-12-07T00:00:00.000Z',
    weeks: 4,
    countsOnly: true,
    early: true,
  },
  heartbeat: [],
  needsYou: [],
  needsYouMore: 0,
  limitFailures: [],
  refusals: [],
  unverified: 0,
  export: { on: false, backlog: 0, oldestAgeSeconds: null },
};

const caller = (door: Caller['door']): Caller => ({
  door,
  owner: { login: 'owner', id: 1001 },
  actor: `owner:1001@${door}`,
});

function ctx(o: { claimed?: boolean } = {}) {
  const built: string[] = [];
  const claims: string[] = [];
  const c = {
    clock: new FakeClock('2026-12-01T09:00:00Z'),
    digests: {
      build: async (week: string) => {
        built.push(week);
        return { ...VIEW, window: { ...VIEW.window, week } };
      },
    },
    store: {
      claimDigestPost: async (i: { week: string }) => {
        claims.push(i.week);
        return o.claimed ?? true;
      },
    },
  } as unknown as Pick<ServiceContext, 'digests' | 'store' | 'clock'>;
  return { c, built, claims };
}

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

describe('observe module (V4-0 scaffold)', () => {
  it('owns digest, after every v0.1 to v0.3 module in the order', () => {
    expect(ACTION_OWNERS.digest).toBe('observe');
    // v0.5: `raise` follows it (V5-0); v0.6: then `egress` (V6-11).
    expect(MODULE_ORDER.slice(-4)).toEqual(['observe', 'raise', 'egress', 'replay']);
    const handled: string[] = [];
    observeModule.register({} as ServiceContext, { handle: (n: string) => handled.push(n) } as never);
    expect(handled).toEqual(['digest']);
    expect(observeModule.tick).toBeUndefined();
  });

  it('builds this week by default, and the named week otherwise', async () => {
    const { c, built, claims } = ctx();
    await handleDigest(c, {}, caller('cli'));
    await handleDigest(c, { week: '2026-W48' }, caller('mcp'));
    expect(built).toEqual([isoWeekOf(new Date('2026-12-01T09:00:00Z')), '2026-W48']);
    expect(claims).toEqual([]);
  });

  it('refuses a week that does not exist (bad-week) and builds nothing', async () => {
    const { c, built } = ctx();
    const e = await refusal(handleDigest(c, { week: '2025-W53' }, caller('cli')));
    expect([e.code, e.rule]).toEqual(['invalid-input', 'bad-week']);
    expect(built).toEqual([]);
  });

  it('claimPost is the Slack door’s only; elsewhere forbidden before anything is read', async () => {
    for (const door of ['cli', 'mcp'] as const) {
      const { c, built, claims } = ctx();
      const e = await refusal(handleDigest(c, { week: '2026-W48', claimPost: true }, caller(door)));
      expect([e.code, e.rule]).toEqual(['forbidden', 'door']);
      expect(built).toEqual([]);
      expect(claims).toEqual([]);
    }
  });

  it('on Slack, claims after building and answers claimed', async () => {
    const first = ctx({ claimed: true });
    await expect(handleDigest(first.c, { week: '2026-W48', claimPost: true }, caller('slack'))).resolves.toMatchObject({
      claimed: true,
    });
    expect(first.claims).toEqual(['2026-W48']);
    const again = ctx({ claimed: false });
    await expect(handleDigest(again.c, { week: '2026-W48', claimPost: true }, caller('slack'))).resolves.toMatchObject({
      claimed: false,
    });
  });

  it('with nothing wired, digest fails closed', async () => {
    const parts = notWiredObservationParts();
    const c = { clock: new FakeClock(), digests: parts.digests, store: {} } as unknown as ServiceContext;
    const e = await refusal(handleDigest(c, {}, caller('cli')));
    expect([e.code, e.rule]).toEqual(['refused', 'not-built']);
    await expect(parts.exporter.tick()).rejects.toBeInstanceOf(NotWired);
    await expect(parts.retention.sweep()).rejects.toBeInstanceOf(NotWired);
  });
});
