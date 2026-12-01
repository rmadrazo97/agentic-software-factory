// Template snapshots: each post holds only the allowed fields (key, state, step kind, reason code,
// tier, counts, elapsed time, the capped title, links). Every other string the API returns is
// set to a SECRET marker and must not appear.
import type { NeedsYouRow, RunLogEntryWire } from '@asf/api';
import { describe, expect, it } from 'vitest';
import * as t from './templates.js';
import {
  briefRow,
  briefView,
  factoryStatus,
  itemStatus,
  needsYou,
  openItem,
  PR_URL,
  RUN_ID,
  runPrRow,
  sessionPrRow,
} from './testing/fixtures.js';

const NOW = new Date('2026-11-30T10:05:30.000Z');

const event = {
  id: 7,
  at: '2026-11-30T10:00:00.000Z',
  event: 'item.transition',
  decision: 'allow',
} as unknown as RunLogEntryWire;

const secretItem = itemStatus({
  item: {
    key: 'ASF-4',
    state: 'running',
    title: 'Fix the export',
    route: 'brief',
    runState: 'running',
  },
  brief: briefView({ status: 'accepted', questions: ['SECRET question?'] }),
  run: {
    id: RUN_ID,
    state: 'running',
    waitKind: null,
    reason: null,
    branch: 'factory/SECRET-branch',
    prNumber: null,
    prUrl: null,
    tier: null,
    fixSteps: 1,
    turns: 9,
    harnessVersion: 'SECRET-harness',
    modelId: 'SECRET-model',
    createdAt: '2026-11-30T10:00:00.000Z',
    elapsedMs: 125_000,
  },
  step: { kind: 'build', seq: 2, state: 'running', startedAt: '2026-11-30T10:01:00.000Z', endedAt: null },
  events: [event],
  lastLogId: 7,
});

const secretFactory = factoryStatus({
  paused: true,
  pauseReason: 'SECRET pause reason',
  health: {
    postgres: { status: 'ok' },
    vm: { status: 'fail', rule: 'vm-unreachable' },
    harnessPin: { status: 'ok', pinned: 'SECRET-pin', found: 'SECRET-found' },
    config: { status: 'ok', appliedCommit: 'SECRET-commit', lastFailedCommit: null },
    ciCheck: [
      {
        status: 'fail',
        rule: 'pull-request-target',
        app: 'my-app',
        failures: [{ file: 'SECRET-file.yml', line: 3, rule: 'pull-request-target', fix: 'SECRET fix text' }],
      },
    ],
    extraUsageOffConfirmedAt: '2026-11-29',
  },
  liveStep: { key: 'ASF-4', kind: 'build', startedAt: '2026-11-30T10:01:00.000Z' },
  items: [
    openItem({ key: 'ASF-4', state: 'running', runState: 'running', title: 'Fix the export' }),
    openItem({
      key: 'ASF-1',
      state: 'in_review',
      runState: 'waiting',
      waitKind: 'review',
      tier: 'approve-merge',
      prNumber: 12,
      prUrl: PR_URL,
      title: 'Add a flag',
    }),
  ],
});

