// The review poller on the real store (dev-pg) and FakeForge, with WP-12/13 stubbed.
// Scenarios (i) red checks → two fix steps → failed (checks), (j) changes requested → one fix →
// merge, and the merge, expiry, close and fail-closed rules of §12.
import { readFileSync } from 'node:fs';
import {
  type ActionOutput,
  type CorePack,
  type EffectiveConfig,
  FACTORY_FILES,
  FixInputSchema,
  REVIEW_WAIT_EXPIRY_DAYS,
  type Run,
  type RunLogEntry,
  type SpecApi,
  unbuiltSpecParts,
  VERIFY_STATUS_CONTEXT,
} from '@asf/api';
import { FAILURE_ANNOTATION_LIMITS, type Pr, systemClock } from '@asf/seams';
import type { FakeAnnotation } from '@asf/seams/fakes';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Caller, StartRefused } from '../context.js';
import { postTrackerUpdates } from '../items/updates.js';
import { stamped } from '../publish/stamp.js';
import { retry } from '../run/actions.js';
import { type HealthProvider, type ItemStatus, status } from '../run/status.js';
import { FAILURES_LABEL } from './fix.js';
import { createReviewModule } from './module.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { renderVerifyIncompleteComment } from './render.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const DAY = 24 * 60 * 60 * 1000;
const d = baseUrl ? describe : describe.skip;

