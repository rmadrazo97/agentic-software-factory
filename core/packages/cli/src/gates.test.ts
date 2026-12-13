// v0.5 (V5-5): `factory close`, the agent-raised rows and counts of `needs-you`, the auto-merge
// report in `status` and the digest. Raised rows hold codes and counts only; private is a count.
import { type ActionOutput, ApiError, DigestViewSchema, type NeedsYouRow, V05_ACTION_ERRORS } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLI_COMMAND_OF } from './program.js';
import { renderNeedsYou } from './render.js';
import { renderDigest, resultsLines } from './render-digest.js';
import { renderDigestDepth } from './render-digest-depths.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { factoryStatus, itemStatus, run } from './testing/fixtures.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

function raisedRow(n: number, occurrences = 1): NeedsYouRow {
  return {
    kind: 'raised',
    id: `raised:ASF-${n}`,
    key: `ASF-${n}`,
    app: 'my-app',
    raisedBy: 'core:implementer',
    evidence: 'checked',
    occurrences,
  };
}

function needsYou(rows: NeedsYouRow[], over: Partial<ActionOutput<'needsYou'>> = {}): ActionOutput<'needsYou'> {
  return { rows, briefsTotal: 0, openSessionPrs: 0, sessionLane: [], forgeUnavailable: false, ...over };
}

describe('factory close', () => {
  beforeEach(() => {
    t.server.on('close', (i) => ({ key: i.key, state: 'cancelled', reason: i.reason }));
  });

  it('closes with the reason and says how long the key is blocked', async () => {
    expect(await t.run('close', 'ASF-31', '--reason', 'not-worth-it')).toBe(0);
    expect(t.server.callsOf('close')[0]?.body).toEqual({ key: 'ASF-31', reason: 'not-worth-it' });
    expect(t.server.callsOf('close')[0]?.door).toBe('cli');
    expect(t.stdout()).toBe(
      'ASF-31: cancelled (not-worth-it). The agent cannot raise the same finding again for 90 days.',
    );
    expect(CLI_COMMAND_OF.close).toBe('close');
  });

  it('later blocks for 14 days', async () => {
    expect(await t.run('close', 'ASF-31', '--reason', 'later')).toBe(0);
    expect(t.stdout()).toContain('for 14 days');
  });

  it('expired, an unknown reason or no reason is a usage error and calls nothing', async () => {
    expect(await t.run('close', 'ASF-31', '--reason', 'expired')).toBe(2);
    expect(await t.run('close', 'ASF-31', '--reason', 'nope')).toBe(2);
    expect(await t.run('close', 'ASF-31')).toBe(2);
    expect(await t.run('close', 'nope', '--reason', 'wrong')).toBe(2);
    expect(t.server.callsOf('close')).toHaveLength(0);
  });

  it.each(Object.entries(V05_ACTION_ERRORS))('a %s refusal exits 1 with the rule and a hint', async (rule, code) => {
    t.server.on('close', () => {
      throw new ApiError(code, 'fixed text', rule);
    });
    expect(await t.run('close', 'ASF-31', '--reason', 'wrong')).toBe(1);
    const err = t.stderr().split('\n');
    expect(err[0]).toBe(`factory: refused (${code}/${rule}): fixed text`);
    expect(err[1]).toMatch(/^factory: \S/);
  });
});

