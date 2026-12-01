// The hand-counted fixture week (plan-v0.8 V8-5 acceptance): 2026-W50 (Mon 7 to Sun 13 December),
// two apps, every input from `test/fixtures/*.csv`, the expected rows in `expected-week.csv`.
//
// Hand count, app `web` (startup, release step, health job, installed 1 September):
//  1  GH-1..GH-11 completed 10 Dec, GH-13 completed 10 Dec after a reopen on 9 Dec (still counts);
//     GH-12 is open again (reopened 11 Dec), GH-14 completed in W49 → 12.
//  2  Lead hours: GH-1..GH-10 from their earliest acceptance = 10, 20, ..., 100 (GH-10 has three
//     acceptances; the earliest, 6 Dec 08:00, wins); GH-11 has none but a ci-failure run 5 h
//     before; GH-13 has only a `request` run, so no start → 11 items, median 50 h.
//  3  25 changes merged in W50 (PR 101..125). Failed: 102 (reverted 9 Dec), 105 (hotfixed 15 Dec,
//     before asOf 16 Dec), 112 (reverted 11 Dec); 110's revert (20 Dec) is after asOf. Reopened in
//     W50: GH-12 (already counted through PR 112) and GH-13 → +1. 4 / 25 = 16%.
//     Before: baseline W30..W32 under change-fail.v1: (1 + 2 + 0) / 30 = 10% (W29's v0 row ignored).
//  5  Factory PRs opened in W50, not auto-merged: 301..307 and 311 merged within 30 days (8), 308 and
//     312 closed (decided, not merged), 309 still open and young (pending), 310 auto-merged (out),
//     313 opened in W49 → 8 / 10 = 80%, one pending.
//  4  First human reviews in W50: 6 (waits 1..6 h) < 10 → four weeks: + 4 in W48 (7..10 h) = 10,
//     median 5.5 h; reviewers a, b, c. PR 211 (no ready time) and 212 (reviewed before ready) are
//     out. Before: median of 4, 6, 8 = 6.
//  6  Runs in W50 (replay and the W49 run out): 1.50 + 2.25 + 0.75 + 0.40 + 1.10 + 0.30 = 6.30.
//     Accepted changes: keys with a merged PR in W50, not reverted in W50: GH-1, 3..11 (PR 113 is
//     GH-3 again; 102 and 112 reverted in the window; 110's revert is after it) = 10 → $0.63.
//  7  Sessions: a on 101 at 10:00, 10:05, 10:12 (12 min) and 11:00 (1); b on 101 (1); b on 104 at
//     14:00 and 14:10 (gap of exactly 10 → one session, 10); c on 114 at 09:00 and 09:30 (1 + 1);
//     the W51 event is out → 26 min. Kept changes: the 10 keys above + 12 unkeyed (114..125) = 22
//     → 1.18. Before: (20 + 10 + 30) / 30 = 2.
//  8  12 checks in W50, 2 failed.
//  Miss: 3 is 16% and W49 is 2 / 10 = 20%, both above 10% with ≥ 10 events → lever
//  mergeTiers.autoMerge. 4 has 6 events in W50 → no miss.
//
// App `api` (no release step, no health job, flat-rate, installed 1 Dec → W50 is week 1, early):
//  1, 2 "no release data"; 3: 0 of 3 changes, still under 10 over four weeks → counts only;
//  5: no factory PR → counts only, 0 of 0; 6: $0.80 over 1 → counts only; 4, 7 absent (no
//  reviewers); 8 "not measured".

import { describe, expect, it } from 'vitest';
import type { HeartbeatRow } from './proposed-contract.js';
import { seriesFromCsv } from './series.js';
import { csvRecords, fixtureText, loadFixtureInput } from './testing/fixtures.js';
import { appHeartbeat, ROW_ORDER, weekHeartbeat } from './week.js';

const input = loadFixtureInput();
const baseline = seriesFromCsv(fixtureText('baseline.csv'));
const asOf = new Date('2026-12-16T00:00:00Z');
const week = '2026-W50';

function cell(s: string | undefined): number | null {
  return s === undefined || s === '' ? null : Number(s);
}

