// plan-ofs WP7a (§7.1a, §7.4): the reader switch and the legacy pins. The daily run cap of an OFS
// install is the applied code's (at apply); a legacy install's is the service config's, as before.
// On a legacy install the stops never read or write anything, the `resume` answer is the literal it
// was, and an app block reads only the log. The OFS flows run end to end in e2e `ofs-pause`.
import type { Actor, FactoryState, RunLogEntry } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { restartNeededKeys } from '../apply-ofs.js';
import type { ServiceContext } from '../context.js';
import { blocksFromLog, Control, KilledApps } from './control.js';
import { createRunModule } from './index.js';
import { dailyRunCapOf } from './limits.js';
import { LiveSteps } from './live.js';
import { parsePausePrs } from './operations.js';

const OWNER: Actor = 'owner:1001@cli';
const row = (event: string, data: Record<string, unknown>) =>
  ({ event, data }) as unknown as Pick<RunLogEntry, 'event' | 'data'>;

describe('dailyRunCapOf (§7.1a: the cap takes effect at apply)', () => {
  const config = (cap: number, mode?: string) => ({ dailyRunCap: cap, deploy: mode ? { mode } : undefined });
  it('legacy (no operations, or null): the service config, as before', () => {
    expect(dailyRunCapOf({ config: config(7), factory: {} } as never)).toBe(7);
    expect(dailyRunCapOf({ config: config(7), factory: { operations: () => null } } as never)).toBe(7);
  });
  it('OFS: the applied code’s cap; absent, the mode’s default (not the start-time value)', () => {
    expect(dailyRunCapOf({ config: config(7), factory: { operations: () => ({ dailyRunCap: 3 }) } } as never)).toBe(3);
    expect(dailyRunCapOf({ config: config(7, 'local'), factory: { operations: () => ({}) } } as never)).toBe(1000);
    expect(dailyRunCapOf({ config: config(7), factory: { operations: () => ({}) } } as never)).toBe(10);
  });
});

describe('restartNeededKeys and the at-apply operations (§7.1a)', () => {
  it('paused, pauseReason, pausedApps and dailyRunCap need no restart; liveSteps and sessionPollSeconds do', () => {
    const started = { operations: { liveSteps: 1, dailyRunCap: 5 } };
    expect(
      restartNeededKeys(started, {
        operations: { liveSteps: 1, dailyRunCap: 9, paused: true, pauseReason: 'x', pausedApps: ['shop'] },
      }),
    ).toEqual([]);
    expect(restartNeededKeys({}, { operations: { paused: true } })).toEqual([]);
    expect(restartNeededKeys(started, { operations: { liveSteps: 2, dailyRunCap: 5 } })).toEqual(['operations']);
    expect(restartNeededKeys(started, { operations: { sessionPollSeconds: 90, liveSteps: 1 } })).toEqual([
      'operations',
    ]);
  });
});

describe('blocksFromLog and the app reconcile (§7.4)', () => {
  it('the reconcile row (factory.resumed {app}, by the service) lifts that app only', () => {
    const killed = (app: string) => row('kill_switch', { scope: 'app', killLive: true, app });
    expect([...blocksFromLog([killed('shop'), killed('blog'), row('factory.resumed', { app: 'shop' })])]).toEqual([
      'blog',
    ]);
  });
});

describe('parsePausePrs', () => {
  it('reads what this release writes; anything else is null (nothing is reconciled then)', () => {
    expect(parsePausePrs(null)).toEqual({});
    const ok = {
      factory: { stop: { number: 3, branch: 'factory/operations-stop-factory-abc', state: 'open' } },
      apps: { shop: { resume: { pending: true } } },
    };
    expect(parsePausePrs(ok)).toEqual(ok);
    expect(parsePausePrs({ factory: { stop: { number: 'x' } } })).toBeNull();
    expect(parsePausePrs({ apps: { 'Bad App': {} } })).toBeNull();
    expect(parsePausePrs({ factory: { resume: { pending: true, extra: 1 } } })).toBeNull();
    expect(parsePausePrs([])).toBeNull();
  });
});

