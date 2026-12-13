// AU-14 (plan-autonomy §3): top-down output. Every command with a summary prints a one-line
// verdict and at most six lines; `--detail` (and `-v`, and `ASF_DETAIL=1`) prints the full output
// exactly as before; `--json` is unchanged. AU-15: the digest at three depths. Snapshots pin both
// modes, so a change to either is a reviewed change.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ActionOutput, type ExplainRow, localModeView, type NeedsYouRow } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SpecExplain, SpecValidate } from './deps.js';
import { renderDigestDepth } from './render-digest-depths.js';
import { SUMMARY_MAX_LINES, summarizeNeedsYou } from './render-topdown.js';
import { makeTestEnv, type TestEnv, type TestEnvOptions } from './testing/env.js';
import { briefView, configView, factoryStatus, itemStatus, RUN_ID, run, T0 } from './testing/fixtures.js';
import { TOP_DOWN_COMMANDS } from './topdown.js';

let t: TestEnv;
async function env(o: TestEnvOptions = {}) {
  await t?.cleanup();
  t = await makeTestEnv({ topDown: true, ...o });
}
beforeEach(async () => {
  t = await makeTestEnv({ topDown: true });
});
afterEach(async () => {
  await t.cleanup();
});

/** Runs one command in a fresh capture and returns its stdout lines. */
async function out(...argv: string[]): Promise<string[]> {
  t.out.length = 0;
  t.err.length = 0;
  await t.run(...argv);
  return t.stdout().split('\n');
}

/** The top-down contract: a `<word> · <what>` verdict, then at most six lines. */
function isTopDown(lines: readonly string[]): void {
  expect(lines[0]).toMatch(/^[a-z][a-z ()-]* · \S/);
  expect(lines.length - 1).toBeLessThanOrEqual(SUMMARY_MAX_LINES);
}

const OPEN: ActionOutput<'status'> = factoryStatus({
  liveStep: { key: 'GH-25', kind: 'build', startedAt: T0 },
  items: [
    {
      key: 'GH-25',
      app: 'getrusty',
      state: 'running',
      reason: null,
      title: 'Show the crate version in the footer',
      runState: 'running',
      waitKind: null,
      tier: null,
      prNumber: null,
      prUrl: null,
      updatedAt: T0,
    },
    {
      key: 'GH-24',
      app: 'getrusty',
      state: 'in_review',
      reason: null,
      title: 'Dark mode toggle',
      runState: 'waiting',
      waitKind: 'ci',
      tier: 'approve-merge',
      prNumber: 31,
      prUrl: 'https://github.com/o/getrusty/pull/31',
      updatedAt: T0,
    },
    {
      key: 'GH-26',
      app: 'getrusty',
      state: 'triaged',
      reason: null,
      title: 'Export the report as CSV',
      runState: null,
      waitKind: null,
      tier: null,
      prNumber: null,
      prUrl: null,
      updatedAt: T0,
    },
  ],
});

