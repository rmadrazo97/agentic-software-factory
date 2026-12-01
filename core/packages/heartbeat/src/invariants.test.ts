// inv-74: the heartbeat has at most eight numbers, each with its count, the same rule on both
// sides, and no per-person row (delivery). Property test on random weeks (seeded, so deterministic):
// under three reviewers 4 and 7 are absent; the output schema has no person key.

import { describe, expect, it } from 'vitest';
import type { HeartbeatInput, HeartbeatNumber, TeamSize } from './proposed-contract.js';
import { HEARTBEAT_NUMBERS, ROW_NOTES, ROW_STATES, ROW_UNITS, TEAM_SIZES } from './proposed-contract.js';
import { renderHeartbeat } from './render.js';
import { BEFORE_NUMBERS, RULES } from './rules.js';
import { beforeFrom, MIN_REVIEWERS, series } from './series.js';
import { rng } from './testing/fixtures.js';
import { addWeeks, WEEK_MS, weekStart, windowEnding } from './time.js';
import { MIN_EVENTS, ROW_ORDER, weekHeartbeat } from './week.js';

const WEEK = '2026-W50';
const asOf = new Date(weekStart(WEEK).getTime() + WEEK_MS + 2 * 86_400_000);

/** Every key an output object may hold. Nothing that names, or is keyed by, a person. */
const ALLOWED_KEYS = new Set([
  'app',
  'week',
  'rows',
  'miss',
  'n',
  'label',
  'state',
  'unit',
  'value',
  'count',
  'totals',
  'numerator',
  'denominator',
  'window',
  'before',
  'notes',
  'lever',
  'variant',
  'rule',
]);

function keysOf(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) keysOf(x, out);
  else if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      keysOf(x, out);
    }
  }
  return out;
}