describe('factory needs-you: agent-raised items', () => {
  it('a section of at most three rows, "(3 of n)", then the counts; never a title', () => {
    const rows = [raisedRow(1, 2), raisedRow(2), raisedRow(3), raisedRow(4)];
    const out = renderNeedsYou(
      needsYou(rows, { raisedTotal: 5, raisedUnverified: 2, raisedPending: 1, raisedPrivate: 3 }),
    );
    expect(out).toContain('Agent-raised items to decide (3 of 5)');
    expect(out).toContain(
      '  ASF-1     my-app  raised by core:implementer  [evidence checked, 2 occurrences]  factory accept ASF-1 | factory close ASF-1 --reason <wrong|not-worth-it|duplicate|later>',
    );
    expect(out).toContain('ASF-3 ');
    expect(out).not.toContain('ASF-4');
    expect(out).toContain('Agent-raised, not listed: 2 unverified, 1 waiting for the evidence check, 3 private');
    expect(out).not.toContain('Nothing needs you.');
  });

  it('only private raises: nothing to decide, and a count', () => {
    expect(renderNeedsYou(needsYou([], { raisedTotal: 0, raisedPrivate: 1 }))).toBe(
      'Nothing needs you.\n\nAgent-raised, not listed: 1 private',
    );
  });

  it('an older service (no raised counts) prints as before', () => {
    expect(renderNeedsYou(needsYou([]))).toBe('Nothing needs you.');
  });

  it('end to end through the stub service (the answer is schema-checked)', async () => {
    t.server.on('needsYou', () => needsYou([raisedRow(31)], { raisedTotal: 1, raisedPrivate: 2 }));
    expect(await t.run('needs-you')).toBe(0);
    expect(t.stdout()).toContain('ASF-31    my-app  raised by core:implementer');
    expect(t.stdout()).toContain('2 private');
  });
});

describe('factory status: origin, evidence, would auto-merge', () => {
  it('the plan’s line: tier approve-merge, would auto-merge: no (coverage-unknown)', async () => {
    const s = itemStatus({
      key: 'ASF-27',
      state: 'in_review',
      run: run({
        state: 'waiting',
        waitKind: 'review',
        tier: 'approve-merge',
        wouldAutoMerge: false,
        autoMergeBlockers: ['coverage-unknown'],
      }),
    });
    t.server.on('status', () => s);
    expect(await t.run('status', 'ASF-27')).toBe(0);
    expect(t.stdout()).toContain('tier: approve-merge');
    expect(t.stdout()).toContain('would auto-merge: no (coverage-unknown)');
  });

  it('yes is report only; null (before the tier) prints nothing', async () => {
    const yes = itemStatus({
      key: 'ASF-28',
      run: run({ tier: 'approve-merge', wouldAutoMerge: true, autoMergeBlockers: [] }),
    });
    t.server.on('status', () => yes);
    await t.run('status', 'ASF-28');
    expect(t.stdout()).toContain('would auto-merge: yes (report only: it merges on your approval)');
    const none = itemStatus({ key: 'ASF-29', run: run({ wouldAutoMerge: null, autoMergeBlockers: null }) });
    t.server.on('status', () => none);
    t.out.length = 0;
    await t.run('status', 'ASF-29');
    expect(t.stdout()).not.toContain('auto-merge');
  });

  it('an agent item: origin, evidence label and occurrences', async () => {
    const s = itemStatus({ key: 'ASF-31', state: 'triaged' });
    s.item = { ...s.item, origin: 'agent', evidence: null, occurrences: 3 };
    t.server.on('status', () => s);
    expect(await t.run('status', 'ASF-31')).toBe(0);
    expect(t.stdout()).toContain('raised by an agent   evidence: not checked yet   occurrences: 3');
  });

  it("a person's item has no origin line", async () => {
    const s = itemStatus({ key: 'ASF-1' });
    s.item = { ...s.item, origin: 'person', evidence: null, occurrences: 1 };
    t.server.on('status', () => s);
    await t.run('status', 'ASF-1');
    expect(t.stdout()).not.toContain('raised by');
  });

  it('the open items list marks agent items and would-auto-merge changes', async () => {
    const base = itemStatus({ key: 'ASF-31' }).item;
    const { route: _r, createdAt: _c, ...row } = base;
    t.server.on('status', () =>
      factoryStatus({
        items: [
          { ...row, key: 'ASF-31', origin: 'agent', evidence: 'checked', occurrences: 1 },
          { ...row, key: 'ASF-27', state: 'in_review', tier: 'approve-merge', wouldAutoMerge: true },
        ],
      }),
    );
    expect(await t.run('status')).toBe(0);
    expect(t.stdout()).toContain('ASF-31    my-app  created [agent-raised, evidence checked]');
    expect(t.stdout()).toContain('ASF-27    my-app  in_review approve-merge [would auto-merge]');
  });
});