describe('factory status, top-down', () => {
  it('opens with the verdict the owner asked for, then a short summary', async () => {
    t.server.on('status', () => OPEN);
    const lines = await out('status');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "ok · 2 running, 1 needs you (GH-26 accept)",
        "runs today 2/10 · live step GH-25 build",
        "  GH-26     getrusty  Export the report as CSV  → accept: factory accept GH-26",
        "  GH-25     getrusty  Show the crate version in the footer  → building",
        "  GH-24     getrusty  Dark mode toggle  → in review, CI running",
        "more: factory status --detail",
      ]
    `);
  });

  it('shows the last merged requests with their date, and which undo took one back', async () => {
    const row = (OPEN as Extract<typeof OPEN, { kind: 'factory' }>).items[1];
    if (!row) throw new Error('no row');
    const merged = ['GH-9', 'GH-8', 'GH-7', 'GH-6'].map((key, n) => ({
      ...row,
      key,
      state: 'merged' as const,
      runState: 'done' as const,
      waitKind: null,
      updatedAt: `2026-12-1${3 - n}T09:00:00.000Z`,
      ...(key === 'GH-8'
        ? { takenBackBy: 'GH-9', plain: { text: 'Taken back by GH-9', who: 'nobody' as const } }
        : {
            plain: { text: 'Merged', who: 'nobody' as const },
            progress: { percent: 100, step: 'live' as const },
          }),
    }));
    const LIVE = [
      'Live',
      '  GH-9      getrusty  Dark mode toggle  → merged 2026-12-13',
      '  GH-8      getrusty  Dark mode toggle  → merged 2026-12-12 · Taken back by GH-9',
      '  GH-7      getrusty  Dark mode toggle  → merged 2026-12-11',
    ];
    t.server.on('status', () => factoryStatus({ merged }));
    const lines = await out('status');
    isTopDown(lines);
    expect(lines.slice(2, -1)).toEqual(LIVE);
    const detail = await out('status', '--detail');
    expect(detail.slice(detail.indexOf('Live'))).toEqual([
      'Live',
      '  GH-9      getrusty  merged 2026-12-13  Dark mode toggle',
      '  GH-8      getrusty  merged 2026-12-12 · Taken back by GH-9  Dark mode toggle',
      '  GH-7      getrusty  merged 2026-12-11  Dark mode toggle',
    ]);
    // Open requests come first: with three of them the short view has no line left.
    t.server.on('status', () => ({ ...OPEN, merged }));
    expect(await out('status')).not.toContain('Live');
    const one = itemStatus({ key: 'GH-8', state: 'merged' });
    t.server.on('status', () => ({ ...one, item: { ...one.item, ...merged[1] } }));
    expect(await out('status', 'GH-8')).toContain('Taken back by GH-9');
  });

  it('--detail, -v and ASF_DETAIL=1 print the full output, unchanged; --json is unchanged', async () => {
    t.server.on('status', () => OPEN);
    const detail = await out('status', '--detail');
    expect(detail[0]).toBe('postgres     ok');
    expect(detail).toContain('Open items');
    expect(detail).toMatchInlineSnapshot(`
      [
        "postgres     ok",
        "vm           ok",
        "harness pin  ok  pinned 2.1.0, found 2.1.0",
        "config       ok  applied aaaaaaaaaaaa",
        "ci check     ok  my-app",
        "extra usage  off, confirmed 2026-11-29",
        "export       unknown",
        "factory      running",
        "daily runs   2/10",
        "live step    GH-25 build since 2026-11-30T10:00:00.000Z",
        "",
        "Open items",
        "  GH-25     getrusty  running run running  Show the crate version in the footer",
        "  GH-24     getrusty  in_review run waiting (ci) approve-merge  Dark mode toggle  https://github.com/o/getrusty/pull/31",
        "  GH-26     getrusty  triaged  Export the report as CSV",
      ]
    `);
    expect(await out('status', '-v')).toEqual(detail);
    await env({ topDown: true, env: { ASF_DETAIL: '1' } });
    t.server.on('status', () => OPEN);
    expect(await out('status')).toEqual(detail);
    expect(JSON.parse((await out('status', '--json')).join('\n'))).toEqual(OPEN);
  });

  it('names failing checks first and says attention', async () => {
    t.server.on('status', () =>
      factoryStatus({
        health: { ...factoryStatus().health, vm: { status: 'fail', rule: 'vm-down' } },
      }),
    );
    const lines = await out('status');
    isTopDown(lines);
    expect(lines[0]).toBe('attention · no open items');
    expect(lines[1]).toBe('fix: vm (vm-down)');
  });

  // P-H1: a review agent that cannot run is said in one line, with the fix, not only in the log.
  it('a locked core pack without the review kit: attention, and one line saying how to update it', async () => {
    t.server.on('status', () => factoryStatus({ reviewAgent: { kit: 'missing' } }));
    const lines = await out('status');
    isTopDown(lines);
    expect(lines[0]).toBe('attention · no open items');
    expect(lines[1]).toBe(
      "Review agent can't run: update the core pack (new packs.core.ref in .factory/factory.yaml, then `factory install --update`, merge; guide 08 §2)",
    );
    expect(await out('status', '-v')).toContain(
      "review agent can't run: update the core pack (new packs.core.ref in .factory/factory.yaml, then `factory install --update`, merge; guide 08 §2)",
    );
    t.server.on('status', () => factoryStatus({ reviewAgent: { kit: 'ok' } }));
    expect((await out('status'))[0]).toBe('ok · no open items');
    expect(await out('status', '-v')).toContain('review agent ok');
  });

  // Issue #35: an app tracker's poll label the App may not create: nobody could file work there.
  it("an app tracker's missing label: attention, and one line with the fix", async () => {
    const tracker = (state: 'ok' | 'missing' | 'unknown') => ({
      app: 'getrusty',
      repo: { owner: 'o', name: 'getrusty' },
      label: 'factory',
      state,
    });
    t.server.on('status', () => factoryStatus({ appTrackers: [tracker('missing')] }));
    const lines = await out('status');
    isTopDown(lines);
    expect(lines[0]).toBe('attention · no open items');
    const fix =
      'getrusty: label factory missing on o/getrusty, and the App may not create it: give the App Issues "Read and write" on o/getrusty, or run `gh label create factory -R o/getrusty`';
    expect(lines[1]).toBe(`App tracker ${fix}`);
    expect(await out('status', '-v')).toContain(`app tracker  ${fix}`);
    // Created (or there), and not checked yet: no attention; the detail view says which.
    t.server.on('status', () => factoryStatus({ appTrackers: [tracker('ok')] }));
    expect((await out('status'))[0]).toBe('ok · no open items');
    expect(await out('status', '-v')).toContain('app tracker  getrusty: label factory on o/getrusty ok');
    t.server.on('status', () => factoryStatus({ appTrackers: [tracker('unknown')] }));
    expect((await out('status'))[0]).toBe('ok · no open items');
    expect(await out('status', '-v')).toContain(
      "app tracker  getrusty: label factory on o/getrusty not checked yet, or the check failed (tried before each poll of the app's issues while it takes requests)",
    );
    // No app tracker: no line at all (earlier installs read the same).
    t.server.on('status', () => factoryStatus({}));
    expect((await out('status', '-v')).some((l) => l.startsWith('app tracker'))).toBe(false);
  });

  it('one item: what it is, where it is, what is next, the last event', async () => {
    t.server.on('status', () =>
      itemStatus({
        key: 'GH-26',
        state: 'running',
        brief: briefView({ status: 'accepted' }),
        run: run({
          prUrl: 'https://github.com/o/getrusty/pull/32',
          tier: 'full-review',
          state: 'waiting',
          waitKind: 'review',
        }),
        step: { kind: 'verify', seq: 3, state: 'ok', startedAt: T0, endedAt: '2026-11-30T10:02:00.000Z' },
        events: [
          {
            id: 1,
            at: T0,
            event: 'run.created',
            decision: 'info',
            reason: null,
            actor: 'service',
            runId: RUN_ID,
            stepId: null,
            data: {},
          },
          {
            id: 2,
            at: T0,
            event: 'step.ended',
            decision: 'info',
            reason: null,
            actor: 'service',
            runId: RUN_ID,
            stepId: null,
            data: { kind: 'verify' },
          },
        ],
      }),
    );
    const lines = await out('status', 'GH-26');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "needs you · GH-26 my-app: Add a --json flag to the export command",
        "run waiting (review) · 1m35s · fix steps 0 · step verify #3 ok 2m00s",
        "pr https://github.com/o/getrusty/pull/32 (full-review)",
        "next: review: https://github.com/o/getrusty/pull/32",
        "last: 2026-11-30T10:00:00.000Z step.ended info",
        "more: factory status GH-26 --detail (2 events)",
      ]
    `);
    const detail = await out('status', 'GH-26', '--detail');
    expect(detail).toContain('events');
    expect(detail.length).toBeGreaterThan(lines.length);
  });

  it('--watch streams the full output as before', async () => {
    t.server.on('status', () => itemStatus({ key: 'GH-26', state: 'merged' }));
    const lines = await out('status', 'GH-26', '--watch');
    expect(lines[0]).toBe('GH-26  my-app  (triage running)');
  });
});

