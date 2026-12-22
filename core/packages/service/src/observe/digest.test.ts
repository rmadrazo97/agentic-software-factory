// V4-7 acceptance (plan-v0.4 §8): a table test per heartbeat rule and per small-count window; an
// empty week renders counts of 0. Also: reverts from the mirror (number 3), "Needs you" cut to
// key, app, kind and age, refusals by check, limit failures, the export line, and no person field.
// V5-9 acceptance (plan-v0.5 §8): table tests for number 8 ("not measured" with no check), raised
// per agent and `unverified`, and the auto-merge block.
// V1 plan O1 (item 9): the three numbers of the Results page, from each merged request's own log.
// Dashboard PRD 8.1: the strict week's raw counts and sums per app, each part omitted on its own.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ActionOutput,
  type AutoMergeBlocker,
  type BriefUndo,
  CURATOR_AGENT,
  DIGEST_DASHBOARD_ROWS_MAX,
  DIGEST_REFUSAL_EVENTS,
  type DigestView,
  DigestViewSchema,
  HEARTBEAT_NOTES,
  type LogEventData,
  type LogEventName,
  type NeedsYouRow,
  type RaisedItemView,
  RING0_HEARTBEAT,
  type Run,
  type RunLogEntry,
  type WorkItem,
} from '@asf/api';
import { type ForgeCheckStatus, type ForgeReviewEvent, git } from '@asf/seams';
import { FakeClock } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Caller } from '../context.js';
import { createDigests, DIGEST_ROW_LIMIT, type DigestContext, NEEDS_YOU_REUSE_MS } from './digest.js';
import { autoMergeBlock, autoMergeRuns } from './digest-automerge.js';
import { heartbeatWindow, MERGED_OVER_RED_NOTE, raisedBlock, requestEffort } from './digest-build.js';
import { HEALTH_PRS_MAX, healthCandidates, healthReading } from './digest-health.js';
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
    cols: { workItemId?: string; runId?: string; reason?: RunLogEntry['reason']; actor?: RunLogEntry['actor'] } = {},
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
      actor: cols.actor ?? 'service',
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
  raisedItems?: RaisedItemView[] | 'fail';
  /** v0.5: `Forge.checks` by head SHA (absent: none), or a forge that fails. */
  checks?: Record<string, { name: string; status: ForgeCheckStatus }[]> | 'fail';
  /** V1: a team's config (`levels`); absent: Solo, one owner. */
  team?: boolean;
  /** V1: whether a log page after the first fails now. */
  laterPageFails?: () => boolean;
  /** V1: `Forge.reviewEvents` by pull request (absent: none), or a forge that fails. */
  reviewEvents?: ((pr: number) => ForgeReviewEvent[]) | 'fail';
  /** Dashboard PRD 8.1: `store.mergedUndos` (absent: none), or a store that fails. */
  undos?: { key: string; undo: BriefUndo }[] | 'fail';
  /** Dashboard PRD 8.1: the runs `store.getRun` fails for. */
  runsFail?: string[];
  /** Dashboard PRD 8.1: a store with the batched run and item reads, each call's IDs recorded here. */
  runBatches?: string[][];
  itemBatches?: string[][];
  /** The warnings logged, by event and fields. */
  warns?: [string, unknown][];
  /** Review 2026-12-18: the `needsYou` answer per call (absent: `needsYou` at once). */
  invoke?: (door: string) => Promise<ActionOutput<'needsYou'>>;
  /** Review 2026-12-18: `DigestOptions.needsYouReuseMs`. */
  needsYouReuseMs?: number;
}

