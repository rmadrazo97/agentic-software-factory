// Test helper: loads the CSV fixtures in `test/fixtures/` (plain CSV, no quoting, ISO times, an
// empty cell is null). Works from src/ under Vitest and from dist/ after tsc: both sit beside test/.

import { readFileSync } from 'node:fs';
import type {
  AppFacts,
  BriefAcceptFact,
  ChangeFact,
  HealthCheckFact,
  HeartbeatInput,
  HeartbeatItem,
  PullFact,
  ReviewEventFact,
  RunFact,
} from '../proposed-contract.js';

export function fixturePath(name: string): URL {
  return new URL(`../../test/fixtures/${name}`, import.meta.url);
}

export function fixtureText(name: string): string {
  return readFileSync(fixturePath(name), 'utf8');
}

/** Rows as header → cell maps. */
export function csvRecords(name: string): Record<string, string>[] {
  const [header, ...lines] = fixtureText(name).trimEnd().split('\n');
  const cols = (header as string).split(',');
  return lines.map((l) => {
    const cells = l.split(',');
    if (cells.length !== cols.length) throw new Error(`${name}: ${cols.length} cells expected in ${JSON.stringify(l)}`);
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] as string]));
  });
}

const date = (s: string | undefined): Date | null => (s ? new Date(s) : null);
const must = (s: string | undefined): Date => {
  const d = date(s);
  if (!d || Number.isNaN(d.getTime())) throw new Error(`bad time ${JSON.stringify(s)}`);
  return d;
};
const bool = (s: string | undefined): boolean => s === 'true';
const str = (s: string | undefined): string | null => (s ? s : null);

export function loadFixtureInput(): HeartbeatInput {
  const apps: AppFacts[] = csvRecords('apps.csv').map((r) => ({
    app: r.app as string,
    firstRunAt: date(r.firstRunAt),
    releaseStep: bool(r.releaseStep),
    healthJob: bool(r.healthJob),
    flatRate: bool(r.flatRate),
    harnessReportedCost: bool(r.harnessReportedCost),
  }));
  const items: HeartbeatItem[] = csvRecords('items.csv').map((r) => ({
    key: r.key as string,
    trackerId: `T-${r.key}`,
    app: r.app as string,
    status: r.status as HeartbeatItem['status'],
    completedAt: date(r.completedAt),
    reopenedAt: r.reopenedAt ? (r.reopenedAt as string).split(';').map(must) : [],
  }));
  const runs: RunFact[] = csvRecords('runs.csv').map((r) => ({
    app: r.app as string,
    trigger: r.trigger as string,
    key: str(r.key),
    startedAt: must(r.startedAt),
    usd: Number(r.usd),
  }));
  const accepts: BriefAcceptFact[] = csvRecords('accepts.csv').map((r) => ({ key: r.key as string, at: must(r.at) }));
  const changes: ChangeFact[] = csvRecords('changes.csv').map((r) => ({
    app: r.app as string,
    prNumber: Number(r.prNumber),
    mergedAt: must(r.mergedAt),
    key: str(r.key),
    autoMerged: bool(r.autoMerged),
    revertedAt: date(r.revertedAt),
    hotfixedAt: date(r.hotfixedAt),
  }));
  const pulls: PullFact[] = csvRecords('pulls.csv').map((r) => ({
    app: r.app as string,
    prNumber: Number(r.prNumber),
    factory: bool(r.factory),
    openedAt: must(r.openedAt),
    readyAt: date(r.readyAt),
    firstHumanReviewAt: date(r.firstHumanReviewAt),
    firstHumanReviewer: str(r.firstHumanReviewer),
    mergedAt: date(r.mergedAt),
    closedAt: date(r.closedAt),
    autoMerged: bool(r.autoMerged),
  }));
  const reviews: ReviewEventFact[] = csvRecords('reviews.csv').map((r) => ({
    app: r.app as string,
    prNumber: Number(r.prNumber),
    reviewer: r.reviewer as string,
    at: must(r.at),
  }));
  const health: HealthCheckFact[] = csvRecords('health.csv').map((r) => ({
    app: r.app as string,
    at: must(r.at),
    passed: bool(r.passed),
  }));
  return { apps, items, runs, accepts, changes, pulls, reviews, health };
}

/** A seeded PRNG (mulberry32), so property tests are deterministic. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