/** A legacy context whose store records every call (and has none of WP7a's methods' effects). */
function legacyCtx(calls: string[], state: Partial<FactoryState> = {}) {
  const st: FactoryState = {
    controlRepo: null,
    appliedCommit: null,
    lastFailedCommit: null,
    paused: false,
    pauseReason: null,
    modelMap: {},
    ...state,
  };
  const store = new Proxy(
    {
      getFactoryState: async () => ({ ...st }),
      setPaused: async (i: { paused: boolean; reason: string | null }) => {
        st.paused = i.paused;
        st.pauseReason = i.reason;
        return { ...st };
      },
      digestRows: async () => [],
      appendLog: async () => undefined,
      listRuns: async () => [],
    } as Record<string, unknown>,
    {
      get(t, p) {
        if (typeof p === 'string') calls.push(p);
        return t[p as string];
      },
    },
  );
  const forge = new Proxy(
    {},
    {
      get(_t, p) {
        calls.push(`forge.${String(p)}`);
        return () => {
          throw new Error('no forge call on a legacy install');
        };
      },
    },
  );
  return {
    store,
    forge,
    log: { info() {}, warn() {}, error() {} },
    clock: { now: () => new Date() },
    config: { controlRepo: { owner: 'o', name: 'c' }, dailyRunCap: 10 },
    factory: {
      current: () => ({ commit: 'c'.repeat(40), apps: { shop: {} } }),
      lastProblems: () => [],
      refresh: async () => ({}),
      operations: () => null,
    },
  } as unknown as ServiceContext;
}

describe('legacy installs are unchanged (§7.4 applies only to OFS trees)', () => {
  it('pause, kill --all, kill --app, resume: the flag and block only; no pause_pr, reconcile or forge call', async () => {
    const calls: string[] = [];
    const ctx = legacyCtx(calls);
    const run = createRunModule({ ctx: () => ctx, stops: { intervalMs: 0 } });
    const handlers = new Map<string, (i: unknown, c: unknown) => Promise<unknown>>();
    run.module.register(ctx, { handle: (n: string, fn: never) => handlers.set(n, fn) } as never);
    const caller = { door: 'cli', owner: { login: 'o', id: 1001 }, actor: OWNER };
    expect(await handlers.get('pause')?.({}, caller)).toEqual({ paused: true });
    expect(await handlers.get('resume')?.({}, caller)).toEqual({ paused: false });
    expect(await handlers.get('kill')?.({ all: true }, caller)).toMatchObject({ paused: true, cancelled: [] });
    expect(await handlers.get('resume')?.({}, caller)).toEqual({ paused: false });
    expect(await handlers.get('kill')?.({ app: 'shop' }, caller)).toMatchObject({ paused: false, cancelled: [] });
    expect(await handlers.get('resume')?.({ app: 'shop' }, caller)).toEqual({ paused: false });
    await run.stops.sync();
    run.stops.tick();
    run.stops.kick();
    await run.stops.requestResume({ kind: 'factory' });
    await run.stops.sync();
    expect(calls.filter((c) => /PausePrs|reconcilePause|^forge\./.test(c))).toEqual([]);
    expect(run.stops.view()).toEqual([]);
  });

  it('an app block reads the log as before; with no operations on the state, the code adds nothing', async () => {
    const calls: string[] = [];
    const ctx = legacyCtx(calls);
    const control = new Control(() => ctx, new LiveSteps(), {}, new KilledApps());
    expect(await control.appKilled('shop')).toBe(false);
    control.killedApps.block('shop');
    expect(await control.appKilled('shop')).toBe(true);
  });

  it('OFS: an app the applied code pauses is killed for every starter; the effective pause is the store’s', async () => {
    const calls: string[] = [];
    const ctx = legacyCtx(calls, {
      paused: true,
      pauseReason: 'code',
      operations: { emergency: false, codePaused: true, codePausedApps: ['shop'] },
    });
    const control = new Control(() => ctx, new LiveSteps(), {}, new KilledApps());
    expect(await control.appKilled('shop')).toBe(true);
    expect(await control.appKilled('blog')).toBe(false);
    expect(await control.paused()).toBe(true);
  });
});