describe('template snapshots', () => {
  it('factory status', () => {
    const s = t.factoryStatus(secretFactory, NOW);
    expect(s).toBe(
      [
        'Factory paused · runs today 2/10',
        'postgres ok · vm fail (vm-unreachable) · harness ok · config ok · ci-check my-app fail (pull-request-target)',
        'Live step: ASF-4 build · 4m30s',
        'Open items (2):',
        '• ASF-4 running · run running · “Fix the export”',
        `• ASF-1 in_review · run waiting (review) · tier approve-merge · <${PR_URL}|PR #12> · “Add a flag”`,
      ].join('\n'),
    );
    expect(s).not.toContain('SECRET');
  });

  it('item status', () => {
    const s = t.itemStatus(secretItem);
    expect(s).toBe(
      [
        'ASF-4 “Fix the export”',
        'state running · route brief',
        'run running · elapsed 2m05s · 1 fix step',
        'step build #2 running',
        'Brief v1 accepted · route direct · 2 acceptance criteria · 1 question',
      ].join('\n'),
    );
    expect(s).not.toContain('SECRET');
  });

  it('needs-you rows of every kind', () => {
    const rows: NeedsYouRow[] = [
      briefRow(),
      runPrRow(),
      {
        kind: 'failed-run',
        id: `failed-run:${RUN_ID}`,
        key: 'ASF-5',
        app: 'my-app',
        runId: RUN_ID,
        title: 'Broke',
        reason: 'limit',
        branch: 'factory/ASF-5-0b0d7a52',
        branchUrl: 'https://github.com/owner/my-app/tree/factory/ASF-5-0b0d7a52',
        prNumber: null,
        prUrl: null,
      },
      { kind: 'failed-triage', id: 'failed-triage:ASF-7', key: 'ASF-7', app: 'my-app', reason: 'harness' },
      sessionPrRow({ sharedFiles: [{ path: 'SECRET/path.ts', prNumbers: [12] }] }),
      {
        kind: 'session-branch',
        id: 'session-branch:my-app:session/ASF-6',
        app: 'my-app',
        key: 'ASF-6',
        branch: 'session/ASF-6',
        branchUrl: 'https://github.com/owner/my-app/tree/session/ASF-6',
      },
    ];
    const s = t.needsYou(needsYou(rows, { briefsTotal: 4, forgeUnavailable: true }));
    expect(s).toBe(
      [
        'Needs you (6):',
        '• ASF-1 brief v1 · route direct · 2 criteria · 0 questions · “Add a --json flag to the export command” · `factory accept ASF-1`',
        `• ASF-1 pull request · tier full-review · run waiting (review) · “Add a --json flag to the export command” · <${PR_URL}|PR #12>`,
        '• ASF-5 failed · reason limit · “Broke” · <https://github.com/owner/my-app/tree/factory/ASF-5-0b0d7a52|branch>',
        '• ASF-7 triage failed · reason harness · my-app',
        '• Session PR ASF-2 my-app · in_review · shares 1 file with other PRs · “My own change” · <https://github.com/owner/my-app/pull/7|PR #7>',
        '• Session branch ASF-6 my-app · no pull request · <https://github.com/owner/my-app/tree/session/ASF-6|session/ASF-6>',
        '3 more brief(s) waiting; `factory needs-you` lists them.',
        'Session rows are missing: GitHub did not answer.',
      ].join('\n'),
    );
    expect(s).not.toContain('SECRET');
  });

  it('notifications', () => {
    expect(t.rowCleared(briefRow())).toBe('Cleared: ASF-1 brief v1.');
    expect(
      t.rowCleared({
        kind: 'failed-triage',
        id: 'failed-triage:ASF-7',
        key: 'ASF-7',
        app: 'my-app',
        reason: 'harness',
      }),
    ).toBe('Cleared: ASF-7 failed triage.');
    expect(
      t.stateChanged({
        key: 'ASF-1',
        state: 'failed',
        runState: 'failed',
        waitKind: null,
        reason: 'checks',
        tier: 'full-review',
        prNumber: 12,
        prUrl: PR_URL,
      }),
    ).toBe(`ASF-1 → failed · run failed · reason checks · tier full-review · <${PR_URL}|PR #12>`);
  });
});

describe('fields', () => {
  it('a title is masked, one line, capped at 80 and escaped', () => {
    const raw = `<@U0X> &\n${'a'.repeat(100)} xoxb-123456789-abc`;
    const out = t.title(raw);
    expect(out).not.toContain('<@');
    expect(out).toContain('&lt;@U0X&gt; &amp;');
    expect(out).not.toContain('\n');
    const shown = out.slice(1, -1).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    expect([...shown].length).toBe(80);
    expect(t.title(`Hi xoxb-123456789-abc`)).toBe('“Hi [slack-token]”');
  });

  it('links accept only http(s) and cannot break out of the link syntax', () => {
    expect(t.link('javascript:alert(1)', 'x')).toBe('');
    expect(t.link('not a url', 'x')).toBe('');
    expect(t.link('https://github.com/o/r/pull/1?a=1&b=2', 'PR #1')).toBe(
      '<https://github.com/o/r/pull/1?a=1&amp;b=2|PR #1>',
    );
    expect(t.link('https://github.com/o/r/tree/x|<!channel>', 'b')).not.toMatch(/\|<!|<!channel>/);
  });
});
