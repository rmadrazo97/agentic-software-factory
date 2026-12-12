// Runs (WP-12) on the seams fakes and the real store (plan §14): a timeout publishes then fails;
// `kill` leaves no process; restart marks nothing (v0.3: the crash sweep's job); the daily cap and the
// harness pin refuse a start; plus pause/resume, kill --all, preflight, the CI check, the lane
// limit, step tokens, status and retry.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ApiError,
  type FixInput,
  hashRunToken,
  type Run,
  type RunLogEntry,
  STEP_LIMITS,
  type Store,
  type WorkItem,
} from '@asf/api';
import { FAKE_CLAUDE_EDIT_FILE } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { StartRefused } from '../context.js';
import { doorItem } from '../items/testing/door-item.js';
import {
  APP_FILES,
  BRIEF,
  caller,
  hasDatabase,
  makeWorld,
  OWNER_ACTOR,
  PIN,
  pidsUnder,
  queuedRun,
  until,
  type World,
} from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

async function events(store: Store, workItemId: string): Promise<RunLogEntry[]> {
  return store.listLog({ workItemId, limit: 1000 });
}

async function refusals(store: Store, workItemId: string) {
  return (await events(store, workItemId)).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
}

describe.skipIf(!hasDatabase)('run worker', () => {
  it('inv-06: runs the build step, publishes and waits on CI; the brief stays out of argv, env and files', async () => {
    w = await makeWorld('build');
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();

    const after = await w.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'waiting', waitKind: 'ci', prNumber: 1, harnessVersion: PIN, turns: 3 });
    expect(after?.wallMs).toBeGreaterThan(0);
    expect((await w.store.getWorkItem(item.id))?.state).toBe('running');
    const steps = await w.store.listSteps({ runId: run.id });
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ kind: 'build', state: 'ok', seq: 1 });
    expect(steps[0]?.mcpTokenHash).toMatch(/^[0-9a-f]{64}$/);

    expect(w.publisher.published).toHaveLength(1);
    const paths = w.publisher.published[0]?.entries.map((e) => e.path) ?? [];
    expect(paths).toContain(FAKE_CLAUDE_EDIT_FILE);
    expect(paths).toContain('src/a.ts');
    // §6: the validated step report goes to the publisher for "Agent's claim (not verified)".
    expect(w.publisher.published[0]?.extras?.report).toMatchObject({ summary: expect.any(String) });

    // Invariant 6: the brief never enters argv or environment (stdin is the pack's fixed sentence).
    const blob = JSON.stringify(w.sandbox.execLog.map((x) => ({ argv: x.req.argv, env: x.req.env })));
    expect(blob).not.toContain('BRIEF-INTENT-MARKER');
    for (const x of w.sandbox.execLog) expect(x.req.stdin ?? '').not.toContain('BRIEF-INTENT-MARKER');
    // Invariant 7: the sandbox is gone with every process.
    expect(await w.sandbox.list()).toEqual([]);
    expect(await pidsUnder(w.sandboxRoot)).toEqual([]);
    expect(await w.store.getRunningStep()).toBeNull();
  });

  it('inv-08: timeout publishes what exists, then fails the run with `limit`', async () => {
    w = await makeWorld('timeout');
    w.applied.config = { ...(w.applied.config as NonNullable<typeof w.applied.config>) };
    w.applied.config.runner = { ...w.applied.config.runner, timeoutMinutes: 1 };
    w.harness.setScript({ behaviour: 'sleep' });
    const { item, run } = await queuedRun(w);
    // 1.5 s of the 60 s budget left.
    await w.store.updateRun(run.id, { wallMs: 58_500 });

    const t0 = Date.now();
    await w.run.worker.tick();
    expect(Date.now() - t0).toBeLessThan(20_000);

    expect(w.publisher.published).toHaveLength(1);
    expect(w.publisher.published[0]?.entries.map((e) => e.path)).toContain('README.md');
    expect(w.publisher.published[0]?.extras?.report ?? null).toBeNull();
    const after = await w.store.getRun(run.id);
    expect(after).toMatchObject({ state: 'failed', reason: 'limit' });
    expect(after?.wallMs).toBeGreaterThanOrEqual(60_000);
    expect((await w.store.getWorkItem(item.id))?.state).toBe('failed');
    const ended = (await events(w.store, item.id)).find((e) => e.event === 'step.ended');
    expect(ended?.data).toMatchObject({ kind: 'build', state: 'failed', timedOut: true });
    expect(await pidsUnder(w.sandboxRoot)).toEqual([]);
    expect(await w.sandbox.list()).toEqual([]);
  }, 30_000);

  it('inv-08: backstop: when the sandbox timeout does not end exec, the service destroys the sandbox and fails with `limit`', async () => {
    w = await makeWorld('backstop');
    const sb = w.sandbox;
    const exec = sb.exec.bind(sb);
    // A sandbox whose own timeout never fires.
    sb.exec = (h, req) => exec(h, { ...req, timeoutMs: 10 * 60_000 });
    w.harness.setScript({ behaviour: 'double-fork' });
    const { run } = await queuedRun(w);
    await w.store.updateRun(run.id, { wallMs: 45 * 60_000 - 1000 });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'limit' });
    expect(await pidsUnder(w.sandboxRoot)).toEqual([]);
    expect(w.log.lines.map((l) => l.event)).toContain('run.step_backstop');
    // The worktree went with the sandbox: nothing to publish.
    expect(w.publisher.published).toEqual([]);
  }, 30_000);

  it("inv-01: a run whose item or repo is not the owner's fails at the start checks", async () => {
    w = await makeWorld('owner');
    const a = await queuedRun(w);
    w.config.owner = { login: 'owner', id: 2002 };
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(await refusals(w.store, a.item.id)).toEqual([{ check: 'owner-mismatch', rules: ['not-owner'] }]);
    expect(w.sandbox.execLog).toEqual([]);

    w.config.owner = { login: 'someone-else', id: 1001 };
    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await refusals(w.store, b.item.id)).toEqual([{ check: 'owner-mismatch', rules: ['repo-not-owned'] }]);
  });

  it('a run already at its limit fails with `limit` and starts no step', async () => {
    w = await makeWorld('nolimit');
    const { run } = await queuedRun(w);
    await w.store.updateRun(run.id, { wallMs: 45 * 60_000 });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'limit' });
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
  });

  it('inv-07: kill ends every process (double fork), cancels the run, publishes nothing; the step token dies with the step', async () => {
    w = await makeWorld('kill');
    w.harness.setScript({ behaviour: 'double-fork' });
    const { item, run } = await queuedRun(w);
    const ticking = w.run.worker.tick();

    // The agent and its detached grandchild are both alive.
    await until(async () => (await pidsUnder(w?.sandboxRoot ?? '/nonexistent')).length >= 2);
    const [handle] = await w.sandbox.list();
    if (!handle) throw new Error('no sandbox');
    const mcp = JSON.parse(await readFile(join(w.sandbox.pathOf(handle), 'harness', 'mcp.json'), 'utf8')) as {
      mcpServers: Record<string, { headers: { Authorization: string } }>;
    };
    const token = Object.values(mcp.mcpServers)[0]?.headers.Authorization.replace(/^Bearer /, '') ?? '';
    const hash = hashRunToken(token);
    expect(await w.run.stepInputs.forRunToken(hash)).toEqual({
      kind: 'build',
      key: item.key,
      app: 'my-app',
      brief: { title: BRIEF.title, intent: BRIEF.intent, acceptance: BRIEF.acceptance },
    });
    expect(await w.run.stepInputs.forRunToken(hashRunToken(`${token.slice(0, -1)}x`))).toBeNull();

    const out = await w.http.call('kill', { key: item.key });
    expect(out).toEqual({ cancelled: [{ key: item.key, runId: run.id }], paused: false, killedLiveStep: true });
    // Invariant 7: nothing the run started is left when kill returns.
    expect(await pidsUnder(w.sandboxRoot)).toEqual([]);
    await ticking;

    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect((await w.store.getWorkItem(item.id))?.state).toBe('cancelled');
    expect((await w.store.listSteps({ runId: run.id }))[0]?.state).toBe('killed');
    expect(w.publisher.published).toEqual([]);
    expect(await w.run.stepInputs.forRunToken(hash)).toBeNull();
    expect(await w.sandbox.list()).toEqual([]);
    const log = await events(w.store, item.id);
    expect(log.find((e) => e.event === 'kill_switch')).toMatchObject({
      data: { scope: 'run', killLive: true },
      actor: OWNER_ACTOR,
    });

    // Idempotent: a second kill finds no active run.
    await expect(w.http.call('kill', { key: item.key })).rejects.toMatchObject({ code: 'conflict' });
    await w.run.control.kill(run.id, 'killed', OWNER_ACTOR);
  }, 30_000);

  it('inv-16: kill --all pauses, ends the live step and cancels its run; resume lets the next run start', async () => {
    w = await makeWorld('killall');
    w.harness.setScript({ behaviour: 'sleep' });
    const first = await queuedRun(w);
    const ticking = w.run.worker.tick();
    await until(async () => (await w?.store.getRunningStep()) ?? null);

    const out = await w.http.call('kill', { all: true });
    expect(out).toEqual({
      cancelled: [{ key: first.item.key, runId: first.run.id }],
      paused: true,
      killedLiveStep: true,
    });
    expect(await pidsUnder(w.sandboxRoot)).toEqual([]);
    await ticking;
    expect(await w.store.getRun(first.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect(await w.store.getFactoryState()).toMatchObject({ paused: true, pauseReason: 'kill-all' });

    w.harness.setScript(undefined);
    const second = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(second.run.id)).toMatchObject({ state: 'queued', claimedBy: null });

    expect(await w.http.call('resume', {})).toEqual({ paused: false });
    await w.run.worker.tick();
    expect(await w.store.getRun(second.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 30_000);

  it('inv-16: pause blocks claims and leaves a live step running; resume starts the queue again', async () => {
    w = await makeWorld('pause');
    const { run } = await queuedRun(w);
    expect(await w.http.call('pause', {})).toEqual({ paused: true });
    expect(await w.run.control.paused()).toBe(true);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    await w.http.call('resume', {});
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting' });
  });

  it('plan-v0.3 §3.3: start-up destroys sandboxes from before and marks no run `interrupted` (the crash sweep decides)', async () => {
    w = await makeWorld('restart');
    const { item, run } = await queuedRun(w);
    await w.store.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const step = await w.store.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: 'a'.repeat(64),
      actor: 'service',
    });
    await w.sandbox.create(run.id, step.id, {});

    await w.run.module.start?.(w.ctx);

    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'running', reason: null });
    expect((await w.store.getWorkItem(item.id))?.state).toBe('running');
    expect(await w.store.getStep(step.id)).toMatchObject({ state: 'running' });
    expect((await events(w.store, item.id)).some((e) => e.reason === 'interrupted')).toBe(false);
    // The run module never reports a run of an earlier process as its own.
    expect(w.run.liveRunIds().has(run.id)).toBe(false);
  });

  it('inv-08: daily cap: the run over the cap stays queued, refused once in the log', async () => {
    w = await makeWorld('cap', { config: { dailyRunCap: 1 } });
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting' });
    await w.run.worker.tick();
    await w.run.worker.tick();
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    expect(await refusals(w.store, b.item.id)).toEqual([{ check: 'daily-cap', rules: ['daily-cap'] }]);
    expect(await w.store.listSteps({ runId: b.run.id })).toEqual([]);
    const status = await w.http.call('status', {});
    expect(status.kind === 'factory' && status.dailyRuns).toEqual({ used: 1, cap: 1 });
  });

  it('inv-04: harness pin: a binary reporting another version fails the run with `preflight`', async () => {
    w = await makeWorld('pin');
    w.harness.setScript({ behaviour: 'wrong-version' });
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(await refusals(w.store, item.id)).toEqual([{ check: 'harness-version', rules: ['version-mismatch'] }]);
    expect(w.publisher.published).toEqual([]);
    // Only `--version` ran; the agent never started.
    expect(w.sandbox.execLog.map((x) => x.req.argv.slice(1))).toEqual([['--version']]);
    expect(await w.sandbox.list()).toEqual([]);
    expect((await w.store.listSteps({ runId: run.id }))[0]?.state).toBe('failed');
  });

  it('a pin change in the applied config refuses a binary that still reports the old version', async () => {
    w = await makeWorld('pin2');
    const cfg = w.applied.config as NonNullable<typeof w.applied.config>;
    w.applied.config = { ...cfg, runner: { ...cfg.runner, harness: { type: 'claude-code', version: '2.2.0' } } };
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
  });

  it('inv-03: preflight: a clear-list variable on the host fails the run before any sandbox exists', async () => {
    w = await makeWorld('clear');
    w.hostEnv.ANTHROPIC_API_KEY = 'sk-ant-not-a-real-key';
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(await refusals(w.store, item.id)).toEqual([{ check: 'preflight', rules: ['clear-list-variable'] }]);
    expect(w.sandbox.execLog).toEqual([]);
    // No log row holds the value.
    expect(JSON.stringify(await events(w.store, item.id))).not.toContain('sk-ant');
  });

  it('inv-07: a sandbox `create` refusal (leftover process) fails the run with `sandbox`', async () => {
    w = await makeWorld('sbref');
    w.sandbox.refuseNextCreate([{ rule: 'leftover-process', message: 'a run-user process exists' }]);
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'sandbox' });
    expect(await refusals(w.store, item.id)).toEqual([{ check: 'sandbox-refused', rules: ['leftover-process'] }]);
  });

  it('inv-14: CI credential check: a failure or an unreadable check keeps the run queued; a pass lets it start', async () => {
    w = await makeWorld('ci');
    w.gates.ci = {
      passed: false,
      treeSha: 'e'.repeat(40),
      failures: [{ file: '.github/workflows/ci.yml', line: 3, rule: 'secrets-used', fix: 'x' }],
    };
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    w.gates.ci = 'throw';
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    expect(await refusals(w.store, item.id)).toEqual([
      { check: 'ci-check', rules: ['secrets-used'] },
      { check: 'ci-check', rules: ['ci-check-unavailable'] },
    ]);
    w.gates.ci = { passed: true, treeSha: 'e'.repeat(40), failures: [] };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting' });
  });

  it('inv-08: lane limit: a full lane keeps the run queued', async () => {
    w = await makeWorld('lane');
    const cfg = w.applied.config as NonNullable<typeof w.applied.config>;
    w.applied.config = { ...cfg, lane: { ...cfg.lane, maxOpenPRs: 1 } };
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting', prNumber: 1 });
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'queued' });
    expect(await refusals(w.store, b.item.id)).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);
  });

  // Fix round `fix-map-cur` (correctness review w23 finding 1): the curator's own pull request
  // (CUR-2: one per repo) is not a development lane slot; another factory branch's still is.
  it('inv-08: an open curator pull request does not fill the development lane', async () => {
    w = await makeWorld('lanecur');
    const cfg = w.applied.config as NonNullable<typeof w.applied.config>;
    w.applied.config = { ...cfg, lane: { ...cfg.lane, maxOpenPRs: 1 } };
    // A pull request on any other factory branch counts: the run waits.
    const other = 'factory/hand-made';
    await w.forge.pushAs(w.repo, other, { authorId: 1, files: { 'x.md': 'x\n' }, message: 'other' });
    const otherPr = await w.forge.openOrUpdatePR(w.repo, { branch: other, title: 'other', body: '' });
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'queued' });
    expect(await refusals(w.store, a.item.id)).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);

    // That one closes and the curator's opens: the run starts.
    await w.forge.closePr(w.repo, otherPr.number);
    const curator = 'factory/context-review/cur-0123456789abcdef';
    await w.forge.pushAs(w.repo, curator, { authorId: 1, files: { 'context/x.md': 'x\n' }, message: 'curator' });
    await w.forge.openOrUpdatePR(w.repo, { branch: curator, title: 'context-review', body: '' });
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting' });
  });

  it('extra usage unconfirmed and no applied config both keep runs queued', async () => {
    w = await makeWorld('usage', { config: { extraUsageOffConfirmedAt: null } });
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    expect(await refusals(w.store, item.id)).toEqual([
      { check: 'extra-usage-unconfirmed', rules: ['extra-usage-unconfirmed'] },
    ]);
    w.applied.config = null;
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', claimedBy: null });
  });

  it('a harness failure or a refused publish fails the run with its reason', async () => {
    w = await makeWorld('fail');
    w.harness.setScript({ behaviour: 'bad-output' });
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(w.publisher.published).toEqual([]);

    w.harness.setScript({ behaviour: 'touch-forbidden' });
    w.publisher.next = { refused: 'forbidden-path' };
    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'failed', reason: 'forbidden-path' });

    w.harness.setScript(undefined);
    w.publisher.next = 'unchanged';
    const c = await queuedRun(w);
    await w.run.worker.tick();
    // GH-105: a build that changed nothing fails `no-change`, never `harness`; its step gave no
    // reason, so the run log records the reason as missing (null) with a retry suggested.
    expect(await w.store.getRun(c.run.id)).toMatchObject({ state: 'failed', reason: 'no-change' });
    const noChange = (await w.store.listLog({ runId: c.run.id, limit: 100 })).filter(
      (e) => e.event === 'run.no_change',
    );
    expect(noChange.map((e) => e.data)).toEqual([{ kind: 'no-change', reason: null, next: 'retry-later' }]);
    // Issue #12: the check that failed each `harness` run, on its move to `failed` (none for a
    // refused publish: its `publish.refused` row names the check).
    const failCheck = async (runId: string) => {
      const row = (await w?.store.listLog({ runId, limit: 100 }))?.find(
        (e) => e.event === 'run.transition' && e.data.to === 'failed',
      );
      return row?.event === 'run.transition' ? row.data.check : 'no row';
    };
    // `bad-output`: the harness gives no structured result.
    expect(await failCheck(a.run.id)).toBe('no-report');
    expect(await failCheck(b.run.id)).toBeUndefined();
    expect(await failCheck(c.run.id)).toBe('no-change');
  });
});