const NEEDS: ActionOutput<'needsYou'> = {
  rows: [
    {
      kind: 'brief',
      id: 'brief:GH-26:1',
      key: 'GH-26',
      app: 'getrusty',
      title: 'Export the report as CSV',
      route: 'direct',
      acceptable: true,
      version: 1,
      acceptanceCount: 3,
      questionCount: 0,
      expiresAt: T0,
    },
    {
      kind: 'run-pr',
      id: `run-pr:${RUN_ID}:full-review`,
      key: 'GH-24',
      app: 'getrusty',
      runId: RUN_ID,
      title: 'Dark mode toggle',
      prNumber: 31,
      prUrl: 'https://github.com/o/getrusty/pull/31',
      tier: 'full-review',
      tierReasons: ['never-auto-merge-path'],
      state: 'waiting',
      waitKind: 'review',
    },
    {
      kind: 'failed-run',
      id: `failed-run:${RUN_ID}`,
      key: 'GH-3',
      app: 'getrusty',
      runId: RUN_ID,
      title: 'Faster start-up',
      reason: 'limit',
      branch: 'factory/GH-3-0b0d7a52',
      branchUrl: 'https://github.com/o/getrusty/tree/factory/GH-3-0b0d7a52',
      prNumber: null,
      prUrl: null,
    },
  ] as NeedsYouRow[],
  briefsTotal: 2,
  openSessionPrs: 0,
  forgeUnavailable: false,
};

