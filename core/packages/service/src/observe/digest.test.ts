// V4-7 acceptance (plan-v0.4 §8): a table test per heartbeat rule and per small-count window; an
// empty week renders counts of 0. Also: reverts from the mirror (number 3), "Needs you" cut to
// key, app, kind and age, refusals by check, limit failures, the export line, and no person field.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ActionOutput,
  DIGEST_REFUSAL_EVENTS,
  type DigestView,
  DigestViewSchema,
  type LogEventData,
  type LogEventName,
  type NeedsYouRow,
  type RaisedItemView,
  RING0_HEARTBEAT,
  type Run,
  type RunLogEntry,
  type WorkItem,
} from '@asf/api';
import { type ForgeCheckStatus, git } from '@asf/seams';
import { FakeClock } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Caller } from '../context.js';
import { createDigests, DIGEST_ROW_LIMIT, type DigestContext } from './digest.js';
import { heartbeatWindow } from './digest-build.js';
import { parseReverts } from './digest-reverts.js';

// ---- fixtures ----

const WEEK = '2026-W49'; // Monday 2026-11-30 to Monday 2026-12-07 (UTC)
const MON = Date.parse('2026-11-30T00:00:00Z');
const H = 60 * 60 * 1000;
const D = 24 * H;
/** A time `days` (may be fractional or negative) after Monday 00:00 of W49. */
const t = (days: number): Date => new Date(MON + days * D);
const sha = (n: number): string => n.toString(16).padStart(40, 'a');
const uuid = (prefix: string, n: number): string =>
  `${prefix}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

const STEP_ENDED: LogEventData<'step.ended'> = {
  kind: 'triage',
  state: 'ok',
  exitCode: 0,
  timedOut: false,
  turns: 1,
  reportedCostUsd: null,
  permissionDenials: 0,
  errorCode: null,
  wallMs: 10,
};

class Log {
  rows: RunLogEntry[] = [];
  private id = 1;
  add<E extends LogEventName>(
    event: E,
    at: Date,
    data: LogEventData<E>,
    cols: { workItemId?: string; runId?: string; reason?: RunLogEntry['reason'] } = {},
  ): void {
    this.rows.push({
      id: this.id++,
      at,
      event,
      data,
      workItemId: cols.workItemId ?? null,
      runId: cols.runId ?? null,
      stepId: null,
      decision: 'ok',
      reason: cols.reason ?? null,
      actor: 'service',
    } as RunLogEntry);
  }
  sorted(): RunLogEntry[] {
    return [...this.rows].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
  }
}

interface Change {
  n: number;
  accepted?: Date | null;
  opened: Date;
  merged?: Date | null;
  cost?: number;
}

/** One change's rows: accept, run start, publish, step cost, merge decision and the item's move. */
function change(log: Log, c: Change): { itemId: string; runId: string; mergeSha: string } {
  const itemId = uuid('1', c.n);
  const runId = uuid('2', c.n);
  const mergeSha = sha(c.n);
  const accepted = c.accepted === undefined ? new Date(c.opened.getTime() - 2 * H) : c.accepted;
  if (accepted !== null) {
    log.add(
      'brief.accepted',
      accepted,
      { briefId: uuid('3', c.n), version: 1, sha256: 'b'.repeat(64), acceptorId: 1001 },
      { workItemId: itemId },
    );
  }
  log.add(
    'run.created',
    new Date(c.opened.getTime() - H),
    { trigger: 'request', briefId: uuid('3', c.n) },
    { workItemId: itemId, runId },
  );
  log.add(
    'step.ended',
    new Date(c.opened.getTime() - H / 2),
    {
      kind: 'build',
      state: 'ok',
      exitCode: 0,
      timedOut: false,
      turns: 3,
      reportedCostUsd: c.cost ?? 1,
      permissionDenials: 0,
      errorCode: null,
      wallMs: 1000,
    },
    { workItemId: itemId, runId },
  );
  log.add(
    'publish.done',
    c.opened,
    { commit: sha(1000 + c.n), changedPaths: 1, prNumber: c.n },
    { workItemId: itemId, runId },
  );
  if (c.merged !== null) {
    const at = c.merged ?? new Date(c.opened.getTime() + H);
    log.add(
      'merge.decision',
      at,
      { tier: 'approve-merge', merged: true, check: 'merged', mergeSha },
      { workItemId: itemId, runId },
    );
    log.add('item.transition', at, { from: 'in_review', to: 'merged' }, { workItemId: itemId });
  }
  return { itemId, runId, mergeSha };
}

const caller = (door: Caller['door'] = 'cli'): Caller => ({
  door,
  owner: { login: 'owner', id: 1001 },
  actor: `owner:1001@${door}`,
});

interface CtxOpts {
  log: Log;
  now?: Date;
  /** An install marker: a row this long before W49's Monday (default: long ago, so not early). */
  installedDaysBefore?: number | null;
  needsYou?: ActionOutput<'needsYou'>;
  items?: WorkItem[];
  runs?: Run[];
  mirror?: { gitDir: string; sha: string } | 'fail';
  noConfig?: boolean;
  telemetry?: boolean;
  backlog?: { rows: number; oldestAt: Date | null };
  /** v0.5: `store.raisedItems`. */
  raisedItems?: RaisedItemView[];
  /** v0.5: `Forge.checks` by head SHA (absent: none), or a forge that fails. */
  checks?: Record<string, { name: string; status: ForgeCheckStatus }[]> | 'fail';
}

function makeCtx(o: CtxOpts) {
  const reads = { mirror: 0, needsYouDoors: [] as string[], rows: 0, checks: [] as string[] };
  const installed = o.installedDaysBefore === undefined ? 400 : o.installedDaysBefore;
  const all = (): RunLogEntry[] => {
    const rows = o.log.sorted();
    if (installed === null) return rows;
    return [
      {
        id: 0,
        at: t(-installed),
        event: 'config.applied',
        data: { commit: sha(9999) },
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'ok',
        reason: null,
        actor: 'service',
      } as RunLogEntry,
      ...rows,
    ];
  };
  const store = {
    digestRows: async (i: { from: Date; to: Date; events?: readonly string[]; limit?: number }) => {
      const out = all()
        .filter((r) => r.at >= i.from && r.at < i.to && (i.events === undefined || i.events.includes(r.event)))
        .slice(0, i.limit ?? DIGEST_ROW_LIMIT);
      reads.rows += out.length;
      return out;
    },
    // The SQL of `store.digestRefusals` (review M1), over the same rows.
    digestRefusals: async (i: { from: Date; to: Date }) => {
      const counts = new Map<string, number>();
      for (const r of all()) {
        if (r.at < i.from || r.at >= i.to || !(DIGEST_REFUSAL_EVENTS as readonly string[]).includes(r.event)) continue;
        const d = r.data as { check?: string; outcome?: string; count?: number };
        if (r.event === 'door.auth' && d.outcome === 'ok') continue;
        const check = r.event === 'door.auth' ? 'door-auth' : d.check;
        if (check === undefined) continue;
        counts.set(check, (counts.get(check) ?? 0) + (r.event === 'door.auth' ? (d.count ?? 1) : 1));
      }
      return [...counts].map(([check, count]) => ({ check, count }));
    },
    listLog: async (f: { workItemId?: string; runId?: string; afterId?: number; limit?: number }) =>
      [...all()]
        .sort((a, b) => a.id - b.id)
        .filter(
          (r) =>
            (f.workItemId === undefined || r.workItemId === f.workItemId) &&
            (f.runId === undefined || r.runId === f.runId) &&
            (f.afterId === undefined || r.id > f.afterId),
        )
        .slice(0, f.limit ?? 1000),
    raisedItems: async () => o.raisedItems ?? [],
    getWorkItem: async (id: string) => o.items?.find((i) => i.id === id) ?? null,
    getWorkItemByKey: async (key: string) => o.items?.find((i) => i.key === key) ?? null,
    getRun: async (id: string) => o.runs?.find((r) => r.id === id) ?? null,
    exportBacklog: async () => ({ cursor: 0, ...(o.backlog ?? { rows: 0, oldestAt: null }) }),
  };
  const forge = {
    mirror: async () => {
      reads.mirror += 1;
      if (o.mirror === 'fail' || o.mirror === undefined) throw new Error('forge down');
      return { gitDir: o.mirror.gitDir };
    },
    defaultBranch: async () => {
      if (o.mirror === 'fail' || o.mirror === undefined) throw new Error('forge down');
      return { name: 'main', sha: o.mirror.sha };
    },
    checks: async (repo: { owner: string; name: string }, head: string) => {
      reads.checks.push(`${repo.owner}/${repo.name}@${head}`);
      if (o.checks === 'fail') throw new Error('forge down');
      return o.checks?.[head] ?? [];
    },
  };
  const ctx = {
    store,
    forge,
    factory: {
      current: () =>
        o.noConfig
          ? null
          : {
              apps: { web: { repo: { owner: 'acme', name: 'web' } }, web2: { repo: { owner: 'Acme', name: 'Web' } } },
              models: { provider: 'anthropic', plan: 'seat', tiers: {} },
            },
    },
    clock: new FakeClock(o.now ?? t(6.5)),
    config: { telemetry: o.telemetry === undefined ? undefined : { enabled: o.telemetry } },
    invoker: {
      call: async (name: string, _input: unknown, c: { door: string }) => {
        expect(name).toBe('needsYou');
        reads.needsYouDoors.push(c.door);
        return o.needsYou ?? { rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };
      },
    },
    log: { info: () => {}, warn: () => {}, error: () => {} },
  } as unknown as DigestContext;
  return { digests: createDigests(ctx), reads };
}

const hb = (view: { heartbeat: { n: number; value: number | null; count: number; note?: string }[] }, n: number) => {
  const r = view.heartbeat.find((h) => h.n === n);
  if (!r) throw new Error(`no row ${n}`);
  return r;
};

// A bare repo whose `main` holds commits with chosen committer times and messages.
let repoDir = '';
async function repoWith(commits: { at: Date; message: string }[]): Promise<{ gitDir: string; sha: string }> {
  const gitDir = await mkdtemp(join(repoDir, 'r-'));
  await git(['init', '-q', '--bare', gitDir]);
  const tree = (await git(['mktree'], { gitDir, input: '' })).stdout.trim();
  let parent: string | null = null;
  for (const c of commits) {
    const date = `${Math.floor(c.at.getTime() / 1000)} +0000`;
    const args: string[] = ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', c.message];
    parent = (await git(args, { gitDir, env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })).stdout.trim();
  }
  if (parent === null) throw new Error('no commits');
  await git(['update-ref', 'refs/heads/main', parent], { gitDir });
  return { gitDir, sha: parent };
}
const revertMsg = (s: string) => `Revert "a change"\n\nThis reverts commit ${s}.\n`;

beforeAll(async () => {
  repoDir = await mkdtemp(join(tmpdir(), 'asf-digest-'));
});
afterAll(async () => {
  await rm(repoDir, { recursive: true, force: true });
});

/** Ten merged changes in W49 (so the window is the week itself and numbers are shown). */
function tenInWeek(log: Log, over: (n: number) => Partial<Change> = () => ({})): ReturnType<typeof change>[] {
  return Array.from({ length: 10 }, (_, k) => change(log, { n: k + 1, opened: t(0.5 + k * 0.4), ...over(k + 1) }));
}

// ---- tests ----

describe('digest heartbeat rules (one table per number)', () => {
  it('1 changes released: items moved to merged in the window, labelled "merged, not released"', async () => {
    const cases: { merged: number; unmerged: number; expected: number }[] = [
      { merged: 10, unmerged: 0, expected: 10 },
      { merged: 12, unmerged: 3, expected: 12 },
    ];
    for (const c of cases) {
      const log = new Log();
      for (let k = 1; k <= c.merged; k += 1) change(log, { n: k, opened: t(0.2 * k) });
      for (let k = 1; k <= c.unmerged; k += 1) change(log, { n: 100 + k, opened: t(1 + k * 0.1), merged: null });
      const v = await makeCtx({ log }).digests.build(WEEK, caller());
      expect(v.window).toMatchObject({ weeks: 1, countsOnly: false });
      expect(hb(v, 1)).toEqual({
        n: 1,
        label: 'changes released',
        value: c.expected,
        count: c.expected,
        note: 'merged, not released',
      });
    }
  });

  it('2 lead time: median hours from the first brief.accepted (else run.created) to the merge', async () => {
    const cases: { name: string; leads: (number | null)[]; expected: number | null; count: number }[] = [
      // 10 even leads 1..10 h: median (5 + 6) / 2
      { name: 'even', leads: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], expected: 5.5, count: 10 },
      // null: no brief.accepted, so run.created (merge − 2 h with the fixture's defaults)
      {
        name: 'run.created fallback',
        leads: [null, null, null, null, null, null, null, null, null, 30],
        expected: 2,
        count: 10,
      },
    ];
    for (const c of cases) {
      const log = new Log();
      c.leads.forEach((lead, k) => {
        const opened = t(1 + k * 0.3);
        const merged = new Date(opened.getTime() + H);
        change(log, {
          n: k + 1,
          opened,
          merged,
          accepted: lead === null ? null : new Date(merged.getTime() - lead * H),
        });
      });
      const v = await makeCtx({ log }).digests.build(WEEK, caller());
      expect(hb(v, 2), c.name).toEqual({
        n: 2,
        label: 'lead time, median',
        value: c.expected,
        count: c.count,
        note: 'merged, not released',
      });
    }
  });

  it('2 lead time: an acceptance before the four-week window still counts (item history, not the window)', async () => {
    const log = new Log();
    tenInWeek(log, (n) => (n === 1 ? { accepted: t(-60) } : {}));
    const v = await makeCtx({ log }).digests.build(WEEK, caller());
    expect(hb(v, 2).count).toBe(10);
    expect(hb(v, 2).value).toBe(3); // nine at 3 h (accept − 2 h, merge + 1 h), one at ~60 days
  });

  it('3 change fail rate: factory merges reverted on the default branch in the window ÷ merges', async () => {
    const cases: { name: string; commits: (ids: string[]) => { at: Date; message: string }[]; expected: number }[] = [
      { name: 'none', commits: () => [{ at: t(1), message: 'feat: x' }], expected: 0 },
      {
        name: 'two reverted, one twice',
        commits: (ids) => [
          { at: t(-40), message: 'initial' },
          { at: t(5), message: revertMsg(ids[0] as string) },
          { at: t(5.1), message: revertMsg(ids[0] as string) },
          { at: t(5.2), message: revertMsg(ids[3] as string) },
        ],
        expected: 0.2,
      },
      {
        name: 'a revert outside the window, and one of a non-factory commit, do not count',
        commits: (ids) => [
          { at: t(-40), message: revertMsg(ids[1] as string) },
          { at: t(2), message: revertMsg(sha(777)) },
          { at: t(8), message: revertMsg(ids[2] as string) },
        ],
        expected: 0,
      },
    ];
    for (const c of cases) {
      const log = new Log();
      const ids = tenInWeek(log).map((x) => x.mergeSha);
      const mirror = await repoWith(c.commits(ids));
      const { digests, reads } = makeCtx({ log, mirror });
      const v = await digests.build(WEEK, caller());
      expect(hb(v, 3), c.name).toEqual({
        n: 3,
        label: 'change fail rate',
        value: c.expected,
        count: 10,
        note: 'reverts only',
      });
      expect(reads.mirror, 'two apps on one repo: read once').toBe(1);
    }
  });

  it('3 change fail rate: not measured (null, never 0) when the mirror or the config is missing', async () => {
    for (const o of [{ mirror: 'fail' as const }, { noConfig: true }]) {
      const log = new Log();
      tenInWeek(log);
      const v = await makeCtx({ log, ...o }).digests.build(WEEK, caller());
      expect(hb(v, 3)).toMatchObject({ value: null, count: 10 });
    }
  });

  it('5 merge rate: pull requests opened in the window and merged within 30 days ÷ opened', async () => {
    const cases: { name: string; extra: (log: Log) => void; value: number; count: number }[] = [
      { name: 'all merged', extra: () => {}, value: 1, count: 10 },
      {
        name: 'one open, one merged after 31 days',
        extra: (log) => {
          change(log, { n: 50, opened: t(2), merged: null });
          change(log, { n: 51, opened: t(-20), merged: t(2) }); // opened before the window (one week)
        },
        value: 0.909,
        count: 11,
      },
      {
        name: 'a run published twice opens one pull request; one opened before the window is not counted',
        extra: (log) => {
          const r = change(log, { n: 60, opened: t(-30), merged: null });
          log.add('publish.done', t(3), { commit: sha(2060), changedPaths: 1, prNumber: 60 }, { runId: r.runId });
        },
        value: 1,
        count: 10,
      },
    ];
    for (const c of cases) {
      const log = new Log();
      tenInWeek(log);
      c.extra(log);
      const v = await makeCtx({ log }).digests.build(WEEK, caller());
      expect(hb(v, 5), c.name).toEqual({ n: 5, label: 'merge rate', value: c.value, count: c.count });
    }
  });

  it('5 merge rate: a pull request merged more than 30 days after opening is not counted as merged', async () => {
    const log = new Log();
    // Opened in W49, merged 31 days later; ten others merged quickly in the week.
    tenInWeek(log);
    const late = change(log, { n: 70, opened: t(1), merged: null });
    log.add(
      'merge.decision',
      t(32),
      { tier: 'full-review', merged: true, check: 'merged', mergeSha: sha(70) },
      { runId: late.runId, workItemId: late.itemId },
    );
    const v = await makeCtx({ log, now: t(40) }).digests.build(WEEK, caller());
    expect(hb(v, 5)).toMatchObject({ value: 0.909, count: 11 });
  });

  it('6 cost per accepted change: every step counted, failed runs and run-less steps included', async () => {
    const log = new Log();
    tenInWeek(log, () => ({ cost: 2 }));
    change(log, { n: 80, opened: t(3), merged: null, cost: 5 }); // a run that never merged
    log.add('step.ended', t(4), {
      kind: 'triage',
      state: 'ok',
      exitCode: 0,
      timedOut: false,
      turns: 1,
      reportedCostUsd: 0.5,
      permissionDenials: 0,
      errorCode: null,
      wallMs: 10,
    });
    log.add('step.ended', t(4.1), {
      kind: 'triage',
      state: 'failed',
      exitCode: 1,
      timedOut: false,
      turns: null,
      reportedCostUsd: null,
      permissionDenials: 0,
      errorCode: 'crash',
      wallMs: 10,
    });
    const v = await makeCtx({ log }).digests.build(WEEK, caller());
    expect(hb(v, 6)).toEqual({
      n: 6,
      label: 'model cost per accepted change',
      value: 2.55, // (10 × 2 + 5 + 0.5) / 10
      count: 10,
      note: 'harness-reported, at list price, not a bill',
    });
  });

  it('8 health-gate trips: "not measured"; 4 and 7 are never rows; the order is ring 0’s', async () => {
    const log = new Log();
    tenInWeek(log);
    const v = await makeCtx({ log }).digests.build(WEEK, caller());
    expect(v.heartbeat.map((h) => h.n)).toEqual([...RING0_HEARTBEAT]);
    expect(hb(v, 8)).toEqual({ n: 8, label: 'health-gate trips', value: null, count: 0, note: 'not measured' });
  });
});

describe('digest small-count windows', () => {
  const cases: {
    name: string;
    inWeek: number;
    before: number;
    weeks: 1 | 4;
    countsOnly: boolean;
    count1: number;
  }[] = [
    { name: '10 in the week: the week', inWeek: 10, before: 5, weeks: 1, countsOnly: false, count1: 10 },
    {
      name: '9 in the week, 10 in four weeks: four weeks',
      inWeek: 9,
      before: 1,
      weeks: 4,
      countsOnly: false,
      count1: 10,
    },
    { name: '5 in the week, 4 before: counts only', inWeek: 5, before: 4, weeks: 4, countsOnly: true, count1: 9 },
    { name: 'merges older than four weeks do not count', inWeek: 3, before: 0, weeks: 4, countsOnly: true, count1: 3 },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const log = new Log();
      for (let k = 0; k < c.inWeek; k += 1) change(log, { n: k + 1, opened: t(0.3 + k * 0.5) });
      for (let k = 0; k < c.before; k += 1) change(log, { n: 200 + k, opened: t(-20 + k) });
      // Older than the four weeks: never in any window.
      change(log, { n: 300, opened: t(-30) });
      const v = await makeCtx({ log, mirror: await repoWith([{ at: t(-50), message: 'initial' }]) }).digests.build(
        WEEK,
        caller(),
      );
      expect(v.window).toMatchObject({ week: WEEK, weeks: c.weeks, countsOnly: c.countsOnly });
      expect(hb(v, 1).count).toBe(c.count1);
      if (c.countsOnly) expect(v.heartbeat.every((h) => h.value === null)).toBe(true);
      else expect(hb(v, 1).value).toBe(c.count1);
    });
  }

  it('heartbeatWindow alone: the week bounds and the four-week start', () => {
    const w = heartbeatWindow(WEEK, [], false);
    expect(w).toEqual({
      week: WEEK,
      start: '2026-11-30T00:00:00.000Z',
      end: '2026-12-07T00:00:00.000Z',
      weeks: 4,
      countsOnly: true,
      early: false,
      from: new Date('2026-11-09T00:00:00.000Z'),
    });
  });

  it('early weeks: the install week and the three after it', async () => {
    const cases: { installedDaysBefore: number | null; early: boolean }[] = [
      { installedDaysBefore: null, early: true }, // nothing logged before the week
      { installedDaysBefore: -2, early: true }, // installed this week
      { installedDaysBefore: 20, early: true }, // W46: this is week four
      { installedDaysBefore: 22, early: false }, // W45: this is week five
    ];
    for (const c of cases) {
      const v = await makeCtx({ log: new Log(), installedDaysBefore: c.installedDaysBefore }).digests.build(
        WEEK,
        caller(),
      );
      expect(v.window.early, String(c.installedDaysBefore)).toBe(c.early);
    }
  });
});

describe('digest below the block', () => {
  it('an empty week renders counts of 0, no rows, and reads nothing from the forge', async () => {
    const { digests, reads } = makeCtx({ log: new Log(), mirror: 'fail' });
    const v = await digests.build(WEEK, caller());
    expect(v.heartbeat.map((h) => [h.n, h.count, h.value])).toEqual([
      [1, 0, null],
      [2, 0, null],
      [3, 0, null],
      [5, 0, null],
      [6, 0, null],
      [8, 0, null],
    ]);
    expect(v).toMatchObject({
      window: { weeks: 4, countsOnly: true },
      needsYou: [],
      needsYouMore: 0,
      limitFailures: [],
      refusals: [],
      unverified: 0,
      export: { on: false, backlog: 0, oldestAgeSeconds: null },
    });
    expect(reads.mirror).toBe(0);
    expect(DigestViewSchema.safeParse(v).success).toBe(true);
  });

  it('"Needs you": three rows of key, app, kind and age, the rest a count; never a title', async () => {
    const title = 'SECRET-TITLE canary';
    const rows: NeedsYouRow[] = [
      {
        kind: 'brief',
        id: 'brief:ASF-1:1',
        key: 'ASF-1',
        app: 'web',
        title,
        route: 'brief',
        acceptable: true,
        version: 1,
        acceptanceCount: 2,
        questionCount: 0,
        expiresAt: '2026-12-10T00:00:00.000Z',
      },
      {
        kind: 'failed-triage',
        id: 'failed-triage:ASF-2',
        key: 'ASF-2',
        app: 'web',
        reason: 'harness',
      },
      {
        kind: 'session-branch',
        id: 'session-branch:web:feature/x',
        app: 'web',
        key: null,
        branch: 'feature/x',
        branchUrl: 'https://github.com/acme/web/tree/feature/x',
      },
      { kind: 'failed-triage', id: 'failed-triage:ASF-4', key: 'ASF-4', app: 'web', reason: 'harness' },
    ] as NeedsYouRow[];
    const item = (key: string, updatedAt: Date) =>
      ({ id: uuid('5', Number(key.slice(4))), key, updatedAt }) as WorkItem;
    const { digests, reads } = makeCtx({
      log: new Log(),
      now: t(6.5),
      needsYou: { rows, briefsTotal: 3, openSessionPrs: 0, forgeUnavailable: false },
      items: [item('ASF-1', t(1)), item('ASF-2', t(6.4))],
    });
    const v = await digests.build(WEEK, caller('slack'));
    expect(reads.needsYouDoors).toEqual(['slack']);
    expect(v.needsYou).toEqual([
      { key: 'ASF-1', app: 'web', kind: 'brief', ageDays: 5 },
      { key: 'ASF-2', app: 'web', kind: 'failed-triage', ageDays: 0 },
      { key: null, app: 'web', kind: 'session-branch', ageDays: 0 },
    ]);
    expect(v.needsYouMore).toBe(3); // one more row, two more briefs beyond the action's own rows
    expect(JSON.stringify(v)).not.toContain('SECRET');
  });

  it('refusals by check (most first); door.auth ok is not a refusal; only the week counts', async () => {
    const log = new Log();
    log.add('request.refused', t(1), { requesterId: 4242, check: 'not-owner' });
    log.add('request.refused', t(2), { requesterId: null, check: 'not-owner' });
    log.add('brief.refused', t(2), { check: 'stale-version' });
    log.add('run.start_refused', t(3), { check: 'sandbox-refused', rules: [] });
    log.add('publish.refused', t(3), { check: 'hidden-text', paths: 1 });
    log.add('handover.refused', t(3), { check: 'forbidden-path', sessionPr: 4, paths: 1 });
    log.add('pack.refused', t(3), { check: 'hash' });
    log.add('door.auth', t(4), { door: 'mcp', outcome: 'bad-token' });
    log.add('door.auth', t(4), { door: 'mcp', outcome: 'not-owner' });
    log.add('door.auth', t(4), { door: 'mcp', outcome: 'ok' });
    log.add('brief.refused', t(-2), { check: 'expired' }); // last week
    const v = await makeCtx({ log }).digests.build(WEEK, caller());
    expect(v.refusals[0]).toEqual({ check: 'door-auth', count: 2 });
    expect(v.refusals[1]).toEqual({ check: 'not-owner', count: 2 });
    expect(v.refusals.map((r) => r.check).sort()).toEqual(
      ['door-auth', 'forbidden-path', 'hash', 'hidden-text', 'not-owner', 'sandbox-refused', 'stale-version'].sort(),
    );
    expect(JSON.stringify(v)).not.toContain('4242');
  });

  it('runs failed at a limit in the week, with their branch', async () => {
    const log = new Log();
    const fail = (n: number, at: Date, reason: RunLogEntry['reason']) =>
      log.add(
        'run.transition',
        at,
        { from: 'running', to: 'failed', waitKind: null },
        { runId: uuid('2', n), workItemId: uuid('1', n), reason },
      );
    fail(1, t(1), 'limit');
    fail(2, t(2), 'checks');
    fail(3, t(-1), 'limit'); // last week
    fail(4, t(3), 'limit');
    const run = (n: number, branch: string) =>
      ({ id: uuid('2', n), workItemId: uuid('1', n), app: 'web', branch }) as Run;
    const item = (n: number) => ({ id: uuid('1', n), key: `ASF-${n}` }) as WorkItem;
    const v = await makeCtx({
      log,
      runs: [run(1, 'factory/ASF-1'), run(3, 'factory/ASF-3'), run(4, 'bad branch name')],
      items: [item(1), item(3), item(4)],
    }).digests.build(WEEK, caller());
    expect(v.limitFailures).toEqual([
      { key: 'ASF-1', app: 'web', branch: 'factory/ASF-1' },
      { key: 'ASF-4', app: 'web', branch: null },
    ]);
  });

  it('the export line: on, the backlog and the oldest row’s age; unverified is 0', async () => {
    const v = await makeCtx({
      log: new Log(),
      now: t(6.5),
      telemetry: true,
      backlog: { rows: 42, oldestAt: new Date(t(6.5).getTime() - 3600_000) },
    }).digests.build(WEEK, caller());
    expect(v.export).toEqual({ on: true, backlog: 42, oldestAgeSeconds: 3600 });
    expect(v.unverified).toBe(0);
  });

  it('every door gets the same view, and no person field leaves (strict schema, no ID or login)', async () => {
    const log = new Log();
    tenInWeek(log);
    const views: DigestView[] = [];
    for (const door of ['cli', 'mcp', 'slack'] as const) {
      views.push(
        await makeCtx({ log, mirror: await repoWith([{ at: t(1), message: 'x' }]) }).digests.build(WEEK, caller(door)),
      );
    }
    expect(views[1]).toEqual(views[0]);
    expect(views[2]).toEqual(views[0]);
    const text = JSON.stringify(views[0]);
    for (const banned of ['owner', '1001', 'requester', 'actor', 'acceptor', 'reviewer', 'title']) {
      expect(text).not.toContain(banned);
    }
    expect(() => DigestViewSchema.parse({ ...views[0], requesterId: 1 })).toThrow();
  });

  it('refuses rather than guess when the window holds more heartbeat rows than one read returns', async () => {
    const log = new Log();
    for (let k = 0; k < DIGEST_ROW_LIMIT; k += 1) log.add('step.ended', t(1), STEP_ENDED);
    await expect(makeCtx({ log }).digests.build(WEEK, caller())).rejects.toThrow(/too many/);
  });

  it('review M1: a refusal flood past the row limit neither breaks the digest nor is read as rows', async () => {
    const log = new Log();
    for (let k = 0; k < DIGEST_ROW_LIMIT + 10; k += 1)
      log.add('door.auth', t(1), { door: 'mcp', outcome: 'bad-origin' });
    log.add('door.auth', t(2), { door: 'mcp', outcome: 'no-token', count: 70_000 }); // one coalesced row
    log.add('brief.refused', t(2), { check: 'expired' });
    const { digests, reads } = makeCtx({ log });
    const v = await digests.build(WEEK, caller());
    expect(v.refusals).toEqual([
      { check: 'door-auth', count: DIGEST_ROW_LIMIT + 10 + 70_000 },
      { check: 'expired', count: 1 },
    ]);
    expect(reads.rows).toBeLessThan(10);
  });
});

describe('parseReverts', () => {
  it('takes only the reverted SHA, in the window, one per line in the message', () => {
    const a = sha(1);
    const b = 'c'.repeat(64);
    const rec = (at: Date, body: string) => `${Math.floor(at.getTime() / 1000)}\n${body}`;
    const out = parseReverts(
      [
        rec(t(1), `Revert two\n\nThis reverts commit ${a}.\nThis reverts commit ${b}.`),
        rec(t(1), 'This reverts commit 1234.'), // not a SHA
        rec(t(9), `This reverts commit ${a}.`), // after the window
        rec(t(2), `this reverts commit ${a}.`), // not git's text
      ].join('\0'),
      t(0),
      t(7),
    );
    expect(out).toEqual([
      { reverted: a, at: new Date(Math.floor(t(1).getTime() / 1000) * 1000) },
      { reverted: b, at: new Date(Math.floor(t(1).getTime() / 1000) * 1000) },
    ]);
  });
});
