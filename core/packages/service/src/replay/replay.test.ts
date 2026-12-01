// V8-10 acceptance: inv-80 (a replay publishes nothing, has no `raise`, waits behind live work and
// is graded only by the service with held-out tests; a set over 200 runs is refused) and "the 80%
// rule queues it" (v0.7's real budget: a replay run is a `background` start).
import { ApiError } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { GRADE_SCRIPT, PREPARE_SCRIPT } from './grader.js';
import { createReplay, replayDepsFromContext, replayWait } from './replay.js';
import { APP_COMMIT, drain, HELD_OUT, mergeCommitOf, replayWorld, SECRET, SHIP, spendMonth } from './testing/world.js';

describe('the set (inv-80)', () => {
  it('a Ship caller fixes one set; the worst-case cost is in the first view; nothing runs yet', async () => {
    const w = await replayWorld();
    w.addItems(3);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    expect(v).toMatchObject({ phase: 'planned', items: 3, runs: 18, graded: 0, runner: 'next', incumbent: 'default' });
    // 9 runs at $6 (default) + 9 at $4 (next).
    expect(v.worstCaseUsd).toBe(90);
    expect(v.table).toBeNull();
    expect(w.steps.requests).toHaveLength(0);
    // Asking again shows the same open set.
    expect((await w.replay.invoke({ runner: 'next' }, SHIP)).setId).toBe(v.setId);
  });

  it('a set over 200 runs is refused, not trimmed, and nothing is stored', async () => {
    const w = await replayWorld();
    w.addItems(40);
    w.setSize.value = 34; // 34 × 3 × 2 = 204
    const err = await w.replay.invoke({ runner: 'next' }, SHIP).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).rule).toContain('set-too-large');
    expect(w.store.sets.size).toBe(0);
    w.setSize.value = 33; // 198 runs: the largest set
    expect((await w.replay.invoke({ runner: 'next' }, SHIP)).runs).toBe(198);
  });

  it.each([
    ['build', 'forbidden'],
    ['propose', 'forbidden'],
    [null, 'forbidden'],
    ['throws', 'forbidden'],
  ] as const)('a %s caller is refused (%s)', async (level, code) => {
    const w = await replayWorld();
    w.addItems(2);
    w.level.value = level;
    await expect(w.replay.invoke({ runner: 'next' }, SHIP)).rejects.toMatchObject({ code, rule: 'level' });
    expect(w.store.sets.size).toBe(0);
  });

  it('refuses an unknown runner, the incumbent itself, and a second open set', async () => {
    const w = await replayWorld();
    w.addItems(2);
    await expect(w.replay.invoke({ runner: 'other' }, SHIP)).rejects.toMatchObject({ rule: 'unknown-runner' });
    await expect(w.replay.invoke({ runner: 'default' }, SHIP)).rejects.toMatchObject({ rule: 'same-runner' });
    w.runners.other = { ...w.runners.next, name: 'other' } as (typeof w.runners)['next'];
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await expect(w.replay.invoke({ runner: 'other' }, SHIP)).rejects.toMatchObject({ rule: 'replay-open' });
  });

  it('decision 61: no stored test command; a tree in which detect finds none grades infra, never passed', async () => {
    const w = await replayWorld();
    w.steps.makefile = false;
    w.addItems(1);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    for (let i = 0; i < 4; i += 1) await w.replay.tick();
    const results = await w.store.replayResults(v.setId);
    expect(results.length).toBeGreaterThan(0);
    expect(new Set(results.map((r) => r.outcome))).toEqual(new Set(['infra']));
  });

  it('decision 61: the grader runs the locked pack scripts beside the worktree, then detect and baseline', async () => {
    const w = await replayWorld();
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await w.replay.tick();
    const argv = w.sandbox.execLog.map((e) => e.req.argv.join(' '));
    expect(argv.some((a) => a.includes('../replay-kit/detect') && a.includes('../replay-kit/baseline'))).toBe(true);
    // No stored or configured command reaches the sandbox: only the fixed scripts.
    expect(argv.some((a) => a.includes('test/check.sh'))).toBe(false);
  });

  it('correctness review 4: a set whose app goes away after planning ends (set-changed), never hangs open', async () => {
    const w = await replayWorld();
    w.addItems(2);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    delete (w.apps as Record<string, unknown>).shop;
    await w.replay.tick();
    expect((await w.store.getReplaySet(v.setId))?.ended).toBe('set-changed');
    expect(await w.store.openReplaySets()).toEqual([]);
  });

  it('security review 3: a killed app ends its replay set (killed) and starts no run', async () => {
    const w = await replayWorld();
    w.addItems(2);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    w.killed.add('shop');
    await w.replay.tick();
    expect((await w.store.getReplaySet(v.setId))?.ended).toBe('killed');
    expect(w.steps.requests).toHaveLength(0);
  });

  it('private, cancelled and test-less items are left out and counted by reason', async () => {
    const w = await replayWorld();
    w.addItems(5);
    const rows = w.store.candidates;
    const at = (i: number) => {
      const r = rows[i];
      if (!r) throw new Error('fixture');
      return r;
    };
    rows[0] = { ...at(0), private: true };
    rows[1] = { ...at(1), cancelled: true };
    rows[2] = { ...at(2), mergedFiles: ['src/add.sh'] };
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    expect(v.items).toBe(2);
    expect(v.excluded).toEqual([
      { reason: 'cancelled', count: 1 },
      { reason: 'no-merged-tests', count: 1 },
      { reason: 'private', count: 1 },
    ]);
  });
});

