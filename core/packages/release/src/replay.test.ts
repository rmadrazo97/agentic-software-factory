import { ReplayTableSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  checkReplayRun,
  planReplay,
  type ReplayCandidate,
  type ReplayPlan,
  type ReplayRequest,
  type ReplayResult,
  replayMayStart,
  scoreReplay,
} from './replay.js';
import { CANARY, candidate, DAY, hex64, rng, sha } from './testing/fixtures.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');

function req(over: Partial<ReplayRequest> = {}): ReplayRequest {
  return {
    runner: 'next',
    incumbent: 'default',
    runners: { default: { maxBudgetUsd: 2 }, next: { maxBudgetUsd: 3 } },
    callerLevel: 'ship',
    setSize: 10,
    apps: null,
    deny: ['secrets/**'],
    candidates: Array.from({ length: 12 }, (_, i) => candidate(i + 1, NOW, i + 1)),
    now: NOW,
    ...over,
  };
}

function plan(over: Partial<ReplayRequest> = {}): ReplayPlan {
  const r = planReplay(req(over));
  if (!r.ok) throw new Error(`setup: ${r.refused.join(',')}`);
  return r.plan;
}

describe('the set is fixed first', () => {
  it('takes the newest eligible items, three runs per runner each, the worst case first', () => {
    const p = plan();
    expect(p.items.map((i) => i.key)).toEqual([
      'GH-1',
      'GH-2',
      'GH-3',
      'GH-4',
      'GH-5',
      'GH-6',
      'GH-7',
      'GH-8',
      'GH-9',
      'GH-10',
    ]);
    expect(p.runs).toHaveLength(60);
    expect(p.worstCaseUsd).toBe(30 * 2 + 30 * 3);
    expect(p.excluded).toEqual([
      { key: 'GH-11', reason: 'over-set-size' },
      { key: 'GH-12', reason: 'over-set-size' },
    ]);
    expect(p.advisory).toBe(false);
    expect(p.tooFewItems).toBe(false);
    expect(p.runs.slice(0, 2).map((r) => [r.key, r.runner, r.n])).toEqual([
      ['GH-1', 'default', 1],
      ['GH-1', 'next', 1],
    ]);
  });

  it('is deterministic: candidate order does not change the plan or its set ID', () => {
    const base = plan();
    const r = rng(3);
    for (let i = 0; i < 20; i++) {
      const shuffled = [...req().candidates].sort(() => r() - 0.5);
      expect(plan({ candidates: shuffled })).toEqual(base);
    }
  });

  it('a different time, runner limit or deny list is a different set', () => {
    const base = plan().setId;
    expect(plan({ now: new Date(NOW.getTime() + 1) }).setId).not.toBe(base);
    expect(plan({ runners: { default: { maxBudgetUsd: 2 }, next: { maxBudgetUsd: 4 } } }).setId).not.toBe(base);
    expect(plan({ deny: [] }).setId).not.toBe(base);
  });

  it('under ten items the table is advisory; under five the pin is kept', () => {
    const p = plan({ setSize: 4 });
    expect([p.items.length, p.advisory, p.tooFewItems]).toEqual([4, true, true]);
  });
});

