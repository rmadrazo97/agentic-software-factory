// plan-ofs WP7b: `factory operations`, the lines `factory status` adds while `operations` is served
// (an OFS install), and the stop and resume messages (WP7a Q9: on OFS the code holds the stop, so
// `factory resume` opens a resume PR). A legacy install (`operations` not served) prints exactly what
// it printed before.
import type { OperationsView } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { factoryStatus } from './testing/fixtures.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const URL7 = 'https://github.com/octo/factory-control/pull/7';
type Scope = OperationsView['scopes'][number];
const factory = (over: Partial<Scope> = {}): Scope => ({
  scope: { kind: 'factory' },
  paused: false,
  emergency: false,
  codePaused: false,
  stopPr: null,
  resumePr: null,
  stopPrPending: false,
  notInCode: false,
  ...over,
});
const app = (name: string, over: Partial<Scope> = {}): Scope => ({
  ...factory(over),
  scope: { kind: 'app', app: name },
});

function view(over: Partial<OperationsView> = {}): OperationsView {
  return {
    appliedCommit: 'a'.repeat(40),
    operations: {
      paused: false,
      pauseReason: '',
      pausedApps: [],
      dailyRunCap: 10,
      liveSteps: 1,
      sessionPollSeconds: 60,
    },
    code: {},
    scopes: [factory()],
    restartNeeded: [],
    drift: { checkedAt: null, items: [] },
    ...over,
  };
}

describe('legacy install (operations not served): byte for byte as before', () => {
  it('pause, kill --all, resume and resume --app print the legacy lines', async () => {
    t.server.on('pause', () => ({ paused: true }));
    t.server.on('kill', () => ({ cancelled: [], paused: true, killedLiveStep: false }));
    t.server.on('resume', (i) => ({ paused: 'app' in i }));
    expect(await t.run('pause')).toBe(0);
    expect(await t.run('kill', '--all')).toBe(0);
    expect(await t.run('resume')).toBe(0);
    expect(await t.run('resume', '--app', 'shop')).toBe(0);
    expect(t.stdout()).toBe(
      [
        'Paused: no run starts until `factory resume`. A live step runs on; `factory kill --all` ends it.',
        'No run was cancelled.',
        'The factory is paused: no run starts until `factory resume`.',
        'Resumed: queued runs may start; every app kill is lifted.',
        'App shop resumed: its runs may be claimed again.',
        'The factory is still paused: no run starts until `factory resume`.',
      ].join('\n'),
    );
  });

  it('factory operations says it needs an OFS install; factory status adds nothing', async () => {
    expect(await t.run('operations')).not.toBe(0);
    expect(t.stderr()).toContain('served only on an install whose applied tree is OFS');
    t.server.on('status', () => factoryStatus());
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).not.toMatch(/restart|stop PR|drift|resume PR/);
  });
});