d('review poller', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const events = async (runId: string): Promise<RunLogEntry[]> => h.ctx.store.listLog({ runId });
  const named = async (runId: string, event: string) => (await events(runId)).filter((e) => e.event === event);
  /** Issue #12: the `check` on the run's move to `failed` (`no row` when it has not failed). */
  const failCheck = async (runId: string): Promise<unknown> => {
    const row = (await events(runId)).find((e) => e.event === 'run.transition' && e.data.to === 'failed');
    return row?.event === 'run.transition' ? row.data.check : 'no row';
  };

  /** GH-104: the pull request's stamped `verify-incomplete` comments. */
  const incompleteComments = (n: number) =>
    h.forge.comments(h.repo, n).filter((c) => c.includes('factory-stamp: verify-incomplete '));
  /** GH-104: the run is parked in full review by an incomplete verify of `head`, and not failed. */
  async function expectParked(runId: string, itemId: string, cause: 'max-turns' | 'time-limit', head: string) {
    const after = await db.store.getRun(runId);
    expect(after).toMatchObject({
      state: 'waiting',
      waitKind: 'review',
      reason: null,
      tier: 'full-review',
      headSha: head,
      verifyIncomplete: cause,
    });
    expect(after?.expiresAt?.getTime()).toBe(h.clock.now().getTime() + REVIEW_WAIT_EXPIRY_DAYS * DAY);
    expect((await db.store.getWorkItem(itemId))?.state).toBe('in_review');
    expect(await h.forge.checks(h.repo, head)).toContainEqual({ name: VERIFY_STATUS_CONTEXT, status: 'failure' });
    expect(h.forge.statusDescription(h.repo, head, VERIFY_STATUS_CONTEXT)).toBe(
      cause === 'max-turns'
        ? 'Verify incomplete (max-turns): review by hand'
        : 'Verify incomplete (time limit): review by hand',
    );
    const stamp = `factory-stamp: verify-incomplete run=${runId} head=${head}`;
    const posted = h.forge.comments(h.repo, after?.prNumber as number).filter((c) => c.includes(stamp));
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain(cause === 'max-turns' ? 'turn limit (max-turns)' : 'time limit');
    expect(posted[0]).toContain('CI passed');
    expect(posted[0]).toContain('review this pull request by hand');
    expect((await named(runId, 'verify.incomplete')).at(-1)?.data).toEqual({ cause, headSha: head });
    expect((await named(runId, 'tier.chosen')).at(-1)?.data).toEqual({
      tier: 'full-review',
      reasons: ['verify-incomplete'],
    });
    // No auto-merge report for a park; never failed.
    expect(await named(runId, 'automerge.report')).toHaveLength(0);
    expect(await failCheck(runId)).toBe('no row');
  }

  beforeAll(async () => {
    db = await freshDatabase('review');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
  });
  afterEach(async () => {
    // Earlier tests' runs stay in the shared database: end every open one so ticks see only ours.
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service');
    }
    await h.forge.cleanup();
  });

  async function green(head: string) {
    h.forge.setCheck(h.repo, head, 'ci/test', 'success');
  }

  it('waits while a check is pending', async () => {
    const { run } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'pending');
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    expect((await db.store.getRun(run.id))?.waitKind).toBe('ci');
  });

  it('red checks start a fix step with the failed checks, then CI again (check rule: red)', async () => {
    const { run } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/lint', 'success');
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect(h.steps.calls).toHaveLength(1);
    const call = h.steps.calls[0];
    expect(call?.kind).toBe('fix');
    expect(call?.input).toMatchObject({ kind: 'fix', failedChecks: [{ name: 'ci/test', conclusion: 'failure' }] });
    expect(call?.input).not.toHaveProperty('reviewText');
    expect(call?.checkout?.commit).toBe(run.headSha);
    expect(call?.budgetMs).toBe(45 * 60_000 - 5 * 60_000);
    const after = await db.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1, wallMs: 6 * 60_000 });
    expect(after?.headSha).not.toBe(run.headSha);
    expect((await named(run.id, 'fix.started'))[0]?.data).toEqual({ cause: 'checks', fixSteps: 1 });
    expect(h.forge.comments(h.repo, run.prNumber as number).at(-1)).toContain("Agent's claim (not verified)");
  });

  describe('item 3b: a red-check fix sees why the checks failed', () => {
    const TOKEN = `ghp_${'c'.repeat(36)}`;
    const FIX_KIT = readFileSync(new URL('../../../../../packs/core/kit/fix.md', import.meta.url), 'utf8');
    /** The locked pack the run's steps get their kit from, with this fix kit. */
    const lockPack = (fix: string) => {
      const source = { ref: 'v1', commit: 'a'.repeat(40), contentHash: `sha256:${'b'.repeat(64)}` };
      const lock = { alias: 'core' as const, git: 'https://github.com/asf-packs/core', ...source };
      h.config.current = { ...(h.config.current as EffectiveConfig), pack: lock };
      const pack = { ...h.ctx.pack, kitText: { ...h.ctx.pack.kitText, fix }, source } as CorePack;
      Object.assign(h.ctx, { packSource: { load: async () => pack } });
    };
    beforeEach(() => lockPack(FIX_KIT));
    const failure = (over: Partial<FakeAnnotation> = {}): FakeAnnotation => ({
      level: 'failure',
      check: 'ci/test',
      path: 'src/export.test.ts',
      line: 12,
      title: 'export > prints JSON',
      message: 'AssertionError: expected 1\nto be 2',
      ...over,
    });
    /** One red tick on a head with these annotations: the input its fix got. */
    const fixInput = async (annotations: FakeAnnotation[], check = 'ci/test') => {
      const { run } = await waitingRun(h);
      const head = run.headSha as string;
      h.forge.setCheck(h.repo, head, check, 'failure');
      h.forge.setAnnotations(h.repo, head, annotations);
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['fix']);
      // Never failed for what CI wrote: the fix ran and the run waits for CI again.
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1 });
      return FixInputSchema.parse(h.steps.calls[0]?.input);
    };

    it('the test, its place and its message reach the fix; a warning does not', async () => {
      const input = await fixInput([failure(), failure({ level: 'warning', message: 'slow test' })]);
      const { level: _, ...seen } = failure();
      expect(input.failures).toEqual([seen]);
      expect(input.failedChecks).toEqual([{ name: 'ci/test', conclusion: 'failure' }]);
    });

    it.each([
      ['none written', () => undefined, [], []],
      ['no such read', () => Object.assign(h.forge, { failureAnnotations: undefined }), [failure()], []],
      [
        'only GitHub’s own row of a failed job',
        () => undefined,
        [failure({ path: '.github', line: 1563, title: null, message: 'Process completed with exit code 1.' })],
        [],
      ],
      ['a pack pinned before the kit labels them', () => lockPack('An older fix kit.\n'), [failure()], []],
      [
        'a failed read',
        () => h.forge.failReads(new Set(['failureAnnotations'])),
        [failure()],
        ['review.failures_unreadable'],
      ],
    ])('%s: the fix starts with the checks’ names only, as before', async (_label, arrange, written, warnings) => {
      arrange();
      const input = await fixInput(written);
      expect(input.failedChecks).toEqual([{ name: 'ci/test', conclusion: 'failure' }]);
      expect(input).not.toHaveProperty('failures');
      expect(h.warnings).toEqual(warnings);
    });

    it('the core pack’s fix kit labels the failures as data: without that line none are sent', () => {
      expect(FIX_KIT).toContain(FAILURES_LABEL);
    });

    it('GitHub’s own row of a failed job is left out; an error a script wrote without a file stays', async () => {
      const row = { path: '.github', line: 7, title: null };
      const { failures } = await fixInput([
        failure({ ...row, message: 'Process completed with exit code 1.' }),
        failure({ ...row, message: 'The migration failed.' }),
        failure(),
      ]);
      expect(failures?.map((f) => f.message)).toEqual(['The migration failed.', failure().message]);
    });

    it('a planted secret arrives masked, in every text and behind a terminal colour', async () => {
      const red = `\u001b[31m${TOKEN}\u001b[39m`;
      const { failures } = await fixInput([
        failure({ title: `uses ${red}`, path: `src/${red}.ts`, message: `got ${TOKEN}\nand ${red}` }),
      ]);
      expect(failures).toEqual([
        {
          check: 'ci/test',
          path: 'src/[github-token].ts',
          line: 12,
          title: 'uses [github-token]',
          message: 'got [github-token]\nand [github-token]',
        },
      ]);
    });

    it('no terminal code takes a token out of the mask’s sight, nor does the title’s limit', async () => {
      const { failures } = await fixInput([
        // A bare escape, which takes the next letter with it; a colour broken by a zero-width space.
        failure({ message: `got \u001b${TOKEN} here`, path: `src/\u001b(${TOKEN}.ts` }),
        failure({ title: `uses \u001b\u200b[31m${TOKEN}`, message: `\u009b${TOKEN}` }),
        failure({ title: `${'t'.repeat(280)} ${TOKEN}` }),
      ]);
      expect(failures).toHaveLength(3);
      expect(JSON.stringify(failures)).not.toMatch(/hp_c|ccc/);
    });

    it('a message the forge cut loses its last word: half a secret is not masked', async () => {
      const max = FAILURE_ANNOTATION_LIMITS.message;
      const cutAt = (tail: string) => failure({ message: `${'x '.repeat(max)}`.slice(0, max - tail.length) + tail });
      const { failures } = await fixInput([
        cutAt(' seen ghp_cccccc'),
        cutAt(' paid 4111 1111 11'),
        cutAt(' paid 4111-1111 11'),
        // One character short of the limit: whole, so nothing is dropped.
        failure({ message: `${'y'.repeat(max - 5)} end` }),
      ]);
      expect(failures?.map((f) => f.message.slice(-5))).toEqual([' seen', ' paid', ' paid', 'y end']);
    });

    it('a whole secret just before the forge’s cut is masked, not shortened', async () => {
      const max = FAILURE_ANNOTATION_LIMITS.message;
      const cutAt = (tail: string) => failure({ message: 'x '.repeat(max).slice(0, max - tail.length) + tail });
      const { failures } = await fixInput([
        cutAt(' paid 4111-1111-1111-1111 next'),
        cutAt(' paid 4111-1111 1111-1111 next'),
        cutAt(' sent Bearer AbCdEfGhIjKlMnOpQrSt42 next'),
      ]);
      expect(failures?.map((f) => f.message.split(' ').slice(-2).join(' '))).toEqual([
        'paid [card]',
        'paid [card]',
        'Bearer [masked]',
      ]);
    });

    it('the limits hold and no odd field stops the fix', async () => {
      const name = '\u{1F600}'.repeat(150);
      const odd = [
        failure({ path: '/home/runner/x.ts', line: 0, title: ' ', message: '' }),
        failure({ path: '../../etc/passwd', title: '\u{1F600}'.repeat(200), message: '\u2026'.repeat(1_999) }),
        ...Array.from({ length: 30 }, () => failure()),
      ].map((a) => ({ ...a, check: name }));
      const { failures, failedChecks } = await fixInput(odd, name);
      expect(failures).toHaveLength(20);
      expect(failures?.[0]).toMatchObject({ path: null, line: null, title: null, message: '(no message)' });
      expect(failures?.[1]).toMatchObject({ path: null, title: '\u{1F600}'.repeat(150), message: '.'.repeat(2_000) });
      expect(failures?.[0]?.check).toBe(failedChecks[0]?.name);
    });

    it('only the failed checks of this fix count, not a factory status', async () => {
      const { run } = await waitingRun(h);
      const head = run.headSha as string;
      h.forge.setCheck(h.repo, head, 'ci/test', 'failure');
      h.forge.setCheck(h.repo, head, VERIFY_STATUS_CONTEXT, 'failure');
      h.forge.setAnnotations(h.repo, head, [failure({ check: VERIFY_STATUS_CONTEXT }), failure()]);
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(FixInputSchema.parse(h.steps.calls[0]?.input).failures?.map((f) => f.check)).toEqual(['ci/test']);
    });

    it('reads nothing while a gate holds the fix back, nor for a change request', async () => {
      const read = vi.spyOn(h.forge, 'failureAnnotations');
      const { run } = await waitingRun(h);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
      h.control.killedApps.add(run.app);
      await tick();
      expect(h.steps.calls).toHaveLength(0);
      h.control.killedApps.clear();
      await green(run.headSha as string);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'Rename it.',
      });
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix']);
      expect(read).not.toHaveBeenCalled();
    });
  });

  it('GH-143: a red-check fix whose report has a blocker parks the run (blocked) with its reason in status; no publish, no second fix', async () => {
    const { run, item } = await waitingRun(h);
    const marker = 'FIX-BLOCKER-MARKER-8842';
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    h.steps.push({
      edit: true,
      result: {
        structured: {
          ...STEP_REPORT,
          // Within the schema's 300 (spec GH-121/3); a longer reason is refused as `report-parse`.
          blocker: { kind: 'missing-access', reason: `${marker} needs ghp_${'b'.repeat(36)} ${'z'.repeat(200)}` },
        },
      },
    });
    await tick();
    expect(h.steps.calls.map((c) => c.kind)).toEqual(['fix']);
    const after = await db.store.getRun(run.id);
    // The fix still counts toward the budget; nothing was published, so the head is unchanged.
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'blocked', fixSteps: 1, headSha: run.headSha });
    expect(after?.expiresAt?.getTime()).toBe(h.clock.now().getTime() + 14 * DAY);
    expect(h.publisher.calls).toBe(0);
    expect((await db.store.getWorkItem(item.id))?.state).toBe(item.state);

    // The masked, capped reason is one `blocker` text row; the log has the kinds only.
    const stored = await db.store.getText(after?.blockerTextId as string);
    expect(stored).toContain(marker);
    expect(stored).not.toContain(`ghp_${'b'.repeat(36)}`);
    expect(stored?.length).toBeLessThanOrEqual(300);
    expect((await named(run.id, 'run.blocked')).map((e) => e.data)).toEqual([{ step: 'fix', kind: 'missing-access' }]);
    expect(JSON.stringify(await events(run.id))).not.toContain(marker);

    // One fixed-text comment carrying only the masked, capped reason; no claim comment.
    const comments = h.forge.comments(h.repo, run.prNumber as number);
    const blocked = comments.filter((c) => c.includes('This run is blocked'));
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toContain(stored as string);
    expect(blocked[0]).not.toContain(`ghp_${'b'.repeat(36)}`);
    expect(comments.some((c) => c.includes("Agent's claim (not verified)"))).toBe(false);

    // `status` shows the run waiting on the owner with the blocker kind and reason.
    const health = async (): Promise<never> => {
      throw new Error('not read for an item');
    };
    const out = (await status(h.ctx, { key: item.key }, health, { door: 'cli' })) as Extract<
      ActionOutput<'status'>,
      { kind: 'item' }
    >;
    expect(out.run).toMatchObject({ state: 'waiting', waitKind: 'blocked' });
    expect(out.run?.blocker).toEqual({ kind: 'missing-access', reason: stored });

    // The next tick lists no blocked run: no second fix, no verify, even with checks still red or green.
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    await green(run.headSha as string);
    await tick();
    expect(h.steps.calls.map((c) => c.kind)).toEqual(['fix']);
    expect(h.publisher.calls).toBe(0);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'blocked', fixSteps: 1 });
  });

  it('(i) red checks: two fix steps, then failed (checks)', async () => {
    const { run, item } = await waitingRun(h);
    for (let i = 0; i < 3; i += 1) {
      const cur = await db.store.getRun(run.id);
      h.forge.setCheck(h.repo, cur?.headSha as string, 'ci/test', 'failure');
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
    }
    expect(h.steps.calls.map((c) => c.kind)).toEqual(['fix', 'fix']);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks', fixSteps: 2 });
    expect((await db.store.getWorkItem(item.id))?.state).toBe('failed');
  });

  it('V3-15 fix: a Spec-route run tells verify the spec the build worked to; another route does not', async () => {
    const { run, item } = await waitingRun(h, { route: 'spec' });
    await green(run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(h.steps.calls[0]?.input).toMatchObject({ kind: 'verify', specPath: `specs/${item.key}/SPEC.md` });

    const direct = await waitingRun(h);
    await green(direct.run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(h.steps.calls[1]?.input).toMatchObject({ kind: 'verify', key: direct.item.key });
    expect(h.steps.calls[1]?.input).not.toHaveProperty('specPath');
  });

  it('green checks run verify: review brief posted, factory/verify set, tier chosen, review wait with expiry', async () => {
    const { run, item } = await waitingRun(h);
    await green(run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    const call = h.steps.calls[0];
    expect(call?.kind).toBe('verify');
    expect(call?.input).toMatchObject({ kind: 'verify', headSha: run.headSha, diffTruncated: false });
    expect((call?.input as { diff: string } | undefined)?.diff).toContain('+export const json = true;');
    const after = await db.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'review', tier: 'approve-merge' });
    expect(after?.expiresAt?.getTime()).toBe(h.clock.now().getTime() + REVIEW_WAIT_EXPIRY_DAYS * DAY);
    expect((await db.store.getWorkItem(item.id))?.state).toBe('in_review');
    const checks = await h.forge.checks(h.repo, run.headSha as string);
    expect(checks).toContainEqual({ name: VERIFY_STATUS_CONTEXT, status: 'success' });
    const comment = h.forge.comments(h.repo, run.prNumber as number).at(-1) ?? '';
    expect(comment).toContain(`Review brief · ${item.key} · run ${run.id}`);
    expect(comment).toContain('tier **approve-merge**');
    expect(comment).toContain('Coverage: unknown');
    expect((await named(run.id, 'verify.done'))[0]?.data).toEqual({
      verdict: 'pass',
      allMet: true,
      diffTruncated: false,
      statusSet: 'success',
      turns: 30,
      open: [],
    });
    expect(call?.maxTurns).toBe(30);
    expect((await named(run.id, 'tier.chosen'))[0]?.data).toEqual({ tier: 'approve-merge', reasons: [] });
  });

  it('GH-104 spec 2: verify of a large diff gets more turns than a small one, up to the fixed 60', async () => {
    const line = (i: number) => `export const v${i} = '${'x'.repeat(60)}';\n`;
    const big = (lines: number) => ({ 'src/big.ts': Array.from({ length: lines }, (_, i) => line(i)).join('') });
    const turnsOf = async (files?: Record<string, string>) => {
      const { run } = await waitingRun(h, files ? { files } : {});
      await green(run.headSha as string);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      const call = h.steps.calls.at(-1);
      expect(call?.kind).toBe('verify');
      const done = (await named(run.id, 'verify.done'))[0]?.data as { turns?: number } | undefined;
      expect(done?.turns).toBe(call?.maxTurns);
      return call?.maxTurns;
    };
    const small = await turnsOf();
    // About 64 KiB of added lines: 30 + 5 per started 16 KiB above 32 KiB.
    const large = await turnsOf(big(800));
    // Far beyond 128 KiB (and cut at 200 KiB): the fixed cap.
    const huge = await turnsOf(big(4000));
    expect(small).toBe(30);
    expect(large).toBeGreaterThan(small as number);
    expect(large).toBeLessThan(60);
    expect(huge).toBe(60);
  });

  it('a verdict short of pass sets factory/verify to failure and gives full review', async () => {
    const { run, item } = await waitingRun(h);
    await green(run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass', 'no') } });
    await tick();
    expect(await h.forge.checks(h.repo, run.headSha as string)).toContainEqual({
      name: VERIFY_STATUS_CONTEXT,
      status: 'failure',
    });
    const after = await db.store.getRun(run.id);
    expect(after?.tier).toBe('full-review');
    // GH-104: a report is not a park: the review wait as before, nothing incomplete.
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'review', verifyIncomplete: null, budgetFromMs: null });
    expect((await db.store.getWorkItem(item.id))?.state).toBe('in_review');
    expect(incompleteComments(run.prNumber as number)).toHaveLength(0);
    expect(await named(run.id, 'verify.incomplete')).toHaveLength(0);
    expect((await named(run.id, 'tier.chosen'))[0]?.data).toEqual({
      tier: 'full-review',
      reasons: ['required-status-not-green'],
    });
  });

  it('no checks at all: waits out the grace period, then verify with full review (no-checks)', async () => {
    const { run } = await waitingRun(h);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    h.clock.advance(61_000);
    await tick();
    expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
    expect(await h.forge.checks(h.repo, run.headSha as string)).toContainEqual({
      name: VERIFY_STATUS_CONTEXT,
      status: 'failure',
    });
    expect((await named(run.id, 'tier.chosen'))[0]?.data).toMatchObject({ tier: 'full-review' });
    expect((await named(run.id, 'tier.chosen'))[0]?.data).toHaveProperty(
      'reasons',
      expect.arrayContaining(['no-checks']),
    );
  });

  it('a bad verify output fails the run (harness); a verify timeout parks it in full review (time-limit)', async () => {
    const a = await waitingRun(h);
    await green(a.run.headSha as string);
    h.steps.push({ result: { structured: { verdict: 'pass' } } });
    await tick();
    expect(await db.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    // Issue #12: the check that failed it, on its move to `failed`.
    expect(await failCheck(a.run.id)).toBe('report-parse');

    // GH-104: a verify at its time limit with no report keeps the pull request for the owner.
    const b = await waitingRun(h);
    await green(b.run.headSha as string);
    h.steps.push({ timedOut: true, result: { ok: false } });
    await tick();
    await expectParked(b.run.id, b.item.id, 'time-limit', b.run.headSha as string);
  });

  it('a start refusal fails the run with its reason', async () => {
    const { run } = await waitingRun(h);
    await green(run.headSha as string);
    h.steps.push({ throws: new StartRefused('harness-version', ['wrong-version']) });
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
  });

  it('GH-104: no wall-clock budget left starts nothing and parks the run (time-limit), not failed limit', async () => {
    const { run, item } = await waitingRun(h);
    await db.store.updateRun(run.id, { wallMs: 45 * 60_000 });
    await green(run.headSha as string);
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    await expectParked(run.id, item.id, 'time-limit', run.headSha as string);
  });

  it('a fix step whose change publish refuses fails the run (forbidden-path)', async () => {
    const { run } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    h.publisher.next = 'refuse-forbidden';
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'forbidden-path' });
  });

  it('issue #12: a fix step with no report, or one that does not parse, fails `harness` naming the check', async () => {
    const a = await waitingRun(h);
    h.forge.setCheck(h.repo, a.run.headSha as string, 'ci/test', 'failure');
    h.steps.push({ edit: true, result: { ok: false } });
    await tick();
    expect(await db.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(await failCheck(a.run.id)).toBe('no-report');

    const b = await waitingRun(h);
    h.forge.setCheck(h.repo, b.run.headSha as string, 'ci/test', 'failure');
    h.steps.push({ edit: true, result: { structured: { summary: 1 } } });
    await tick();
    expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(await failCheck(b.run.id)).toBe('report-parse');
  });

  it('a fix step at the time limit publishes what exists, then fails (limit); a killed one publishes nothing', async () => {
    const a = await waitingRun(h);
    h.forge.setCheck(h.repo, a.run.headSha as string, 'ci/test', 'failure');
    h.steps.push({ edit: true, timedOut: true, result: { ok: false } });
    await tick();
    expect(h.publisher.calls).toBe(1);
    const after = await db.store.getRun(a.run.id);
    expect(after).toMatchObject({ state: 'failed', reason: 'limit' });
    expect(after?.headSha).not.toBe(a.run.headSha);

    const b = await waitingRun(h);
    h.forge.setCheck(h.repo, b.run.headSha as string, 'ci/test', 'failure');
    h.steps.push({ edit: true, killed: true });
    await tick();
    expect(h.publisher.calls).toBe(1);
  });

  it('isolation review 5: a kill that lands while a fix step is being published stops the publish', async () => {
    const a = await waitingRun(h);
    h.forge.setCheck(h.repo, a.run.headSha as string, 'ci/test', 'failure');
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    h.steps.abortNext = true; // the held publish's signal is aborted by a kill
    const calls = h.publisher.calls;
    await tick();
    expect(h.publisher.calls).toBe(calls);
    const after = await db.store.getRun(a.run.id);
    // Not failed over it: the kill (which waits for the publish) cancels the run itself.
    expect(after?.state).toBe('running');
    expect(after?.headSha).toBe(a.run.headSha);
  });

  it('pause blocks new fix and verify steps', async () => {
    const { run } = await waitingRun(h);
    await green(run.headSha as string);
    h.control.isPaused = true;
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    expect((await db.store.getRun(run.id))?.waitKind).toBe('ci');
  });

  describe('in review', () => {
    async function inReview() {
      const w = await waitingRun(h);
      await green(w.run.headSha as string);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      expect((await db.store.getRun(w.run.id))?.waitKind).toBe('review');
      return w;
    }

    it("merges on the owner's approval of the head: run done, item merged, key in the title", async () => {
      const { run, item } = await inReview();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
      const pr = await h.forge.getPR(h.repo, run.prNumber as number);
      expect(pr.state).toBe('merged');
      const decision = (await named(run.id, 'merge.decision'))[0];
      expect(decision?.data).toMatchObject({ merged: true, check: 'merged', tier: 'approve-merge' });
      const mergeSha = (decision?.data as { mergeSha?: string } | undefined)?.mergeSha;
      expect(mergeSha).toMatch(/^[0-9a-f]{40}$/);
      const main = await h.forge.defaultBranch(h.repo);
      expect(main.sha).toBe(mergeSha);
    });

    it('a merge by hand is recorded with its merge commit (V1 plan, R5)', async () => {
      const { run } = await inReview();
      const n = run.prNumber as number;
      h.forge.addReview(h.repo, n, { authorId: h.forge.owner.id, state: 'approved', commitSha: run.headSha as string });
      const { sha } = await h.forge.mergeByOwner(h.repo, n, run.headSha as string, 'by hand');
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'done' });
      expect((await named(run.id, 'merge.decision')).map((e) => e.data)).toEqual([
        { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: sha },
      ]);
    });

    it("never merges on someone else's approval, nor on an approval of an older commit", async () => {
      const { run } = await inReview();
      const n = run.prNumber as number;
      h.forge.addReview(h.repo, n, { authorId: 777, state: 'approved', commitSha: run.headSha as string });
      await tick();
      const base = await h.forge.defaultBranch(h.repo);
      h.forge.addReview(h.repo, n, { authorId: h.forge.owner.id, state: 'approved', commitSha: base.sha });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      expect((await h.forge.getPR(h.repo, n)).state).toBe('open');
      // Correctness review 6: reviewers are stored as opaque IDs, never forge IDs.
      expect((await named(run.id, 'review.received')).map((e) => e.actor)).toEqual([
        `person:${(await db.store.personId(777)).id}`,
        `person:${(await db.store.personId(h.forge.owner.id)).id}`,
      ]);
    });

    it('does not merge while a CI check is red, even with the approval', async () => {
      const { run } = await inReview();
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/late', 'failure');
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: run.headSha as string,
      });
      await tick();
      await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('waiting');
      const refusals = await named(run.id, 'merge.decision');
      expect(refusals.map((e) => (e.data as { check: string }).check)).toEqual(['checks-not-green']);
    });

    it('(j) changes requested starts exactly one fix step, then CI, verify and merge', async () => {
      const { run, item } = await inReview();
      const n = run.prNumber as number;
      h.forge.addReview(h.repo, n, {
        authorId: h.forge.owner.id,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'Please also handle --pretty. Token ghp_abcdefghijklmnopqrstuvwxyz0123456789 is not for you.',
      });
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix']);
      const fix = h.steps.calls[1]?.input as { reviewText?: string; failedChecks: unknown[] };
      expect(fix.reviewText).toContain('Please also handle --pretty.');
      expect(fix.reviewText).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
      expect(fix.failedChecks).toEqual([]);
      let cur = await db.store.getRun(run.id);
      // WP-15 regression: the old head's tier is cleared until verify judges the new head.
      expect(cur).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1, tier: null });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('running');
      expect((await named(run.id, 'fix.started'))[0]?.data).toEqual({
        cause: 'review',
        fixSteps: 1,
        reviewId: expect.any(Number),
      });

      // CI on the new head, then verify again.
      await green(cur?.headSha as string);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      cur = await db.store.getRun(run.id);
      expect(cur?.waitKind).toBe('review');
      expect(cur?.tier).not.toBeNull();
      // The old request is handled: no second fix step on later ticks.
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'fix', 'verify']);

      h.forge.addReview(h.repo, n, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: cur?.headSha as string,
      });
      await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('done');
      expect((await db.store.getWorkItem(item.id))?.state).toBe('merged');
    });

    it('H1 (fix round): a fix lost to a crash reopens the owner’s review: CI, verify, then the fix again', async () => {
      const { run } = await inReview();
      const n = run.prNumber as number;
      const reviewId = h.forge.addReview(h.repo, n, {
        authorId: h.forge.owner.id,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'Please also handle --pretty.',
      }).id;
      const row = { workItemId: run.workItemId, runId: run.id, stepId: null, reason: null } as const;
      // The fix start as `startFix` writes it, then the crash: the step is lost, nothing published.
      await db.store.tx(async (q) => {
        await q.appendLog({
          ...row,
          actor: `forge:${h.forge.owner.id}`,
          event: 'review.received',
          data: { reviewId, state: 'changes_requested', commitSha: run.headSha as string, onHead: true },
          decision: 'info',
        });
        await q.moveRun(run.id, {
          from: 'waiting',
          to: 'running',
          actor: 'service',
          item: { from: 'in_review', to: 'running' },
        });
        await q.updateRun(run.id, { fixSteps: 1, tier: null });
        await q.appendLog({
          ...row,
          actor: 'service',
          event: 'fix.started',
          data: { cause: 'review', fixSteps: 1, reviewId },
          decision: 'ok',
        });
      });
      // The requeued run's worker (`fixLost`): back to CI, the fix uncounted, the review reopened.
      await db.store.tx(async (q) => {
        await q.updateRun(run.id, { fixSteps: 0 });
        await q.appendLog({
          ...row,
          actor: 'service',
          event: 'fix.lost',
          data: { fixSteps: 0, reviewId },
          decision: 'info',
        });
        await q.moveRun(run.id, {
          from: 'running',
          to: 'waiting',
          waitKind: 'ci',
          expiresAt: new Date(Date.now() + DAY),
          actor: 'service',
        });
      });
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick(); // CI green: verify, then the review wait
      await tick(); // the owner's request, open again: the fix
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'fix']);
      const fix = h.steps.calls[2]?.input as { reviewText?: string };
      expect(fix.reviewText).toContain('Please also handle --pretty.');
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 1 });
      // Acted on once more, then handled: no third fix.
      await green((await db.store.getRun(run.id))?.headSha as string);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'fix', 'verify']);
    });

    it("someone else's request for changes starts nothing", async () => {
      const { run } = await inReview();
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: 777,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'rewrite it all',
      });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      expect((await db.store.getRun(run.id))?.waitKind).toBe('review');
    });

    it('changes requested with the fix budget spent fails the run (checks)', async () => {
      const { run } = await inReview();
      await db.store.updateRun(run.id, { fixSteps: 2 });
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'changes_requested',
        commitSha: run.headSha as string,
        body: 'more',
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
      expect(await named(run.id, 'review.received')).toHaveLength(1);
    });

    it('a review wait expires after 14 days: the run is cancelled (expired)', async () => {
      const { run } = await inReview();
      h.clock.advance(REVIEW_WAIT_EXPIRY_DAYS * DAY - 1000);
      await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('waiting');
      h.clock.advance(1000);
      await tick();
      expect(h.control.kills).toContainEqual({ runId: run.id, reason: 'expired' });
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
    });

    it('a closed pull request cancels the run (closed)', async () => {
      const { run } = await inReview();
      await h.forge.closePr(h.repo, run.prNumber as number);
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'closed' });
    });

    it('a head pushed by someone else goes back to CI and verify before any merge', async () => {
      const { run } = await inReview();
      const moved = await h.forge.pushAs(h.repo, run.branch, { authorId: h.forge.owner.id, files: { 'x.txt': 'x\n' } });
      h.forge.addReview(h.repo, run.prNumber as number, {
        authorId: h.forge.owner.id,
        state: 'approved',
        commitSha: moved,
      });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'ci',
        headSha: moved,
        tier: null,
      });
      expect((await h.forge.getPR(h.repo, run.prNumber as number)).state).toBe('open');
    });
  });

  // GH-104 (specs/GH-104/1-verify-incomplete-parks.md): a verify that stops at its turn or time
  // limit without a review brief parks the run in full review instead of failing it.
  describe('GH-104: an incomplete verify parks the run in full review', () => {
    const TIMEOUT_MS = 45 * 60_000;
    const HIGH = {
      verdict: 'request-changes',
      summary: 'A real problem.',
      findings: [{ severity: 'high', file: 'src/export.ts', line: 1, title: 'wrong', detail: '' }],
    };
    function reviewAgentOn() {
      const current = h.config.current;
      if (!current) throw new Error('no config');
      h.config.current = effectiveConfig(h.repo, current.commit, { reviewAgent: { fixOn: ['high', 'medium'] } });
    }
    /** A run parked at its time limit (no time left before verify): no step ran. */
    async function timeLimitPark() {
      const w = await waitingRun(h);
      await db.store.updateRun(w.run.id, { wallMs: TIMEOUT_MS });
      await green(w.run.headSha as string);
      await tick();
      expect(h.steps.calls).toHaveLength(0);
      await expectParked(w.run.id, w.item.id, 'time-limit', w.run.headSha as string);
      return w;
    }
    function requestChanges(n: number, commitSha: string) {
      h.forge.addReview(h.repo, n, {
        authorId: h.forge.owner.id,
        state: 'changes_requested',
        commitSha,
        body: 'Please handle --pretty too.',
      });
    }

    it('verify at its turn limit (max-turns) with no report: parked, not failed; full review, comment, status', async () => {
      const { run, item } = await waitingRun(h);
      await green(run.headSha as string);
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      await expectParked(run.id, item.id, 'max-turns', run.headSha as string);
      expect(await db.store.getRun(run.id)).toMatchObject({ wouldAutoMerge: null, budgetFromMs: null });
      // Later ticks change nothing and post nothing more.
      await tick();
      expect(h.steps.calls).toHaveLength(1);
      await expectParked(run.id, item.id, 'max-turns', run.headSha as string);
    });

    it('a step ended by the run call cap (reported as timedOut) with no report parks as time-limit', async () => {
      const { run, item } = await waitingRun(h);
      await green(run.headSha as string);
      // The executor reports a call or dollar cap stop as `timedOut` (run/executor.ts).
      h.steps.push({ timedOut: true, result: { ok: false, errorCode: 'bad-output' } });
      await tick();
      await expectParked(run.id, item.id, 'time-limit', run.headSha as string);
    });

    it('a valid review brief wins over timedOut: handled exactly as a report (no park)', async () => {
      const { run } = await waitingRun(h);
      await green(run.headSha as string);
      h.steps.push({ timedOut: true, result: { structured: reviewBrief('fail') } });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        tier: 'full-review',
        verifyIncomplete: null,
        budgetFromMs: null,
      });
      expect((await named(run.id, 'verify.done'))[0]?.data).toMatchObject({ verdict: 'fail', statusSet: 'failure' });
      expect(incompleteComments(run.prNumber as number)).toHaveLength(0);
    });

    it('no report without max-turns or timedOut still fails harness (no-report; report-parse)', async () => {
      const a = await waitingRun(h);
      await green(a.run.headSha as string);
      h.steps.push({ result: { ok: false, errorCode: 'bad-output' } });
      await tick();
      expect(await db.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
      expect(await failCheck(a.run.id)).toBe('no-report');

      const b = await waitingRun(h);
      await green(b.run.headSha as string);
      h.steps.push({ result: { structured: { summary: 1 } } });
      await tick();
      expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
      expect(await failCheck(b.run.id)).toBe('report-parse');
      expect(incompleteComments(a.run.prNumber as number)).toHaveLength(0);
      expect(incompleteComments(b.run.prNumber as number)).toHaveLength(0);
    });

    it('a run killed while the no-budget park is about to happen gets no status and no comment', async () => {
      const { run } = await waitingRun(h);
      await db.store.updateRun(run.id, { wallMs: TIMEOUT_MS });
      await green(run.headSha as string);
      // The kill lands after the poller read the run waiting, before verify re-reads it.
      h.control.paused = async () => {
        await h.control.kill(run.id, 'killed', 'service');
        return false;
      };
      await tick();
      expect(h.steps.calls).toHaveLength(0);
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
      const checks = await h.forge.checks(h.repo, run.headSha as string);
      expect(checks.find((c) => c.name === VERIFY_STATUS_CONTEXT)).toBeUndefined();
      expect(incompleteComments(run.prNumber as number)).toHaveLength(0);
      expect(await named(run.id, 'verify.incomplete')).toHaveLength(0);
    });

    it('a replayed park (its stamp already on the pull request) posts no second comment', async () => {
      const { run, item } = await waitingRun(h);
      await green(run.headSha as string);
      const stamp = { purpose: 'verify-incomplete', runId: run.id, headSha: run.headSha as string };
      await h.forge.comment(
        h.repo,
        run.prNumber as number,
        // The comment a park that crashed before its transaction posted: the same fixed text.
        stamped(renderVerifyIncompleteComment({ key: item.key, runId: run.id, cause: 'max-turns' }), stamp),
      );
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } });
      await tick();
      await expectParked(run.id, item.id, 'max-turns', run.headSha as string);
      expect(incompleteComments(run.prNumber as number)).toHaveLength(1);
    });

    it('head moved after a time-limit park: cleared, then parked again on the new head, never failed', async () => {
      const { run, item } = await timeLimitPark();
      const moved = await h.forge.pushAs(h.repo, run.branch, { authorId: h.forge.owner.id, files: { 'x.txt': 'x\n' } });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'ci',
        headSha: moved,
        tier: null,
        verifyIncomplete: null,
        budgetFromMs: null,
      });
      await green(moved);
      await tick();
      expect(h.steps.calls).toHaveLength(0);
      await expectParked(run.id, item.id, 'time-limit', moved);
      expect(incompleteComments(run.prNumber as number)).toHaveLength(2);
      expect(await failCheck(run.id)).toBe('no row');
    });

    it("the owner's request for changes on a time-limit park starts the fix with a fresh time budget", async () => {
      const { run } = await timeLimitPark();
      requestChanges(run.prNumber as number, run.headSha as string);
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['fix']);
      expect(h.steps.calls[0]?.budgetMs).toBe(TIMEOUT_MS);
      let cur = await db.store.getRun(run.id);
      expect(cur).toMatchObject({
        state: 'waiting',
        waitKind: 'ci',
        tier: null,
        verifyIncomplete: null,
        budgetFromMs: TIMEOUT_MS,
        wallMs: TIMEOUT_MS + 60_000,
      });
      expect(await failCheck(run.id)).toBe('no row');
      // The fixed head is verified under the same fresh budget; its report clears it.
      await green(cur?.headSha as string);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['fix', 'verify']);
      expect(h.steps.calls[1]?.budgetMs).toBe(TIMEOUT_MS - 60_000);
      cur = await db.store.getRun(run.id);
      expect(cur).toMatchObject({ state: 'waiting', waitKind: 'review', verifyIncomplete: null, budgetFromMs: null });
    });

    it('after the owner-requested fix pushed, a push by someone else on the CI wait keeps budgetFromMs', async () => {
      const { run } = await timeLimitPark();
      requestChanges(run.prNumber as number, run.headSha as string);
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect((await db.store.getRun(run.id))?.budgetFromMs).toBe(TIMEOUT_MS);
      const moved = await h.forge.pushAs(h.repo, run.branch, { authorId: h.forge.owner.id, files: { 'y.txt': 'y\n' } });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({
        waitKind: 'ci',
        headSha: moved,
        verifyIncomplete: null,
        budgetFromMs: TIMEOUT_MS,
      });
      await green(moved);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['fix', 'verify']);
      expect(await db.store.getRun(run.id)).toMatchObject({ waitKind: 'review', budgetFromMs: null });
    });

    it('the review agent asks for changes on a max-turns park with budget left: the fix starts, no fresh budget', async () => {
      reviewAgentOn();
      const { run, item } = await waitingRun(h);
      await green(run.headSha as string);
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } });
      await tick();
      await expectParked(run.id, item.id, 'max-turns', run.headSha as string);
      h.steps.push({ result: { structured: HIGH } }, { edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify', 'fix']);
      expect((await named(run.id, 'fix.started'))[0]?.data).toMatchObject({ cause: 'review', by: 'agent' });
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'ci',
        verifyIncomplete: null,
        budgetFromMs: null,
      });
    });

    it('the review agent asks for changes on a time-limit park with no time left: nothing starts, still parked', async () => {
      reviewAgentOn();
      const { run, item } = await waitingRun(h);
      await green(run.headSha as string);
      // Verify stops at its time limit after 30 minutes (35 of 45 used); the agent then uses the rest.
      h.steps.push({ timedOut: true, wallMs: 30 * 60_000, result: { ok: false } });
      await tick();
      await expectParked(run.id, item.id, 'time-limit', run.headSha as string);
      h.steps.push({ wallMs: 10 * 60_000, result: { structured: HIGH } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify']);
      expect(await named(run.id, 'fix.started')).toHaveLength(0);
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        verifyIncomplete: 'time-limit',
        wallMs: TIMEOUT_MS,
      });
      expect(await failCheck(run.id)).toBe('no row');
    });

    it('a conflicting pull request on a time-limit park is handed to a person (budget); the run stays parked', async () => {
      const { run } = await timeLimitPark();
      const current = h.config.current as NonNullable<typeof h.config.current>;
      h.config.current = effectiveConfig(h.repo, current.commit, { conflictSteps: 1 });
      const main = await h.forge.defaultBranch(h.repo);
      await h.forge.pushAs(h.repo, main.name, {
        authorId: h.forge.owner.id,
        files: { 'src/export.ts': 'export const x = 9;\n' },
      });
      expect((await h.forge.getPR(h.repo, run.prNumber as number)).mergeable).toBe(false);
      await tick();
      expect(h.steps.calls).toHaveLength(0);
      expect((await named(run.id, 'conflict.needs_you'))[0]?.data).toMatchObject({ why: 'budget' });
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        verifyIncomplete: 'time-limit',
      });
      expect(await failCheck(run.id)).toBe('no row');
    });

    it('the review agent asks for changes on a run not parked with no time left: not started (budget), not failed limit', async () => {
      reviewAgentOn();
      const needs: unknown[] = [];
      const warn = h.ctx.log.warn;
      h.ctx.log.warn = (event, fields) => {
        if (event === 'review.agent_needs_owner') needs.push(fields?.why);
        warn(event, fields);
      };
      const { run } = await waitingRun(h);
      await green(run.headSha as string);
      // Verify reports after 30 minutes (35 of 45 used): not parked; the agent then uses the rest.
      h.steps.push({ wallMs: 30 * 60_000, result: { structured: reviewBrief('pass') } });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ waitKind: 'review', verifyIncomplete: null });
      h.steps.push({ wallMs: 10 * 60_000, result: { structured: HIGH } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify', 'verify']);
      expect(await named(run.id, 'fix.started')).toHaveLength(0);
      expect(needs).toEqual(['budget']);
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        verifyIncomplete: null,
        reason: null,
        wallMs: TIMEOUT_MS,
      });
      expect(await failCheck(run.id)).toBe('no row');
    });

    it("the item's status output carries verifyIncomplete", async () => {
      const { run, item } = await waitingRun(h);
      await green(run.headSha as string);
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } });
      await tick();
      const health: HealthProvider = async () => {
        throw new Error('not read for an item');
      };
      const out = (await status(h.ctx, { key: item.key }, health)) as ItemStatus;
      expect(out.item.verifyIncomplete).toBe('max-turns');
      expect(out.run?.verifyIncomplete).toBe('max-turns');
    });
  });

  // GH-104 (specs/GH-104/3-retry-from-verify.md): `retry` of a verify-incomplete park verifies the
  // same pull request head again on the same run, with the run's time budget measured from the retry.
  describe('GH-104: retry of a verify-incomplete park verifies its head again', () => {
    const TIMEOUT_MS = 45 * 60_000;
    const owner = (): Caller => ({
      door: 'cli',
      owner: { ...h.forge.owner },
      actor: `owner:${h.forge.owner.id}@cli`,
    });
    const runsOf = async (workItemId: string) => db.store.listRuns({ workItemId });
    async function parkMaxTurns() {
      const w = await waitingRun(h);
      await green(w.run.headSha as string);
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } });
      await tick();
      await expectParked(w.run.id, w.item.id, 'max-turns', w.run.headSha as string);
      return w;
    }
    async function parkTimeLimit() {
      const w = await waitingRun(h);
      await db.store.updateRun(w.run.id, { wallMs: TIMEOUT_MS });
      await green(w.run.headSha as string);
      await tick();
      expect(h.steps.calls).toHaveLength(0);
      await expectParked(w.run.id, w.item.id, 'time-limit', w.run.headSha as string);
      return w;
    }

    it('retry moves the parked run back to the CI wait: same run, no build, no new branch or pull request', async () => {
      const { run, item } = await parkMaxTurns();
      const before = await db.store.getRun(run.id);
      const prs = (await h.forge.listOpenPRs(h.repo)).map((p) => p.number);
      const branches = (await h.forge.listBranches(h.repo)).map((b) => b.name);
      const runs = (await runsOf(item.id)).length;
      const calls = h.steps.calls.length;

      expect(await retry(h.ctx, { key: item.key }, owner())).toEqual({
        key: item.key,
        runId: run.id,
        state: 'waiting',
      });
      expect((await runsOf(item.id)).length).toBe(runs);
      expect(h.steps.calls).toHaveLength(calls);
      expect((await h.forge.listOpenPRs(h.repo)).map((p) => p.number)).toEqual(prs);
      expect((await h.forge.listBranches(h.repo)).map((b) => b.name)).toEqual(branches);
      const after = await db.store.getRun(run.id);
      expect(after).toMatchObject({
        state: 'waiting',
        waitKind: 'ci',
        headSha: run.headSha,
        prNumber: run.prNumber,
        branch: run.branch,
        tier: null,
        verifyIncomplete: null,
        budgetFromMs: before?.wallMs,
      });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('running');
      expect((await named(run.id, 'verify.retry')).map((e) => e.data)).toEqual([{ headSha: run.headSha }]);

      // The next poll verifies the same head once; its report moves it to review and clears the budget.
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      expect(h.steps.calls.slice(calls).map((c) => c.kind)).toEqual(['verify']);
      expect(h.steps.calls.at(-1)?.checkout?.commit).toBe(run.headSha);
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        headSha: run.headSha,
        verifyIncomplete: null,
        budgetFromMs: null,
      });
      expect((await db.store.getWorkItem(item.id))?.state).toBe('in_review');
      expect(await failCheck(run.id)).toBe('no row');
    });

    it('a time-limit park retried gets a positive verify budget: the step runs instead of parking again', async () => {
      const { run, item } = await parkTimeLimit();
      expect((await retry(h.ctx, { key: item.key }, owner())).state).toBe('waiting');
      expect((await db.store.getRun(run.id))?.budgetFromMs).toBe(TIMEOUT_MS);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      expect(h.steps.calls[0]?.budgetMs).toBe(TIMEOUT_MS);
      expect(await db.store.getRun(run.id)).toMatchObject({
        waitKind: 'review',
        verifyIncomplete: null,
        budgetFromMs: null,
      });
      expect(await named(run.id, 'verify.incomplete')).toHaveLength(1);
    });

    it('a retried verify incomplete again on the same head parks again with an attempt=2 comment; a replay posts nothing', async () => {
      const { run, item } = await parkMaxTurns();
      const head = run.headSha as string;
      const n = run.prNumber as number;
      await retry(h.ctx, { key: item.key }, owner());
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        tier: 'full-review',
        headSha: head,
        verifyIncomplete: 'max-turns',
      });
      expect(await named(run.id, 'verify.incomplete')).toHaveLength(2);
      const first = `factory-stamp: verify-incomplete run=${run.id} head=${head}`;
      const comments = incompleteComments(n);
      expect(comments).toHaveLength(2);
      expect(comments[0]?.trimEnd().endsWith(first)).toBe(true);
      expect(comments[1]?.trimEnd().endsWith(`${first} attempt=2`)).toBe(true);
    });

    it('a replayed attempt-2 park (its stamp already on the pull request) posts no second comment', async () => {
      const { run, item } = await parkMaxTurns();
      const head = run.headSha as string;
      const n = run.prNumber as number;
      await retry(h.ctx, { key: item.key }, owner());
      // The comment a second park that crashed before its transaction posted: the same fixed text.
      await h.forge.comment(
        h.repo,
        n,
        stamped(renderVerifyIncompleteComment({ key: item.key, runId: run.id, cause: 'max-turns' }), {
          purpose: 'verify-incomplete',
          runId: run.id,
          headSha: head,
          attempt: 2,
        }),
      );
      h.steps.push({ result: { ok: false, errorCode: 'max-turns' } });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({ waitKind: 'review', verifyIncomplete: 'max-turns' });
      expect(incompleteComments(n)).toHaveLength(2);
      expect(incompleteComments(n).filter((c) => c.trimEnd().endsWith(' attempt=2'))).toHaveLength(1);
    });

    it('retry, then a head move before the poll: budgetFromMs is kept and the new head is verified by a step', async () => {
      const { run, item } = await parkTimeLimit();
      await retry(h.ctx, { key: item.key }, owner());
      const moved = await h.forge.pushAs(h.repo, run.branch, { authorId: h.forge.owner.id, files: { 'z.txt': 'z\n' } });
      await tick();
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'ci',
        headSha: moved,
        budgetFromMs: TIMEOUT_MS,
      });
      await green(moved);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      expect(h.steps.calls.map((c) => c.kind)).toEqual(['verify']);
      expect(h.steps.calls[0]?.checkout?.commit).toBe(moved);
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        headSha: moved,
        verifyIncomplete: null,
        budgetFromMs: null,
      });
      expect(await failCheck(run.id)).toBe('no row');
    });

    it('retry of an in_review item that is not parked is still refused not-failed', async () => {
      const { run, item } = await waitingRun(h);
      await green(run.headSha as string);
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      expect((await db.store.getWorkItem(item.id))?.state).toBe('in_review');
      await expect(retry(h.ctx, { key: item.key }, owner())).rejects.toMatchObject({
        code: 'conflict',
        rule: 'not-failed',
      });
      expect(await db.store.getRun(run.id)).toMatchObject({ waitKind: 'review', budgetFromMs: null });
      expect(await named(run.id, 'verify.retry')).toHaveLength(0);
    });
  });

  it("judges the tier by the Policy at the PR's merge base too: the stricter wins", async () => {
    const loads: string[] = [];
    let atBase: ReturnType<SpecApi['load']> = { ok: false, problems: [] };
    h = await makeHarness(db.store, {
      spec: {
        load: (i) => {
          loads.push(i.commit);
          expect([...i.files.keys()]).toEqual([...FACTORY_FILES]);
          return atBase;
        },
        checkModelMap: () => [],
        ...unbuiltSpecParts(),
      },
    });
    const { run, pr } = await waitingRun(h);
    const newer = await h.forge.pushAs(h.repo, 'main', { authorId: h.forge.owner.id, files: { 'NEWS.md': 'x\n' } });
    h.config.current = effectiveConfig(h.repo, newer);
    await green(run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(loads).toEqual([pr.baseSha]);
    expect((await named(run.id, 'tier.chosen'))[0]?.data).toEqual({ tier: 'full-review', reasons: ['no-policy'] });

    const b = await waitingRun(h);
    const newest = await h.forge.pushAs(h.repo, 'main', { authorId: h.forge.owner.id, files: { 'NEWS.md': 'y\n' } });
    h.config.current = effectiveConfig(h.repo, newest);
    atBase = { ok: true, config: effectiveConfig(h.repo, b.pr.baseSha, { approveMerge: null }) };
    await green(b.run.headSha as string);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect((await named(b.run.id, 'tier.chosen'))[0]?.data).toEqual({
      tier: 'full-review',
      reasons: ['no-approve-merge-tier'],
    });
  });

  it('the module ticks the poller and holds no HTTP action', async () => {
    const m = createReviewModule();
    expect(m.name).toBe('review');
    const handled: string[] = [];
    m.register(h.ctx, { handle: (name) => void handled.push(name) });
    expect(handled).toEqual([]);
    const { run } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'pending');
    await m.tick?.(h.ctx);
    expect((await db.store.getRun(run.id))?.waitKind).toBe('ci');
  });

  it('without an applied Policy nothing moves (fail closed)', async () => {
    const { run } = await waitingRun(h);
    await green(run.headSha as string);
    h.config.current = null;
    await tick();
    expect(h.steps.calls).toHaveLength(0);
    expect((await db.store.getRun(run.id))?.waitKind).toBe('ci');
  });

  describe('V1 plan, R5: an approval that a fix ends', () => {
    const CLASH = { conflictSteps: 1 };
    const review = (n: number, state: 'approved' | 'changes_requested', commitSha: string) =>
      h.forge.addReview(h.repo, n, { authorId: h.forge.owner.id, state, commitSha, body: 'Seen.' });
    const onPr = (n: number) => h.forge.comments(h.repo, n).filter((c) => c.includes('factory-stamp: hand-over'));
    // Log rows carry the database clock: the sweep reads them in real time (the runs expire on the fake one).
    const sweep = () => postTrackerUpdates({ ...h.ctx, clock: systemClock });
    const headOf = async (id: string) => (await db.store.getRun(id))?.headSha as string;

    beforeEach(() => {
      Object.assign(h.ctx, { tracker: { keyPrefix: 'GH', comment: async () => undefined } });
      Object.assign(h.ctx.config, { deploy: { tracker: { updates: 'brief', repo: h.repo, keyPrefix: 'GH' } } });
      h.config.current = effectiveConfig(h.repo, (h.config.current as EffectiveConfig).commit, CLASH);
      // As GitHub with the branch rules: a push dismisses an approval, and the forge then reads it as a comment.
      const all = h.forge.reviews.bind(h.forge);
      h.forge.reviews = async (repo, n) => {
        const { headSha } = await h.forge.getPR(repo, n);
        return (await all(repo, n)).map((r) =>
          r.state === 'approved' && r.commitSha !== headSha ? { ...r, state: 'commented' } : r,
        );
      };
    });

    it('two approved changes that clash: the first merges, the second is fixed and asks again, with the reason', async () => {
      const [a, b] = [
        await waitingRun(h),
        await waitingRun(h, { files: { 'src/export.ts': 'export const x = 9;\n' } }),
      ];
      await sweep();
      for (const w of [a, b]) {
        await green(w.run.headSha as string);
        h.steps.push({ result: { structured: reviewBrief('pass') } });
      }
      await tick();
      await sweep();
      expect(onPr(b.pr.number)).toHaveLength(1);
      for (const w of [a, b]) review(w.pr.number, 'approved', w.run.headSha as string);
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(await db.store.getRun(a.run.id)).toMatchObject({ state: 'done' });
      expect((await named(a.run.id, 'merge.decision')).map((e) => e.data)).toEqual([
        expect.objectContaining({ merged: true, mergeSha: (await h.forge.defaultBranch(h.repo)).sha }),
      ]);
      // The second one clashes now: its fix is pushed, so the approval is gone.
      expect((await named(b.run.id, 'fix.started')).map((e) => e.data)).toMatchObject([{ cause: 'conflict' }]);
      h.forge.setMergeable(h.repo, b.pr.number, true);
      await green(await headOf(b.run.id));
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      await tick();
      expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      await sweep();
      await sweep();
      expect(onPr(b.pr.number)).toHaveLength(2);
      expect(onPr(b.pr.number)[1]).toMatch(
        /^Ready for you: approve it on GitHub\.\n\nYour earlier approval no longer counts, because the change was updated after it: it clashed with newer work\.\n/,
      );
      review(b.pr.number, 'approved', await headOf(b.run.id));
      await tick();
      expect(await db.store.getRun(b.run.id)).toMatchObject({ state: 'done' });
    });

    it('an approval before the tests turned red: the next head says so', async () => {
      const { run, pr } = await waitingRun(h);
      await sweep();
      review(pr.number, 'approved', run.headSha as string);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
      h.steps.push(
        { edit: true, result: { structured: STEP_REPORT } },
        { result: { structured: reviewBrief('pass') } },
      );
      await tick();
      await green(await headOf(run.id));
      await tick();
      await sweep();
      expect(onPr(pr.number)).toHaveLength(1);
      expect(onPr(pr.number)[0]).toContain('because the change was updated after it: the tests failed.');
    });

    const AGENT_ASKS = {
      verdict: 'request-changes',
      summary: 'One path ignores the flag.',
      findings: [{ severity: 'high', file: 'src/export.ts', line: 2, title: 'flag ignored', detail: 'Read it.' }],
    };
    it.each<[string, string, (run: Run, pr: Pr) => Promise<unknown>]>([
      [
        'conflict',
        'it clashed with newer work',
        async (run, pr) => {
          await green(run.headSha as string);
          h.forge.setMergeable(h.repo, pr.number, false);
        },
      ],
      [
        'red-test',
        'the tests failed',
        async (run) => h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure'),
      ],
      [
        'review agent’s',
        'the review asked for changes',
        async (run) => {
          const { commit } = h.config.current as EffectiveConfig;
          h.config.current = effectiveConfig(h.repo, commit, { ...CLASH, reviewAgent: { fixOn: ['high'] } });
          await green(run.headSha as string);
          h.steps.push({ result: { structured: reviewBrief('pass') } });
          await tick();
          h.steps.push({ result: { structured: AGENT_ASKS } });
        },
      ],
    ])('an approval made while the %s fix runs: the next hand-over says so', async (_label, why, arrange) => {
      const { run, pr } = await waitingRun(h);
      const head = run.headSha as string;
      await sweep();
      await arrange(run, pr);
      h.steps.push({
        edit: true,
        result: { structured: STEP_REPORT },
        during: () => void review(pr.number, 'approved', head),
      });
      await tick();
      expect(await named(run.id, 'fix.started')).toHaveLength(1);
      expect((await named(run.id, 'review.received')).map((e) => e.data)).toMatchObject([
        { state: 'approved', commitSha: head, onHead: true },
      ]);
      h.config.current = effectiveConfig(h.repo, (h.config.current as EffectiveConfig).commit, CLASH);
      h.forge.setMergeable(h.repo, pr.number, true);
      expect(await headOf(run.id)).not.toBe(head);
      await green(await headOf(run.id));
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await tick();
      await tick();
      // The approval of the old head merges nothing.
      expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
      await sweep();
      expect(onPr(pr.number)).toHaveLength(1);
      expect(onPr(pr.number)[0]).toContain(
        `Your earlier approval no longer counts, because the change was updated after it: ${why}.`,
      );
    });

    it('red tests that a gate holds back cost no read of the reviews', async () => {
      const { run } = await waitingRun(h);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
      h.control.killedApps.add(run.app);
      const read = vi.spyOn(h.forge, 'reviews');
      await tick();
      expect(h.steps.calls).toHaveLength(0);
      expect(read).not.toHaveBeenCalled();
    });

    it('a change request the owner made meanwhile is not recorded as acted on: it still gets its fix', async () => {
      const { run, pr } = await waitingRun(h);
      review(pr.number, 'approved', run.headSha as string);
      review(pr.number, 'changes_requested', run.headSha as string);
      h.forge.setMergeable(h.repo, pr.number, false);
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect(await named(run.id, 'review.received')).toEqual([]);
      h.forge.setMergeable(h.repo, pr.number, true);
      await green(await headOf(run.id));
      h.steps.push(
        { result: { structured: reviewBrief('pass') } },
        { edit: true, result: { structured: STEP_REPORT } },
      );
      await tick();
      await tick();
      expect((await named(run.id, 'fix.started')).map((e) => e.data)).toMatchObject([
        { cause: 'conflict' },
        { cause: 'review' },
      ]);
    });

    it('unreadable reviews do not hold the fix back', async () => {
      const { run, pr } = await waitingRun(h);
      h.forge.setMergeable(h.repo, pr.number, false);
      h.forge.reviews = async () => Promise.reject(new Error('down'));
      h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
      await tick();
      expect((await named(run.id, 'fix.started')).map((e) => e.data)).toMatchObject([{ cause: 'conflict' }]);
      expect(h.warnings).toContain('review.approval_unreadable');
      expect(await headOf(run.id)).not.toBe(run.headSha);
    });

    it('a conflict that waits for a person: the approval is recorded once', async () => {
      const { run, pr } = await waitingRun(h);
      h.forge.setMergeable(h.repo, pr.number, false);
      h.steps.push({ edit: true, result: { ok: false } });
      await tick();
      review(pr.number, 'approved', run.headSha as string);
      await tick();
      await tick();
      expect((await named(run.id, 'review.received')).map((e) => e.data)).toMatchObject([
        { state: 'approved', commitSha: run.headSha, onHead: true },
      ]);
    });
  });
});
