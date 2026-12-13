// Autonomy AU-5 (decision 89): `autoMerge.mode: agent-reviewed` through the poller, on the real
// store and FakeForge. It merges only what `low-risk` would, and only once the review agent approved
// the checked head, `factory/verify` passed, no check-weakening flag is on the diff and the item was
// accepted by the owner (or a rule). Each §4 "never auto-merged" line has its own test here: the
// always-human and never-auto-merge path classes, check-weakening flags, onboarding and Program
// runs, pull requests over `maxLines`, and pull requests the agent did not approve at the head.
import {
  CODE_HEALTH_STATUS,
  DIFF_COVERAGE_STATUS,
  type EffectiveAutoMerge,
  type EffectiveConfig,
  type Store,
} from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { trackerUpdatesOf } from '../items/updates.js';
import { tryAutoMerge } from './auto-merge.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { APP, effectiveConfig, type Harness, makeHarness, reviewBrief, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;
const DAY_MS = 86_400_000;

const AGENT: EffectiveAutoMerge = {
  apps: null,
  paths: ['docs/**', '.github/**', 'scripts/**', 'AGENTS.md'],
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
const LOW_ONLY = {
  verdict: 'request-changes',
  summary: 'A nit.',
  findings: [{ severity: 'low', file: 'docs/guide.md', line: 1, title: 'typo', detail: '' }],
};

d('autonomy AU-5: agent-reviewed auto-merge', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  let realActivity: Store['ownerActivity'];
  let realForgeIdOf: Store['forgeIdOf'];
  let realGetItem: Store['getWorkItem'];
  let realGetBrief: Store['getBrief'];
  let itemRoutes: Map<string, 'program' | 'onboard'>;
  let foreignAcceptor: Set<string>;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });

  beforeAll(async () => {
    db = await freshDatabase('agent_reviewed');
    realActivity = db.store.ownerActivity;
    realForgeIdOf = db.store.forgeIdOf;
    realGetItem = db.store.getWorkItem;
    realGetBrief = db.store.getBrief;
  });
  afterAll(async () => {
    db.store.ownerActivity = realActivity;
    db.store.forgeIdOf = realForgeIdOf;
    db.store.getWorkItem = realGetItem;
    db.store.getBrief = realGetBrief;
    await db?.drop();
  });
  beforeEach(async () => {
    itemRoutes = new Map();
    foreignAcceptor = new Set();
    h = await makeHarness(db.store);
    const harness = h;
    db.store.ownerActivity = async () => [
      { person: 'p-owner', kind: 'merge', at: new Date(harness.clock.now().getTime() - DAY_MS) },
    ];
    db.store.forgeIdOf = async (p) => (p === 'p-owner' ? harness.forge.owner.id : realForgeIdOf.call(db.store, p));
    db.store.getWorkItem = async (id) => {
      const item = await realGetItem.call(db.store, id);
      const route = itemRoutes.get(id);
      return item && route ? { ...item, route } : item;
    };
    db.store.getBrief = async (id) => {
      const brief = await realGetBrief.call(db.store, id);
      return brief && foreignAcceptor.has(brief.workItemId) ? { ...brief, acceptedBy: 4242 } : brief;
    };
    mem = newPollerMemory();
    setPolicy(AGENT);
    h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW });
    h.forge.mergeGuard = false;
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  function setPolicy(autoMerge: EffectiveAutoMerge, over: Partial<EffectiveConfig['policy']> = {}) {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, {
      autoMerge,
      reviewAgent: { fixOn: ['high', 'medium'] },
      apps: { [APP]: { triggers: ['request'], reviews: 'optional' } },
      ...over,
    });
  }

  /** A change through verify to the review wait, CI green. */
  async function reviewed(files: Record<string, string> = DOCS_CHANGE) {
    const w = await waitingRun(h, { files });
    for (const [name, status] of Object.entries(ALL_GREEN))
      h.forge.setCheck(h.repo, w.run.headSha as string, name, status);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    const run = await db.store.getRun(w.run.id);
    expect(run?.waitKind).toBe('review');
    return { ...w, run: run ?? w.run };
  }

  const autoRows = async (runId: string) =>
    (await db.store.listLog({ runId, limit: 1000 })).filter((e) => e.event === 'merge.auto').map((e) => e.data);
  async function lastRefusal(runId: string) {
    const rows = await autoRows(runId);
    expect(rows.length).toBeGreaterThan(0);
    return rows[rows.length - 1] as { mode: string; refusals: string[]; merged: boolean };
  }

  it('merges once the review agent approved the head: merge.auto names the mode', async () => {
    const { run, item } = await reviewed();
    expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'approve-merge', wouldAutoMerge: true });
    h.steps.push({ result: { structured: APPROVE } });
    await tick();
    expect(h.forge.merges).toHaveLength(1);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
    expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
    const [auto] = await autoRows(run.id);
    expect(auto).toMatchObject({ mode: 'agent-reviewed', merged: true, headSha: run.headSha, refusals: [] });
  });

  it('§4: the agent asked for changes on the head: refused agent-review-missing, never merged', async () => {
    const { run } = await reviewed();
    h.steps.push({ result: { structured: LOW_ONLY } });
    for (let i = 0; i < 3; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    expect(await lastRefusal(run.id)).toMatchObject({ mode: 'agent-reviewed', refusals: ['agent-review-missing'] });
  });

  it('§4: an agent output that could not be read is no approval', async () => {
    const { run } = await reviewed();
    h.steps.push({ result: { structured: { verdict: 'approve' } } });
    await tick();
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['agent-review-missing']);
  });

  it('§4: no review agent configured (agent-reviewed alone): nothing approves, nothing merges', async () => {
    setPolicy(AGENT, { reviewAgent: undefined });
    const { run } = await reviewed();
    await tick();
    expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['agent-review-missing']);
  });

  it('§4: an approval of an older head does not count for a new one', async () => {
    const { run, pr } = await reviewed();
    // The agent's approval row, but for another head.
    await db.store.appendLog({
      workItemId: run.workItemId,
      runId: run.id,
      stepId: null,
      reason: null,
      actor: 'service',
      event: 'review.agent',
      data: { headSha: 'f'.repeat(40), verdict: 'approve', high: 0, medium: 0, low: 0, posted: true, fix: false },
      decision: 'info',
    });
    const out = await tryAutoMerge(
      h.ctx,
      {
        run,
        item: (await db.store.getWorkItem(run.workItemId)) as never,
        pr: await h.forge.getPR(h.repo, pr.number),
        repo: h.repo,
        config: h.config.current as EffectiveConfig,
      },
      () => true,
    );
    expect(out).toBe('refused');
    expect((await lastRefusal(run.id)).refusals).toEqual(['agent-review-missing']);
  });

  it('§4: an item not accepted by the owner or a rule: refused not-accepted', async () => {
    const { run, item } = await reviewed();
    foreignAcceptor.add(item.id);
    h.steps.push({ result: { structured: APPROVE } });
    await tick();
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toEqual(['not-accepted']);
  });

  it('§4: factory/verify not passed on the head: refused', async () => {
    const { run } = await reviewed();
    h.forge.setCheck(h.repo, run.headSha as string, 'factory/verify', 'failure');
    h.steps.push({ result: { structured: APPROVE } });
    await tick();
    expect(h.forge.merges).toEqual([]);
    expect((await lastRefusal(run.id)).refusals).toContain('checks-not-green');
  });

  it.each([
    ['an always-human path (.github/workflows)', { '.github/workflows/ci.yml': 'on: push\n' }],
    ['a never-auto-merge path (AGENTS.md)', { 'AGENTS.md': '# Agents\n' }],
    ['a check-weakening flag (a shared CI script)', { 'scripts/ci-rust.sh': '#!/bin/sh\ncargo clippy || true\n' }],
    ['a check-weakening flag (a new suppression)', { 'docs/guide.md': '<!-- eslint-disable -->\n' }],
  ])('§4: %s is never auto-merged, even with the agent’s approval', async (_name, files) => {
    const { run } = await reviewed(files);
    h.steps.push({ result: { structured: APPROVE } });
    for (let i = 0; i < 3; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    expect((await db.store.getRun(run.id))?.tier).not.toBe('approve-merge');
  });

  it('§4: a pull request over maxLines is never auto-merged', async () => {
    const big = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n');
    const { run } = await reviewed({ 'docs/guide.md': `${big}\n` });
    h.steps.push({ result: { structured: APPROVE } });
    for (let i = 0; i < 3; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    // Over `autoMerge.maxLines` (50; the tier's own limit is 200): the report says no.
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', wouldAutoMerge: false });
  });

  it.each(['program', 'onboard'] as const)(
    '§4: a %s run is never auto-merged (and gets no agent review)',
    async (route) => {
      const { run, pr } = await reviewed();
      itemRoutes.set(run.workItemId, route);
      const item = await db.store.getWorkItem(run.workItemId);
      const out = await tryAutoMerge(
        h.ctx,
        {
          run,
          item: item as never,
          pr: await h.forge.getPR(h.repo, pr.number),
          repo: h.repo,
          config: h.config.current as EffectiveConfig,
        },
        () => true,
      );
      expect(out).toBe('not-candidate');
      expect(h.forge.merges).toEqual([]);
    },
  );

  it('a repo not marked review-optional stays report-only (refused reviews-required, mode named)', async () => {
    setPolicy(AGENT, { apps: { [APP]: { triggers: ['request'] } } });
    const { run } = await reviewed();
    h.steps.push({ result: { structured: APPROVE } });
    await tick();
    expect(h.forge.merges).toEqual([]);
    expect(await lastRefusal(run.id)).toMatchObject({ mode: 'agent-reviewed', refusals: ['reviews-required'] });
  });

  // ---- autonomy review fixes (S-M1, C-M2) ----

  /** Links the item as AU-3's hand-over does: a follow-up of the owner's change request (source `review`). */
  async function asReviewFollowUp(itemId: string, reviewId: number) {
    const port = trackerUpdatesOf(db.store);
    if (!port) throw new Error('no tracker-update port');
    const parent = await waitingRun(h);
    await port.claimFollowUp({
      source: 'review',
      sourceId: reviewId,
      parentWorkItemId: parent.item.id,
      at: new Date(),
    });
    await port.setFollowUpItem({ source: 'review', sourceId: reviewId, workItemId: itemId });
  }

  /** The service log's warnings with their fields, from now on. */
  function warnLines(): string[] {
    const seen: string[] = [];
    const log = h.ctx.log as { warn: (e: string, f?: Record<string, unknown>) => void };
    const before = log.warn;
    log.warn = (e, f) => {
      seen.push(`${e} ${JSON.stringify(f ?? {})}`);
      before(e, f);
    };
    return seen;
  }

  it.each(['agent-reviewed', 'low-risk'] as const)(
    'S-M1 (%s): a follow-up of the owner’s change request is never auto-merged, even with the agent’s approval',
    async (mode) => {
      setPolicy({ ...AGENT, mode });
      const warned = warnLines();
      const { run, item } = await reviewed();
      await asReviewFollowUp(item.id, mode === 'low-risk' ? 880_001 : 880_002);
      h.steps.push({ result: { structured: APPROVE } });
      for (let i = 0; i < 3; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await lastRefusal(run.id)).toMatchObject({ mode, refusals: ['reviews-required'] });
      expect(warned.some((l) => l.includes('automerge.needs_person') && l.includes('review-follow-up'))).toBe(true);
    },
  );

  it.each(['agent-reviewed', 'low-risk'] as const)(
    'S-M1 (%s): a run started from an unmerged parent’s head is never auto-merged',
    async (mode) => {
      setPolicy({ ...AGENT, mode });
      const warned = warnLines();
      const w = await waitingRun(h, { files: DOCS_CHANGE, startFrom: { sessionPr: 7 } });
      for (const [name, status] of Object.entries(ALL_GREEN))
        h.forge.setCheck(h.repo, w.run.headSha as string, name, status);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      h.steps.push({ result: { structured: APPROVE } });
      for (let i = 0; i < 3; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await lastRefusal(w.run.id)).toMatchObject({ mode, refusals: ['reviews-required'] });
      expect(warned.some((l) => l.includes('automerge.needs_person') && l.includes('session-head'))).toBe(true);
    },
  );

  it('S-M1: the owner’s approval of the head still merges such a follow-up', async () => {
    const { run, item, pr } = await reviewed();
    await asReviewFollowUp(item.id, 880_003);
    h.steps.push({ result: { structured: APPROVE } });
    await tick();
    expect(h.forge.merges).toEqual([]);
    h.forge.addReview(h.repo, pr.number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: run.headSha as string,
      body: '',
    });
    await tick();
    expect(h.forge.merges).toHaveLength(1);
  });

  it('C-M2 (low-risk with the review agent on): the agent’s request for changes past the budget holds the merge', async () => {
    setPolicy({ ...AGENT, mode: 'low-risk' }, { fixSteps: 0 });
    const HIGH = {
      verdict: 'request-changes',
      summary: 'The guide gives the wrong flag.',
      findings: [{ severity: 'high', file: 'docs/guide.md', line: 3, title: 'wrong flag', detail: '' }],
    };
    const warned = warnLines();
    const { run } = await reviewed();
    h.steps.push({ result: { structured: HIGH } });
    for (let i = 0; i < 3; i += 1) await tick();
    expect(h.forge.merges).toEqual([]);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    expect(await lastRefusal(run.id)).toMatchObject({ mode: 'low-risk', refusals: ['agent-review-missing'] });
    expect(warned.some((l) => l.includes('review.agent_needs_owner') && l.includes('budget used'))).toBe(true);
    expect(warned.some((l) => l.includes('automerge.agent_changes_requested'))).toBe(true);
  });

  // V1 item 4 (R2): a pause that stops the fix never drops the request, so no second look can approve over it.
  describe.each(['agent-reviewed', 'low-risk'] as const)(
    'a pause stops the fix of a request for changes (%s)',
    (mode) => {
      const HIGH = {
        verdict: 'request-changes',
        summary: 'The guide tells the reader to run a command that deletes data.',
        findings: [{ severity: 'high', file: 'docs/guide.md', line: 3, title: 'wrong command', detail: 'It deletes.' }],
      };
      /** As production pauses: the flag `control.paused()` reads and the one the store's move reads. */
      const pause = async (paused: boolean) => {
        await db.store.setPaused({ paused, reason: paused ? 'test' : null, killLive: false, actor: 'service' });
        h.control.isPaused = paused;
      };
      afterEach(() => pause(false));

      it.each(['during the agent’s step', 'just after its review is posted', 'in the store only, as the fix starts'])(
        '%s: the request is kept and holds the merge after resume; no second look',
        async (when) => {
          setPolicy({ ...AGENT, mode });
          const warned = warnLines();
          const { run } = await reviewed();
          if (when === 'during the agent’s step') {
            h.steps.push({ result: { structured: HIGH }, during: () => pause(true) });
          } else {
            h.steps.push({ result: { structured: HIGH } });
            const post = h.forge.postReview.bind(h.forge);
            h.forge.postReview = async (...a: Parameters<typeof post>) => {
              await post(...a);
              await pause(true);
              if (when === 'in the store only, as the fix starts') h.control.isPaused = false;
            };
          }
          await tick();
          await pause(false);
          // What a second look would say, were there one.
          h.steps.push({ result: { structured: APPROVE } });
          for (let i = 0; i < 3; i += 1) await tick();
          expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify']);
          const rows = (await db.store.listLog({ runId: run.id, limit: 1000 })).filter(
            (e) => e.event === 'review.agent',
          );
          expect(rows.map((e) => e.data)).toEqual([
            expect.objectContaining({ verdict: 'request-changes', high: 1, posted: true, fix: false }),
          ]);
          expect(h.forge.appReviews).toHaveLength(1);
          expect(h.forge.merges).toEqual([]);
          expect(await lastRefusal(run.id)).toMatchObject({ mode, merged: false, refusals: ['agent-review-missing'] });
          expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review', fixSteps: 0 });
          const needs = warned.filter((l) => l.includes('review.agent_needs_owner'));
          expect(needs).toHaveLength(1);
          expect(needs[0]).toContain('the factory was paused');
        },
      );
    },
  );

  it('C-M2 (low-risk): a low-only request (not in fixOn) does not hold the merge', async () => {
    setPolicy({ ...AGENT, mode: 'low-risk' });
    await reviewed();
    h.steps.push({ result: { structured: LOW_ONLY } });
    for (let i = 0; i < 3; i += 1) await tick();
    expect(h.forge.merges).toHaveLength(1);
  });
});