describe('factory needs-you, top-down', () => {
  it('counts by kind in the verdict and gives each row its one command', async () => {
    t.server.on('needsYou', () => NEEDS);
    const lines = await out('needs-you');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "needs you · 4: 2 briefs to accept, 1 pull request to review, 1 failed run",
        "  GH-26     getrusty  Export the report as CSV  → accept: factory accept GH-26",
        "  GH-24     getrusty  Dark mode toggle  → review: https://github.com/o/getrusty/pull/31",
        "  GH-3      getrusty  Faster start-up  → failed (limit): factory retry GH-3",
        "more: factory needs-you --detail",
      ]
    `);
    expect((await out('needs-you', '--detail'))[0]).toBe('Briefs to accept (1 of 2)');
  });

  it('nothing to do is one line', async () => {
    t.server.on('needsYou', () => ({ rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false }));
    expect(await out('needs-you')).toEqual(['ok · nothing needs you']);
  });
});

describe('factory config, top-down', () => {
  it('ok with the applied commit and apps, then the essentials', async () => {
    t.server.on('config', () => configView());
    const lines = await out('config');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "ok · applied aaaaaaaaaaaa, 2 apps (my-app, other)",
        "control repo owner/my-app · owner owner",
        "runner claude-code 2.1.0, claude-sonnet-x, 40 turns, 30 min",
        "daily run cap 10 · open PRs 3 · running",
        "more: factory config --detail",
      ]
    `);
    expect((await out('config', '--detail'))[0]).toBe('control repo   owner/my-app');
  });

  it('problems make the verdict attention and come first', async () => {
    t.server.on('config', () =>
      configView({
        problems: [
          {
            file: '.factory/policy.yaml',
            line: 4,
            rule: 'schema',
            layer: 'schema',
            message: 'unknown field',
            fix: 'remove it',
          },
        ],
        lastFailedCommit: 'c'.repeat(40),
      }),
    );
    const lines = await out('config');
    isTopDown(lines);
    expect(lines[0]).toBe('attention · 1 problem in .factory/ (last failed cccccccccccc)');
    expect(lines[1]).toBe('  .factory/policy.yaml:4 schema unknown field');
  });
});