describe('the runs publish nothing and have no raise (inv-80)', () => {
  it('each run goes to the executor in the replay form: no item, no publish, no raise, no branch', async () => {
    const w = await replayWorld();
    const [brief] = w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await drain(w);
    expect(w.steps.requests).toHaveLength(6);
    for (const r of w.steps.requests) {
      expect(r.workItemId).toBeNull();
      expect(r.replay).toMatchObject({ trigger: 'replay', workItem: null, publish: false, raise: false, branch: null });
      expect(r.replay.grade).toMatchObject({ model: null, egress: 'none' });
      expect(r.checkout).toEqual({ repo: { owner: 'acme', name: 'shop' }, commit: APP_COMMIT });
      expect(r.replay.deny).toEqual(['.env*']);
      expect(r.input).toEqual({
        kind: 'build',
        key: 'ASF-1',
        app: 'shop',
        brief: { title: brief?.body.title, intent: brief?.body.intent, acceptance: brief?.body.acceptance },
      });
      // The held-out test is in no step input.
      expect(JSON.stringify(r)).not.toContain(HELD_OUT.trim());
    }
    // Three per runner, the incumbent first in each pair.
    expect(w.steps.requests.map((r) => `${r.replay.runner}:${r.replay.n}`)).toEqual([
      'default:1',
      'next:1',
      'default:2',
      'next:2',
      'default:3',
      'next:3',
    ]);
  });

  it('touches no forge, no tracker, no publish, no holdLive and no raises of the context', async () => {
    const w = await replayWorld();
    w.addItems(1);
    const forge = new FakeForge();
    const touched: string[] = [];
    const deny = (name: string) =>
      new Proxy(
        {},
        {
          get(_t, p) {
            touched.push(`${name}.${String(p)}`);
            throw new Error(`replay touched ${name}.${String(p)}`);
          },
        },
      );
    const ctx = {
      sandbox: w.sandbox,
      proxy: w.proxy,
      publisher: {
        checkout: w.deps.checkout,
        get publishStep() {
          touched.push('publisher.publishStep');
          throw new Error('publishStep');
        },
      },
      budget: w.budget.budget,
      control: { paused: async () => false },
      clock: { now: () => w.budget.clock.now(), sleep: async () => {} },
      log: w.log,
      forge: deny('forge'),
      tracker: deny('tracker'),
      raises: deny('raises'),
      steps: deny('steps'),
    } as unknown as ServiceContext;
    const deps = replayDepsFromContext(ctx, {
      store: w.store,
      steps: w.steps,
      people: w.deps.people,
      factoryCommit: w.deps.factoryCommit,
      runners: w.deps.runners,
      apps: w.deps.apps,
      deny: w.deps.deny,
      setSize: w.deps.setSize,
      stdin: w.deps.stdin,
      scripts: w.deps.scripts,
    });
    for (const k of ['forge', 'tracker', 'raises', 'publisher']) expect(deps).not.toHaveProperty(k);
    const replay = createReplay(deps, { testTimeoutMs: 20_000 });
    const v = await replay.invoke({ runner: 'next' }, SHIP);
    for (let i = 0; i < 20 && (await w.store.openReplaySets()).length > 0; i += 1) await replay.tick();
    const end = await replay.invoke({ runner: 'next', set: v.setId }, SHIP);
    expect(end.phase).toBe('scored');
    expect(touched).toEqual([]);
    // The forge recorded no write at all.
    expect(forge.statusWrites).toEqual([]);
    expect(forge.merges).toEqual([]);
  });
});

