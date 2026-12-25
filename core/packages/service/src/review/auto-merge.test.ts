// Decision 68: the auto-merge switch through the poller, on the real store and FakeForge.
// - Off (no `mode`, or `report-only`): report-only exactly as before: no merge, no `merge.auto`
//   row, the merge guard never trips, the owner's approval merges.
// - On (`low-risk`): a low-tier run merges with no person (actor `service`, `merge.auto` merged);
//   every blocker refuses, read again right before the merge (no-owner, non-member, below-ship,
//   code health, the branch's reviews, green CI on the head, the head unchanged since the checks,
//   a pause or an app kill); higher tiers stay report-only; the factory's own files never merge.
// - Decision 75: "on" acts only on a repo the Policy marks `apps.<name>.reviews: optional` (the
//   tests under "on" mark it). An unmarked repo stays report-only: `merge.auto` refused
//   `reviews-required` alone, once, under any rules; a marked repo whose branch lost §11's other
//   guards (status checks, force-push and deletion blocks) is refused `branch-rules`.
import { CODE_HEALTH_STATUS, DIFF_COVERAGE_STATUS, type EffectiveAutoMerge, type Store } from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { APP, effectiveConfig, type Harness, makeHarness, reviewBrief, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;
const DAY_MS = 86_400_000;

const DOCS: EffectiveAutoMerge = { apps: null, paths: ['docs/**'], maxLines: 50, require: ['ci/test'] };
const ON: EffectiveAutoMerge = { ...DOCS, mode: 'low-risk' };
const DOCS_CHANGE = { 'docs/guide.md': '# Guide\n\nRun `export --json`.\n' };
const ALL_GREEN = { 'ci/test': 'success', [DIFF_COVERAGE_STATUS]: 'success', [CODE_HEALTH_STATUS]: 'success' } as const;
/**
 * A branch whose rules need no approval (the App still cannot bypass them), as a review-optional
 * repo keeps them (decision 75): required checks, force-push and deletion blocked.
 */
const NO_REVIEW: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci/test'],
  blocksForcePush: true,
  blocksDeletion: true,
};