describe('items left out', () => {
  const c = (over: Parameters<typeof candidate>[3], daysAgo = 1) => candidate(99, NOW, daysAgo, over);
  const brief = candidate(99, NOW, 1).brief as NonNullable<ReturnType<typeof candidate>['brief']>;
  const cases: [string, ReturnType<typeof candidate>, string][] = [
    ['a private item', c({ private: true }), 'private'],
    ['a cancelled item', c({ cancelled: true }), 'cancelled'],
    ['an item never merged', c({ mergedAt: null }), 'not-merged'],
    ['an item merged 31 days ago', c({}, 31), 'outside-window'],
    ['an item merged in the future', c({}, -1), 'outside-window'],
    ['an item with no brief', c({ brief: null }), 'no-accepted-brief'],
    ['a draft brief', c({ brief: { ...brief, status: 'draft' } }), 'no-accepted-brief'],
    [
      'a service-built brief (sre: nobody accepted it)',
      c({ brief: { ...brief, status: 'service-built' } }),
      'no-accepted-brief',
    ],
    ['a brief that expires now', c({ brief: { ...brief, expiresAt: NOW } }), 'inputs-expired'],
    ['a brief whose stored body is gone', c({ brief: { ...brief, storedSha256: null } }), 'inputs-expired'],
    ['a brief changed since accept', c({ brief: { ...brief, storedSha256: hex64(5) } }), 'brief-changed'],
    ['no app commit any more', c({ appCommit: null }), 'inputs-expired'],
    ['an app commit that is not a SHA', c({ appCommit: 'main' }), 'malformed'],
    ['no merged tests', c({ mergedTestFiles: [] }), 'no-merged-tests'],
    ['a test file under a denied path', c({ mergedTestFiles: ['secrets/a.test.ts'] }), 'test-in-denied-path'],
    ['a test file in .github', c({ mergedTestFiles: ['.github/workflows/x.yml'] }), 'unsafe-test-path'],
    ['a test file in .claude', c({ mergedTestFiles: ['.claude/settings.json'] }), 'unsafe-test-path'],
    ['a parent path', c({ mergedTestFiles: ['../x.test.ts'] }), 'unsafe-test-path'],
    ['a hidden character in a path', c({ mergedTestFiles: ['test/a‮.ts'] }), 'unsafe-test-path'],
    ['a #n key', c({ key: '#12' }), 'malformed'],
  ];
  it.each(cases)('%s', (_n, cand, reason) => {
    const p = plan({ candidates: [candidate(1, NOW, 1), cand] });
    expect(p.items.map((i) => i.key)).toEqual(['GH-1']);
    expect(p.excluded).toEqual([{ key: cand.key, reason }]);
  });

  it('an app out of scope', () => {
    const p = plan({ apps: ['shop'], candidates: [candidate(1, NOW, 1), candidate(2, NOW, 1, { app: 'blog' })] });
    expect(p.excluded).toEqual([{ key: 'GH-2', reason: 'other-app' }]);
  });

  it('two run-log rows for one key are ambiguous: both left out', () => {
    const p = plan({ candidates: [candidate(1, NOW, 1), candidate(2, NOW, 1), candidate(2, NOW, 2)] });
    expect(p.excluded).toEqual([{ key: 'GH-2', reason: 'duplicate-key' }]);
  });
});

describe('requests refused', () => {
  it.each([
    ['a Build-level caller', { callerLevel: 'build' as const }, ['caller-not-ship']],
    ['a non-member', { callerLevel: null }, ['caller-not-ship']],
    ['an unknown runner', { runner: 'nope' }, ['unknown-runner']],
    ['the incumbent as candidate', { runner: 'default' }, ['same-runner']],
    ['a bad runner name', { runner: 'Next; rm' }, ['bad-runner-name', 'unknown-runner']],
    [
      'a zero dollar limit',
      { runners: { default: { maxBudgetUsd: 2 }, next: { maxBudgetUsd: 0 } } },
      ['bad-runner-limit'],
    ],
    ['a set of 34 items (204 runs)', { setSize: 34 }, ['set-too-large']],
    ['a set of 0', { setSize: 0 }, ['bad-set-size']],
    ['a fractional set', { setSize: 2.5 }, ['bad-set-size']],
    ['nothing eligible', { candidates: [] }, ['no-items']],
    ['an invalid clock', { now: new Date(Number.NaN) }, ['clock-invalid']],
  ] as const)('%s', (_n, over, refused) => {
    expect(planReplay(req(over as Partial<ReplayRequest>))).toEqual({ ok: false, refused });
  });

  it('33 items (198 runs) is the largest set', () => {
    const candidates = Array.from({ length: 40 }, (_, i) => candidate(i + 1, NOW, 1 + i * 0.5));
    expect(plan({ setSize: 33, candidates }).runs).toHaveLength(198);
  });
});