describe('graded only by the service, with held-out tests (inv-80)', () => {
  it('the fix passes 3 of 3; doing nothing fails; a cheat that rewrote the test still fails', async () => {
    const w = await replayWorld();
    w.addItems(3);
    w.steps.per.set('ASF-2:next', 'nothing');
    w.steps.per.set('ASF-3:next', 'cheat');
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    await drain(w);
    const end = await w.replay.invoke({ runner: 'next', set: v.setId }, SHIP);
    expect(end.phase).toBe('scored');
    expect(end.graded).toBe(18);
    const t = end.table;
    expect(t?.columns.default?.itemsPassed3of3).toBe(3);
    expect(t?.columns.next?.itemsPassed3of3).toBe(1);
    expect(t?.regressions).toEqual(['ASF-2', 'ASF-3']);
    expect(t?.recommendation).toBe('keep'); // under five items compared
    expect(t?.advisory).toBe(true);
    // Spend per passed run comes from the ledger (500_000 micros = $0.50).
    expect(t?.columns.default?.usdPerPassedRun).toBe(0.5);
  });

  it('the agent report can fail a run, never pass one', async () => {
    const w = await replayWorld();
    w.addItems(1);
    w.steps.behaviour.next = 'no-report';
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await drain(w);
    const out = w.store.results.filter((r) => r.runner === 'next').map((r) => r.outcome);
    expect(out).toEqual(['failed', 'failed', 'failed']);
    // The grader never ran for them: one sandbox per incumbent run only (prepare, then grade).
    expect(w.sandbox.execLog).toHaveLength(6);
  });

  it('a run at its time limit failed (not graded)', async () => {
    const w = await replayWorld();
    w.addItems(1);
    w.steps.behaviour.next = 'timeout';
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await drain(w);
    expect(w.store.results.filter((r) => r.runner === 'next').map((r) => r.outcome)).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
  });

  it('the grader: held-out files from the merge commit, a closed proxy, no secret, no denied path', async () => {
    const w = await replayWorld();
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await w.replay.tick();
    // One checkout per grade, at the merge commit, with the set's deny list.
    expect(w.checkouts).toEqual([{ commit: mergeCommitOf(1), deny: ['.env*'] }]);
    for (const s of w.proxy.starts) {
      expect(s.plan.sandbox).toEqual({ mirrors: [], tunnels: [], open: false, inject: [] });
      expect(s.plan.seat).toBeNull();
      expect(s.secretNames).toEqual([]);
      expect(s.model).toBeUndefined();
    }
    const execs = w.sandbox.execLog.map((e) => e.req);
    // Decision 61: the tree made one commit, then the locked pack's detect and baseline; no stored command.
    expect(execs.map((e) => e.argv)).toEqual([
      ['sh', '-c', PREPARE_SCRIPT],
      ['bash', '-c', GRADE_SCRIPT],
    ]);
    expect(execs[0]?.env).toEqual({ PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', CI: '1' });
    expect(execs[1]?.env).toEqual({
      PATH: '/usr/local/bin:/usr/bin:/bin',
      HOME: '/tmp',
      CI: '1',
      ASF_ONBOARD_STATE: '../replay-state',
      ASF_BASELINE_TIMEOUT: '20',
    });
    expect(JSON.stringify(execs)).not.toContain('canary');
    expect(w.proxy.stops).toHaveLength(1);
    expect(await w.sandbox.list()).toEqual([]);
    expect(SECRET).toContain('canary');
  });

  it('a run the executor could not start is infra: shown apart, never a fail', async () => {
    const w = await replayWorld();
    w.addItems(1);
    w.steps.behaviour.next = 'throws';
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await drain(w);
    const [set] = [...w.store.sets.values()];
    expect(set?.ended).toBe('scored');
    const end = await w.replay.invoke({ runner: 'next', set: set?.plan.setId }, SHIP);
    expect(end.table?.columns.next?.infraFailures).toBe(3);
    expect(end.table?.incomplete).toEqual(['ASF-1']);
    expect(w.store.results.filter((r) => r.runner === 'next').map((r) => r.outcome)).toEqual([
      'infra',
      'infra',
      'infra',
    ]);
  });
});

describe('replays wait behind live work (inv-80; (bx))', () => {
  it('a queued or running live run starts first; the replay resumes when it is gone', async () => {
    const w = await replayWorld();
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    w.store.liveRuns.push({ id: 'live-1', trigger: 'request', state: 'queued' });
    await w.replay.tick();
    await w.replay.tick();
    expect(w.steps.requests).toHaveLength(0);
    expect((await w.replay.invoke({ runner: 'next' }, SHIP)).waiting).toBe('live-work');
    // A waiting (CI) live run is not live work; a running one is.
    w.store.liveRuns[0] = { id: 'live-1', trigger: 'request', state: 'running' };
    await w.replay.tick();
    expect(w.steps.requests).toHaveLength(0);
    w.store.liveRuns[0] = { id: 'live-1', trigger: 'request', state: 'waiting' };
    await w.replay.tick();
    expect(w.steps.requests).toHaveLength(1);
  });

  it('a request arriving mid-set stops the next replay run, not the one under way', async () => {
    const w = await replayWorld();
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    w.steps.onStep = () => {
      w.store.liveRuns.push({ id: 'live-2', trigger: 'request', state: 'queued' });
    };
    await w.replay.tick();
    await w.replay.tick();
    await w.replay.tick();
    expect(w.steps.requests).toHaveLength(1);
    expect(w.store.results).toHaveLength(1);
  });

  it('a paused factory starts no replay run', async () => {
    const w = await replayWorld();
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    w.paused.value = true;
    await w.replay.tick();
    expect(w.steps.requests).toHaveLength(0);
    expect((await w.replay.invoke({ runner: 'next' }, SHIP)).waiting).toBe('paused');
  });
});

describe('the 80% rule queues it (v0.7 budget, inv-60)', () => {
  it.each([79, 80, 99, 100])(
    'decision 59 (record only): at %s%% of the month a replay run still starts',
    async (pct) => {
      const w = await replayWorld();
      w.addItems(1);
      await w.replay.invoke({ runner: 'next' }, SHIP);
      await spendMonth(w.budget, (300 * pct) / 100);
      await w.replay.tick();
      expect(w.steps.requests.length).toBeGreaterThan(0);
    },
  );

  it.each([
    [79, true],
    [80, false],
    [99, false],
    [100, false],
  ])('the enforcing path (kept, off): at %s%% of the month a replay run starts: %s', async (pct, starts) => {
    const w = await replayWorld({ enforce: true });
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await spendMonth(w.budget, (300 * pct) / 100);
    await w.replay.tick();
    expect(w.steps.requests.length > 0).toBe(starts);
    if (!starts) expect((await w.replay.invoke({ runner: 'next' }, SHIP)).waiting).toBe('budget');
  });

  it('the caller is Ship and accepted nothing: the class is background, not person-accepted', async () => {
    const w = await replayWorld();
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    const seen: string[] = [];
    const real = w.deps.budget.mayStart;
    w.deps.budget.mayStart = (run, at) => {
      seen.push(`${run.kind}:${run.startClass}:${run.route}`);
      return real(run, at);
    };
    await w.replay.tick();
    expect(new Set(seen)).toEqual(new Set(['run:background:anthropic-api']));
  });

  it('a month not known yet waits (never read as 100% or as open)', async () => {
    expect(replayWait({ paused: false, liveRuns: 0, runner: undefined, budget: { ok: true } })).toBe('runner-gone');
    const w = await replayWorld();
    w.addItems(1);
    await w.replay.invoke({ runner: 'next' }, SHIP);
    w.deps.budget.mayStart = () => ({ ok: false, reason: 'month-unknown' });
    await w.replay.tick();
    expect(w.steps.requests).toHaveLength(0);
    w.deps.budget.mayStart = () => {
      throw new Error('budget down');
    };
    await w.replay.tick();
    expect(w.steps.requests).toHaveLength(0);
  });
});

describe('the set is fixed: edits, expiry, kill and restarts end it, never widen it', () => {
  it('a stored set edited after it was fixed ends `set-changed`', async () => {
    const w = await replayWorld();
    w.addItems(2);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    const s = w.store.sets.get(v.setId);
    if (!s) throw new Error('fixture');
    (s.plan.items as unknown as { testFiles: string[] }[])[0]?.testFiles.splice(0, 1, 'test/other.sh');
    await w.replay.tick();
    expect(s.ended).toBe('set-changed');
    expect(w.steps.requests).toHaveLength(0);
  });

  it('a brief redacted or changed after the set was fixed ends it `inputs-expired`', async () => {
    const w = await replayWorld();
    const [brief] = w.addItems(1);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    if (!brief) throw new Error('fixture');
    w.store.briefs.set(brief.id, { ...brief, body: { ...brief.body, intent: 'something else' } });
    await w.replay.tick();
    expect(w.store.sets.get(v.setId)?.ended).toBe('inputs-expired');
    expect(w.steps.requests).toHaveLength(0);
  });

  it('a kill of a replay run ends the set `killed`, with the table of what was graded', async () => {
    const w = await replayWorld();
    w.addItems(1);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    await w.replay.tick();
    w.steps.behaviour.next = 'killed';
    await w.replay.tick();
    await w.replay.tick();
    const end = await w.replay.invoke({ runner: 'next', set: v.setId }, SHIP);
    expect(end).toMatchObject({ phase: 'ended', ended: 'killed', graded: 2 });
    expect(end.table?.incomplete).toEqual(['ASF-1']);
    expect(w.steps.requests).toHaveLength(2);
  });

  it('a run row left without a result by a restart is infra, never re-run', async () => {
    const w = await replayWorld();
    w.addItems(1);
    const v = await w.replay.invoke({ runner: 'next' }, SHIP);
    const plan = w.store.sets.get(v.setId)?.plan;
    const first = plan?.runs[0];
    if (!plan || !first) throw new Error('fixture');
    const created = await w.store.createReplayRun({
      setId: v.setId,
      planRunId: first.id,
      app: 'shop',
      agent: 'core:implementer',
      lane: 'development',
      runner: w.runners.default as NonNullable<(typeof w.runners)['default']>,
      appCommit: APP_COMMIT,
      factoryCommit: APP_COMMIT,
      isolationDelivered: 'vm',
      egressDelivered: 'package-mirrors',
    });
    await w.replay.tick();
    expect(w.store.results[0]).toMatchObject({ planRunId: first.id, runId: created?.runId, outcome: 'infra' });
    expect(w.store.runRows[0]?.state).toBe('failed');
    expect(w.steps.requests.map((r) => r.replay.id)).not.toContain(first.id);
  });
});

describe('a planted symlink at a test folder', () => {
  it('is refused by the sandbox put: the run failed, nothing written outside', async () => {
    const w = await replayWorld();
    w.addItems(1);
    const { tarFromEntries } = await import('@asf/seams');
    const real = w.steps.runStep.bind(w.steps);
    w.steps.runStep = async (r) => {
      const res = await real(r);
      if (r.replay.runner !== 'next') return res;
      return {
        ...res,
        worktree: tarFromEntries([
          { path: 'src/add.sh', type: 'file', content: Buffer.from('echo 5\n') },
          { path: 'test', type: 'symlink', linkTarget: '/tmp' },
        ]),
      };
    };
    await w.replay.invoke({ runner: 'next' }, SHIP);
    await drain(w);
    expect(w.store.results.filter((r) => r.runner === 'next').map((r) => r.outcome)).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
  });
});
