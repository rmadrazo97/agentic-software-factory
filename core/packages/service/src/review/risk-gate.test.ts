// AU-16 (plan-autonomy §3 "Autopilot", §4.4, §4.5): the merge's risk limit through the poller, on
// the real store and FakeForge. With `autoMergeMaxRisk: low` a low-risk change merges as AU-5 would;
// a higher (or unclassified) one is refused `risk` until the owner or a Ship member writes `/approve`
// on the pull request after the factory published its head. Approvals by anyone else, by a bot or
// an App, or made before the head was published never count. Absent: today's behaviour.
import {
  type BriefBody,
  CODE_HEALTH_STATUS,
  DIFF_COVERAGE_STATUS,
  type EffectiveAutoMerge,
  type EffectiveConfig,
  type Store,
} from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { trackerUpdatesOf } from '../items/updates-port.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { APP, effectiveConfig, type Harness, makeHarness, reviewBrief, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;
const DAY_MS = 86_400_000;

const AGENT: EffectiveAutoMerge = {
  apps: null,
  paths: ['docs/**'],
  maxLines: 50,
  require: ['ci/test'],
  mode: 'agent-reviewed',
};
const DOCS_CHANGE = { 'docs/guide.md': '# Guide\n\nRun `export --json`.\n' };
const ALL_GREEN = { 'ci/test': 'success', [DIFF_COVERAGE_STATUS]: 'success', [CODE_HEALTH_STATUS]: 'success' } as const;
const NO_REVIEW: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci/test'],
  blocksForcePush: true,
  blocksDeletion: true,
};
const APPROVE = { verdict: 'approve', summary: 'Docs only; reads well.', findings: [] };