describe('factory brief and request, top-down', () => {
  it('brief: the title, the intent’s first line and the criteria', async () => {
    t.server.on('getStepInput', () => ({
      kind: 'session',
      key: 'GH-26',
      app: 'getrusty',
      brief: {
        title: 'Export the report as CSV',
        intent: 'People copy the report into spreadsheets by hand.\nAdd a CSV download.',
        acceptance: ['A CSV button on the report', 'The file opens in a spreadsheet', 'Columns match the table'],
      },
    }));
    const lines = await out('brief', 'GH-26');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "accepted · GH-26 getrusty: Export the report as CSV",
        "intent: People copy the report into spreadsheets by hand.",
        "3 acceptance criteria:",
        "  1. A CSV button on the report",
        "  2. The file opens in a spreadsheet",
        "  3. Columns match the table",
        "more: factory brief GH-26 --detail",
      ]
    `);
    expect(await out('brief', 'GH-26', '--detail')).toContain('Acceptance criteria (3)');
  });

  it('request: the key, the tracker link and what to do next', async () => {
    t.server.on('request', () => ({ key: 'GH-27', state: 'created', url: 'https://github.com/o/getrusty/issues/27' }));
    const lines = await out('request', '--app', 'getrusty', 'Add', 'a', 'CSV', 'export');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "ok · GH-27 created for getrusty; triage is running",
        "tracker: https://github.com/o/getrusty/issues/27",
        "next: factory status GH-27 --watch (or wait for its brief: factory needs-you)",
      ]
    `);
    t.server.on('request', () => ({ key: 'GH-28', state: 'created' }));
    expect(await out('request', '--app', 'getrusty', '--detail', 'again')).toEqual([
      'GH-28 created for getrusty; triage is running.',
      'Follow it: factory status GH-28 --watch',
    ]);
  });
});

const VALID: ReturnType<SpecValidate> = {
  problems: [],
  notices: [{ file: '.factory/factory.lock', line: null, rule: 'inert-in-v0.1' as const, message: 'not read' }],
  config: { apps: { web: {}, getrusty: {} }, runner: { harness: { version: '2.1.0' } } } as never,
};
const REFUSED: ReturnType<SpecValidate> = {
  problems: Array.from({ length: 8 }, (_, n) => ({
    file: '.factory/policy.yaml',
    line: n + 1,
    rule: 'schema',
    layer: 'schema' as const,
    message: `problem ${n + 1}`,
    fix: 'fix it',
  })),
  notices: [],
  config: null,
};

describe('factory validate and explain, top-down', () => {
  it('validate: valid in one line, the notices counted', async () => {
    await env({ validate: (() => VALID) as SpecValidate });
    const lines = await out('validate', '.');
    isTopDown(lines);
    expect(lines).toEqual([
      'valid · 2 apps: web, getrusty; harness 2.1.0',
      '1 notice (not problems)',
      'more: factory validate . --detail',
    ]);
  });

  it('validate: refused shows the first problems and how many more; the exit code is kept', async () => {
    await env({ validate: (() => REFUSED) as SpecValidate });
    t.out.length = 0;
    expect(await t.run('validate', '.')).toBe(1);
    const lines = t.stdout().split('\n');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "refused · 8 problems; fix each, then validate again",
        "  .factory/policy.yaml:1 schema problem 1 fix it",
        "  .factory/policy.yaml:2 schema problem 2 fix it",
        "  .factory/policy.yaml:3 schema problem 3 fix it",
        "  .factory/policy.yaml:4 schema problem 4 fix it",
        "  .factory/policy.yaml:5 schema problem 5 fix it",
        "+3 more: factory validate . --detail",
      ]
    `);
    t.out.length = 0;
    expect(await t.run('validate', '.', '--detail')).toBe(1);
    expect(t.out).toHaveLength(8);
  });

  it('explain: how many values, which areas, the ones set in .factory/', async () => {
    const rows: ExplainRow[] = [
      { path: 'lanes.development.maxOpenPRs', value: 2, origin: { file: '.factory/factory.yaml', line: 7 } },
      { path: 'lanes.attended.maxOpenPRs', value: 1, origin: 'built-in' },
      { path: 'agent/build.maxTurns', value: 40, origin: 'pack' },
      { path: 'review.maxFixSteps', value: 3, origin: 'built-in' },
    ];
    await env({ explain: (() => ({ ok: true, rows })) as unknown as SpecExplain });
    const lines = await out('explain');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "ok · 4 effective values: 1 set in .factory/, 3 built-in or from the pack",
        "areas: lanes 2, agent 1, review 1",
        "  lanes.development.maxOpenPRs = 2  .factory/factory.yaml:7",
        "more: factory explain <area>, or factory explain --detail",
      ]
    `);
    expect(await out('explain', '--detail')).toHaveLength(4);
  });
});