d('decision 68: the auto-merge switch', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  let realActivity: Store['ownerActivity'];
  let realForgeIdOf: Store['forgeIdOf'];
  let realGetItem: Store['getWorkItem'];
  let ownerActedMsAgo: number | null;
  let gatedItems: Set<string>;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });

  beforeAll(async () => {
    db = await freshDatabase('auto_merge_switch');
    realActivity = db.store.ownerActivity;
    realForgeIdOf = db.store.forgeIdOf;
    realGetItem = db.store.getWorkItem;
  });
  afterAll(async () => {
    db.store.ownerActivity = realActivity;
    db.store.forgeIdOf = realForgeIdOf;
    db.store.getWorkItem = realGetItem;
    await db?.drop();
  });
  beforeEach(async () => {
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
    setPolicy(ON);
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  /** The Policy's auto-merge block, and (decision 75) whether it marks the app review-optional. */
  function setPolicy(autoMerge: EffectiveAutoMerge | null, reviews: 'optional' | null = 'optional') {
    const current = h.config.current;
    if (!current) throw new Error('no config');
    h.config.current = effectiveConfig(h.repo, current.commit, {
      autoMerge,
      apps: { [APP]: { triggers: ['request'], ...(reviews ? { reviews } : {}) } },
    });
  }

  function setChecks(head: string, checks: Record<string, 'success' | 'failure' | 'neutral' | 'pending'>) {
    for (const [name, status] of Object.entries(checks)) h.forge.setCheck(h.repo, head, name, status);
  }

  /** A change through verify to the review wait, checks as given. */
  async function reviewed(
    opts: {
      files?: Record<string, string>;
      checks?: Record<string, 'success' | 'neutral'>;
      verdict?: 'pass' | 'concerns';
      acceptedBy?: number;
    } = {},
  ) {
    const { acceptedBy } = opts;
    const w = await waitingRun(h, { files: opts.files ?? DOCS_CHANGE, ...(acceptedBy ? { acceptedBy } : {}) });
    setChecks(w.run.headSha as string, opts.checks ?? ALL_GREEN);
    h.steps.push({ result: { structured: reviewBrief(opts.verdict ?? 'pass') } });
    await tick();
    const run = await db.store.getRun(w.run.id);
    expect(run?.waitKind).toBe('review');
    return { ...w, run: run ?? w.run };
  }

  async function events(runId: string, event: string) {
    return (await db.store.listLog({ runId, limit: 1000 })).filter((e) => e.event === event);
  }
  const autoRows = async (runId: string) => (await events(runId, 'merge.auto')).map((e) => e.data);

  /** The run's merge.auto refusal reasons, once the switch had its chance. */
  async function refusedWith(runId: string) {
    const rows = await autoRows(runId);
    expect(rows.length).toBeGreaterThan(0);
    return rows[rows.length - 1] as { refusals: string[]; blockers: string[]; merged: boolean };
  }

  const relax = () => h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW });
  const prState = async (n: number | null) => (await h.forge.getPR(h.repo, n as number)).state;

  describe('off', () => {
    it.each([
      ['no mode', DOCS],
      ['mode report-only', { ...DOCS, mode: 'report-only' } as EffectiveAutoMerge],
    ])('%s: report-only exactly as before, the owner merges', async (_label, policy) => {
      setPolicy(policy);
      relax();
      const { run } = await reviewed();
      expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'approve-merge', wouldAutoMerge: true });
      for (let i = 0; i < 20; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(h.forge.mergeGuardTrips).toEqual([]);
      expect(await autoRows(run.id)).toEqual([]);
      expect(await prState(run.prNumber)).toBe('open');

      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect(h.forge.mergeGuardTrips).toEqual([]);
      const [merge] = await events(run.id, 'merge.decision');
      expect(merge?.actor).toMatch(/^person:/);
      expect(await autoRows(run.id)).toEqual([]);
    });
  });

  describe('on', () => {
    beforeEach(() => {
      // The guard is inv-43's test double for "only the owner's approval merges"; decision 68
      // adds the switch's own basis, which these tests check themselves.
      h.forge.mergeGuard = false;
    });

    // GitHub sign-in, plan item 11 (§5.5, guard 2): with `access.fromGitHub` on, a fix round started by
    // a non-admin's request for changes ends auto-merge for the item; an admin's does not.
    describe('a fix round started by a request for changes (access.fromGitHub on)', () => {
      const WRITER = 4242;
      async function fixRoundBy(forgeId: number) {
        const current = h.config.current;
        if (!current) throw new Error('no config');
        h.config.current = { ...current, policy: { ...current.policy, access: { fromGitHub: true } } };
        h.forge.setPermission(h.repo, WRITER, 'write');
        relax();
        const { run } = await reviewed();
        const row = { workItemId: run.workItemId, runId: run.id, stepId: null, reason: null } as const;
        const { id } = await db.store.personId(forgeId);
        await db.store.appendLog({
          ...row,
          actor: `person:${id}`,
          event: 'review.received',
          data: { reviewId: 9001, state: 'changes_requested', commitSha: run.headSha as string, onHead: true },
          decision: 'info',
        });
        await db.store.appendLog({
          ...row,
          actor: 'service',
          event: 'fix.started',
          data: { cause: 'review', fixSteps: 1, reviewId: 9001 },
          decision: 'ok',
        });
        return run;
      }

      it("a write person's: refused fix-by-non-admin, nothing merged", async () => {
        const run = await fixRoundBy(WRITER);
        await tick();
        await tick();
        expect(h.forge.merges).toEqual([]);
        expect((await refusedWith(run.id)).refusals).toEqual(['fix-by-non-admin']);
        expect(await autoRows(run.id)).toHaveLength(1);
      });

      it("an admin's (the owner's): auto-merge goes on", async () => {
        const run = await fixRoundBy(h.forge.owner.id);
        await tick();
        expect(h.forge.merges).toHaveLength(1);
        expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      });

      it('with the switch off the guard is not read', async () => {
        const run = await fixRoundBy(WRITER);
        const current = h.config.current;
        if (!current) throw new Error('no config');
        h.config.current = { ...current, policy: { ...current.policy, access: undefined } };
        await tick();
        expect(h.forge.merges).toHaveLength(1);
        expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      });
    });

    // Decision 103: `triage` accepts and adjusts a plan, and no plan it shaped merges by itself.
    describe('who shaped the plan (access.fromGitHub on)', () => {
      const PERSON = 4343;
      async function planned(
        roleName: 'triage' | 'write' | null,
        by: 'accept' | 'adjust',
        mode?: EffectiveAutoMerge['mode'],
      ) {
        if (mode) setPolicy({ ...DOCS, mode });
        const current = h.config.current;
        if (!current) throw new Error('no config');
        h.config.current = { ...current, policy: { ...current.policy, access: { fromGitHub: true } } };
        h.forge.setAccess(h.repo, PERSON, { permission: roleName === 'write' ? 'write' : 'read', roleName });
        relax();
        const w = await reviewed(by === 'accept' ? { acceptedBy: PERSON } : {});
        if (by === 'adjust') {
          await db.store.appendLog({
            event: 'brief.adjusted',
            data: { mode: 'triage', version: 1, sha256: 'a'.repeat(64) },
            workItemId: w.run.workItemId,
            runId: null,
            stepId: null,
            decision: 'ok',
            reason: null,
            actor: `person:${(await db.store.personId(PERSON)).id}@console`,
          });
        }
        return w.run;
      }

      it.each([
        ['accept', 'triage', 'low-risk'],
        ['accept', 'triage', 'agent-reviewed'],
        ['accept', null, 'low-risk'],
        ['adjust', 'triage', 'low-risk'],
        ['adjust', 'triage', 'agent-reviewed'],
      ] as const)('%s by a person with %s, %s: refused not-accepted, nothing merged', async (by, role, mode) => {
        const run = await planned(role, by, mode);
        for (let i = 0; i < 3; i += 1) await tick();
        expect(h.forge.merges).toEqual([]);
        expect((await refusedWith(run.id)).refusals).toEqual(['not-accepted']);
      });

      it.each(['accept', 'adjust'] as const)('%s by a person with write: auto-merge goes on', async (by) => {
        await planned('write', by);
        await tick();
        expect(h.forge.merges).toHaveLength(1);
      });

      it('an earlier version accepted by a triage person still counts once the owner accepts a later one', async () => {
        const run = await planned('triage', 'accept');
        // As `resumeWithBrief` leaves it: the run's brief is the owner's, the first accept only in the log.
        const real = db.store.getBrief;
        db.store.getBrief = async (id) => {
          const b = await real.call(db.store, id);
          return b && { ...b, acceptedBy: h.forge.owner.id };
        };
        try {
          await tick();
        } finally {
          db.store.getBrief = real;
        }
        expect(h.forge.merges).toEqual([]);
        expect((await refusedWith(run.id)).refusals).toEqual(['not-accepted']);
      });

      it('forgetting the triage person who accepted does not release the plan', async () => {
        const run = await planned('triage', 'accept');
        expect(await db.store.forgetPerson((await db.store.personId(PERSON)).id)).toBe(true);
        expect((await db.store.getBrief(run.briefId))?.acceptedBy).toBeNull();
        await tick();
        expect(h.forge.merges).toEqual([]);
        expect((await refusedWith(run.id)).refusals).toEqual(['not-accepted']);
      });

      it('an unreadable role merges nothing', async () => {
        const run = await planned('write', 'accept');
        // An answer that names no role GitHub has is unreadable, never a role.
        h.forge.setAccess(h.repo, PERSON, { permission: 'write', roleName: 'unknown' as never });
        await tick();
        expect(h.forge.merges).toEqual([]);
        expect((await refusedWith(run.id)).refusals).toEqual(['data-unavailable', 'not-accepted']);
      });
    });

    it('a low-tier run merges with no person: merge.auto merged, merge row by the service, reported at merge', async () => {
      relax();
      const { run, item } = await reviewed();
      await tick();
      expect(h.forge.merges).toHaveLength(1);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      const [auto] = await autoRows(run.id);
      expect(auto).toMatchObject({ mode: 'low-risk', merged: true, headSha: run.headSha, refusals: [], blockers: [] });
      expect((auto as { mergeSha: string }).mergeSha).toMatch(/^[0-9a-f]{40}$/);
      const [merge] = await events(run.id, 'merge.decision');
      expect(merge).toMatchObject({ actor: 'service', decision: 'ok', data: { merged: true, check: 'merged' } });
      const reports = (await events(run.id, 'automerge.report')).map((e) => e.data);
      expect(reports).toEqual([
        { would: true, blockers: [], at: 'tier' },
        { would: true, blockers: [], at: 'merge' },
      ]);
    });

    it('the branch requires a review: refused reviews-required, logged once; a teammate approval is not the owner’s', async () => {
      const { run } = await reviewed(); // FakeForge's default rules: 1 approval, code-owner review
      for (let i = 0; i < 5; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      const rows = await autoRows(run.id);
      expect(rows).toEqual([
        {
          mode: 'low-risk',
          merged: false,
          headSha: run.headSha,
          refusals: ['reviews-required'],
          blockers: [],
          mergeSha: null,
        },
      ]);
      // A teammate's approval meets the count, not the code-owner review (§11: the owner alone).
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: 4242,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await prState(run.prNumber)).toBe('open');
      // Approvals by count only: the teammate's approval is enough.
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, approvals: 1 });
      await tick();
      expect(h.forge.merges).toHaveLength(1);
    });

    it('the rules cannot be read, or the App could bypass them: branch-rules', async () => {
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, appCanBypass: null });
      const { run } = await reviewed();
      await tick();
      expect((await refusedWith(run.id)).refusals).toEqual(['reviews-required', 'branch-rules']);
      expect(h.forge.merges).toEqual([]);
    });

    it('no-owner after the tier: refused with the blocker, read again at merge', async () => {
      relax();
      const { run } = await reviewed();
      ownerActedMsAgo = 8 * 7 * DAY_MS + 1;
      await tick();
      expect(await refusedWith(run.id)).toMatchObject({ refusals: ['report-blocked'], blockers: ['no-owner'] });
      expect(h.forge.merges).toEqual([]);
    });

    it('non-member after the tier (a gated item): refused', async () => {
      relax();
      const { run, item } = await reviewed();
      gatedItems.add(item.id);
      await tick();
      expect(await refusedWith(run.id)).toMatchObject({ refusals: ['report-blocked'], blockers: ['non-member'] });
      expect(h.forge.merges).toEqual([]);
    });

    it('below-ship after the tier (the requester now holds Build): refused', async () => {
      relax();
      const { run } = await reviewed();
      const people = h.ctx.people as { stepStart: (p: string) => Promise<unknown> };
      people.stepStart = async () => ({ go: true, level: 'build' });
      await tick();
      expect(await refusedWith(run.id)).toMatchObject({ refusals: ['report-blocked'], blockers: ['below-ship'] });
      expect(h.forge.merges).toEqual([]);
    });

    it('code-health missing (not in require, so the tier said would): refused', async () => {
      relax();
      const { run } = await reviewed({ checks: { 'ci/test': 'success', [DIFF_COVERAGE_STATUS]: 'success' } });
      expect(await db.store.getRun(run.id)).toMatchObject({ wouldAutoMerge: true });
      await tick();
      expect((await refusedWith(run.id)).refusals).toEqual(['code-health-not-green']);
      expect(h.forge.merges).toEqual([]);
    });

    it('CI red on the head SHA after the tier: refused', async () => {
      relax();
      const { run } = await reviewed();
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
      await tick();
      const r = await refusedWith(run.id);
      expect(r.refusals).toEqual(expect.arrayContaining(['report-blocked', 'checks-not-green']));
      expect(h.forge.merges).toEqual([]);
    });

    it('the head moved after the checks were read: refused, nothing merged', async () => {
      relax();
      const { run } = await reviewed();
      const realChecks = h.forge.checks.bind(h.forge);
      const realGetPR = h.forge.getPR.bind(h.forge);
      let checked = false;
      h.forge.checks = async (r, sha) => {
        checked = true;
        return realChecks(r, sha);
      };
      h.forge.getPR = async (r, n) => {
        const pr = await realGetPR(r, n);
        return checked ? { ...pr, headSha: 'f'.repeat(40) } : pr;
      };
      try {
        await tick();
      } finally {
        h.forge.checks = realChecks;
        h.forge.getPR = realGetPR;
      }
      expect((await refusedWith(run.id)).refusals).toEqual(['head-moved']);
      expect(h.forge.merges).toEqual([]);
    });

    it('a paused factory, a killed app, or an unreadable kill state: refused killed', async () => {
      relax();
      const { run } = await reviewed();
      h.control.isPaused = true;
      await tick();
      expect((await refusedWith(run.id)).refusals).toEqual(['killed']);
      h.control.isPaused = false;
      h.control.killedApps.add(APP);
      await tick();
      expect(h.forge.merges).toEqual([]);
      h.control.killedApps.clear();
      const real = h.control.appKilled.bind(h.control);
      h.control.appKilled = async () => {
        throw new Error('log unreadable');
      };
      await tick();
      expect(h.forge.merges).toEqual([]);
      h.control.appKilled = real;
      await tick();
      expect(h.forge.merges).toHaveLength(1);
    });

    it('a pause that lands right before the merge, under the run lock: refused killed', async () => {
      relax();
      const { run } = await reviewed();
      let asked = 0;
      h.control.paused = async () => {
        asked += 1;
        // Clear while the facts are read; paused when asked again under the lock.
        return asked > 1;
      };
      await tick();
      expect(h.forge.merges).toEqual([]);
      expect((await refusedWith(run.id)).refusals).toEqual(['killed']);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    it('higher tiers stay report-only: outside docs/**, and a verify with concerns', async () => {
      relax();
      const outside = await reviewed({ files: { 'src/export.ts': 'export const x = 3;\n' } });
      expect(await db.store.getRun(outside.run.id)).toMatchObject({ wouldAutoMerge: false });
      const concerns = await reviewed({ files: { 'docs/b.md': '# B\n' }, verdict: 'concerns' });
      expect(await db.store.getRun(concerns.run.id)).toMatchObject({ tier: 'full-review' });
      for (let i = 0; i < 10; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await autoRows(outside.run.id)).toEqual([]);
      expect(await autoRows(concerns.run.id)).toEqual([]);
    });

    it('the switch never merges itself: a change to .factory/** is full review and stays open', async () => {
      setPolicy({ ...ON, paths: ['**'] });
      relax();
      const { run } = await reviewed({ files: { '.factory/notes.md': 'x\n' } });
      expect(await db.store.getRun(run.id)).toMatchObject({ tier: 'full-review', wouldAutoMerge: false });
      for (let i = 0; i < 5; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await autoRows(run.id)).toEqual([]);
    });

    it('the switch turned off after the tier: nothing merges, nothing logged', async () => {
      relax();
      const { run } = await reviewed();
      setPolicy(DOCS);
      for (let i = 0; i < 5; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await autoRows(run.id)).toEqual([]);
    });

    it('decision 75: a marked repo whose branch lost a guard §11 keeps there: branch-rules', async () => {
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, requiredChecks: [] });
      const { run } = await reviewed();
      await tick();
      expect((await refusedWith(run.id)).refusals).toEqual(['branch-rules']);
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, blocksForcePush: false });
      await tick();
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, blocksDeletion: undefined });
      await tick();
      expect(h.forge.merges).toEqual([]);
      relax();
      await tick();
      expect(h.forge.merges).toHaveLength(1);
    });

    it('decision 75 (review of #250): code-owner review kept, a config-only CODEOWNERS: a docs change is not held for the owner', async () => {
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, codeOwnerReview: true });
      const { run } = await reviewed();
      // The default branch's CODEOWNERS, read at merge time, gives the owner only the config.
      const o = `@${h.forge.owner.login}`;
      await h.forge.pushAs(h.repo, 'main', {
        authorId: h.forge.owner.id,
        files: { CODEOWNERS: `/.factory/ ${o}\n/.github/ ${o}\n/CODEOWNERS ${o}\n` },
      });
      // The fake reads the moved base as a conflict; GitHub would not (no shared file).
      h.forge.setMergeable(h.repo, run.prNumber as number, true);
      await tick();
      // The switch asks no owner review and tries the merge. The fake forge (unlike GitHub) asks a
      // code owner for every change under code-owner review, so its merge refuses: not-mergeable.
      expect((await refusedWith(run.id)).refusals).toEqual(['not-mergeable']);
      expect(h.forge.merges).toEqual([]);
    });

    it('decision 75 (review of #250): code-owner review kept, `* @owner`: the same change waits for the owner', async () => {
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, codeOwnerReview: true });
      const { run } = await reviewed();
      await tick();
      expect(h.forge.merges).toEqual([]);
      expect((await refusedWith(run.id)).refusals).toEqual(['reviews-required']);
    });

    it("the owner's approval still merges as the owner's act", async () => {
      const { run } = await reviewed();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      const [merge] = await events(run.id, 'merge.decision');
      expect(merge?.actor).toMatch(/^person:/);
      expect(await autoRows(run.id)).toEqual([]);
    });
  });

  describe('decision 75: on, the repo not marked review-optional', () => {
    beforeEach(() => {
      h.forge.mergeGuard = false;
      setPolicy(ON, null);
    });

    it('stays report-only under any rules: refused reviews-required alone, once; nothing merges', async () => {
      relax();
      const { run } = await reviewed();
      for (let i = 0; i < 5; i += 1) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(await prState(run.prNumber)).toBe('open');
      expect(await autoRows(run.id)).toEqual([
        {
          mode: 'low-risk',
          merged: false,
          headSha: run.headSha,
          refusals: ['reviews-required'],
          blockers: [],
          mergeSha: null,
        },
      ]);
      // Report-only: the switch reads no merge-time facts (no `automerge.report` at merge).
      expect((await events(run.id, 'automerge.report')).map((e) => (e.data as { at: string }).at)).toEqual(['tier']);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
    });

    it('a mark removed after the tier: refused reviews-required; the owner still merges by approval', async () => {
      setPolicy(ON, 'optional');
      h.forge.setBranchRules(h.repo, 'main', { ...NO_REVIEW, approvals: 1, codeOwnerReview: true });
      const { run } = await reviewed();
      setPolicy(ON, null);
      relax();
      await tick();
      expect(h.forge.merges).toEqual([]);
      expect((await refusedWith(run.id)).refusals).toEqual(['reviews-required']);
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      const [merge] = await events(run.id, 'merge.decision');
      expect(merge?.actor).toMatch(/^person:/);
    });
  });
});
