// Template snapshots: each post holds only the allowed fields (key, state, step kind, reason code,
// tier, counts, elapsed time, the capped title, links). Every other string the API returns is
// set to a SECRET marker and must not appear.
import type { ConfigView, NeedsYouRow, RunLogEntryWire } from '@asf/api';
import { describe, expect, it } from 'vitest';
import * as t from './templates.js';
import {
  briefRow,
  briefView,
  configView,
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

  // V1 plan, item 8: as the service sent them; without them both views read as above.
  it('status: the sentence, who acts next and the percentage, the same in the list and for one request', () => {
    const fields = {
      // Both longer than a title or a name may be: never cut.
      plain: {
        text: "This didn't work: a secret was found in the change, so it was not sent to GitHub. Approving its change on GitHub does nothing.",
        who: 'owner',
      },
      progress: {
        percent: 33,
        step: 'build',
        back: `Back to Build: ${'the review asked for changes, '.repeat(4)}and the tests failed`,
      },
    } as const;
    const same = `33% · ${fields.plain.text} · the owner acts next · ${fields.progress.back}`;
    const item = { state: 'failed', title: 'Add a flag', ...fields } as const;
    expect(
      t
        .factoryStatus(factoryStatus({ items: [openItem(item)] }), NOW)
        .split('\n')
        .at(-1),
    ).toBe(`• ASF-1 failed · ${same} · “Add a flag”`);
    expect(t.itemStatus(itemStatus({ item })).split('\n')[1]).toBe(same);
    // An ended request names nobody.
    const merged = { plain: { text: 'Merged', who: 'nobody' }, progress: { percent: 100, step: 'live' } } as const;
    expect(t.itemStatus(itemStatus({ item: { state: 'merged', ...merged } })).split('\n')[1]).toBe('100% · Merged');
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

  it('issue #65: every brief arrives as a row; the digest shows three and counts the rest', () => {
    const rows = [1, 2, 3, 4, 5].map((i) => briefRow({ key: `ASF-${i}` }));
    const s = t.needsYou(needsYou(rows, { briefsTotal: 5 }));
    expect(s.split('\n').filter((l) => l.includes(' brief v1 '))).toHaveLength(t.SLACK_BRIEF_ROWS);
    expect(s).toContain('`factory accept ASF-3`');
    expect(s).not.toContain('ASF-4');
    expect(s).toContain('2 more brief(s) waiting; `factory needs-you` lists them.');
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

describe('v0.3 templates (plan-v0.3 §3.7, §3.8)', () => {
  const CONTROL = { number: 3, url: 'https://github.com/owner/control/pull/3' };

  it('question rows: key, count, expiry and commands; never question text', () => {
    const row = (count: number): NeedsYouRow => ({
      kind: 'question',
      id: `question:${RUN_ID}:${count}`,
      key: 'ASF-9',
      app: 'my-app',
      runId: RUN_ID,
      count,
      expiresAt: '2026-12-14T10:00:00.000Z',
    });
    expect(t.needsYouRow(row(1))).toBe(
      'ASF-9 1 question parked · expires 2026-12-14 · read them on the CLI: `factory status ASF-9` · answer here: `answer ASF-9 1 "<text>"`',
    );
    expect(t.needsYouRow(row(2))).toBe(
      'ASF-9 2 questions parked · expires 2026-12-14 · read them on the CLI: `factory status ASF-9` · answer here: `answer ASF-9 1 "<text>" 2 --recommended`',
    );
  });

  it('run rows link the onboarding control pull request', () => {
    expect(t.needsYouRow(runPrRow({ controlPr: CONTROL }))).toContain(
      `<${PR_URL}|PR #12> · <https://github.com/owner/control/pull/3|control PR #3>`,
    );
    expect(t.rowAdded(runPrRow({ controlPr: CONTROL }))).toContain('control PR #3');
  });

  it('item status: parent, restarts, control PR and parked questions as a count', () => {
    const s = t.itemStatus({
      ...secretItem,
      item: { ...secretItem.item, parentKey: 'ASF-2' },
      run: {
        ...(secretItem.run as NonNullable<typeof secretItem.run>),
        state: 'waiting',
        waitKind: 'answer',
        attempts: 1,
        controlPr: CONTROL,
        questions: [{ n: 1, text: 'SECRET question', recommended: 'SECRET recommended' }],
      },
    });
    expect(s.split('\n').slice(1, 4)).toEqual([
      'state running · route brief · from ASF-2',
      'run waiting (answer) · elapsed 2m05s · 1 fix step · restarted 1 of 3 · <https://github.com/owner/control/pull/3|control PR #3>',
      '1 question parked · read them on the CLI: `factory status ASF-4` · answer here: `answer ASF-4 1 "<text>"`',
    ]);
    expect(s).not.toContain('SECRET');
  });

  it('the hand-over is the MCP tool’s fields: masked, capped title, counts, the command', () => {
    const h = t.handOverOf(
      briefRow({ key: 'ASF-5', route: 'program', title: `T ${'x'.repeat(78)}`, questionCount: 2 }),
    );
    expect(h).toMatchObject({
      key: 'ASF-5',
      route: 'program',
      criteria: 2,
      questions: 2,
      command: 'factory accept ASF-5',
    });
    expect([...(h?.title ?? '')].length).toBeLessThanOrEqual(80);
    expect(t.handOverOf(briefRow({ title: 'Leak xoxb-123456789-abcdefgh' }))?.title).toBe('Leak [slack-token]');
    expect(t.handOver(h as NonNullable<typeof h>)).toMatch(
      /^ASF-5 brief · “T x+” · route program · 2 acceptance criteria · 2 questions\nRead the whole brief and accept it on the CLI: `factory accept ASF-5`$/,
    );
  });

  it('v1.x ASK: the checked quotes with where each was read, masked; not found; off', () => {
    const text = t.askReply({
      notFound: false,
      claims: [
        {
          quote: 'Refunds take five days. Token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
          scope: 'control',
          path: 'context/glossary.md',
          commit: 'a'.repeat(40),
          behind: 2,
          overdue: true,
        },
      ],
    });
    expect(text).toContain('Refunds take five days.');
    expect(text).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(text).toContain('`control/context/glossary.md`');
    expect(text).toContain('2 changes in the repo since this was written; past its review date');
    expect(t.askReply({ notFound: true, claims: [] })).toMatch(/^I don't know: /);
    expect(t.askOff()).toBe('ask is not enabled on this factory.');
    expect(t.refused('forbidden', 'not-enabled')).toContain('ask is not enabled on this factory.');
    expect(t.refused('unavailable', 'factory-busy')).toContain('ask again in a few minutes');
    expect(t.refused('unavailable', 'factory-paused')).toContain('is paused');
  });

  it('v1.x ACC: with the accept page named, the hand-over links it (origin and key only), the CLI still works', () => {
    const h = t.handOverOf(briefRow({ key: 'ASF-5', title: 'secret plan' }), 'http://127.0.0.1:7463');
    expect(h?.url).toBe('http://127.0.0.1:7463/accept/ASF-5');
    const text = t.handOver(h as NonNullable<typeof h>);
    expect(text).toContain('accept it on the page: http://127.0.0.1:7463/accept/ASF-5');
    expect(text).toContain('`factory accept ASF-5`');
    expect(t.briefReady(briefRow({ key: 'ASF-5' }), 'https://accept.example.com')).toContain(
      'https://accept.example.com/accept/ASF-5',
    );
    // Off: v0.3's hand-over, no link.
    expect(t.handOverOf(briefRow({ key: 'ASF-5' }))).not.toHaveProperty('url');
  });

  it('config: applied version, pack, apps with triggers; problems as a count; no kit text', () => {
    const c = {
      ...configView(['my-app', 'shop']),
      lastFailedCommit: 'd'.repeat(40),
      problems: [
        { file: 'SECRET.yaml', line: 1, rule: 'r', layer: 'schema', message: 'SECRET message', fix: 'SECRET fix' },
      ],
      pack: {
        ref: 'https://github.com/asf-packs/core@v1.0.0',
        commit: 'e'.repeat(40),
        contentHash: `sha256:${'f'.repeat(64)}`,
      },
    } as ConfigView;
    c.apps[1] = { ...(c.apps[1] as ConfigView['apps'][number]), triggers: ['request', 'session'] };
    const s = t.config(c);
    expect(s).toBe(
      [
        'Config owner/my-app · applied aaaaaaaaaaaa · last failed dddddddddddd (1 problem)',
        'running · daily runs 10',
        'Pack https://github.com/asf-packs/core@v1.0.0 · eeeeeeeeeeee',
        'Apps (2):',
        '• <https://github.com/owner/my-app|my-app>',
        '• <https://github.com/owner/shop|shop> · triggers request, session',
        'Details on the CLI: `factory config`',
      ].join('\n'),
    );
    expect(s).not.toContain('SECRET');
    expect(t.config({ ...configView(), pack: null })).toContain('no valid lock applied');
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