describe('the hand-counted fixture week (2026-W50)', () => {
  const blocks = weekHeartbeat(input, { week, asOf, size: 'startup', baseline });

  it('matches expected-week.csv row by row, in display order', () => {
    const expected = csvRecords('expected-week.csv');
    const got = blocks.flatMap((b) => b.rows.map((r) => ({ app: b.app, r })));
    // blocks come in app-name order: api, then web
    const want = [...expected].sort((a, b) => (a.app as string).localeCompare(b.app as string));
    expect(got.map((g) => `${g.app}:${g.r.n}`)).toEqual(want.map((e) => `${e.app}:${e.n}`));
    for (const [i, e] of want.entries()) {
      const r = (got[i] as { r: HeartbeatRow }).r;
      expect({
        state: r.state,
        value: r.value,
        count: r.count,
        numerator: r.totals?.numerator ?? null,
        denominator: r.totals?.denominator ?? null,
        window: r.window,
        before: r.before,
      }).toEqual({
        state: e.state,
        value: cell(e.value),
        count: Number(e.count),
        numerator: cell(e.numerator),
        denominator: cell(e.denominator),
        window: e.window,
        before: cell(e.before),
      });
    }
  });

  it('names the miss on 3 with its lever, and none on 4', () => {
    const web = blocks.find((b) => b.app === 'web');
    expect(web?.miss).toEqual([{ n: 3, lever: 'mergeTiers.autoMerge' }]);
    expect(blocks.find((b) => b.app === 'api')?.miss).toEqual([]);
  });

  it('carries the fixed notes', () => {
    const web = blocks.find((b) => b.app === 'web');
    const api = blocks.find((b) => b.app === 'api');
    const notes = (b: typeof web, n: number) => b?.rows.find((r) => r.n === n)?.notes;
    expect(notes(web, 1)).toEqual([]); // week 14 after install: not early
    expect(notes(web, 3)).toEqual(['reverts and hotfixes, plus reopened items']);
    expect(notes(web, 5)).toEqual(['still inside 30 days']);
    expect(notes(web, 7)).toEqual(['forge-visible minutes, a floor']);
    expect(notes(api, 5)).toEqual(['early weeks']);
    expect(notes(api, 6)).toEqual(['early weeks', 'at list price, not a bill']);
    // "no release data" and "not measured" stand alone: there is no figure to call early
    expect(notes(api, 1)).toEqual([]);
    expect(notes(api, 8)).toEqual([]);
    expect(notes(api, 3)).toEqual(['reverts and hotfixes, plus reopened items']); // 3 is never "early": it has a before
  });

  it('is a pure recompute: the same inputs give the same block', () => {
    expect(weekHeartbeat(loadFixtureInput(), { week, asOf, size: 'startup', baseline })).toEqual(blocks);
  });
});

describe('delivery rules on the fixture', () => {
  it('Solo: rolling four weeks for every number, and six numbers at most (4 and 7 absent)', () => {
    const web = appHeartbeat(input, 'web', { week, asOf, size: 'solo', baseline });
    expect(web?.rows.map((r) => r.n)).toEqual([1, 2, 3, 5, 6, 8]);
    expect(web?.rows.every((r) => r.window === '4 weeks' || r.state === 'not-measured')).toBe(true);
  });

  it('no baseline: no "before" anywhere, and no miss line', () => {
    const web = appHeartbeat(input, 'web', { week, asOf, size: 'startup' });
    expect(web?.rows.every((r) => r.before === null)).toBe(true);
    expect(web?.miss).toEqual([]);
  });

  it('a baseline under another rule ID gives no "before" (same rule or none)', () => {
    const renamed = baseline.map((r) => ({ ...r, rule: r.rule.replace('.v1', '.v9') }));
    const web = appHeartbeat(input, 'web', { week, asOf, size: 'startup', baseline: renamed });
    expect(web?.rows.every((r) => r.before === null)).toBe(true);
  });

  it('"before" appears only on 3, 4 and 7, whatever the baseline holds', () => {
    const forged = [...baseline, ...[1, 2, 5, 6, 8].map((n) => ({ ...(baseline[1] as (typeof baseline)[number]), n }))];
    const web = appHeartbeat(input, 'web', { week, asOf, size: 'startup', baseline: forged as typeof baseline });
    for (const r of web?.rows ?? []) if (![3, 4, 7].includes(r.n)) expect(r.before).toBeNull();
  });

  it('speed beside stability: rows are ordered 1, 2, 3, 5, then the rest', () => {
    const web = appHeartbeat(input, 'web', { week, asOf, size: 'smb', baseline });
    expect(web?.rows.map((r) => r.n)).toEqual([...ROW_ORDER]);
  });

  it('an unknown app gives no block', () => {
    expect(appHeartbeat(input, 'nope', { week, asOf, size: 'startup' })).toBeNull();
  });

  it('a week with nothing: counts of 0, never an invented value', () => {
    const empty = appHeartbeat(input, 'web', { week: '2026-W20', asOf, size: 'startup' });
    for (const r of empty?.rows ?? []) {
      expect(r.count).toBe(0);
      expect(r.value).toBeNull();
    }
    // 4 and 7 have no reviewers in an empty week: absent
    expect(empty?.rows.map((r) => r.n)).toEqual([1, 2, 3, 5, 6, 8]);
  });
});
