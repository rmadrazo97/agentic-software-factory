// Inbox reads in the Slack DM: `whoami`, `history`, and the blocked and level-wait rows (never a
// blocked step's reason).
import { describe, expect, it } from 'vitest';
import { parseCommand } from './commands.js';
import * as t from './templates.js';

const RUN = '7b0e7a40-9f3c-4b8e-8e57-1f2a3b4c5d6e';
const AT = '2026-12-17T10:00:00.000Z';

describe('Inbox reads in Slack', () => {
  it('parses whoami and history with no arguments only', () => {
    expect(parseCommand('whoami')).toEqual({ kind: 'whoami' });
    expect(parseCommand('history')).toEqual({ kind: 'history' });
    expect(parseCommand('history --all')).toEqual({ kind: 'help', problem: 'bad-arguments' });
  });

  it('whoami and history in one post each', () => {
    expect(
      t.whoami({ login: 'octo', level: 'ship', owner: true, canDecide: false, canAct: true, decisionDoors: ['cli'] }),
    ).toContain('(the owner)');
    // `canDecide` is the owner's decision actions; the line names them, so it does not read as "no answer here".
    expect(
      t.whoami({ login: 'octo', level: 'ship', owner: true, canDecide: false, canAct: true, decisionDoors: ['cli'] }),
    ).toContain('accept, adjust, cancel here: no');
    const h = t.history({
      items: [
        {
          key: 'ASF-2',
          app: 'web',
          title: 'Dark mode',
          state: 'merged',
          reason: null,
          actor: 'service',
          at: AT,
          prUrl: null,
        },
      ],
      next: `1_${RUN}`,
    });
    expect(h).toContain('ASF-2 merged');
    expect(h).toContain('factory history');
    expect(t.history({ items: [], next: null })).toBe('Nothing finished yet.');
  });

  it('a context-pr row: an open notes pull request with its number, lost notes without one', () => {
    const base = { kind: 'context-pr' as const, app: 'web', runId: RUN, codePrNumber: 6, since: AT };
    const open = t.needsYouRow({
      ...base,
      id: `context-pr:${RUN}:open`,
      key: 'ASF-8',
      title: 'Add a flag',
      state: 'open',
      prNumber: 7,
      prUrl: 'https://github.com/o/r/pull/7',
    });
    expect(open).toContain('ASF-8 notes PR #7 waiting');
    expect(open).toContain('open since');
    expect(open).toContain('<https://github.com/o/r/pull/7|PR #7>');
    const lost = t.needsYouRow({
      ...base,
      id: `context-pr:${RUN}:lost`,
      key: 'ASF-9',
      state: 'lost',
      prNumber: null,
      prUrl: null,
    });
    expect(lost).toContain('ASF-9 notes not held');
    expect(lost).not.toContain('PR #');
    expect(t.rowCleared({ ...base, id: 'x', key: 'ASF-9', state: 'lost', prNumber: null, prUrl: null })).toBe(
      'Cleared: ASF-9 notes.',
    );
  });

  it('a blocked row posts its kind and the way out, never a reason; a level-wait row its level', () => {
    const blocked = t.needsYouRow({
      kind: 'blocked',
      id: `blocked:${RUN}`,
      key: 'ASF-5',
      app: 'web',
      runId: RUN,
      title: 'Deploy docs',
      blocker: { kind: 'other', reason: 'a reason the service would not send here' },
      expiresAt: AT,
    });
    expect(blocked).toContain('ASF-5 blocked');
    expect(blocked).toContain('factory kill ASF-5');
    expect(blocked).not.toContain('a reason');
    const level = t.needsYouRow({
      kind: 'level-wait',
      id: `level-wait:${RUN}`,
      key: 'ASF-6',
      app: 'web',
      runId: RUN,
      title: 'Rename',
      levelNeeded: 'build',
      expiresAt: AT,
    });
    expect(level).toContain('no longer holds build');
    // No title (a private agent item off the CLI): the agent line, never "(untitled)".
    const noTitle = t.needsYouRow({
      kind: 'blocked',
      id: `blocked:${RUN}`,
      key: 'ASF-7',
      app: 'web',
      runId: RUN,
      blocker: { kind: 'other' },
      expiresAt: AT,
    });
    expect(noTitle).toContain(t.AGENT_TITLE);
    expect(
      t.needsYouRow({
        kind: 'level-wait',
        id: `level-wait:${RUN}`,
        key: 'ASF-8',
        app: 'web',
        runId: RUN,
        levelNeeded: 'build',
        expiresAt: AT,
      }),
    ).toContain(t.AGENT_TITLE);
    expect(
      t.rowCleared({
        kind: 'level-wait',
        id: `level-wait:${RUN}`,
        key: 'ASF-6',
        app: 'web',
        runId: RUN,
        title: 'Rename',
        levelNeeded: 'build',
        expiresAt: AT,
      }),
    ).toContain('ASF-6');
  });
});