function person(i: number): string {
  return `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
}

/** A random history of 8 weeks around WEEK, 1 to 3 apps, a reviewer pool of 1 to 5 people. */
function randomInput(seed: number): HeartbeatInput {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const span = 8 * WEEK_MS;
  const start = weekStart(addWeeks(WEEK, -7)).getTime();
  const at = (): Date => new Date(start + Math.floor(r() * span));
  const apps = ['a', 'b', 'c'].slice(0, 1 + Math.floor(r() * 3));
  const pool = Array.from({ length: 1 + Math.floor(r() * 5) }, (_, i) => person(i + 1));
  const density = r() * 40; // some weeks sparse, some busy
  const input: HeartbeatInput = {
    apps: apps.map((app) => ({
      app,
      firstRunAt: r() < 0.2 ? null : new Date(start - Math.floor(r() * 20) * WEEK_MS),
      releaseStep: r() < 0.7,
      healthJob: r() < 0.6,
      flatRate: r() < 0.3,
      harnessReportedCost: r() < 0.2,
    })),
    items: [],
    runs: [],
    accepts: [],
    changes: [],
    pulls: [],
    reviews: [],
    health: [],
  };
  let key = 1;
  let pr = 1;
  for (let i = 0; i < density * 8; i++) {
    const app = pick(apps);
    const k = `GH-${key++}`;
    const done = at();
    const completed = r() < 0.6;
    input.items.push({
      key: k,
      trackerId: String(key),
      app,
      status: completed ? 'completed' : pick(['open', 'merged', 'cancelled'] as const),
      completedAt: completed ? done : null,
      reopenedAt: r() < 0.1 ? [at()] : [],
    });
    if (r() < 0.8) input.accepts.push({ key: k, at: new Date(done.getTime() - Math.floor(r() * 10 * 86_400_000)) });
    input.runs.push({
      app,
      trigger: pick(['request', 'ci-failure', 'replay', 'schedule']),
      key: r() < 0.8 ? k : null,
      startedAt: at(),
      usd: Math.round(r() * 500) / 100,
    });
    const merged = at();
    input.changes.push({
      app,
      prNumber: pr,
      mergedAt: merged,
      key: r() < 0.6 ? k : null,
      autoMerged: r() < 0.1,
      revertedAt: r() < 0.1 ? new Date(merged.getTime() + 86_400_000) : null,
      hotfixedAt: r() < 0.05 ? new Date(merged.getTime() + 86_400_000) : null,
    });
    const opened = at();
    const ready = r() < 0.8 ? new Date(opened.getTime() + Math.floor(r() * 3_600_000)) : null;
    const reviewed = ready && r() < 0.7 ? new Date(ready.getTime() + Math.floor(r() * 30 * 3_600_000)) : null;
    input.pulls.push({
      app,
      prNumber: pr,
      factory: r() < 0.7,
      openedAt: opened,
      readyAt: ready,
      firstHumanReviewAt: reviewed,
      firstHumanReviewer: reviewed ? pick(pool) : null,
      mergedAt: r() < 0.6 ? new Date(opened.getTime() + Math.floor(r() * 40 * 86_400_000)) : null,
      closedAt: r() < 0.2 ? at() : null,
      autoMerged: r() < 0.1,
    });
    if (reviewed) {
      for (let j = 0; j < 1 + Math.floor(r() * 4); j++) {
        input.reviews.push({
          app,
          prNumber: pr,
          reviewer: pick(pool),
          at: new Date(reviewed.getTime() + Math.floor(r() * 40) * 60_000),
        });
      }
    }
    input.health.push({ app, at: at(), passed: r() < 0.8 });
    pr += 1;
  }
  return input;
}

describe('inv-74 on random weeks', () => {
  const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

  it.each(SEEDS)('seed %i: cap, counts, three reviewers, speed with stability, no person', (seed) => {
    const input = randomInput(seed);
    const size: TeamSize = TEAM_SIZES[seed % 3] as TeamSize;
    const baseline = series(input, { from: addWeeks(WEEK, -7), to: addWeeks(WEEK, -2), asOf, phase: 'baseline' });
    const blocks = weekHeartbeat(input, { week: WEEK, asOf, size, baseline });
    const people = new Set([...input.reviews.map((e) => e.reviewer), ...input.pulls.map((p) => p.firstHumanReviewer)]);

    for (const b of blocks) {
      const facts = input.apps.find((a) => a.app === b.app);
      expect(b.rows.length).toBeLessThanOrEqual(size === 'solo' ? 6 : 8);
      // order and uniqueness
      const ns = b.rows.map((r) => r.n);
      expect(ns).toEqual(ROW_ORDER.filter((n) => ns.includes(n)));
      // speed never without stability
      if (ns.some((n) => n === 1 || n === 2 || n === 5)) expect(ns).toContain(3);
      for (const r of b.rows) {
        expect(HEARTBEAT_NUMBERS).toContain(r.n);
        expect(ROW_STATES).toContain(r.state);
        expect(ROW_UNITS).toContain(r.unit);
        for (const note of r.notes) expect(ROW_NOTES).toContain(note);
        // each with its count
        expect(Number.isInteger(r.count) && r.count >= 0).toBe(true);
        if (r.state === 'value') expect(r.count).toBeGreaterThanOrEqual(MIN_EVENTS);
        if (r.state !== 'value') expect(r.value).toBeNull();
        if (r.before !== null) expect(BEFORE_NUMBERS).toContain(r.n);
        if (r.before !== null) expect(r.before).toBe(beforeFrom(baseline, b.app, r.n));
        if ((r.n === 1 || r.n === 2) && !facts?.releaseStep) expect(r.state).toBe('no-release-data');
        if (r.n === 8 && !facts?.healthJob) expect(r.state).toBe('not-measured');
        // under three reviewers 4 and 7 are absent
        if (r.n === 4 || r.n === 7) {
          expect(size).not.toBe('solo');
          const weeks = r.window === 'week' ? 1 : 4;
          const raw = RULES[r.n]({ input, app: b.app, window: windowEnding(WEEK, weeks), asOf, phase: 'install' });
          expect(raw.reviewers ?? 0).toBeGreaterThanOrEqual(MIN_REVIEWERS);
        }
      }
      for (const n of [4, 7] as HeartbeatNumber[]) {
        if (ns.includes(n)) continue;
        // absent only for a reason: Solo, or under three reviewers in every window it could use
        if (size === 'solo') continue;
        const reviewers = [1, 4].map(
          (w) => RULES[n]({ input, app: b.app, window: windowEnding(WEEK, w), asOf, phase: 'install' }).reviewers ?? 0,
        );
        expect(reviewers.some((x) => x < MIN_REVIEWERS)).toBe(true);
      }
    }

    // no person key, and no person ID anywhere in the block or its text
    for (const k of keysOf(blocks)) expect(ALLOWED_KEYS).toContain(k);
    for (const k of keysOf(baseline)) expect(ALLOWED_KEYS).toContain(k);
    const text =
      JSON.stringify(blocks) + renderHeartbeat(blocks, { readableApps: new Set(['a', 'b', 'c']) }).join('\n');
    for (const p of people) if (p) expect(text).not.toContain(p);
    expect(JSON.stringify(baseline)).not.toMatch(/00000000-0000-4000-8000/);
  });

  it('the random weeks reach both sides of every rule they test', () => {
    const seen = new Set<string>();
    for (const seed of SEEDS) {
      const input = randomInput(seed);
      const size = TEAM_SIZES[seed % 3] as TeamSize;
      const baseline = series(input, { from: addWeeks(WEEK, -7), to: addWeeks(WEEK, -2), asOf, phase: 'baseline' });
      for (const b of weekHeartbeat(input, { week: WEEK, asOf, size, baseline })) {
        const ns = b.rows.map((r) => r.n);
        if (size !== 'solo') seen.add(ns.includes(4) ? '4 shown' : '4 hidden');
        if (size !== 'solo') seen.add(ns.includes(7) ? '7 shown' : '7 hidden');
        for (const r of b.rows) seen.add(`${r.state} ${r.window}`);
        if (b.rows.some((r) => r.before !== null)) seen.add('before');
        if (b.miss.length > 0) seen.add('miss');
      }
    }
    for (const s of [
      '4 shown',
      '4 hidden',
      '7 shown',
      '7 hidden',
      'value week',
      'value 4 weeks',
      'counts-only 4 weeks',
    ]) {
      expect(seen).toContain(s);
    }
    expect(seen).toContain('before');
  });

  it.each(SEEDS.slice(0, 50))('seed %i: the same rule on both sides (no items: baseline = install)', (seed) => {
    const input = { ...randomInput(seed), items: [] };
    const range = { from: addWeeks(WEEK, -7), to: WEEK, asOf };
    const before = series(input, { ...range, phase: 'baseline' });
    const after = series(input, { ...range, phase: 'install' }).filter((r) => BEFORE_NUMBERS.includes(r.n));
    expect(before).toEqual(after);
  });
});