function makeCtx(o: CtxOpts) {
  const reads = {
    mirror: 0,
    needsYouDoors: [] as string[],
    rows: 0,
    checks: [] as string[],
    reviewEvents: 0,
    laterPages: 0,
  };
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
    listLog: async (f: { workItemId?: string; runId?: string; afterId?: number; limit?: number }) => {
      if (f.afterId !== undefined) {
        reads.laterPages += 1;
        if (o.laterPageFails?.()) throw new Error('store down');
      }
      return [...all()]
        .sort((a, b) => a.id - b.id)
        .filter(
          (r) =>
            (f.workItemId === undefined || r.workItemId === f.workItemId) &&
            (f.runId === undefined || r.runId === f.runId) &&
            (f.afterId === undefined || r.id > f.afterId),
        )
        .slice(0, f.limit ?? 1000);
    },
    raisedItems: async () => {
      if (o.raisedItems === 'fail') throw new Error('store: not built');
      return o.raisedItems ?? [];
    },
    getWorkItem: async (id: string) => o.items?.find((i) => i.id === id) ?? null,
    getWorkItemByKey: async (key: string) => o.items?.find((i) => i.key === key) ?? null,
    getRun: async (id: string) => {
      if (o.runsFail?.includes(id)) throw new Error('store down');
      return o.runs?.find((r) => r.id === id) ?? null;
    },
    ...(o.runBatches && {
      getRuns: async (ids: string[]) => {
        o.runBatches?.push([...ids].sort());
        return (o.runs ?? []).filter((r) => ids.includes(r.id));
      },
    }),
    ...(o.itemBatches && {
      getWorkItems: async (ids: string[]) => {
        o.itemBatches?.push([...ids].sort());
        return (o.items ?? []).filter((i) => ids.includes(i.id));
      },
    }),
    mergedUndos: async () => {
      if (o.undos === 'fail') throw new Error('store down');
      return o.undos ?? [];
    },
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
    reviewEvents: async (_repo: unknown, pr: number) => {
      reads.reviewEvents += 1;
      if (o.reviewEvents === 'fail') throw new Error('forge down');
      return o.reviewEvents?.(pr) ?? [];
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
              policy: o.team ? { levels: { ship: ['ann'], build: ['bo'], propose: [] } } : {},
            },
    },
    clock: new FakeClock(o.now ?? t(6.5)),
    config: { telemetry: o.telemetry === undefined ? undefined : { enabled: o.telemetry } },
    invoker: {
      call: async (name: string, _input: unknown, c: { door: string }) => {
        expect(name).toBe('needsYou');
        reads.needsYouDoors.push(c.door);
        if (o.invoke) return o.invoke(c.door);
        return o.needsYou ?? { rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };
      },
    },
    log: { info: () => {}, warn: (e: string, f: unknown) => o.warns?.push([e, f]), error: () => {} },
  } as unknown as DigestContext;
  // The v0.8 fields have their own tests (`digest-launch.test.ts`).
  const options = { launch: false, ...(o.needsYouReuseMs === undefined ? {} : { needsYouReuseMs: o.needsYouReuseMs }) };
  return { digests: createDigests(ctx, options), reads, clock: ctx.clock as FakeClock };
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
      mergedInWeek: 0,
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
    expect(reads.checks).toEqual([]);
    expect(v).toMatchObject({ raised: [], autoMerge: { would: 0, total: 0, byBlocker: [], laterChanged: 0 } });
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

  it('context pull request split (3.7): a context-pr row is listed, as old as its wait, never its item', async () => {
    const rows = [
      {
        kind: 'context-pr',
        id: `context-pr:${uuid('6', 1)}:open`,
        key: 'ASF-1',
        app: 'web',
        runId: uuid('6', 1),
        state: 'open',
        prNumber: 9,
        prUrl: 'https://github.com/acme/web/pull/9',
        codePrNumber: 7,
        since: t(2).toISOString(),
      },
    ] as NeedsYouRow[];
    const { digests } = makeCtx({
      log: new Log(),
      now: t(6.5),
      needsYou: { rows, briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false },
      items: [{ id: uuid('5', 1), key: 'ASF-1', updatedAt: t(0.5) } as WorkItem],
    });
    const v = await digests.build(WEEK, caller('slack'));
    expect(v.needsYou).toEqual([{ key: 'ASF-1', app: 'web', kind: 'context-pr', ageDays: 4 }]);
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

  it('review 2026-12-18: concurrent builds share one needs-you sweep, and each view is what its own sweep gives', async () => {
    const log = new Log();
    tenInWeek(log);
    const out: ActionOutput<'needsYou'> = {
      rows: [{ kind: 'failed-triage', id: 'failed-triage:ASF-2', key: 'ASF-2', app: 'web', reason: 'harness' }],
      briefsTotal: 0,
      openSessionPrs: 0,
      forgeUnavailable: false,
    } as ActionOutput<'needsYou'>;
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const { digests, reads } = makeCtx({
      log,
      needsYouReuseMs: 0,
      invoke: async () => {
        await held;
        return out;
      },
    });
    const both = Promise.all([digests.build(WEEK, caller()), digests.build('2026-W48', caller())]);
    await new Promise((r) => setTimeout(r, 20));
    release();
    const [a, b] = await both;
    expect(reads.needsYouDoors).toEqual(['cli']);
    // The same views as builds that each ran their own sweep.
    const alone = (week: string) => makeCtx({ log, needsYou: out }).digests.build(week, caller());
    expect(a).toEqual(await alone(WEEK));
    expect(b).toEqual(await alone('2026-W48'));
    // Reuse 0: a build after the sweep ended reads again.
    await digests.build(WEEK, caller());
    expect(reads.needsYouDoors).toEqual(['cli', 'cli']);
  });

  it('review 2026-12-18: a sweep is reused only within the window, only for its door, and never when it failed', async () => {
    let fail = true;
    const { digests, reads, clock } = makeCtx({
      log: new Log(),
      invoke: async () => {
        if (fail) throw new Error('forge down');
        return { rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false };
      },
    });
    await expect(digests.build(WEEK, caller())).rejects.toThrow('forge down');
    fail = false;
    await digests.build(WEEK, caller()); // the failure was not kept
    await digests.build('2026-W48', caller()); // within the window: reused
    await digests.build(WEEK, caller('slack')); // another door: its own sweep
    expect(reads.needsYouDoors).toEqual(['cli', 'cli', 'slack']);
    clock.advance(NEEDS_YOU_REUSE_MS);
    await digests.build(WEEK, caller());
    expect(reads.needsYouDoors).toEqual(['cli', 'cli', 'slack', 'cli']);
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

// ---- v0.5 (V5-9): number 8, raised per agent, the auto-merge report ----

const FINAL = sha(500);
const EARLIER = sha(501);
const CH = (status: ForgeCheckStatus) => [
  { name: 'build', status: 'success' as const },
  { name: 'code-health', status },
];
/** A run that ends at `at` (`to`), with its pull request at `head`. */
function endedRun(log: Log, n: number, at: Date, to: 'done' | 'failed' | 'cancelled' = 'done'): void {
  log.add(
    'run.transition',
    at,
    { from: 'waiting', to, waitKind: null },
    { runId: uuid('2', n), workItemId: uuid('1', n) },
  );
}
const runRec = (n: number, headSha: string | null = FINAL, prNumber: number | null = n, app = 'web') =>
  ({ id: uuid('2', n), workItemId: uuid('1', n), app, prNumber, headSha }) as Run;

describe('digest number 8, health-gate trips (v0.5 3.4 step 5)', () => {
  const cases: {
    name: string;
    checks: { name: string; status: ForgeCheckStatus }[];
    row: { value: number | null; count: number; note?: string };
  }[] = [
    {
      name: 'no code-health check',
      checks: [{ name: 'build', status: 'failure' }],
      row: { value: null, count: 0, note: 'not measured' },
    },
    { name: 'success', checks: CH('success'), row: { value: 0, count: 0 } },
    { name: 'pending', checks: CH('pending'), row: { value: 0, count: 0 } },
    { name: 'neutral', checks: CH('neutral'), row: { value: 0, count: 0 } },
    { name: 'failure', checks: CH('failure'), row: { value: 1, count: 1 } },
  ];
  for (const c of cases) {
    it(`a run's final head with ${c.name}`, async () => {
      const log = new Log();
      tenInWeek(log);
      endedRun(log, 101, t(2), 'failed');
      const { digests, reads } = makeCtx({ log, runs: [runRec(101)], checks: { [FINAL]: c.checks } });
      const v = await digests.build(WEEK, caller());
      expect(hb(v, 8)).toEqual({ n: 8, label: 'health-gate trips', ...c.row });
      expect(reads.checks).toEqual([`acme/web@${FINAL}`]);
    });
  }

  it('only the final head counts: an earlier head’s failure and re-runs add no trip', async () => {
    const log = new Log();
    tenInWeek(log);
    endedRun(log, 101, t(2));
    endedRun(log, 102, t(3));
    const { digests, reads } = makeCtx({
      log,
      runs: [runRec(101), runRec(102, sha(502))],
      checks: { [EARLIER]: CH('failure'), [FINAL]: CH('success'), [sha(502)]: CH('failure') },
    });
    const v = await digests.build(WEEK, caller());
    expect(hb(v, 8)).toMatchObject({ value: 1, count: 1 });
    expect(reads.checks).not.toContain(`acme/web@${EARLIER}`);
  });

  it('context auto-merge: a curator run’s own pull request is never a trip, and its head is not read', async () => {
    const log = new Log();
    tenInWeek(log);
    endedRun(log, 101, t(2)); // a change's run: counted
    endedRun(log, 102, t(3)); // the curator's run, its published head red: not counted
    const curatorRun = { ...runRec(102, sha(502)), agent: CURATOR_AGENT, trigger: 'schedule' } as Run;
    const { digests, reads } = makeCtx({
      log,
      runs: [runRec(101), curatorRun],
      checks: { [FINAL]: CH('success'), [sha(502)]: CH('failure') },
    });
    const v = await digests.build(WEEK, caller());
    expect(hb(v, 8)).toMatchObject({ value: 0, count: 0 });
    expect(reads.checks).toEqual([`acme/web@${FINAL}`]);
  });

  it('a pull request counts in the window of its run’s last end only, never twice', async () => {
    const log = new Log();
    tenInWeek(log);
    endedRun(log, 101, t(2)); // in the week
    endedRun(log, 102, t(-3)); // last week
    endedRun(log, 103, t(8)); // next week
    endedRun(log, 104, t(2), 'failed'); // failed in the week, retried, failed again next week
    endedRun(log, 104, t(9), 'failed');
    log.add('run.transition', t(1), { from: 'running', to: 'waiting', waitKind: 'ci' }, { runId: uuid('2', 105) }); // not an end
    const runs = [101, 102, 103, 104, 105].map((n) => runRec(n));
    const { digests, reads } = makeCtx({ log, runs, checks: { [FINAL]: CH('failure') } });
    const v = await digests.build(WEEK, caller());
    expect(hb(v, 8)).toMatchObject({ value: 1, count: 1 });
    expect(reads.checks).toHaveLength(1);
  });

  it('a session pull request: read at the last head the service reviewed, in that review’s window', async () => {
    const log = new Log();
    tenInWeek(log);
    const review = (at: Date, prNumber: number, headSha: string, item = uuid('6', 1)) =>
      log.add('session.review', at, { prNumber, headSha, outcome: 'posted', verdict: 'pass' }, { workItemId: item });
    review(t(1), 7, EARLIER);
    review(t(2), 7, FINAL);
    review(t(3), 8, sha(503), uuid('6', 2));
    review(t(8), 8, sha(504), uuid('6', 2)); // reviewed again next week: counted there
    const items = [
      { id: uuid('6', 1), key: 'ASF-61', app: 'web' },
      { id: uuid('6', 2), key: 'ASF-62', app: 'web' },
    ] as WorkItem[];
    const { digests, reads } = makeCtx({
      log,
      items,
      checks: { [EARLIER]: CH('failure'), [FINAL]: CH('failure'), [sha(503)]: CH('failure') },
    });
    const v = await digests.build(WEEK, caller());
    expect(hb(v, 8)).toMatchObject({ value: 1, count: 1 });
    expect(reads.checks).toEqual([`acme/web@${FINAL}`]);
  });

  it('a pull request merged over red is a trip, marked (code health §4)', async () => {
    const log = new Log();
    tenInWeek(log);
    endedRun(log, 101, t(2));
    log.add(
      'merge.decision',
      t(2),
      { tier: 'full-review', merged: true, check: 'merged', mergeSha: sha(601) },
      { runId: uuid('2', 101), workItemId: uuid('1', 101) },
    );
    endedRun(log, 102, t(3), 'cancelled');
    const v = await makeCtx({
      log,
      runs: [runRec(101), runRec(102)],
      checks: { [FINAL]: CH('failure') },
    }).digests.build(WEEK, caller());
    const marked = (HEARTBEAT_NOTES as readonly string[]).includes(MERGED_OVER_RED_NOTE);
    expect(hb(v, 8)).toEqual({
      n: 8,
      label: 'health-gate trips',
      value: 2,
      count: 2,
      ...(marked ? { note: MERGED_OVER_RED_NOTE } : {}),
    });
    expect(
      healthReading([
        { merged: true, codeHealth: 'failure' },
        { merged: false, codeHealth: 'failure' },
        { merged: true, codeHealth: 'success' },
        { merged: true, codeHealth: null },
      ]),
    ).toEqual({ measured: 3, trips: 2, mergedOverRed: 1 });
  });

  it('"not measured", never 0, when the forge or the config cannot be read; counts only keeps the count', async () => {
    const setup = () => {
      const log = new Log();
      tenInWeek(log);
      endedRun(log, 101, t(2));
      return log;
    };
    const failing = await makeCtx({ log: setup(), runs: [runRec(101)], checks: 'fail' }).digests.build(WEEK, caller());
    expect(hb(failing, 8)).toMatchObject({ value: null, count: 0, note: 'not measured' });
    const noConfig = await makeCtx({
      log: setup(),
      runs: [runRec(101)],
      noConfig: true,
      checks: { [FINAL]: CH('failure') },
    }).digests.build(WEEK, caller());
    expect(hb(noConfig, 8)).toMatchObject({ value: null, note: 'not measured' });
    const noPr = await makeCtx({
      log: setup(),
      runs: [runRec(101, null, null)],
      checks: { [FINAL]: CH('failure') },
    }).digests.build(WEEK, caller());
    expect(hb(noPr, 8)).toMatchObject({ value: null, note: 'not measured' });

    const small = new Log(); // a small week: counts only
    endedRun(small, 101, t(2));
    const v = await makeCtx({ log: small, runs: [runRec(101)], checks: { [FINAL]: CH('failure') } }).digests.build(
      WEEK,
      caller(),
    );
    expect(v.window.countsOnly).toBe(true);
    expect(hb(v, 8)).toEqual({ n: 8, label: 'health-gate trips', value: null, count: 1 });
  });

  it('more pull requests than one digest reads: "not measured" and no forge read', async () => {
    const log = new Log();
    tenInWeek(log);
    const runs: Run[] = [];
    for (let n = 1; n <= HEALTH_PRS_MAX + 1; n += 1) {
      endedRun(log, 1000 + n, t(2));
      runs.push(runRec(1000 + n));
    }
    const { digests, reads } = makeCtx({ log, runs, checks: { [FINAL]: CH('failure') } });
    expect(hb(await digests.build(WEEK, caller()), 8)).toMatchObject({ value: null, note: 'not measured' });
    expect(reads.checks).toEqual([]);
  });

  it('healthCandidates alone: run ends and session reviews, each at its last row', () => {
    const log = new Log();
    endedRun(log, 1, t(1));
    endedRun(log, 2, t(1));
    endedRun(log, 2, t(8));
    log.add(
      'merge.decision',
      t(1),
      { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: sha(1) },
      { runId: uuid('2', 1) },
    );
    const c = healthCandidates(log.sorted(), t(0), t(7));
    expect(c).toEqual({ runs: [{ runId: uuid('2', 1), merged: true }], sessions: [] });
  });
});

describe('digest auto-merge report (v0.5 3.6)', () => {
  const report = (log: Log, n: number, at: Date, blockers: AutoMergeBlocker[], point: 'tier' | 'merge' = 'tier') =>
    log.add(
      'automerge.report',
      at,
      { would: blockers.length === 0, blockers, at: point },
      { runId: uuid('2', n), workItemId: uuid('1', n) },
    );

  it('would of total at each run’s latest report in the window; blockers most first, ties in report order', async () => {
    const log = new Log();
    report(log, 1, t(1), []);
    report(log, 1, t(2), [], 'merge');
    report(log, 2, t(1), ['coverage-unknown', 'agent-raised']);
    report(log, 2, t(3), ['coverage-unknown']);
    report(log, 3, t(1), ['path-outside', 'coverage-unknown']);
    report(log, 4, t(-30), ['coverage-red']); // before the window
    report(log, 5, t(1), []);
    report(log, 5, t(2), ['verify-not-pass']);
    report(log, 6, t(8), []); // after the week
    const { digests, reads } = makeCtx({ log, mirror: 'fail' });
    const v = await digests.build(WEEK, caller());
    expect(v.autoMerge).toEqual({
      would: 1,
      total: 4,
      byBlocker: [
        { blocker: 'coverage-unknown', count: 2 },
        { blocker: 'path-outside', count: 1 },
        { blocker: 'verify-not-pass', count: 1 },
      ],
      laterChanged: 0,
    });
    expect(reads.mirror).toBe(0); // no `would` change merged: no forge read
  });

  it('laterChanged: changes requested, a fix step or a revert after the first would; not before, not a comment', async () => {
    const log = new Log();
    const runCols = (n: number) => ({ runId: uuid('2', n), workItemId: uuid('1', n) });
    const reviewed = (n: number, at: Date, state: 'changes_requested' | 'commented' | 'approved') =>
      log.add('review.received', at, { reviewId: 900 + n, state, commitSha: sha(n), onHead: true }, runCols(n));
    reviewed(1, t(0.5), 'changes_requested'); // before its first would: not "later"
    report(log, 1, t(1), []);
    reviewed(1, t(1.5), 'commented');
    report(log, 2, t(1), []);
    reviewed(2, t(2), 'changes_requested');
    report(log, 3, t(1), []);
    log.add('fix.started', t(2), { cause: 'checks', fixSteps: 1 }, runCols(3));
    report(log, 4, t(1), []);
    report(log, 4, t(2), [], 'merge');
    log.add(
      'merge.decision',
      t(2),
      { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: sha(704) },
      runCols(4),
    );
    report(log, 5, t(1), []);
    log.add(
      'merge.decision',
      t(2),
      { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: sha(705) },
      runCols(5),
    );
    report(log, 6, t(1), ['coverage-red']);
    reviewed(6, t(2), 'changes_requested'); // not a would change
    const mirror = await repoWith([
      { at: t(0.2), message: revertMsg(sha(705)) }, // before run 5's would: not "later"
      { at: t(4), message: revertMsg(sha(704)) },
    ]);
    const v = await makeCtx({ log, mirror }).digests.build(WEEK, caller());
    expect(v.autoMerge).toMatchObject({ would: 5, total: 6, laterChanged: 3 });
    expect(hb(v, 3)).toMatchObject({ value: null }); // counts only: number 3 stays hidden
  });

  it('autoMergeRuns and autoMergeBlock alone', () => {
    const log = new Log();
    report(log, 1, t(1), ['coverage-unknown']);
    report(log, 1, t(2), []);
    const runs = autoMergeRuns(log.sorted(), t(0), t(7));
    expect(runs).toEqual([
      { runId: uuid('2', 1), would: true, blockers: [], firstWould: { id: 2, at: t(2) }, mergeSha: null },
    ]);
    expect(autoMergeBlock(runs, new Set([uuid('2', 1)]))).toEqual({
      would: 1,
      total: 1,
      byBlocker: [],
      laterChanged: 1,
    });
    expect(autoMergeBlock([], new Set())).toEqual({ would: 0, total: 0, byBlocker: [], laterChanged: 0 });
  });
});

describe('digest raised per agent and unverified (v0.5 3.2, 3.3)', () => {
  let k = 0;
  const raised = (o: Partial<RaisedItemView>): RaisedItemView => {
    k += 1;
    return {
      itemId: uuid('7', k),
      key: `ASF-${700 + k}`,
      app: 'web',
      raisedBy: 'core:implementer',
      raisedRunId: uuid('8', k),
      private: false,
      state: 'triaged',
      evidence: 'checked',
      occurrences: 1,
      createdAt: t(1),
      closeReason: null,
      closedAt: null,
      accepted: false,
      ...o,
    };
  };

  it('(ax) unverified evidence: a count, never a row; pending, private and decided items are not in it', async () => {
    const items = [
      raised({ evidence: 'unverified' }),
      raised({ evidence: 'unverified', state: 'created' }),
      raised({ evidence: 'unverified', private: true }),
      raised({ evidence: null }),
      raised({ evidence: 'unverified', state: 'cancelled', closeReason: 'expired', closedAt: t(2) }),
    ];
    const v = await makeCtx({ log: new Log(), raisedItems: items }).digests.build(WEEK, caller());
    expect(v.unverified).toBe(2);
    expect(v.needsYou).toEqual([]);
    expect(v.raised).toEqual([
      {
        raisedBy: 'core:implementer',
        raised: 5,
        private: 1,
        accepted: 0,
        closed: { wrong: 0, 'not-worth-it': 0, duplicate: 0, later: 0 },
        expired: 1,
        undecided: 4,
      },
    ]);
    const text = JSON.stringify(v);
    for (const banned of ['ASF-7', 'requester', 'acceptor']) expect(text).not.toContain(banned);
  });

  it('per agent over the window: raised, private, accepted, closed by reason, expired; idle agents left out', async () => {
    const log = new Log();
    tenInWeek(log); // a one-week window
    const items = [
      raised({ createdAt: t(-3), state: 'cancelled', closeReason: 'wrong', closedAt: t(1) }), // raised last week
      raised({ createdAt: t(1), state: 'running', accepted: true }),
      raised({ createdAt: t(2), state: 'cancelled', closeReason: 'later', closedAt: t(3) }),
      raised({ createdAt: t(2), private: true, state: 'created' }),
      raised({ raisedBy: 'core:reviewer', createdAt: t(-3), state: 'triaged' }), // undecided from last week
      raised({ raisedBy: 'core:old', createdAt: t(-30), state: 'cancelled', closeReason: 'wrong', closedAt: t(-20) }),
    ];
    const v = await makeCtx({ log, raisedItems: items }).digests.build(WEEK, caller());
    expect(v.raised).toEqual([
      {
        raisedBy: 'core:implementer',
        raised: 3,
        private: 1,
        accepted: 1,
        closed: { wrong: 1, 'not-worth-it': 0, duplicate: 0, later: 1 },
        expired: 0,
        undecided: 1,
      },
      {
        raisedBy: 'core:reviewer',
        raised: 0,
        private: 0,
        accepted: 0,
        closed: { wrong: 0, 'not-worth-it': 0, duplicate: 0, later: 0 },
        expired: 0,
        undecided: 1,
      },
    ]);
    expect(raisedBlock([], t(0), t(7))).toEqual([]);
  });

  it('checked raised items beyond the action’s own rows count in "needs you"', async () => {
    const row = (n: number): NeedsYouRow =>
      ({
        kind: 'raised',
        id: `raised:ASF-${n}`,
        key: `ASF-${n}`,
        app: 'web',
        raisedBy: 'core:implementer',
        evidence: 'checked',
        occurrences: 2,
      }) as NeedsYouRow;
    const v = await makeCtx({
      log: new Log(),
      needsYou: {
        rows: [row(1), row(2), row(3)],
        briefsTotal: 0,
        openSessionPrs: 0,
        forgeUnavailable: false,
        raisedTotal: 5,
        raisedUnverified: 1,
        raisedPending: 1,
        raisedPrivate: 1,
      },
    }).digests.build(WEEK, caller());
    expect(v.needsYou.map((r) => [r.key, r.kind])).toEqual([
      ['ASF-1', 'raised'],
      ['ASF-2', 'raised'],
      ['ASF-3', 'raised'],
    ]);
    expect(v.needsYouMore).toBe(2);
  });

  it('a store that cannot list agent items fails the digest rather than read unverified as 0', async () => {
    const { digests } = makeCtx({ log: new Log(), raisedItems: 'fail' });
    await expect(digests.build(WEEK, caller())).rejects.toThrow(/not built/);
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

// ---- V1 plan O1 (item 9): the three numbers of the Results page ----

const OWNER_P = 'person:aaaaaaaa-0000-4000-8000-000000000001' as const;
const OUTSIDER = 'person:aaaaaaaa-0000-4000-8000-000000000002' as const;
/** `h` hours after Monday 00:00 of W49. */
const h = (hours: number): Date => new Date(MON + hours * H);

/** One request's log, written hour by hour. */
class Request {
  readonly log = new Log();
  private readonly item = uuid('1', 1);
  private readonly run = uuid('2', 1);
  add<E extends LogEventName>(hour: number, event: E, data: LogEventData<E>, actor?: RunLogEntry['actor']): this {
    this.log.add(event, h(hour), data, { workItemId: this.item, runId: this.run, ...(actor ? { actor } : {}) });
    return this;
  }
  created(): this {
    return this.add(0, 'item.created', { key: 'GH-1', app: 'web', requesterId: null });
  }
  drafted(hour: number, version = 1): this {
    const data = { briefId: uuid('3', version), version, route: 'brief' as const, acceptance: 1, questions: 0 };
    this.log.add('brief.drafted', h(hour), data, { workItemId: this.item });
    return this;
  }
  accepted(hour: number, by: Partial<LogEventData<'brief.accepted'>> = {}): this {
    const data = { briefId: uuid('3', 1), version: 1, sha256: 'b'.repeat(64), acceptorId: 1001, ...by };
    return this.add(hour, 'brief.accepted', data);
  }
  step(from: number, to: number, kind: 'triage' | 'build' | 'verify' | 'fix'): this {
    return this.add(from, 'step.started', { kind, seq: 1 }).add(to, 'step.ended', { ...STEP_ENDED, kind });
  }
  waits(hour: number, waitKind: LogEventData<'run.transition'>['waitKind']): this {
    return this.add(hour, 'run.transition', { from: 'running', to: 'waiting', waitKind });
  }
  goesOn(hour: number): this {
    return this.add(hour, 'run.transition', { from: 'waiting', to: 'running', waitKind: null });
  }
  approved(hour: number, n: number, actor: RunLogEntry['actor'] = OWNER_P): this {
    const data = { reviewId: n, state: 'approved' as const, commitSha: sha(n), onHead: true };
    return this.add(hour, 'review.received', data, actor);
  }
  /** Merged at `hour`: on the owner's approval, by hand, or by the service itself. */
  merged(hour: number, by: 'owner' | 'hand' | 'service'): RunLogEntry[] {
    const tier = 'approve-merge' as const;
    const mergeSha = by === 'hand' ? null : sha(99);
    const actor = by === 'owner' ? OWNER_P : 'service';
    this.add(hour, 'merge.decision', { tier, merged: true, check: 'merged', mergeSha }, actor);
    this.add(hour, 'run.transition', { from: 'waiting', to: 'done', waitKind: null });
    this.add(hour, 'item.transition', { from: 'in_review', to: 'merged' });
    if (by === 'service') {
      const data = { mode: 'low-risk' as const, merged: true, headSha: sha(1), refusals: [], blockers: [], mergeSha };
      this.add(hour, 'merge.auto', data);
    }
    return this.log.rows;
  }
}
/** Drafted at 1, accepted by the owner at 4 and waiting for a review from 6. */
const toReview = () => new Request().created().drafted(1).accepted(4).waits(5, 'ci').goesOn(5.5).waits(6, 'review');
const RULE = { via: 'rule', rule: { index: 0, commit: sha(5) } } as const;

describe('requestEffort: how often a person had to act, and the hours waited for one', () => {
  const cases: { name: string; log: RunLogEntry[]; at: number; acts: number; waited: number }[] = [
    {
      name: 'an accept, then an approval that merges: two; the wait on CI is not for a person',
      log: toReview().approved(10, 1).merged(10, 'owner'),
      at: 10,
      acts: 2,
      waited: 3 + 4,
    },
    {
      name: 'a merge by hand leaves no approval and is one',
      log: toReview().merged(10, 'hand'),
      at: 10,
      acts: 2,
      waited: 7,
    },
    {
      name: 'an accept by rule and the service’s own merge: nobody was needed or waited for',
      log: new Request().created().drafted(1).accepted(2, RULE).waits(6, 'review').merged(8, 'service'),
      at: 8,
      acts: 0,
      waited: 0,
    },
    {
      name: 'an event item’s brief is accepted by nobody',
      log: new Request().created().drafted(1).accepted(2, { acceptorId: null }).waits(6, 'review').merged(8, 'hand'),
      at: 8,
      acts: 1,
      waited: 2,
    },
    {
      name: 'an answer to a draft counts, also when a rule takes the next draft; the re-triage is no wait',
      log: new Request()
        .created()
        .drafted(1)
        .step(4, 5, 'triage')
        .drafted(5, 2)
        .accepted(6, RULE)
        .waits(7, 'review')
        .merged(8, 'service'),
      at: 8,
      acts: 1,
      waited: 3,
    },
    {
      name: 'answers to a parked run',
      log: new Request()
        .created()
        .drafted(1)
        .accepted(1)
        .waits(2, 'answer')
        .add(5, 'run.answered', { count: 2 })
        .goesOn(5)
        .merged(6, 'hand'),
      at: 6,
      acts: 3,
      waited: 3,
    },
    {
      name: 'a failed run waits for its retry',
      log: new Request()
        .created()
        .drafted(1)
        .accepted(1)
        .add(3, 'run.transition', { from: 'running', to: 'failed', waitKind: null })
        .add(3, 'item.transition', { from: 'running', to: 'failed' })
        .add(7, 'run.created', { trigger: 'retry', briefId: uuid('3', 1) })
        .add(7, 'item.transition', { from: 'failed', to: 'queued' })
        .merged(8, 'hand'),
      at: 8,
      acts: 3,
      waited: 4,
    },
    {
      name: 'the owner’s change request counts, the review agent’s does not, and its step is no wait',
      log: toReview()
        .step(6, 8, 'verify')
        .goesOn(8)
        .add(8, 'fix.started', { cause: 'review', fixSteps: 1, by: 'agent' })
        .waits(9, 'review')
        .goesOn(10)
        .add(10, 'fix.started', { cause: 'review', fixSteps: 2, reviewId: 7 })
        .waits(11, 'review')
        .approved(12, 2)
        .merged(12, 'owner'),
      at: 12,
      acts: 3,
      waited: 3 + 0 + 1 + 1,
    },
    {
      name: 'a wait that the review agent’s change request ends was not for a person',
      log: new Request()
        .created()
        .drafted(1)
        .accepted(1, RULE)
        .waits(3, 'review')
        .step(4, 5, 'verify')
        .goesOn(6)
        .add(6, 'item.transition', { from: 'in_review', to: 'running' })
        .add(6, 'fix.started', { cause: 'review', fixSteps: 1, by: 'agent' })
        .waits(8, 'review')
        .merged(9, 'service'),
      at: 9,
      acts: 0,
      waited: 0,
    },
    {
      name: 'a change request whose fix a crash lost is one act, and the next request is another',
      log: toReview()
        .goesOn(7)
        .add(7, 'fix.started', { cause: 'review', fixSteps: 1, reviewId: 7 })
        .add(8, 'fix.lost', { fixSteps: 0, reviewId: 7 })
        .waits(8, 'ci')
        .goesOn(8)
        .add(8, 'fix.started', { cause: 'review', fixSteps: 1, reviewId: 7 })
        .waits(9, 'review')
        .goesOn(10)
        .add(10, 'fix.started', { cause: 'review', fixSteps: 2, reviewId: 8 })
        .waits(11, 'review')
        .approved(12, 2)
        .merged(12, 'owner'),
      at: 12,
      acts: 4,
      waited: 3 + 1 + 1 + 1,
    },
    {
      name: 'an agent’s item starts at its raise (it has no `item.created`), not at a later occurrence',
      log: new Request()
        .add(0, 'raise.admitted', { evidence: 'pending', private: false, occurrence: false })
        .add(1, 'raise.admitted', { evidence: 'dropped', private: false, occurrence: true })
        .drafted(2)
        .accepted(4)
        .waits(5, 'review')
        .merged(6, 'hand'),
      at: 6,
      acts: 2,
      waited: 3,
    },
    {
      name: 'an approval ended by a later commit counts again; an outsider’s never does',
      log: toReview()
        .approved(7, 1)
        .approved(7, 3, OUTSIDER)
        .goesOn(8)
        .add(8, 'fix.started', { cause: 'conflict', fixSteps: 0, conflictSteps: 1 })
        .waits(9, 'review')
        .approved(10, 2)
        .merged(10, 'owner'),
      at: 10,
      acts: 3,
      waited: 3 + 2 + 1,
    },
    {
      name: 'a conflict handed to a person while the run waits on CI',
      log: new Request()
        .created()
        .drafted(1)
        .accepted(1)
        .waits(2, 'ci')
        .add(3, 'conflict.needs_you', { headSha: sha(1), baseSha: null, why: 'budget', conflictSteps: 1 })
        .add(5, 'checks.finished', { headSha: sha(2), green: true, failed: 0, pending: 0 })
        .merged(6, 'hand'),
      at: 6,
      acts: 3,
      waited: 2,
    },
    {
      name: 'an /approve the service merges on is one act',
      log: new Request()
        .created()
        .drafted(1)
        .accepted(2, RULE)
        .waits(3, 'review')
        .add(5, 'merge.approval', { headSha: sha(1), risk: 'high', approverId: 1001, source: 'pr', commentId: 9 })
        .merged(6, 'service'),
      at: 6,
      acts: 1,
      waited: 2,
    },
  ];
  it.each(cases)('$name', ({ log, at, acts, waited }) => {
    expect(requestEffort(log, h(at))).toEqual({ acts, totalMs: at * H, waitingMs: waited * H });
  });

  it('overlapping reasons to wait are counted once, and nothing after the merge counts', () => {
    const r = toReview()
      .add(7, 'conflict.needs_you', { headSha: sha(1), baseSha: null, why: 'budget', conflictSteps: 1 })
      .waits(8, 'review');
    const log = r.merged(10, 'hand');
    r.add(20, 'run.answered', { count: 1 });
    expect(requestEffort(log, h(10))).toEqual({ acts: 3, totalMs: 10 * H, waitingMs: 7 * H });
  });

  it('a log without the request (pruned) is not known', () => {
    expect(requestEffort(new Request().drafted(1).accepted(2).merged(3, 'hand'), h(3))).toBeNull();
    const occurrence = { evidence: 'dropped', private: false, occurrence: true } as const;
    const log = new Request().add(0, 'raise.admitted', occurrence).accepted(2).merged(3, 'hand');
    expect(requestEffort(log, h(3))).toBeNull();
  });
});

describe('digest results: the three numbers', () => {
  /** `count` merged changes whose request came 5 h before the merge: 2 h to the accept, merged by hand. */
  const requests = (log: Log, count = 10) => {
    for (let k = 1; k <= count; k += 1) {
      const opened = t(0.5 + k * 0.4);
      const { itemId } = change(log, { n: k, opened });
      const at = (before: number) => new Date(opened.getTime() - before * H);
      log.add('item.created', at(4), { key: `GH-${k}`, app: 'web', requesterId: null }, { workItemId: itemId });
      const draft = { briefId: uuid('3', k), version: 1, route: 'brief' as const, acceptance: 1, questions: 0 };
      log.add('brief.drafted', at(4), draft, { workItemId: itemId });
    }
    log.rows = log.sorted().map((r, i) => ({ ...r, id: i + 1 })); // the store's order
    return log;
  };
  /** Their items, as the store holds them. */
  const items = Array.from({ length: 10 }, (_, k) => ({ id: uuid('1', k + 1), app: 'web' }) as WorkItem);
  /** `people` distinct first reviewers, each change reviewed before its merge. */
  const reviewedBy = (people: number) => (pr: number) => [
    { userId: 999, kind: 'comment' as const, at: t(-10) },
    { userId: 500 + pr, kind: 'review' as const, at: t(20) }, // after the merge
    { userId: 1 + (pr % people), kind: 'review' as const, at: t(-5) },
  ];

  it('with three reviewers: the mean acts, the median hours, the share waited', async () => {
    const { digests } = makeCtx({ log: requests(new Log()), items, team: true, reviewEvents: reviewedBy(3) });
    const v = await digests.build(WEEK, caller());
    expect(v.results).toEqual({ merged: 10, timesNeeded: 2, hoursToLive: 5, waitingShare: 0.4 });
  });

  it('at Solo the owner sees their own numbers, and no review is read for it', async () => {
    const { digests, reads } = makeCtx({ log: requests(new Log()), items, team: false, reviewEvents: reviewedBy(1) });
    expect((await digests.build(WEEK, caller())).results).toEqual({
      merged: 10,
      timesNeeded: 2,
      hoursToLive: 5,
      waitingShare: 0.4,
    });
    expect(reads.reviewEvents).toBe(0);
  });

  it('at Solo nobody but the owner sees them, whoever else may read the digest', async () => {
    const { digests } = makeCtx({ log: requests(new Log()), items, team: false, reviewEvents: reviewedBy(1) });
    const as = async (level: 'propose' | 'build' | 'ship') =>
      (await digests.build(WEEK, { ...caller(), person: { opaqueId: uuid('9', 1), level } })).results;
    const hidden = { merged: 10, timesNeeded: null, hoursToLive: 5, waitingShare: null };
    expect(await as('propose')).toEqual(hidden);
    expect(await as('build')).toEqual(hidden);
    expect(await as('ship')).toMatchObject({ timesNeeded: 2, waitingShare: 0.4 });
  });

  it('a team under three reviewers, or with the forge down: hours only (inv-74)', async () => {
    const hidden = { merged: 10, timesNeeded: null, hoursToLive: 5, waitingShare: null };
    for (const o of [
      { team: true, reviewEvents: reviewedBy(2) },
      { team: true, reviewEvents: 'fail' as const },
    ]) {
      const { digests } = makeCtx({ log: requests(new Log()), items, ...o });
      expect((await digests.build(WEEK, caller())).results).toEqual(hidden);
    }
  });

  it('counts only, and a week with no merge, show no number and no zero', async () => {
    const none = { timesNeeded: null, hoursToLive: null, waitingShare: null };
    for (const count of [9, 0]) {
      const { digests, reads } = makeCtx({
        log: requests(new Log(), count),
        items,
        team: true,
        reviewEvents: reviewedBy(3),
      });
      expect((await digests.build(WEEK, caller())).results).toEqual({ merged: count, ...none });
      expect(reads.reviewEvents).toBe(0);
    }
  });

  /** One request with 2,500 rounds in the queue right after it: its accept and merge are on page 3. */
  const longQueued = () => {
    const log = requests(new Log());
    const one = log.rows.find((r) => r.event === 'item.created')?.workItemId as string;
    const i = log.rows.findIndex((r) => r.event === 'brief.drafted' && r.workItemId === one);
    const at = log.rows[i]?.at as Date;
    const queued = new Log();
    for (let k = 0; k < 2500; k += 1) queued.add('run.claimed', at, { workerId: 'w-1' }, { workItemId: one });
    log.rows.splice(i + 1, 0, ...queued.rows);
    log.rows.forEach((r, k) => {
      r.id = k + 1;
    });
    return log;
  };
  const all = { merged: 10, timesNeeded: 2, hoursToLive: 5, waitingShare: 0.4 };

  it('a log longer than one page (a queued run adds a row per round) is read to its end, and once', async () => {
    const { digests, reads } = makeCtx({ log: longQueued(), items, team: true, reviewEvents: reviewedBy(3) });
    expect((await digests.build(WEEK, caller())).results).toEqual(all);
    expect(reads.laterPages).toBe(2);
    expect((await digests.build(WEEK, caller())).results).toEqual(all);
    expect(reads.laterPages).toBe(2);
  });

  it('a log read that failed is not remembered', async () => {
    let down = true;
    const { digests } = makeCtx({
      log: longQueued(),
      items,
      team: true,
      reviewEvents: reviewedBy(3),
      laterPageFails: () => down,
    });
    await expect(digests.build(WEEK, caller())).rejects.toThrow('store down');
    down = false;
    expect((await digests.build(WEEK, caller())).results).toEqual(all);
  });

  it('requests an agent raised count as the others, in the reviewers too', async () => {
    const log = requests(new Log());
    const data = { evidence: 'pending', private: false, occurrence: false } as const;
    log.rows = log.rows.map((r) =>
      r.event === 'item.created' ? ({ ...r, event: 'raise.admitted', data } as RunLogEntry) : r,
    );
    const { digests } = makeCtx({ log, items, team: true, reviewEvents: reviewedBy(3) });
    expect((await digests.build(WEEK, caller())).results).toEqual(all);
  });

  it('a merged request the log no longer holds: no number, as each would rest on fewer than `merged`', async () => {
    const log = requests(new Log());
    log.rows.splice(
      log.rows.findIndex((r) => r.event === 'item.created'),
      1,
    );
    const { digests } = makeCtx({ log, items, team: true, reviewEvents: reviewedBy(3) });
    const none = { timesNeeded: null, hoursToLive: null, waitingShare: null };
    expect((await digests.build(WEEK, caller())).results).toEqual({ merged: 10, ...none });
  });
});

describe('digest dashboard fields (dashboard PRD 8.1)', () => {
  const MODEL = 'claude-sonnet-4-5';
  const itemOf = (n: number, o: Partial<WorkItem> = {}) =>
    ({ id: uuid('1', n), key: `ASF-${n}`, app: 'web', origin: 'person', raise: null, ...o }) as WorkItem;
  const runOf = (n: number, o: Partial<Run> = {}) =>
    ({ id: uuid('2', n), workItemId: uuid('1', n), app: 'web', modelId: MODEL, reason: null, ...o }) as Run;
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => from + k);
  const takeBack = (key: string): BriefUndo => ({ kind: 'take-back', key, commit: sha(1), head: sha(2), tree: sha(3) });
  const move = (log: Log, n: number, at: Date, from: string, to: string, reason: RunLogEntry['reason'] = null) =>
    log.add('item.transition', at, { from, to } as LogEventData<'item.transition'>, {
      workItemId: uuid('1', n),
      reason,
    });
  const runFailed = (log: Log, run: number, item: number, at: Date, reason: RunLogEntry['reason']) =>
    log.add(
      'run.transition',
      at,
      { from: 'running', to: 'failed', waitKind: null },
      { runId: uuid('2', run), workItemId: uuid('1', item), reason },
    );

  it('a quiet week: window.weeks is 4, but every N field is the strict week (none of the earlier merges)', async () => {
    const log = new Log();
    for (const n of [1, 2, 3]) change(log, { n, opened: t(0.5 + n), cost: n });
    for (const n of range(10, 17)) change(log, { n, opened: t(-20 + (n - 10)) }); // in the four weeks, not the week
    const all = [1, 2, 3, ...range(10, 17)];
    const v = await makeCtx({ log, items: all.map((n) => itemOf(n)), runs: all.map((n) => runOf(n)) }).digests.build(
      WEEK,
      caller(),
    );
    expect(v.window).toMatchObject({ weeks: 4, countsOnly: false, mergedInWeek: 3 });
    expect(hb(v, 1).count).toBe(11); // the heartbeat keeps its window
    expect(v.ended).toEqual([{ app: 'web', state: 'merged', count: 3 }]);
    expect(v.ended?.filter((e) => e.state === 'merged').reduce((a, e) => a + e.count, 0)).toBe(v.window.mergedInWeek);
    expect(v.spend).toEqual([{ app: 'web', model: MODEL, stepKind: 'build', usd: 6 }]);
    expect(v.steps).toEqual([
      { app: 'web', kind: 'build', count: 3, medianMinutes: round2(1000 / 60_000) },
      { app: null, kind: 'build', count: 3, medianMinutes: round2(1000 / 60_000) },
    ]);
    expect(v.takenBack).toEqual([]);
    expect(v.failedRuns).toEqual({ total: 0, byReason: [] });
  });

  it('counts only still serves the N fields: raw counts and sums, not the ratios the rule protects', async () => {
    const log = new Log();
    change(log, { n: 1, opened: t(1), cost: 2.5 });
    change(log, { n: 2, opened: t(-30) }); // older than the four weeks
    const v = await makeCtx({ log, items: [itemOf(1), itemOf(2)], runs: [runOf(1), runOf(2)] }).digests.build(
      WEEK,
      caller(),
    );
    expect(v.window).toMatchObject({ weeks: 4, countsOnly: true, mergedInWeek: 1 });
    expect(v.heartbeat.every((h) => h.value === null)).toBe(true);
    expect(v.ended).toEqual([{ app: 'web', state: 'merged', count: 1 }]);
    expect(v.spend).toEqual([{ app: 'web', model: MODEL, stepKind: 'build', usd: 2.5 }]);
    expect(v.steps?.map((s) => [s.app, s.count])).toEqual([
      ['web', 1],
      [null, 1],
    ]);
    expect(v.failedRuns).toEqual({ total: 0, byReason: [] });
  });

  it('an item that fails then merges in one week ends merged once; its failed run still counts', async () => {
    const log = new Log();
    // Run 21 fails, the person retries, run 1 merges: one request, one ending, one failed run.
    log.add(
      'step.ended',
      t(0.9),
      { ...STEP_ENDED, kind: 'build', state: 'failed', reportedCostUsd: 0.5, wallMs: 5000 },
      {
        workItemId: uuid('1', 1),
        runId: uuid('2', 21),
      },
    );
    runFailed(log, 21, 1, t(1), 'checks');
    move(log, 1, t(1), 'running', 'failed', 'checks');
    move(log, 1, t(1.5), 'failed', 'queued');
    change(log, { n: 1, opened: t(2), merged: t(3), cost: 1 });
    // A triage that failed has no run: not a failed run. A cancelled run is not one either.
    move(log, 5, t(2), 'created', 'failed', 'harness');
    log.add(
      'run.transition',
      t(2),
      { from: 'running', to: 'cancelled', waitKind: null },
      { runId: uuid('2', 6), workItemId: uuid('1', 6), reason: 'killed' },
    );
    const v = await makeCtx({
      log,
      items: [itemOf(1), itemOf(5, { app: 'api' }), itemOf(6)],
      runs: [runOf(1), runOf(21, { workItemId: uuid('1', 1), reason: 'checks' }), runOf(6)],
    }).digests.build(WEEK, caller());
    expect(v.window.mergedInWeek).toBe(1);
    expect(v.ended).toEqual([
      { app: 'api', state: 'failed', count: 1 },
      { app: 'web', state: 'merged', count: 1 },
    ]);
    expect(v.failedRuns).toEqual({ total: 1, byReason: [{ app: 'web', reason: 'checks', count: 1 }] });
    // Every end state counts; the median is over the steps that ended ok.
    expect(v.steps).toEqual([
      { app: 'web', kind: 'build', count: 2, medianMinutes: round2(1000 / 60_000) },
      { app: null, kind: 'build', count: 2, medianMinutes: round2(1000 / 60_000) },
    ]);
    expect(v.spend).toEqual([{ app: 'web', model: MODEL, stepKind: 'build', usd: 1.5 }]);
  });

  it('a failed item the owner cancels ends once, as failed, in the week it failed; its failed run still counts', async () => {
    const log = new Log();
    // Item 1: its run fails and the owner cancels it the same week. Item 2: failed last week,
    // cancelled this week. Item 3: its triage failed, then cancelled. Item 4: cancelled while undecided.
    runFailed(log, 1, 1, t(1), 'checks');
    move(log, 1, t(1), 'running', 'failed', 'checks');
    move(log, 1, t(2), 'failed', 'cancelled');
    move(log, 2, t(-3), 'running', 'failed', 'limit');
    move(log, 2, t(2), 'failed', 'cancelled');
    move(log, 3, t(1), 'created', 'failed', 'harness');
    move(log, 3, t(3), 'failed', 'cancelled');
    move(log, 4, t(1), 'triaged', 'cancelled');
    const v = await makeCtx({
      log,
      items: [1, 2, 3, 4].map((n) => itemOf(n)),
      runs: [runOf(1, { reason: 'checks' })],
    }).digests.build(WEEK, caller());
    expect(v.ended).toEqual([
      { app: 'web', state: 'cancelled', count: 1 },
      { app: 'web', state: 'failed', count: 2 },
    ]);
    expect(v.failedRuns).toEqual({ total: 1, byReason: [{ app: 'web', reason: 'checks', count: 1 }] });
  });

  it('failed → cancelled: an expiry is still an ending (carved out as expired); a close of a failed triage is not', async () => {
    const log = new Log();
    const agent = (n: number, closeReason: 'expired' | 'wrong', app = 'web') =>
      itemOf(n, { app, origin: 'agent', raise: { closeReason } as WorkItem['raise'] });
    // A person's failed item expired (reason `expired`): an ending, classed `expired`.
    move(log, 1, t(-3), 'running', 'failed', 'limit');
    move(log, 1, t(1), 'failed', 'cancelled', 'expired');
    // An agent finding whose triage failed, then the daily tick expired it: no request, left out.
    move(log, 2, t(1), 'created', 'failed', 'harness');
    move(log, 2, t(2), 'failed', 'cancelled', 'expired');
    // An agent finding whose triage failed, then the owner closed it (no reason on the move): failed, once.
    move(log, 3, t(1), 'created', 'failed', 'harness');
    move(log, 3, t(2), 'failed', 'cancelled');
    // The same close a week after the failure: no ending this week.
    move(log, 4, t(-2), 'created', 'failed', 'harness');
    move(log, 4, t(2), 'failed', 'cancelled');
    const v = await makeCtx({
      log,
      items: [itemOf(1, { app: 'api' }), agent(2, 'expired'), agent(3, 'wrong'), agent(4, 'wrong', 'ops')],
    }).digests.build(WEEK, caller());
    expect(v.ended).toEqual([
      { app: 'api', state: 'expired', count: 1 },
      { app: 'web', state: 'failed', count: 1 },
    ]);
  });

  it('failed, cancelled, retried and ended again: one ending per item, the last real one', async () => {
    const log = new Log();
    // Item 1: its run fails, the owner cancels, then retries; the new run merges. Merged, once.
    runFailed(log, 21, 1, t(1), 'checks');
    move(log, 1, t(1), 'running', 'failed', 'checks');
    move(log, 1, t(1.5), 'failed', 'cancelled');
    move(log, 1, t(1.6), 'cancelled', 'queued');
    change(log, { n: 1, opened: t(2), merged: t(3), cost: 1 });
    // Item 2: failed last week, cancelled and retried this week, and its new run fails again: failed, once.
    move(log, 2, t(-3), 'running', 'failed', 'checks');
    move(log, 2, t(1), 'failed', 'cancelled');
    move(log, 2, t(1.1), 'cancelled', 'queued');
    runFailed(log, 22, 2, t(2), 'limit');
    move(log, 2, t(2), 'running', 'failed', 'limit');
    const v = await makeCtx({
      log,
      items: [itemOf(1), itemOf(2, { app: 'api' })],
      runs: [
        runOf(1),
        runOf(21, { workItemId: uuid('1', 1), reason: 'checks' }),
        runOf(22, { workItemId: uuid('1', 2), app: 'api', reason: 'limit' }),
      ],
    }).digests.build(WEEK, caller());
    expect(v.window.mergedInWeek).toBe(1);
    expect(v.ended).toEqual([
      { app: 'api', state: 'failed', count: 1 },
      { app: 'web', state: 'merged', count: 1 },
    ]);
    expect(v.failedRuns).toEqual({
      total: 2,
      byReason: [
        { app: 'api', reason: 'limit', count: 1 },
        { app: 'web', reason: 'checks', count: 1 },
      ],
    });
  });

  it('expired is carved out of cancelled and failed; an agent finding that expired is not a request', async () => {
    const log = new Log();
    move(log, 1, t(1), 'triaged', 'cancelled', 'expired'); // a draft nobody accepted
    move(log, 2, t(1), 'running', 'failed', 'limit');
    move(log, 3, t(1), 'triaged', 'cancelled', 'closed');
    move(log, 4, t(1), 'triaged', 'cancelled', 'expired'); // the daily tick expired an agent's finding
    move(log, 8, t(1), 'running', 'failed', 'expired'); // a failed move that expired is carved out too
    move(log, 7, t(-2), 'triaged', 'cancelled', 'expired'); // last week
    // Run-less steps (triage) take the item's app and no model.
    log.add('step.ended', t(0.5), { ...STEP_ENDED, reportedCostUsd: 0.25 }, { workItemId: uuid('1', 3) });
    log.add('step.ended', t(0.6), { ...STEP_ENDED, reportedCostUsd: 0.25 }, { workItemId: uuid('1', 99) }); // not found
    const v = await makeCtx({
      log,
      items: [
        itemOf(1),
        itemOf(2),
        itemOf(3, { app: 'api' }),
        itemOf(4, { origin: 'agent', raise: { closeReason: 'expired' } as WorkItem['raise'] }),
        itemOf(7),
        itemOf(8, { app: 'ops' }),
      ],
    }).digests.build(WEEK, caller());
    expect(v.ended).toEqual([
      { app: 'api', state: 'cancelled', count: 1 },
      { app: 'ops', state: 'expired', count: 1 },
      { app: 'web', state: 'expired', count: 1 },
      { app: 'web', state: 'failed', count: 1 },
    ]);
    expect(v.spend).toEqual([{ app: 'api', model: null, stepKind: 'triage', usd: 0.25 }]);
    expect(v.window.mergedInWeek).toBe(0);
  });

  it('taken back as of now: by a merged undo, not by an undo itself undone, nor a go-back without keys', async () => {
    const log = new Log();
    for (const n of [1, 2, 3, 4]) change(log, { n, opened: t(n) });
    change(log, { n: 5, opened: t(-10) }); // taken back too, but merged last week
    const goBack = { kind: 'go-back', commit: sha(4), at: t(0).toISOString(), changes: 2, head: sha(5), tree: sha(6) };
    const { digests } = makeCtx({
      log,
      items: [itemOf(1), itemOf(2, { app: 'api' }), itemOf(3), itemOf(4), itemOf(5)],
      runs: [1, 2, 3, 4, 5].map((n) => runOf(n)),
      // Newest merge first: ASF-11 undid ASF-10, so ASF-3 is back in.
      undos: [
        { key: 'ASF-11', undo: takeBack('ASF-10') },
        { key: 'ASF-10', undo: takeBack('ASF-3') },
        { key: 'ASF-9', undo: takeBack('ASF-1') },
        { key: 'ASF-8', undo: takeBack('ASF-2') },
        { key: 'ASF-12', undo: takeBack('ASF-5') },
        { key: 'ASF-13', undo: goBack as BriefUndo },
      ],
    });
    const v = await digests.build(WEEK, caller());
    expect(v.takenBack).toEqual([
      { app: 'api', count: 1 },
      { app: 'web', count: 1 },
    ]);
  });

  it('the all-apps steps row is the median of the raw values, not a median of the app medians', async () => {
    const log = new Log();
    const step = (run: number, at: number, minutes: number, state: 'ok' | 'failed' = 'ok') =>
      log.add(
        'step.ended',
        t(at),
        { ...STEP_ENDED, kind: 'build', state, wallMs: minutes * 60_000 },
        { workItemId: uuid('1', run), runId: uuid('2', run) },
      );
    // web: 1, 1 and 1 minutes; api: 10 minutes ok and one failed step (counted, not in the median).
    for (const [k, at] of [1, 1.1, 1.2].entries()) step(k + 1, at, 1);
    step(4, 2, 10);
    step(5, 2.1, 30, 'failed');
    const v = await makeCtx({
      log,
      items: [1, 2, 3, 4, 5].map((n) => itemOf(n)),
      runs: [runOf(1), runOf(2), runOf(3), runOf(4, { app: 'api' }), runOf(5, { app: 'api' })],
    }).digests.build(WEEK, caller());
    expect(v.steps).toEqual([
      { app: 'api', kind: 'build', count: 2, medianMinutes: 10 },
      { app: 'web', kind: 'build', count: 3, medianMinutes: 1 },
      // Over 1, 1, 1 and 10: 1 (a median of the two app medians would be 5.5).
      { app: null, kind: 'build', count: 5, medianMinutes: 1 },
    ]);
  });

  it('a list over the row cap is omitted and logged; at the cap it is served', async () => {
    // One ending per app: as many `ended` rows as apps.
    const endings = (apps: number) => {
      const log = new Log();
      for (const n of range(1, apps)) move(log, n, t(1), 'triaged', 'cancelled');
      change(log, { n: apps + 1, opened: t(2) });
      return { log, items: range(1, apps + 1).map((n) => itemOf(n, { app: `app-${n}` })) };
    };
    const over = endings(DIGEST_DASHBOARD_ROWS_MAX);
    const warns: [string, unknown][] = [];
    const v = await makeCtx({ ...over, runs: [runOf(DIGEST_DASHBOARD_ROWS_MAX + 1)], warns }).digests.build(
      WEEK,
      caller(),
    );
    expect(v).not.toHaveProperty('ended');
    expect(warns).toContainEqual(['observe.digest.part_unavailable', { part: 'ended' }]);
    expect(v.window.mergedInWeek).toBe(1);
    expect(v.takenBack).toEqual([]);
    expect(v.steps?.map((s) => s.count)).toEqual([1, 1]);
    expect(DigestViewSchema.safeParse(v).success).toBe(true);
    const at = endings(DIGEST_DASHBOARD_ROWS_MAX - 1);
    const w = await makeCtx({ ...at, runs: [runOf(DIGEST_DASHBOARD_ROWS_MAX)] }).digests.build(WEEK, caller());
    expect(w.ended).toHaveLength(DIGEST_DASHBOARD_ROWS_MAX);
  });

  it('a part that throws or is out of shape is omitted and logged; the digest still answers', async () => {
    const log = new Log();
    change(log, { n: 1, opened: t(1) });
    runFailed(log, 2, 2, t(2), 'checks'); // not a limit: `limitFailures` reads no run
    const items = [itemOf(1), itemOf(2)];
    // A step of a run only the dashboard reads (number 8 and the limit failures read their own).
    log.add('step.ended', t(3), STEP_ENDED, { workItemId: uuid('1', 2), runId: uuid('2', 30) });
    // The runs cannot be read: the parts that need them go, `ended` and `takenBack` stay.
    const warns: [string, unknown][] = [];
    const v = await makeCtx({ log, items, runs: [runOf(1), runOf(2)], runsFail: [uuid('2', 30)], warns }).digests.build(
      WEEK,
      caller(),
    );
    expect(v).not.toHaveProperty('spend');
    expect(v).not.toHaveProperty('steps');
    expect(v).not.toHaveProperty('failedRuns');
    expect(v.ended).toEqual([{ app: 'web', state: 'merged', count: 1 }]);
    expect(v.takenBack).toEqual([]);
    expect(v.window.mergedInWeek).toBe(1);
    expect(warns).toEqual(
      expect.arrayContaining([
        ['observe.digest.part_unavailable', { read: 'runs' }],
        ['observe.digest.part_unavailable', { part: 'spend' }],
        ['observe.digest.part_unavailable', { part: 'steps' }],
        ['observe.digest.part_unavailable', { part: 'failedRuns' }],
      ]),
    );
    // The undos cannot be read: only `takenBack` goes.
    const u = await makeCtx({ log, items, runs: [runOf(1), runOf(2), runOf(30)], undos: 'fail' }).digests.build(
      WEEK,
      caller(),
    );
    expect(u).not.toHaveProperty('takenBack');
    expect(u.failedRuns).toEqual({ total: 1, byReason: [{ app: 'web', reason: 'checks', count: 1 }] });
    // A model the schema refuses: `spend` alone goes, never the whole digest.
    const m = await makeCtx({
      log,
      items,
      runs: [runOf(1, { modelId: 'not a model!' }), runOf(2), runOf(30)],
    }).digests.build(WEEK, caller());
    expect(m).not.toHaveProperty('spend');
    expect(m.steps).toHaveLength(4); // build and triage, per app and for all apps
    expect(DigestViewSchema.safeParse(m).success).toBe(true);
  });

  it("the dashboard's lookups are batched: its runs join the turn's batch, its items are one read", async () => {
    const log = new Log();
    runFailed(log, 1, 1, t(1), 'limit'); // the limit failures read run 1 in the first turn
    log.add('step.ended', t(2), STEP_ENDED, { workItemId: uuid('1', 2), runId: uuid('2', 30) }); // the dashboard alone
    for (const n of [3, 4, 5]) move(log, n, t(3), 'triaged', 'cancelled'); // items the dashboard alone reads
    const [runBatches, itemBatches]: string[][][] = [[], []];
    const v = await makeCtx({
      log,
      items: [1, 2, 3, 4, 5].map((n) => itemOf(n)),
      runs: [runOf(1, { reason: 'limit' }), runOf(30, { workItemId: uuid('1', 2) })],
      runBatches,
      itemBatches,
    }).digests.build(WEEK, caller());
    expect(runBatches).toEqual([[uuid('2', 1), uuid('2', 30)]]);
    // The dashboard's items (and run 1's, which the limit failures then find remembered): one read.
    expect(itemBatches).toEqual([[1, 3, 4, 5].map((n) => uuid('1', n))]);
    expect(v.failedRuns).toEqual({ total: 1, byReason: [{ app: 'web', reason: 'limit', count: 1 }] });
    expect(v.ended).toEqual([{ app: 'web', state: 'cancelled', count: 3 }]);
  });

  it('never per person: only app, state, model, kind and reason name a row', async () => {
    const log = new Log();
    change(log, { n: 1, opened: t(1) });
    runFailed(log, 2, 2, t(2), 'checks');
    const v = await makeCtx({
      log,
      items: [itemOf(1), itemOf(2)],
      runs: [runOf(1), runOf(2)],
      undos: [{ key: 'ASF-9', undo: takeBack('ASF-1') }],
    }).digests.build(WEEK, caller());
    // Every part holds a row, so every row's keys are walked.
    for (const rows of [v.ended, v.takenBack, v.spend, v.steps, v.failedRuns?.byReason]) {
      expect(rows?.length).toBeGreaterThan(0);
    }
    const keys = new Set(
      [v.ended, v.takenBack, v.spend, v.steps, v.failedRuns?.byReason].flatMap((rows) =>
        (rows ?? []).flatMap((r) => Object.keys(r)),
      ),
    );
    expect([...keys].sort()).toEqual([
      'app',
      'count',
      'kind',
      'medianMinutes',
      'model',
      'reason',
      'state',
      'stepKind',
      'usd',
    ]);
    expect(Object.keys(v.failedRuns ?? {}).sort()).toEqual(['byReason', 'total']);
  });
});

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