describe('factory replay, top-down', () => {
  it('the phase and the recommendation first', async () => {
    t.server.on('replay', () => ({
      phase: 'running',
      setId: 'a'.repeat(64),
      runner: 'next',
      incumbent: 'pinned',
      fixedAt: '2026-12-01T09:00:00.000Z',
      items: 12,
      runs: 72,
      graded: 30,
      worstCaseUsd: 144,
      advisory: false,
      tooFewItems: false,
      excluded: [],
      waiting: 'live-work',
      ended: null,
      table: null,
    }));
    const lines = await out('replay', '--runner', 'next');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "running · next vs pinned: 30 of 72 runs graded",
        "worst case $144.00 · 12 items · publishes nothing",
        "waiting: live-work",
        "more: factory replay --detail",
      ]
    `);
  });
});

type Digest = ActionOutput<'digest'>;
const DIGEST: Digest = {
  window: {
    week: '2026-W49',
    start: '2026-11-30T00:00:00.000Z',
    end: '2026-12-07T00:00:00.000Z',
    weeks: 1,
    countsOnly: false,
    early: false,
  },
  heartbeat: [
    { n: 1, label: 'changes released', value: 5, count: 5, note: 'merged, not released' },
    { n: 3, label: 'change fail rate', value: 0.2, count: 5, note: 'reverts only' },
    { n: 5, label: 'merge rate', value: 0.8, count: 5 },
    { n: 6, label: 'model cost per accepted change', value: 1.5, count: 4 },
    { n: 8, label: 'health-gate trips', value: null, count: 0, note: 'not measured' },
  ],
  needsYou: [
    { key: 'GH-26', app: 'getrusty', kind: 'brief', ageDays: 1 },
    { key: 'GH-24', app: 'getrusty', kind: 'run-pr', ageDays: 0 },
  ],
  needsYouMore: 0,
  limitFailures: [{ key: 'GH-3', app: 'getrusty', branch: 'factory/GH-3-0b0d7a52' }],
  refusals: [{ check: 'forbidden-path', count: 2 }],
  unverified: 0,
  export: { on: false, backlog: 0, oldestAgeSeconds: null },
  security: { advisories: 1, medianHoursToPr: 3.5, notWatched: 0, notChecked: 2, waiting: 0 },
};

describe('factory digest at three depths (AU-15)', () => {
  beforeEach(() => {
    t.server.on('digest', () => DIGEST);
    t.server.on('status', () => OPEN);
  });

  it('default: a line for each of business, product and engineering', async () => {
    const lines = await out('digest');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "needs you · week 2026-W49: 5 shipped, 2 in progress, 2 need you",
        "business: 5 changes shipped · 3 risks · cost $6.00 model use",
        "product: next to ship GH-24 Dark mode toggle · 1 asked",
        "engineering: 1 PR open · ci check ok · 1 security advisory",
        "deeper: factory digest --for business|product|engineering",
        "more: factory digest --detail",
      ]
    `);
  });

  it('--for business: shipped, in progress, needs you, risks, cost', async () => {
    const lines = await out('digest', '--for', 'business');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "needs you · business, week 2026-W49: 5 shipped, 2 in progress, 2 need you",
        "shipped: 5 changes",
        "in progress: 2 (1 in review, 1 being built); 1 asked, not started",
        "needs you: 1 brief to accept, 1 pull request to review (factory needs-you)",
        "risks: 1 run failed at a limit; 1 of 5 changes reverted; 1 security advisory",
        "cost: $6.00 over 4 accepted changes (harness-reported, list price)",
        "more: factory digest --detail",
      ]
    `);
  });

  it('--for product: what users will see, from the brief titles', async () => {
    const lines = await out('digest', '--for', 'product');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "needs you · product, week 2026-W49: 5 changes shipped, 1 ready soon, 1 being built, 1 asked",
        "  ready soon GH-24     getrusty  Dark mode toggle",
        "  building   GH-25     getrusty  Show the crate version in the footer",
        "  to decide  GH-26     getrusty  Export the report as CSV",
        "decide: factory accept GH-26",
        "more: factory digest --detail",
      ]
    `);
  });

  it('--for engineering: pull requests, checks, security, dependencies', async () => {
    const lines = await out('digest', '--for', 'engineering');
    isTopDown(lines);
    expect(lines).toMatchInlineSnapshot(`
      [
        "needs you · engineering, week 2026-W49: 5 merged, 1 PR open, 3 risks",
        "pull requests: 1 open (1 approve-merge); 4 of 5 merged",
        "checks: ci check ok (1 app); 2 refusals (forbidden-path 2)",
        "security: 1 advisory opened, 3.5 h median to a fix PR",
        "dependencies: lockfiles not watched 0, packages not checked 2, waiting 0",
        "more: factory digest --detail",
      ]
    `);
  });

  it('--detail prints the full digest; --json is the digest unchanged; --for is checked', async () => {
    const detail = await out('digest', '--detail');
    expect(detail[0]).toBe('Digest 2026-W49 (2026-11-30 to 2026-12-06)');
    expect(t.server.callsOf('status')).toHaveLength(0);
    expect(JSON.parse((await out('digest', '--json')).join('\n'))).toEqual(DIGEST);
    t.err.length = 0;
    expect(await t.run('digest', '--for', 'marketing')).toBe(2);
    expect(t.stderr()).toContain('one of business, product, engineering');
  });

  it('an explicit --for wins over ASF_DETAIL=1', async () => {
    await env({ topDown: true, env: { ASF_DETAIL: '1' } });
    t.server.on('digest', () => DIGEST);
    t.server.on('status', () => OPEN);
    expect((await out('digest', '--for', 'business'))[0]).toMatch(/^needs you · business, week 2026-W49/);
    expect((await out('digest'))[0]).toMatch(/^Digest 2026-W49/);
  });

  it('the digest still renders when status cannot be read (no titles then)', async () => {
    t.server.on('status', () => {
      throw new Error('boom');
    });
    const lines = await out('digest', '--for', 'product');
    isTopDown(lines);
    expect(lines[0]).toBe(
      'needs you · product, week 2026-W49: 5 changes shipped, 0 ready soon, 0 being built, 0 asked',
    );
  });
});