describe.skipIf(!hasDatabase)('step executor', () => {
  it('isolation review 12: a result object with a non-zero exit code is a crash, not a success', async () => {
    w = await makeWorld('exitcode');
    const world = w;
    const exec = w.sandbox.exec.bind(w.sandbox);
    // A step command writes a forged success to the harness's stdout and then kills it.
    w.sandbox.exec = async (h, req) => {
      const res = await exec(h, req);
      return req.argv.includes('--version') ? res : { ...res, exitCode: 137 };
    };
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect(await world.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(world.publisher.published).toEqual([]);
    const [step] = await world.store.listSteps({ runId: a.run.id });
    expect(step).toMatchObject({ kind: 'build', state: 'failed', exitCode: 137, reportedCostUsd: null });
  });

  it('the agent is told the MCP door it can reach (the bound address), not the configured port', async () => {
    w = await makeWorld('mcpurl', { mcpUrl: 'http://127.0.0.1:40123/mcp' });
    const urls: (string | undefined)[] = [];
    const launch = w.harness.launch.bind(w.harness);
    w.harness.launch = (i) => {
      urls.push(i.mcp?.url);
      return launch(i);
    };
    await queuedRun(w);
    await w.run.worker.tick();
    expect(w.config.ports.mcp).toBe(7462);
    expect(urls).toEqual(['http://127.0.0.1:40123/mcp']);
  });

  it('inv-05: a fix step on a head whose harness config differs from app_commit is refused by preflight', async () => {
    w = await makeWorld('fixpre');
    const { item, run } = await queuedRun(w);
    await w.store.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const head = 'f'.repeat(40);
    w.publisher.trees.set(head, { ...APP_FILES, '.claude/settings.json': '{"hooks":{}}\n' });
    const input: FixInput = {
      kind: 'fix',
      key: item.key,
      app: 'my-app',
      brief: { title: BRIEF.title, intent: BRIEF.intent, acceptance: BRIEF.acceptance },
      failedChecks: [{ name: 'test', conclusion: 'failure' }],
    };
    const p = w.run.steps.runStep({
      kind: 'fix',
      workItemId: item.id,
      runId: run.id,
      stdinText: w.ctx.pack.stdin.fix,
      input,
      checkout: { repo: w.repo, commit: head },
      budgetMs: 60_000,
    });
    await expect(p).rejects.toBeInstanceOf(StartRefused);
    await expect(p).rejects.toMatchObject({ check: 'preflight', rules: ['harness-config-changed'] });
    expect(w.sandbox.execLog).toEqual([]);
    expect((await w.store.listSteps({ runId: run.id }))[0]).toMatchObject({ kind: 'fix', state: 'failed' });

    // The same head with app_commit's harness config runs.
    w.publisher.trees.set(head, { ...APP_FILES, 'src/a.ts': 'export const a = 2;\n' });
    const ok = await w.run.steps.runStep({
      kind: 'fix',
      workItemId: item.id,
      runId: run.id,
      stdinText: w.ctx.pack.stdin.fix,
      input,
      checkout: { repo: w.repo, commit: head },
      budgetMs: 60_000,
    });
    expect(ok).toMatchObject({ timedOut: false, killed: false, result: { ok: true } });
    expect(ok.worktree).toBeDefined();
  });

  it('review m1: a handed-over run whose session head is behind a .claude change on the default branch fails preflight', async () => {
    const ww = await makeWorld('handover_pre');
    w = ww;
    const def = (await ww.forge.defaultBranch(ww.repo)).sha;
    // The default branch changed its harness config after the session branched off.
    ww.publisher.trees.set(def, { ...APP_FILES, '.claude/settings.json': '{"permissions":{"deny":["WebFetch"]}}\n' });
    const sessionHead = 'e'.repeat(40);
    ww.publisher.trees.set(sessionHead, { ...APP_FILES, 'src/b.ts': 'export const b = 1;\n' });
    const build = (item: WorkItem, run: Run) =>
      ww.run.steps.runStep({
        kind: 'build',
        workItemId: item.id,
        runId: run.id,
        stdinText: ww.ctx.pack.stdin.build,
        input: {
          kind: 'build',
          key: item.key,
          app: 'my-app',
          brief: { title: BRIEF.title, intent: BRIEF.intent, acceptance: BRIEF.acceptance },
        },
        checkout: { repo: ww.repo, commit: run.appCommit },
        budgetMs: 60_000,
      });
    const running = async (run: Run) =>
      ww.store.moveRun(run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });

    const handed = await queuedRun(w, BRIEF, { startFrom: 'session-head', sessionPr: 3, appCommit: sessionHead });
    await running(handed.run);
    const p = build(handed.item, handed.run);
    await expect(p).rejects.toMatchObject({ check: 'preflight', rules: ['harness-config-changed'] });
    expect(ww.sandbox.execLog).toEqual([]);

    // A base run (v0.1) compares with its own app_commit, as before.
    const base = await queuedRun(w, BRIEF, undefined);
    await ww.store.updateRun(base.run.id, { appCommit: sessionHead });
    const again = (await ww.store.getRun(base.run.id)) as Run;
    await running(again);
    await expect(build(base.item, again)).resolves.toMatchObject({ killed: false });
  });

  it('triage: no run, no token, no checkout, no worktree; the masked request is stdin only', async () => {
    w = await makeWorld('triage');
    const item = await doorItem(w.store, { app: 'my-app', requesterId: w.config.owner.id, actor: OWNER_ACTOR });
    const res = await w.run.steps.runStep({
      kind: 'triage',
      workItemId: item.id,
      stdinText: w.ctx.pack.triageStdin('Add a json flag'),
      budgetMs: 60_000,
    });
    expect(res.result.ok).toBe(true);
    expect(res.worktree).toBeUndefined();
    const [step] = await w.store.listSteps({ workItemId: item.id });
    expect(step).toMatchObject({ kind: 'triage', runId: null, mcpTokenHash: null, state: 'ok' });
    const launch = w.sandbox.execLog.at(-1);
    expect(launch?.req.argv).toContain('--tools');
    expect(launch?.req.argv[launch.req.argv.indexOf('--tools') + 1]).toBe('');
    expect(launch?.req.argv[launch.req.argv.indexOf('--max-turns') + 1]).toBe(String(STEP_LIMITS.triageTurns));
  });

  it('a step input is served only while its step runs, and only for its kind', async () => {
    w = await makeWorld('inputs');
    expect(await w.run.stepInputs.forRunToken('0'.repeat(64))).toBeNull();
    const { item } = await queuedRun(w);
    expect(await w.run.stepInputs.forSession(item.key)).toEqual({
      kind: 'session',
      key: item.key,
      app: 'my-app',
      brief: { title: BRIEF.title, intent: BRIEF.intent, acceptance: BRIEF.acceptance },
    });
    expect(await w.run.stepInputs.forSession('ASF-999')).toBeNull();
  });

  it('a session input is no longer served once the item is cancelled (review m6)', async () => {
    w = await makeWorld('session_revoked');
    const { item, run } = await queuedRun(w);
    expect(await w.run.stepInputs.forSession(item.key)).not.toBeNull();
    await w.store.moveRun(run.id, {
      from: 'queued',
      to: 'cancelled',
      reason: 'killed',
      actor: 'service',
      item: { from: 'queued', to: 'cancelled' },
    });
    expect(await w.run.stepInputs.forSession(item.key)).toBeNull();
  });

  it('review M1 (owner call): a takeover token is served the cancelled item’s brief only while its run is the latest', async () => {
    w = await makeWorld('session_takeover');
    const { item, run } = await queuedRun(w);
    const other = '11111111-2222-4333-8444-555555555555';
    // While the run is live a takeover token is never served (only a failed or cancelled run is taken over).
    expect(await w.run.stepInputs.forSession(item.key, { takeoverRunId: run.id })).toBeNull();
    await w.store.moveRun(run.id, {
      from: 'queued',
      to: 'cancelled',
      reason: 'killed',
      actor: 'service',
      item: { from: 'queued', to: 'cancelled' },
    });
    // Plain tokens stay revoked (m6); the takeover token of that run reads the stored snapshot.
    expect(await w.run.stepInputs.forSession(item.key)).toBeNull();
    expect(await w.run.stepInputs.forSession(item.key, { takeoverRunId: run.id })).toEqual({
      kind: 'session',
      key: item.key,
      app: 'my-app',
      brief: { title: BRIEF.title, intent: BRIEF.intent, acceptance: BRIEF.acceptance },
    });
    // A token bound to another run, or naming the item only by key, gets nothing.
    expect(await w.run.stepInputs.forSession(item.key, { takeoverRunId: other })).toBeNull();
    expect(await w.run.stepInputs.forSession('ASF-999', { takeoverRunId: run.id })).toBeNull();

    // A new run (retry) revokes it, even after that run ends too.
    const head = await w.forge.defaultBranch(w.repo);
    const retry = await w.store.createRetryRun({
      workItemId: item.id,
      run: {
        workItemId: item.id,
        app: run.app,
        lane: run.lane,
        agent: run.agent,
        route: run.route,
        spendNote: run.spendNote,
        isolationDelivered: run.isolationDelivered,
        egressDelivered: run.egressDelivered,
        harnessType: run.harnessType,
        harnessVersion: run.harnessVersion,
        modelTier: run.modelTier,
        modelId: run.modelId,
        factoryCommit: run.factoryCommit,
        appCommit: head.sha,
        branch: `factory/${item.key}-retry`,
        startClass: 'person-accepted',
      },
      actor: 'service',
      startFrom: 'base',
      sessionPr: null,
    });
    expect(await w.run.stepInputs.forSession(item.key, { takeoverRunId: run.id })).toBeNull();
    await w.store.moveRun(retry.id, {
      from: 'queued',
      to: 'failed',
      reason: 'sandbox',
      actor: 'service',
      item: { from: 'queued', to: 'failed' },
    });
    expect(await w.run.stepInputs.forSession(item.key, { takeoverRunId: run.id })).toBeNull();
    expect(await w.run.stepInputs.forSession(item.key, { takeoverRunId: retry.id })).not.toBeNull();
  });
});

