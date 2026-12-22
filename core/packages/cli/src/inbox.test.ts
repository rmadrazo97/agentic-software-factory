// Inbox reads on the CLI: `factory whoami`, `factory history`, and the new needs-you rows.
import type { ActionOutput, HistoryRow } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderNeedsYou } from './render.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { RUN_ID, T0 } from './testing/fixtures.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const CURSOR = `1797502498448983_${RUN_ID}`;

describe('factory whoami', () => {
  it('says who you are and what you can do here', async () => {
    t.server.on('whoami', () => ({
      login: 'octo',
      level: 'ship',
      owner: true,
      canDecide: true,
      canAct: true,
      decisionDoors: ['cli', 'console'],
    }));
    expect(await t.run('whoami')).toBe(0);
    expect(t.server.callsOf('whoami')[0]?.body).toEqual({});
    const out = t.stdout();
    expect(out).toContain('octo (the owner) · level ship');
    expect(out).toContain('decide here (accept, adjust, cancel, answer): yes');
    expect(out).toContain('decision doors: cli, console');
  });

  it('--json prints the answer', async () => {
    const w: ActionOutput<'whoami'> = {
      login: 'bea',
      level: 'build',
      owner: false,
      canDecide: false,
      canAct: true,
      decisionDoors: ['cli'],
    };
    t.server.on('whoami', () => w);
    expect(await t.run('whoami', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(w);
  });
});

describe('factory history', () => {
  const row: HistoryRow = {
    key: 'ASF-4',
    app: 'my-app',
    title: 'Add a --json flag',
    state: 'merged',
    reason: null,
    actor: 'service',
    at: T0,
    prUrl: 'https://github.com/o/r/pull/4',
  };

  it('lists finished requests and says how to get the next page', async () => {
    t.server.on('history', () => ({
      items: [row, { ...row, key: 'ASF-3', state: 'expired', reason: 'expired', prUrl: null }],
      next: CURSOR,
    }));
    expect(await t.run('history', '--app', 'my-app', '--state', 'merged,expired', '--limit', '2')).toBe(0);
    expect(t.server.callsOf('history')[0]?.body).toEqual({ app: 'my-app', states: ['merged', 'expired'], limit: 2 });
    const out = t.stdout();
    expect(out).toContain('ASF-4');
    expect(out).toContain('merged');
    expect(out).toContain('ASF-3');
    expect(out).toContain('expired (expired)');
    expect(out).toContain(`More: factory history --app my-app --state merged,expired --limit 2 --before ${CURSOR}`);
  });

  it('--before passes the cursor; a bad state or limit is refused before any call', async () => {
    t.server.on('history', () => ({ items: [], next: null }));
    expect(await t.run('history', '--before', CURSOR)).toBe(0);
    expect(t.server.callsOf('history')[0]?.body).toEqual({ before: CURSOR });
    expect(t.stdout()).toContain('Nothing finished yet.');
    expect(await t.run('history', '--state', 'running')).toBe(2);
    expect(await t.run('history', '--limit', '101')).toBe(2);
    expect(t.server.callsOf('history')).toHaveLength(1);
  });
});

describe('factory needs-you: the Inbox rows', () => {
  it('prints blocked and level-wait rows with their way out, and a question’s title', () => {
    const out = renderNeedsYou({
      rows: [
        {
          kind: 'blocked',
          id: `blocked:${RUN_ID}`,
          key: 'ASF-5',
          app: 'my-app',
          runId: RUN_ID,
          title: 'Deploy docs',
          blocker: { kind: 'missing-access', reason: 'no deploy key' },
          expiresAt: T0,
        },
        {
          kind: 'level-wait',
          id: `level-wait:${RUN_ID}`,
          key: 'ASF-6',
          app: 'my-app',
          runId: RUN_ID,
          title: 'Rename a flag',
          levelNeeded: 'build',
          expiresAt: T0,
        },
        {
          kind: 'question',
          id: `question:${RUN_ID}:2`,
          key: 'ASF-7',
          app: 'my-app',
          runId: RUN_ID,
          title: 'Export formats',
          count: 2,
          expiresAt: T0,
        },
      ],
      briefsTotal: 0,
      openSessionPrs: 0,
      forgeUnavailable: false,
    });
    expect(out).toContain('Blocked runs');
    expect(out).toContain('blocked (missing-access): no deploy key');
    expect(out).toContain('factory kill ASF-5');
    expect(out).toContain('Runs waiting for a level');
    expect(out).toContain('its person no longer holds build');
    expect(out).toContain('Export formats  question  2 parked');
  });

  it('prints context-pr rows: an open notes pull request with its link, lost notes with no link', () => {
    const base = { kind: 'context-pr' as const, app: 'my-app', runId: RUN_ID, codePrNumber: 6, since: T0 };
    const out = renderNeedsYou({
      rows: [
        {
          ...base,
          id: `context-pr:${RUN_ID}:open`,
          key: 'ASF-8',
          title: 'Add a flag',
          state: 'open',
          prNumber: 7,
          prUrl: 'https://github.com/o/r/pull/7',
        },
        { ...base, id: `context-pr:${RUN_ID}:lost`, key: 'ASF-9', state: 'lost', prNumber: null, prUrl: null },
      ],
      briefsTotal: 0,
      openSessionPrs: 0,
      forgeUnavailable: false,
    });
    expect(out).toContain('Notes waiting for you');
    expect(out).toContain('Add a flag  notes #7 open since');
    expect(out).toContain('https://github.com/o/r/pull/7');
    expect(out).toContain('ASF-9');
    expect(out).toContain('notes not held since');
    expect(out).toContain('factory status ASF-9');
  });
});