describe('factory digest: agent requests and the auto-merge report', () => {
  const d: ActionOutput<'digest'> = {
    window: {
      week: '2026-W49',
      start: '2026-11-30T00:00:00.000Z',
      end: '2026-12-07T00:00:00.000Z',
      weeks: 1,
      countsOnly: false,
      early: false,
    },
    heartbeat: [],
    needsYou: [{ key: 'ASF-31', app: 'my-app', kind: 'raised', ageDays: 1 }],
    needsYouMore: 0,
    limitFailures: [],
    refusals: [],
    unverified: 2,
    export: { on: true, backlog: 0, oldestAgeSeconds: null },
    raised: [
      {
        raisedBy: 'core:implementer',
        raised: 4,
        private: 1,
        accepted: 1,
        closed: { wrong: 1, 'not-worth-it': 0, duplicate: 0, later: 1 },
        expired: 0,
        undecided: 1,
      },
    ],
    autoMerge: {
      would: 2,
      total: 7,
      byBlocker: [
        { blocker: 'coverage-unknown', count: 3 },
        { blocker: 'path-outside', count: 2 },
      ],
      laterChanged: 1,
    },
  };

  it('the fixture is a valid DigestView', () => {
    expect(DigestViewSchema.safeParse(d).success).toBe(true);
  });

  it('prints both blocks as counts', () => {
    const out = renderDigest(d);
    expect(out).toContain('  ASF-31    my-app  raised  1 day');
    expect(out).toContain(
      'Agent requests\n  core:implementer  raised 4 (1 private) · accepted 1 · closed wrong 1, later 1 · expired 0 · undecided 1',
    );
    expect(out).toContain('Would auto-merge (report only; every change merged on your approval): 2 of 7');
    expect(out).toContain('  later changed: 1');
    expect(out).toContain('  blockers: coverage-unknown 3, path-outside 2');
    expect(out).toContain('unverified: 2');
  });

  it('prints the three results numbers, or why one is missing (V1 plan, item 9)', () => {
    const lines = (results: typeof d.results, countsOnly = false) => {
      const view = { ...d, window: { ...d.window, countsOnly }, results };
      const all = resultsLines(view);
      for (const l of all) expect(renderDigest(view)).toContain(`\n  ${l}\n`);
      expect(renderDigestDepth(view, null, null, 'more')).toContain(`results: ${all.join(' · ')}`);
      return all;
    };
    const none = { timesNeeded: null, hoursToLive: null, waitingShare: null };
    expect(lines({ merged: 3, timesNeeded: 2.1, hoursToLive: 8.2, waitingShare: 0.61 })).toEqual([
      'times a person was needed, per change: 2.1',
      'from request to live, typical: 8.2 h',
      'waiting for a person: 61% of that time',
    ]);
    expect(lines({ ...none, merged: 1, hoursToLive: 8.2 })).toEqual([
      'times a person was needed, per change: shown only with three or more reviewers',
      'from request to live, typical: 8.2 h',
      'waiting for a person: shown only with three or more reviewers',
    ]);
    expect(lines({ ...none, merged: 0 })[1]).toMatch(/: no change was merged$/);
    expect(lines({ ...none, merged: 1 }, true)[1]).toMatch(/: too few merged changes$/);
    expect(lines({ ...none, merged: 1 })[1]).toMatch(/: not known$/);
    expect(renderDigest(d)).not.toContain('Results');
  });

  it('an older service prints neither block', () => {
    const { raised: _r, autoMerge: _a, ...old } = d;
    const out = renderDigest(old);
    expect(out).not.toContain('Agent requests');
    expect(out).not.toContain('auto-merge');
  });
});

describe('factory needs-you: the provider check (v0.7 review fix C10)', () => {
  it('prints the budget lines under "Model spend", terminal-safe; nothing else then needs you', () => {
    const out = renderNeedsYou(
      needsYou([], {
        budget: ['The provider limit and tier were last checked on 2026-10-01: check them again.\u001b[2J'],
      }),
    );
    expect(out).toContain(
      'Model spend\n  The provider limit and tier were last checked on 2026-10-01: check them again.',
    );
    expect(out).not.toContain('\u001b');
    expect(out).not.toContain('Nothing needs you.');
  });
});