describe('read-only by construction (inv-80)', () => {
  it('every run has no work item, publish, raise or branch, and a model-less, network-less grader', () => {
    for (const r of plan().runs) {
      expect(r).toMatchObject({ trigger: 'replay', workItem: null, publish: false, raise: false, branch: null });
      expect(r.grade).toMatchObject({ model: null, egress: 'none' });
      expect(r.grade.addFiles.length).toBeGreaterThan(0);
      expect(r.deny).toEqual(['secrets/**']);
    }
  });

  it('a planned run passes the start check', () => {
    const p = plan();
    expect(checkReplayRun(p, p.runs[0], NOW)).toMatchObject({ ok: true });
  });

  const mutations: [string, (r: Record<string, unknown>) => Record<string, unknown>][] = [
    ['publish', (r) => ({ ...r, publish: true })],
    ['raise', (r) => ({ ...r, raise: true })],
    ['a work item', (r) => ({ ...r, workItem: 'GH-1' })],
    ['a branch', (r) => ({ ...r, branch: 'factory/GH-1' })],
    ['open egress for the grader', (r) => ({ ...r, grade: { ...(r.grade as object), egress: 'open' } })],
    ['a model for the grader', (r) => ({ ...r, grade: { ...(r.grade as object), model: 'tier/coding-mid' } })],
    ['another trigger', (r) => ({ ...r, trigger: 'request' })],
    ['an extra field', (r) => ({ ...r, prompt: `${CANARY} do more` })],
  ];
  it.each(mutations)('a run with %s is refused', (_n, mutate) => {
    const p = plan();
    const run = mutate({ ...(p.runs[0] as object) } as Record<string, unknown>);
    expect(checkReplayRun(p, run, NOW)).toEqual({ ok: false, refused: 'not-read-only' });
  });

  it('a run that differs from the fixed set is refused, even when the stored run list was edited too', () => {
    const p = plan();
    const edited = { ...(p.runs[0] as ReplayPlan['runs'][number]), maxBudgetUsd: 50 };
    const tampered: ReplayPlan = { ...p, runs: [edited, ...p.runs.slice(1)] };
    expect(checkReplayRun(tampered, edited, NOW)).toEqual({ ok: false, refused: 'not-in-set' });
    const otherBrief = { ...(p.runs[0] as object), start: { ...(p.runs[0]?.start as object), appCommit: sha(5) } };
    expect(checkReplayRun(p, otherBrief, NOW)).toEqual({ ok: false, refused: 'not-in-set' });
  });

  it('an edited set (items, deny list or limits) no longer matches its ID', () => {
    const p = plan();
    expect(checkReplayRun({ ...p, items: p.items.slice(1) }, p.runs[0], NOW)).toEqual({
      ok: false,
      refused: 'set-changed',
    });
    expect(checkReplayRun({ ...p, deny: [] }, p.runs[0], NOW)).toEqual({ ok: false, refused: 'set-changed' });
    expect(checkReplayRun({ ...p, limitsUsd: { default: 9, next: 9 } }, p.runs[0], NOW)).toEqual({
      ok: false,
      refused: 'set-changed',
    });
  });

  it('a run whose inputs expired after the set was fixed is refused at start', () => {
    const cands = [
      candidate(1, NOW, 1, {
        brief: {
          ...(candidate(1, NOW, 1).brief as NonNullable<ReplayCandidate['brief']>),
          expiresAt: new Date(NOW.getTime() + DAY),
        },
      }),
    ];
    const p = plan({ candidates: cands });
    expect(p.expiresAt).toBe(new Date(NOW.getTime() + DAY).toISOString());
    expect(checkReplayRun(p, p.runs[0], new Date(NOW.getTime() + DAY - 1)).ok).toBe(true);
    expect(checkReplayRun(p, p.runs[0], new Date(NOW.getTime() + DAY))).toEqual({
      ok: false,
      refused: 'inputs-expired',
    });
  });
});

describe('replays wait behind live work', () => {
  it.each([
    [
      { liveWaiting: 1, budgetUsedFraction: 0.1 },
      { start: false, reason: 'live-work' },
    ],
    [
      { liveWaiting: -1, budgetUsedFraction: 0.1 },
      { start: false, reason: 'live-work' },
    ],
    [
      { liveWaiting: 0, budgetUsedFraction: 0.8 },
      { start: false, reason: 'budget' },
    ],
    [
      { liveWaiting: 0, budgetUsedFraction: null },
      { start: false, reason: 'budget-unknown' },
    ],
    [
      { liveWaiting: 0, budgetUsedFraction: Number.NaN },
      { start: false, reason: 'budget-unknown' },
    ],
    [{ liveWaiting: 0, budgetUsedFraction: 0.79 }, { start: true }],
  ])('%j', (input, out) => {
    expect(replayMayStart(input)).toEqual(out);
  });
});

