// V5-7: the two call points of the auto-merge report (plan-v0.5 3.6), when the tier is chosen
// (`at: tier`) and at merge (`at: merge`), on the real store and FakeForge (merge guard on).
// Scenarios (az), (ba), (bb) at the module's level; inv-43: no merge without the owner's approval.
// v0.8 (V8-6): the owner named in CODEOWNERS is active unless a test says otherwise (inv-75's
// rule); (by) eight silent weeks, and inv-71's merge half (a gated item's fix), at both points.
import {
  type Actor,
  type AutoMergeReportRecord,
  CODE_HEALTH_STATUS,
  DIFF_COVERAGE_STATUS,
  type EffectiveAutoMerge,
  type Store,
  VERIFY_STATUS_CONTEXT,
} from '@asf/api';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';
import { postReview, startVerify } from './verify.js';

const d = baseUrl ? describe : describe.skip;
const DAY_MS = 86_400_000;

const DOCS: EffectiveAutoMerge = { apps: null, paths: ['docs/**'], maxLines: 50, require: ['ci/test'] };
const DOCS_CHANGE = { 'docs/guide.md': '# Guide\n\nRun `export --json`.\n' };

type Stored = { runId: string; report: AutoMergeReportRecord; actor: Actor };

d('auto-merge report call points (V5-7)', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  let stored: Stored[];
  let realSet: Store['setAutoMergeReport'];
  let realActivity: Store['ownerActivity'];
  let realForgeIdOf: Store['forgeIdOf'];
  let realGetItem: Store['getWorkItem'];
  /** The owner's last act (`store.ownerActivity`), relative to the harness clock; null: none. */
  let ownerActedMsAgo: number | null;
  let gatedItems: Set<string>;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const reportsOf = (runId: string, at?: 'tier' | 'merge') =>
    stored.filter((s) => s.runId === runId && (at === undefined || s.report.at === at)).map((s) => s.report);

  beforeAll(async () => {
    db = await freshDatabase('automerge');
    realSet = db.store.setAutoMergeReport;
    realActivity = db.store.ownerActivity;
    realForgeIdOf = db.store.forgeIdOf;
    realGetItem = db.store.getWorkItem;
  });
  afterAll(async () => {
    db.store.setAutoMergeReport = realSet;
    db.store.ownerActivity = realActivity;
    db.store.forgeIdOf = realForgeIdOf;
    db.store.getWorkItem = realGetItem;
    await db?.drop();
  });
  beforeEach(async () => {
    stored = [];
    // The store's own query is V5-1's (its contract tests); here the report is recorded as sent.
    db.store.setAutoMergeReport = async (runId, report, actor) => {
      stored.push({ runId, report, actor });
    };
    // The store's person queries are V8-1's (their own tests); here the owner's acts are scripted.
    ownerActedMsAgo = DAY_MS;
    gatedItems = new Set();
    h = await makeHarness(db.store);
    const harness = h;
    db.store.ownerActivity = async () =>
      ownerActedMsAgo === null
        ? []
        : [{ person: 'p-owner', kind: 'merge', at: new Date(harness.clock.now().getTime() - ownerActedMsAgo) }];
    db.store.forgeIdOf = async (p) => (p === 'p-owner' ? harness.forge.owner.id : realForgeIdOf.call(db.store, p));
    db.store.getWorkItem = async (id) => {
      const item = await realGetItem.call(db.store, id);
      return item && gatedItems.has(id) ? { ...item, gated: true, trackerId: '41' } : item;
    };
    mem = newPollerMemory();
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, { autoMerge: DOCS });
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  function setChecks(head: string, checks: Record<string, 'success' | 'failure' | 'neutral' | 'pending'>) {
    for (const [name, status] of Object.entries(checks)) h.forge.setCheck(h.repo, head, name, status);
  }

  const ALL_GREEN = { 'ci/test': 'success', [DIFF_COVERAGE_STATUS]: 'success' } as const;

  /** A docs change through verify to the review wait, checks as given. */
  async function reviewed(
    opts: {
      files?: Record<string, string>;
      checks?: Record<string, 'success' | 'neutral'>;
      verdict?: 'pass' | 'concerns';
    } = {},
  ) {
    const w = await waitingRun(h, { files: opts.files ?? DOCS_CHANGE });
    setChecks(w.run.headSha as string, opts.checks ?? ALL_GREEN);
    h.steps.push({ result: { structured: reviewBrief(opts.verdict ?? 'pass') } });
    await tick();
    expect((await db.store.getRun(w.run.id))?.waitKind).toBe('review');
    return w;
  }

  function approve(run: { prNumber: number | null; headSha: string | null }) {
    h.forge.addReview(h.repo, run.prNumber as number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: run.headSha as string,
    });
  }

  it('(az) a green docs change: would at the tier, no merge for 50 ticks, merged on approval and reported again', async () => {
    const { run } = await reviewed();
    expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'approve-merge' });
    expect(reportsOf(run.id)).toEqual([{ would: true, blockers: [], at: 'tier' }]);
    expect(stored[0]?.actor).toBe('service');

    for (let i = 0; i < 50; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    expect(h.forge.mergeGuardTrips).toEqual([]);
    expect((await h.forge.getPR(h.repo, run.prNumber as number)).state).toBe('open');
    expect(reportsOf(run.id)).toHaveLength(1);

    approve(run);
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    expect(h.forge.merges).toHaveLength(1);
    expect(h.forge.mergeGuardTrips).toEqual([]);
    expect(reportsOf(run.id, 'merge')).toEqual([{ would: true, blockers: [], at: 'merge' }]);
    await tick();
    expect(reportsOf(run.id)).toHaveLength(2);
  });

  it('(ba) diff-coverage missing is coverage-unknown', async () => {
    const { run } = await reviewed({ checks: { 'ci/test': 'success' } });
    expect(reportsOf(run.id, 'tier')).toEqual([{ would: false, blockers: ['coverage-unknown'], at: 'tier' }]);
    // It never changes the tier (decision 44 is a report rule here).
    expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'approve-merge' });
  });

  it('(ba) diff-coverage not green is coverage-red', async () => {
    const { run } = await reviewed({ checks: { 'ci/test': 'success', [DIFF_COVERAGE_STATUS]: 'neutral' } });
    expect(reportsOf(run.id, 'tier')).toEqual([{ would: false, blockers: ['coverage-red'], at: 'tier' }]);
  });

  it('(ba) one file outside docs/** is path-outside', async () => {
    const { run } = await reviewed({ files: { ...DOCS_CHANGE, 'src/export.ts': 'export const x = 3;\n' } });
    expect(reportsOf(run.id, 'tier')).toEqual([{ would: false, blockers: ['path-outside'], at: 'tier' }]);
  });

  it('(bb) verify answers concerns on a green docs change: verify-not-pass, full review', async () => {
    const { run } = await reviewed({ verdict: 'concerns' });
    expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'full-review' });
    const [r] = reportsOf(run.id, 'tier');
    expect(r?.blockers).toEqual(expect.arrayContaining(['not-approve-merge', 'verify-not-pass']));
    expect(r?.would).toBe(false);
  });

  it('(bb) AGENTS.md under autoMerge.paths ["**"]: full review, not-approve-merge', async () => {
    h.config.current = effectiveConfig(h.repo, h.config.current?.commit as string, {
      autoMerge: { ...DOCS, paths: ['**'] },
    });
    const { run } = await reviewed({ files: { 'AGENTS.md': '# Agents\n' } });
    expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'full-review' });
    expect(reportsOf(run.id, 'tier')[0]?.blockers).toEqual(['not-approve-merge']);
  });

  it('inv-42: package.json under autoMerge.paths ["**"] reports dependency-manifest', async () => {
    h.config.current = effectiveConfig(h.repo, h.config.current?.commit as string, {
      autoMerge: { ...DOCS, paths: ['**'] },
    });
    const { run } = await reviewed({ files: { 'package.json': '{"dependencies":{"left-pad":"1.3.0"}}\n' } });
    const [r] = reportsOf(run.id, 'tier');
    expect(r?.blockers).toEqual(expect.arrayContaining(['not-approve-merge', 'dependency-manifest']));
  });

  it('inv-45: code-health in require, red: full review, required-status-not-green', async () => {
    h.config.current = effectiveConfig(h.repo, h.config.current?.commit as string, {
      approveMerge: { maxLines: 200, require: ['factory/verify', CODE_HEALTH_STATUS] },
      autoMerge: { ...DOCS, require: ['ci/test', CODE_HEALTH_STATUS] },
    });
    const { run } = await reviewed({ checks: { ...ALL_GREEN, [CODE_HEALTH_STATUS]: 'neutral' } });
    expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'full-review' });
    expect(reportsOf(run.id, 'tier')[0]?.blockers).toEqual(['not-approve-merge', 'required-status-not-green']);
  });

  it('inv-38: an agent-raised item is reported agent-raised', async () => {
    const w = await waitingRun(h, { files: DOCS_CHANGE });
    const config = h.config.current;
    if (!config) throw new Error('no config');
    setChecks(w.run.headSha as string, ALL_GREEN);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    const checks = [
      { name: 'ci/test', status: 'success' as const },
      { name: DIFF_COVERAGE_STATUS, status: 'success' as const },
    ];
    await startVerify(h.ctx, { ...w, item: { ...w.item, origin: 'agent' }, repo: h.repo, config, checks });
    expect(reportsOf(w.run.id, 'tier')).toEqual([{ would: false, blockers: ['agent-raised'], at: 'tier' }]);
  });

  it('at merge, the stored tier is a floor and the verify status is read again', async () => {
    const { run } = await reviewed({ verdict: 'concerns' });
    approve(run);
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    const [r] = reportsOf(run.id, 'merge');
    expect(r?.blockers).toEqual(expect.arrayContaining(['not-approve-merge', 'verify-not-pass']));
  });

  it('a pull request the owner merges by hand is reported at merge once', async () => {
    const { run } = await reviewed();
    const pr = await h.forge.getPR(h.repo, run.prNumber as number);
    // The owner approves and merges on the forge before the poller sees the approval.
    approve(run);
    await h.forge.mergeByOwner(h.repo, pr.number, pr.headSha, 'by hand');
    await tick();
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    expect(h.forge.ownerMerges).toHaveLength(1);
    expect(reportsOf(run.id, 'merge')).toEqual([{ would: true, blockers: [], at: 'merge' }]);
  });

  it('a red code-health the owner merges over is reported at merge (ay)', async () => {
    h.config.current = effectiveConfig(h.repo, h.config.current?.commit as string, {
      approveMerge: { maxLines: 200, require: ['factory/verify', CODE_HEALTH_STATUS] },
      autoMerge: { ...DOCS, require: [CODE_HEALTH_STATUS] },
    });
    const { run } = await reviewed({ checks: { ...ALL_GREEN, [CODE_HEALTH_STATUS]: 'neutral' } });
    const pr = await h.forge.getPR(h.repo, run.prNumber as number);
    approve(run);
    await h.forge.mergeByOwner(h.repo, pr.number, pr.headSha, 'over red');
    await tick();
    expect(reportsOf(run.id, 'merge')[0]?.blockers).toEqual(['not-approve-merge', 'required-status-not-green']);
  });

  it('(by) eight silent weeks: a green docs change reports no-owner at both points; no merge without the owner', async () => {
    ownerActedMsAgo = 8 * 7 * DAY_MS + 1;
    const { run } = await reviewed();
    expect(reportsOf(run.id, 'tier')).toEqual([{ would: false, blockers: ['no-owner'], at: 'tier' }]);
    // inv-43: nothing merges on its own, whatever the report says.
    for (let i = 0; i < 20; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    approve(run);
    await tick();
    expect(h.forge.merges).toHaveLength(1);
    expect(h.forge.mergeGuardTrips).toEqual([]);
    expect(reportsOf(run.id, 'merge')).toEqual([{ would: false, blockers: ['no-owner'], at: 'merge' }]);
  });

  it('(by) an owner’s act lifts it: the next change reports would auto-merge yes', async () => {
    ownerActedMsAgo = 9 * 7 * DAY_MS;
    const first = await reviewed();
    expect(reportsOf(first.run.id, 'tier')[0]?.blockers).toEqual(['no-owner']);
    ownerActedMsAgo = 60_000;
    await h.control.kill(first.run.id, 'killed', 'service');
    const next = await reviewed();
    expect(reportsOf(next.run.id, 'tier')).toEqual([{ would: true, blockers: [], at: 'tier' }]);
  });

  it('a CODEOWNERS the forge cannot read is no owner (fail closed), report only', async () => {
    h.forge.failReads(new Set(['codeowners']));
    const { run } = await reviewed();
    expect(reportsOf(run.id, 'tier')[0]?.blockers).toEqual(['no-owner']);
    expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'approve-merge' });
  });

  it('inv-71 (merge half): a gated item’s fix reports non-member at the tier and at merge', async () => {
    const w = await waitingRun(h, { files: DOCS_CHANGE });
    gatedItems.add(w.item.id);
    setChecks(w.run.headSha as string, ALL_GREEN);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(reportsOf(w.run.id, 'tier')).toEqual([{ would: false, blockers: ['non-member'], at: 'tier' }]);
    approve(w.run);
    await tick();
    expect(await db.store.getRun(w.run.id)).toMatchObject({ state: 'done' });
    expect(reportsOf(w.run.id, 'merge')).toEqual([{ would: false, blockers: ['non-member'], at: 'merge' }]);
  });

  it('a store that fails the report changes nothing else: the run is in review, a warning is logged', async () => {
    db.store.setAutoMergeReport = async () => {
      throw new Error('down');
    };
    const w = await waitingRun(h, { files: DOCS_CHANGE });
    setChecks(w.run.headSha as string, ALL_GREEN);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(await db.store.getRun(w.run.id)).toMatchObject({ waitKind: 'review', tier: 'approve-merge' });
    expect(h.warnings).toContain('automerge.report_failed');
  });

  it('a run killed during verify gets no report', async () => {
    const w = await waitingRun(h, { files: DOCS_CHANGE });
    setChecks(w.run.headSha as string, ALL_GREEN);
    h.steps.push({
      result: { structured: reviewBrief('pass') },
      during: () => h.control.kill(w.run.id, 'killed', 'service').then(() => undefined),
    });
    await tick();
    expect(reportsOf(w.run.id)).toEqual([]);
  });

  it('a session head is reported not-a-run and nothing is stored', async () => {
    const w = await waitingRun(h, { files: DOCS_CHANGE });
    const config = h.config.current;
    if (!config) throw new Error('no config');
    const posted = await postReview(
      h.ctx,
      {
        key: w.item.key,
        workItemId: w.item.id,
        app: w.run.app,
        runId: null,
        repo: h.repo,
        pr: w.pr,
        config,
        checks: [
          { name: 'ci/test', status: 'success' },
          { name: DIFF_COVERAGE_STATUS, status: 'success' },
        ],
        baseSha: w.pr.baseSha,
        brief: { title: 'T', intent: 'I', acceptance: ['c'] },
        budgetMs: 60_000,
        origin: 'person',
      },
      reviewBrief('pass'),
      false,
    );
    expect(posted.autoMerge.blockers).toContain('not-a-run');
    expect(posted.autoMerge.would).toBe(false);
    expect(stored).toEqual([]);
    // The status is set on the head as for any session review; only the report is not stored.
    const statuses = await h.forge.checks(h.repo, w.pr.headSha);
    expect(statuses.find((c) => c.name === VERIFY_STATUS_CONTEXT)?.status).toBe('success');
  });

  it('the real store keeps the report, when V5-1 has built it', async (t) => {
    const { run } = await reviewed();
    try {
      await realSet(run.id, { would: true, blockers: [], at: 'tier' }, 'service');
    } catch (err) {
      if (err instanceof Error && err.name === 'StoreNotBuilt') return t.skip();
      throw err;
    }
    expect(await db.store.getRun(run.id)).toMatchObject({ wouldAutoMerge: true, autoMergeBlockers: [] });
  });
});