describe('OFS install', () => {
  it('resume while the code holds the stop: no "until factory resume"; a resume PR is named', async () => {
    t.server.on('resume', () => ({ paused: true }));
    t.server.onOptional('operations', () =>
      view({
        scopes: [
          factory({ paused: true, codePaused: true, resumePr: 'pending' }),
          app('shop', { paused: true, codePaused: true }),
        ],
      }),
    );
    expect(await t.run('resume')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('the applied code still holds a stop (x-asf.operations): the factory, app shop.');
    expect(out).toContain('A resume PR clearing it is opened; runs start once it is merged and applied.');
    expect(out).not.toContain('Resumed: queued runs may start');
    expect(out).not.toContain('until `factory resume`');
  });

  it('resume with only the flag set: running at once, the legacy line', async () => {
    t.server.on('resume', () => ({ paused: false }));
    t.server.onOptional('operations', () => view());
    expect(await t.run('resume')).toBe(0);
    expect(t.stdout()).toBe('Resumed: queued runs may start; every app kill is lifted.');
  });

  it('resume --app (WP7a Q9): the factory paused in code says resume opens a resume PR', async () => {
    t.server.on('resume', () => ({ paused: true }));
    t.server.onOptional('operations', () =>
      view({ scopes: [factory({ paused: true, codePaused: true }), app('shop', { paused: true, codePaused: true })] }),
    );
    expect(await t.run('resume', '--app', 'shop')).toBe(0);
    expect(t.stdout()).toBe(
      [
        'App shop: its emergency stop is lifted, but the applied code still pauses it (x-asf.operations.pausedApps). A resume PR clearing it is opened; its runs start once that is merged and applied. `factory operations` shows it.',
        'The factory is still paused in code (x-asf.operations.paused): `factory resume` opens a resume PR, and runs start once it is merged and applied.',
      ].join('\n'),
    );
  });

  it('resume --app with the factory flag only: the flag line stays (resume lifts it)', async () => {
    t.server.on('resume', () => ({ paused: true }));
    t.server.onOptional('operations', () => view({ scopes: [factory({ paused: true, emergency: true })] }));
    expect(await t.run('resume', '--app', 'shop')).toBe(0);
    expect(t.stdout()).toContain('The factory is still paused: no run starts until `factory resume`.');
  });

  it('pause names the stop PR and how resume works with code', async () => {
    t.server.on('pause', () => ({ paused: true }));
    t.server.onOptional('operations', () => view());
    expect(await t.run('pause')).toBe(0);
    expect(t.stdout()).toContain('Paused: no run starts until it is resumed.');
    expect(t.stdout()).toContain('opens a stop PR');
    expect(t.stdout()).not.toContain('until `factory resume`');
  });

  it('pause while the code already holds the stop: no stop PR is promised', async () => {
    t.server.on('pause', () => ({ paused: true }));
    t.server.onOptional('operations', () => view({ scopes: [factory({ paused: true, codePaused: true })] }));
    expect(await t.run('pause')).toBe(0);
    expect(t.stdout()).toContain('The applied code already holds this stop');
    expect(t.stdout()).not.toContain('opens a stop PR');
  });

  it('kill --app names the stop PR', async () => {
    t.server.on('kill', () => ({ cancelled: [], paused: false, killedLiveStep: false }));
    t.server.onOptional('operations', () =>
      view({ scopes: [factory(), app('shop', { paused: true, emergency: true })] }),
    );
    expect(await t.run('kill', '--app', 'shop')).toBe(0);
    expect(t.stdout()).toContain('opens a stop PR');
  });

  it('factory status: restart-needed, a stop not in code, a pending stop PR, a resume PR and blocking drift', async () => {
    t.server.on('status', () => factoryStatus());
    t.server.onOptional('operations', () =>
      view({
        restartNeeded: ['operations', 'deployment'],
        scopes: [
          factory({ paused: true, emergency: true, stopPrPending: true, notInCode: true }),
          app('shop', { paused: true, codePaused: true, resumePr: { number: 7, url: URL7, state: 'open' } }),
        ],
        drift: {
          checkedAt: '2026-12-15T10:00:00.000Z',
          items: [
            { check: 'rulesets', level: 'blocks', reason: 'deletion is not blocked' },
            { check: 'app-installation', level: 'notice', app: 'shop', reason: 'not installed' },
          ],
        },
      }),
    );
    expect(await t.run('status')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('restart      needed: operations, deployment');
    expect(out).toContain('stop         factory: stop PR pending');
    expect(out).toContain('stop         factory: emergency stop not in code');
    expect(out).toContain(`resume       app shop: resume PR #7 open ${URL7}`);
    expect(out).toContain('drift        rulesets blocks applying: deletion is not blocked');
    // Notices are `factory operations`' only.
    expect(out).not.toContain('not installed');
  });

  it('factory operations prints every part; --json is the answer', async () => {
    const v = view({
      code: { paused: true, liveSteps: 2 },
      operations: {
        paused: true,
        pauseReason: 'code',
        pausedApps: ['shop'],
        dailyRunCap: 10,
        liveSteps: 1,
        sessionPollSeconds: 60,
      },
      scopes: [
        factory({
          paused: true,
          codePaused: true,
          stopPr: { number: 7, url: URL7, state: 'merged' },
          resumePr: 'pending',
        }),
        app('shop', { paused: true, emergency: true, codePaused: false, notInCode: true }),
      ],
      restartNeeded: ['operations'],
      drift: { checkedAt: null, items: [] },
    });
    t.server.onOptional('operations', () => v);
    expect(await t.run('operations')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('factory      paused (code); daily run cap 10; live steps 1; session poll 60 s');
    expect(out).toContain('paused apps  shop');
    expect(out).toContain('in code      paused: true; liveSteps: 2');
    expect(out).toContain('factory              paused (code)');
    expect(out).toContain(`    stop PR    #7 merged ${URL7}`);
    expect(out).toContain('    resume PR  pending (not opened yet)');
    expect(out).toContain('app shop             paused (emergency flag)');
    expect(out).toContain('    emergency stop not in code');
    expect(out).toContain('restart-needed: operations (restart the service: scripts/poc.sh restart)');
    expect(out).toContain('drift        app repos not checked yet');
    await t.run('operations', '--json');
    expect(t.stdout()).toContain(JSON.stringify(v, null, 2));
  });
});