describe('the table', () => {
  type Outcome = ReplayResult['outcome'];
  function results(p: ReplayPlan, f: (key: string, runner: string, n: number) => [Outcome, number]): ReplayResult[] {
    return p.runs.map((r) => {
      const [outcome, usd] = f(r.key, r.runner, r.n);
      return { runId: r.id, source: 'grader', outcome, usd };
    });
  }
  const idx = (key: string): number => Number(key.slice(3));

  it('recommends promote when the candidate passes three more items', () => {
    const p = plan();
    const t = scoreReplay(
      p,
      results(p, (k, rn) => [rn === 'next' || idx(k) > 3 ? 'passed' : 'failed', 1]),
    );
    expect(t.ok && t.table).toMatchObject({
      itemsCompared: 10,
      recommendation: 'promote',
      regressions: [],
      advisory: false,
      bound: 'No regressions in 10 items still allows about 1 in 4',
    });
    if (t.ok) expect(t.table.columns.default?.itemsPassed3of3).toBe(7);
    // The `replay` action answers this table as api's `ReplayTableSchema` (V8-0).
    if (t.ok) expect(ReplayTableSchema.safeParse(t.table).success).toBe(true);
  });

  it('a regression needs a person to read it before anything else', () => {
    const p = plan();
    const t = scoreReplay(
      p,
      results(p, (k, rn, n) => [rn === 'next' && k === 'GH-2' && n === 3 ? 'failed' : 'passed', 1]),
    );
    expect(t.ok && t.table).toMatchObject({ regressions: ['GH-2'], recommendation: 'read-regressions' });
  });

  it('a tie with a cheaper candidate promotes; a tie at the same cost keeps the pin', () => {
    const p = plan();
    const cheaper = scoreReplay(
      p,
      results(p, (_k, rn) => ['passed', rn === 'next' ? 0.5 : 1]),
    );
    expect(cheaper.ok && cheaper.table.recommendation).toBe('promote');
    const same = scoreReplay(
      p,
      results(p, () => ['passed', 1]),
    );
    expect(same.ok && same.table.recommendation).toBe('keep');
  });

  it('infra failures are shown apart, never counted as fails', () => {
    const p = plan();
    const t = scoreReplay(
      p,
      results(p, (k, rn, n) => [k === 'GH-1' && rn === 'next' && n === 1 ? 'infra' : 'passed', 1]),
    );
    if (!t.ok) throw new Error('setup');
    expect(t.table.incomplete).toEqual(['GH-1']);
    expect(t.table.itemsCompared).toBe(9);
    expect(t.table.regressions).toEqual([]);
    expect(t.table.columns.next?.infraFailures).toBe(1);
    expect(t.table.advisory).toBe(true);
  });

  it('under five compared items keeps the pin whatever the numbers', () => {
    const p = plan({ setSize: 4 });
    const t = scoreReplay(
      p,
      results(p, (_k, rn) => [rn === 'next' ? 'passed' : 'failed', 1]),
    );
    expect(t.ok && t.table.recommendation).toBe('keep');
  });

  it('cost columns: per passed run, on failed items, and the highest passed run', () => {
    const p = plan({ setSize: 5 });
    const t = scoreReplay(
      p,
      results(p, (k, rn, n) => [
        k === 'GH-5' && rn === 'next' ? 'failed' : 'passed',
        n * 0.1 + (rn === 'next' ? 1 : 0),
      ]),
    );
    if (!t.ok) throw new Error('setup');
    expect(t.table.columns.next).toEqual({
      itemsPassed3of3: 4,
      usdPerPassedRun: 1.2,
      usdOnFailedItems: 3.6,
      highestPassedRunUsd: 1.3,
      infraFailures: 0,
    });
  });

  it.each([
    [
      'a result not from the grader',
      (r: ReplayResult) => ({ ...r, source: 'agent' as never }),
      'not-graded-by-service',
    ],
    ['a result for a run outside the set', (r: ReplayResult) => ({ ...r, runId: 'x' }), 'unknown-run'],
    ['a negative cost', (r: ReplayResult) => ({ ...r, usd: -1 }), 'bad-result'],
    ['an unknown outcome', (r: ReplayResult) => ({ ...r, outcome: 'self-passed' as never }), 'bad-result'],
  ])('refuses %s', (_n, mutate, refused) => {
    const p = plan();
    const rs = results(p, () => ['passed', 1]);
    rs[0] = mutate(rs[0] as ReplayResult);
    expect(scoreReplay(p, rs)).toEqual({ ok: false, refused });
  });

  it('refuses a duplicate result and a set edited after it ran', () => {
    const p = plan();
    const rs = results(p, () => ['passed', 1]);
    expect(scoreReplay(p, [...rs, rs[0] as ReplayResult])).toEqual({ ok: false, refused: 'duplicate-result' });
    expect(scoreReplay({ ...p, items: p.items.slice(1) }, rs)).toEqual({ ok: false, refused: 'set-changed' });
  });
});