d('autonomy AU-16: the merge risk limit and /approve', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  let realActivity: Store['ownerActivity'];
  let realForgeIdOf: Store['forgeIdOf'];
  let realGetBrief: Store['getBrief'];
  /** Per work item: the classification its brief carries (none: unclassified). */
  let classOf: Map<string, Pick<BriefBody, 'kind' | 'risk'>>;
  let nextClass: Pick<BriefBody, 'kind' | 'risk'> | null;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });

  beforeAll(async () => {
    db = await freshDatabase('risk_gate');
    realActivity = db.store.ownerActivity;
    realForgeIdOf = db.store.forgeIdOf;
    realGetBrief = db.store.getBrief;
  });
  afterAll(async () => {
    db.store.ownerActivity = realActivity;
    db.store.forgeIdOf = realForgeIdOf;
    db.store.getBrief = realGetBrief;
    await db?.drop();
  });
  beforeEach(async () => {
    classOf = new Map();
    nextClass = null;
    h = await makeHarness(db.store);
    const harness = h;
    db.store.ownerActivity = async () => [
      { person: 'p-owner', kind: 'merge', at: new Date(harness.clock.now().getTime() - DAY_MS) },
    ];
    db.store.forgeIdOf = async (p) => (p === 'p-owner' ? harness.forge.owner.id : realForgeIdOf.call(db.store, p));
    db.store.getBrief = async (id) => {
      const brief = await realGetBrief.call(db.store, id);
      const c = brief ? classOf.get(brief.workItemId) : undefined;
      return brief && c ? { ...brief, body: { ...brief.body, ...c } } : brief;
    };
    mem = newPollerMemory();
    setPolicy({ autoMergeMaxRisk: 'low' });
    h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW });
    h.forge.mergeGuard = false;
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  function setPolicy(over: Partial<EffectiveConfig['policy']> = {}) {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, {
      autoMerge: AGENT,
      reviewAgent: { fixOn: ['high', 'medium'] },
      apps: { [APP]: { triggers: ['request'], reviews: 'optional' } },
      ...over,
    });
  }

  /** A change through verify and an approving review agent, CI green: the merge attempt is next. */
  async function reviewed(c: Pick<BriefBody, 'kind' | 'risk'> | null) {
    nextClass = c;
    const w = await waitingRun(h, { files: DOCS_CHANGE });
    if (nextClass) classOf.set(w.item.id, nextClass);
    for (const [name, status] of Object.entries(ALL_GREEN))
      h.forge.setCheck(h.repo, w.run.headSha as string, name, status);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    h.steps.push({ result: { structured: APPROVE } });
    await tick();
    const run = await db.store.getRun(w.run.id);
    return { ...w, run: run ?? w.run };
  }

  /** The factory's `publish.done` row for the run's head (the stub publisher writes none). */
  async function published(run: { id: string; workItemId: string; headSha: string | null }) {
    await db.store.appendLog({
      workItemId: run.workItemId,
      runId: run.id,
      stepId: null,
      reason: null,
      actor: 'service',
      event: 'publish.done',
      data: { commit: run.headSha, changedPaths: 1, prNumber: 1 } as never,
      decision: 'ok',
    });
  }

  const rowsOf = async (runId: string, event: string) =>
    (await db.store.listLog({ runId, limit: 1000 })).filter((e) => e.event === event).map((e) => e.data);
  async function lastRefusal(runId: string) {
    const rows = await rowsOf(runId, 'merge.auto');
    expect(rows.length).toBeGreaterThan(0);
    return rows[rows.length - 1] as { refusals: string[]; merged: boolean };
  }

  it('a low-risk change merges with no person (AU-5 as before)', async () => {
    const { run } = await reviewed({ kind: 'bugfix', risk: 'low' });
    expect(h.forge.merges).toHaveLength(1);
    expect((await db.store.getRun(run.id))?.state).toBe('done');
    expect(await rowsOf(run.id, 'merge.approval')).toEqual([]);
  });

  it('high risk waits for one approval: refused risk, then the owner’s /approve merges it', async () => {
    const { run, pr } = await reviewed({ kind: 'feature', risk: 'high' });
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['risk']);
    await published(run);
    h.forge.addPrComment(h.repo, pr.number, { kind: 'person', forgeId: h.forge.owner.id }, '/approve');
    await tick();
    expect(h.forge.merges).toHaveLength(1);
    expect((await db.store.getRun(run.id))?.state).toBe('done');
    const [approval] = await rowsOf(run.id, 'merge.approval');
    expect(approval).toMatchObject({ headSha: run.headSha, risk: 'high', approverId: h.forge.owner.id, source: 'pr' });
  });

  it('a feature the model calls low is medium: it waits too', async () => {
    const { run } = await reviewed({ kind: 'feature', risk: 'low' });
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['risk']);
  });

  it('unclassified waits (fail closed)', async () => {
    const { run } = await reviewed(null);
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['risk']);
  });

  it('/approve by a non-member, a bot or an App (ours too) is ignored', async () => {
    const { run, pr } = await reviewed({ kind: 'bugfix', risk: 'high' });
    await published(run);
    h.forge.addPrComment(h.repo, pr.number, { kind: 'person', forgeId: 4242 }, '/approve');
    h.forge.addPrComment(h.repo, pr.number, { kind: 'bot' }, '/approve');
    h.forge.addPrComment(h.repo, pr.number, { kind: 'app' }, '/approve');
    for (let i = 0; i < 2; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['risk']);
    expect(await rowsOf(run.id, 'merge.approval')).toEqual([]);
  });

  it('an approval made before the head was published is stale and ignored', async () => {
    const { run, pr } = await reviewed({ kind: 'bugfix', risk: 'high' });
    const forge = h.forge as unknown as { now: () => Date };
    const realNow = forge.now;
    forge.now = () => new Date(Date.now() - 10_000);
    try {
      h.forge.addPrComment(h.repo, pr.number, { kind: 'person', forgeId: h.forge.owner.id }, '/approve');
    } finally {
      forge.now = realNow;
    }
    await published(run);
    for (let i = 0; i < 2; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['risk']);
  });

  // Q-M1 (whole-release review): an `/approve` the service cannot act on is answered once per head.
  it('Q-M1: an /approve on a repo that requires reviews gets one reply saying why, never a merge', async () => {
    setPolicy({ autoMergeMaxRisk: 'low', apps: { [APP]: { triggers: ['request'], reviews: 'required' } } });
    const { run, pr } = await reviewed({ kind: 'feature', risk: 'high' });
    expect((await lastRefusal(run.id)).refusals).toEqual(['reviews-required']);
    await published(run);
    h.forge.addPrComment(h.repo, pr.number, { kind: 'person', forgeId: h.forge.owner.id }, '/approve');
    h.clock.advance(6 * 60_000);
    await tick();
    h.clock.advance(6 * 60_000);
    await tick();
    expect(h.forge.merges).toEqual([]);
    const replies = (await h.forge.ownComments(h.repo, pr.number)).filter((c) => c.startsWith('`/approve`'));
    expect(replies).toEqual([
      `\`/approve\` cannot ship this change: this repository requires a person's review. A person approves and merges the pull request on GitHub: https://github.com/${h.repo.owner}/${h.repo.name}/pull/${pr.number}`,
    ]);
    // Once per head across restarts: the claim is stored.
    const port = trackerUpdatesOf(db.store);
    expect(
      await port?.updateClaimedAt({
        workItemId: run.workItemId,
        kind: 'needs-you',
        ref: `reply-approve:${(run.headSha as string).slice(0, 12)}`,
      }),
    ).toBeInstanceOf(Date);
  });

  it('Q-M1: no reply where /approve is not on (no risk limit), or where it ships the change', async () => {
    setPolicy({ apps: { [APP]: { triggers: ['request'], reviews: 'required' } } });
    const { run, pr } = await reviewed({ kind: 'feature', risk: 'high' });
    await published(run);
    h.forge.addPrComment(h.repo, pr.number, { kind: 'person', forgeId: h.forge.owner.id }, '/approve');
    h.clock.advance(6 * 60_000);
    await tick();
    expect((await h.forge.ownComments(h.repo, pr.number)).filter((c) => c.startsWith('`/approve`'))).toEqual([]);
    setPolicy({ autoMergeMaxRisk: 'low' });
    const other = await reviewed({ kind: 'feature', risk: 'high' });
    await published(other.run);
    h.forge.addPrComment(h.repo, other.pr.number, { kind: 'person', forgeId: h.forge.owner.id }, '/approve');
    h.clock.advance(6 * 60_000);
    await tick();
    expect((await db.store.getRun(other.run.id))?.state).toBe('done');
    expect((await h.forge.ownComments(h.repo, other.pr.number)).filter((c) => c.startsWith('`/approve`'))).toEqual([]);
  });

  it('switch absent: a high-risk change merges as before (X-1 for AU-5)', async () => {
    setPolicy({});
    const { run } = await reviewed({ kind: 'feature', risk: 'high' });
    expect(h.forge.merges).toHaveLength(1);
    expect((await db.store.getRun(run.id))?.state).toBe('done');
  });
});