describe.skipIf(!hasDatabase)('status and retry', () => {
  it('status: factory health with open items; one item with brief, run, step and paged events', async () => {
    w = await makeWorld('status');
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();

    const f = await w.http.call('status', {});
    if (f.kind !== 'factory') throw new Error('expected factory status');
    expect(f.paused).toBe(false);
    expect(f.liveStep).toBeNull();
    expect(f.health.harnessPin).toMatchObject({ pinned: PIN });
    expect(f.health.extraUsageOffConfirmedAt).toBe('2026-11-30');
    // Decisions 68 and 75: the switch and the review-optional repos (off, none marked here).
    expect(f.autoMerge?.mode).toBe('report-only');
    expect(f.autoMerge?.apps.length).toBeGreaterThan(0);
    expect(f.autoMerge?.apps.every((a) => a.reviews === 'required')).toBe(true);
    expect(f.items).toEqual([
      expect.objectContaining({
        key: item.key,
        state: 'running',
        runState: 'waiting',
        waitKind: 'ci',
        title: BRIEF.title,
        prNumber: 1,
        prUrl: `https://github.com/${w.repo.owner}/${w.repo.name}/pull/1`,
      }),
    ]);

    const s = await w.http.call('status', { key: item.key });
    if (s.kind !== 'item') throw new Error('expected item status');
    expect(s.brief).toMatchObject({ status: 'accepted', acceptable: true, version: 1 });
    expect(s.run).toMatchObject({ id: run.id, state: 'waiting', turns: 3, harnessVersion: PIN });
    expect(s.step).toMatchObject({ kind: 'build', state: 'ok', seq: 1 });
    expect(s.events.map((e) => e.event)).toEqual(
      expect.arrayContaining(['item.created', 'brief.accepted', 'run.claimed', 'step.started', 'step.ended']),
    );
    const next = await w.http.call('status', { key: item.key, sinceLogId: s.lastLogId });
    expect(next.kind === 'item' && next.events).toEqual([]);
    await expect(w.http.call('status', { key: 'ASF-999' })).rejects.toBeInstanceOf(ApiError);
  });

  it('retry: refused unless the item failed with no active run', async () => {
    w = await makeWorld('retry');
    const { item, run } = await queuedRun(w);
    await expect(w.http.call('retry', { key: item.key }, caller())).rejects.toMatchObject({
      code: 'conflict',
      rule: 'not-failed',
    });
    w.harness.setScript({ behaviour: 'max-turns' });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    const r = await w.http.call('retry', { key: item.key });
    if (!('runId' in r)) throw new Error('expected a new run'); // GH-118: the answer is a union
    // GH-104 spec 3: a failed item still gets a new queued run (not the failed one).
    expect(r).toMatchObject({ key: item.key, state: 'queued' });
    expect(r.runId).not.toBe(run.id);
    await expect(w.http.call('retry', { key: item.key })).rejects.toMatchObject({ code: 'conflict' });
    expect((await w.store.getRun(r.runId))?.appCommit).toBe((await w.forge.defaultBranch(w.repo)).sha);
  });
});