describe('decision 80: local mode stays in the top-down views', () => {
  it('status and every digest depth show the local-mode line first, above the verdict', async () => {
    const local = factoryStatus({ ...OPEN, health: { ...factoryStatus().health, localMode: localModeView() } });
    t.server.on('status', () => local);
    t.server.on('digest', () => ({ ...DIGEST, localMode: localModeView() }));
    const status = await out('status');
    expect(status[0]).toMatch(/^mode +LOCAL MODE \(seat route; owner's own repos only; off: /);
    isTopDown(status.slice(1));
    for (const depth of [[], ['--for', 'business'], ['--for', 'product'], ['--for', 'engineering']]) {
      const lines = await out('digest', ...depth);
      expect(lines[0], depth.join(' ')).toMatch(/^LOCAL MODE \(seat route/);
      isTopDown(lines.slice(1));
    }
  });
});

describe('AU-11 instances, top-down', () => {
  /** Adds instance `acme` (ports 9 and 10) next to the test home's default install. */
  async function addAcme(): Promise<string> {
    const acme = join(t.home, '.config/asf/instances/acme');
    await mkdir(acme, { recursive: true, mode: 0o700 });
    await writeFile(join(acme, 'service.yaml'), 'ports:\n  api: 9\n  mcp: 10\n', { mode: 0o600 });
    return new URL(t.server.url).port;
  }

  it('instances: a verdict, then one line per instance (this one marked); --detail is the table', async () => {
    const port = await addAcme();
    t.deps.probePort = async (p) => String(p) === port;
    expect(await out('instances')).toEqual([
      'ok · 2 instances, 1 running · this one: default',
      `* default  running  api ${port}`,
      '  acme     stopped  api 9',
      'more: factory instances --detail',
    ]);
    expect((await out('instances', '--detail'))[0]).toMatch(/^ {2}instance +api +mcp +pg +state +config$/);
  });

  it('instances: none on this machine says how to set one up', async () => {
    await env({ writeServiceConfig: false });
    expect(await out('instances')).toEqual([
      'none · no factory instance on this machine',
      'set up: scripts/poc-setup.sh (add --instance <name> for another)',
    ]);
  });

  it('status keeps the instance line first when there are several instances', async () => {
    const port = await addAcme();
    t.server.on('status', () => factoryStatus());
    const lines = await out('status');
    expect(lines[0]).toBe(`instance default (api ${port}, mcp 1, pg -; ~/.config/asf)`);
    isTopDown(lines.slice(1));
  });
});

describe('top-down for AU-1, AU-12 and AU-17 output', () => {
  it('needs-you: a conflict row says so (AU-12)', async () => {
    const pr = NEEDS.rows.find((r) => r.kind === 'run-pr') as NeedsYouRow;
    t.server.on('needsYou', () => ({ ...NEEDS, rows: [{ ...pr, needs: 'conflict' } as NeedsYouRow] }));
    const lines = await out('needs-you');
    isTopDown(lines);
    expect(lines).toContain(
      '  GH-24     getrusty  Dark mode toggle  → conflict: merge the base branch and push (https://github.com/o/getrusty/pull/31)',
    );
  });

  it('needs-you: rule suggestions get one line (their policy lines are in --detail) (AU-17)', () => {
    const lines = summarizeNeedsYou(NEEDS, 'factory needs-you --detail', 1);
    isTopDown(lines);
    expect(lines).toContain('1 rule suggestion (not applied): factory needs-you --detail');
    expect(summarizeNeedsYou(NEEDS, 'x', 0).join('\n')).not.toContain('rule suggestion');
  });

  it('digest: rule suggestions keep a line at every depth, within six (AU-17)', () => {
    for (const audience of [null, 'business', 'product', 'engineering'] as const) {
      const lines = renderDigestDepth(DIGEST, OPEN, audience, 'factory digest --detail', { suggestions: 2 });
      isTopDown(lines);
      expect(lines, String(audience)).toContain('2 rule suggestions (not applied)');
      expect(renderDigestDepth(DIGEST, OPEN, audience, 'm').join('\n')).not.toContain('rule suggestion');
    }
    const results = { merged: 1, timesNeeded: 2, hoursToLive: 3, waitingShare: 0.5 };
    for (const suggestions of [0, 2]) {
      const lines = renderDigestDepth({ ...DIGEST, results }, OPEN, null, 'more', { suggestions });
      expect(lines).toContain('deeper: factory digest --for business|product|engineering');
    }
  });

  it('status <key>: an accept made for the owner is said', async () => {
    t.server.on('status', () =>
      itemStatus({
        key: 'GH-26',
        state: 'queued',
        events: [
          {
            id: 1,
            at: T0,
            event: 'brief.accepted',
            decision: 'info',
            reason: null,
            actor: 'service',
            runId: null,
            stepId: null,
            data: { via: 'tracker' },
          },
        ] as never,
      }),
    );
    const lines = await out('status', 'GH-26');
    isTopDown(lines);
    expect(lines.some((l) => l.startsWith('accepted: '))).toBe(true);
  });

  it('explain --would-accept prints its own one line', async () => {
    t.deps.loadSpecExplain = async () => (() => ({ ok: true, rows: [] })) as unknown as SpecExplain;
    await mkdir(join(t.home, 'repo/.factory'), { recursive: true });
    const lines = await out('explain', '--path', join(t.home, 'repo'), '--would-accept', 'my-app:direct:owner');
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/effective value/);
  });
});

describe('the mechanism', () => {
  it('every top-down command has --detail and -v in its help', async () => {
    for (const c of TOP_DOWN_COMMANDS) {
      t.out.length = 0;
      await t.run(c, '--help');
      expect(t.stdout(), c).toContain('-v, --detail');
    }
  });

  it('a failure shows what was printed before it, then the error', async () => {
    t.server.on('request', () => ({ key: 'GH-29', state: 'created' }));
    t.server.on('status', () => {
      throw new Error('boom');
    });
    // --wait is a pass-through: it streams, then the failed read reports.
    t.out.length = 0;
    expect(await t.run('request', '--app', 'getrusty', '--wait', 'x')).not.toBe(0);
    expect(t.stdout()).toContain('GH-29 created for getrusty; triage is running.');
  });

  it('a command without a summary prints what it always printed', async () => {
    t.server.on('pause', () => ({ paused: true }));
    expect(await out('pause')).toEqual([
      'Paused: no run starts until `factory resume`. A live step runs on; `factory kill --all` ends it.',
    ]);
  });
});
