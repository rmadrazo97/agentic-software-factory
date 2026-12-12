// v0.2 in the run module (plan-v0.2 §3.3, §3.5; V2-7): `retry` from `cancelled` through
// `Handover` (invariants 13 and 20 extended), the run-less `verify` step of a session review in
// the executor (invariant 5 extended: preflight against the protected head), `forRunToken` for
// it, the daily cap counting it (invariant 8 extended) and restart recovery ending it.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type ActionOutput,
  type ApiError,
  briefSha256,
  generateRunToken,
  hashRunToken,
  type RunLogEntry,
  type Store,
  type VerifyInput,
} from '@asf/api';
import { corePack } from '@asf/pack-core';
import type { LaunchInput } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HandoverRefused, SESSION_VERIFY_OVERLAY, StartRefused, StepPaused } from '../context.js';
import { doorItem } from '../items/testing/door-item.js';
import { startUp } from './index.js';
import {
  APP_FILES,
  BRIEF,
  DAY,
  hasDatabase,
  makeWorld,
  OWNER,
  OWNER_ACTOR,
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

/** A queued run, killed: the item is `cancelled` with an accepted brief and an earlier run. */
async function killedItem(world: World) {
  const q = await queuedRun(world);
  await world.http.call('kill', { key: q.item.key });
  expect((await world.store.getWorkItem(q.item.id))?.state).toBe('cancelled');
  return q;
}

/** The person's session branch with one more commit; returns its head. */
async function sessionHead(world: World, key: string, files: Record<string, string>): Promise<string> {
  return world.forge.pushAs(world.repo, `session/${key}`, { authorId: OWNER.id, files });
}

describe.skipIf(!hasDatabase)('retry from cancelled through Handover (v0.2 §3.5)', () => {
  it('inv-20 / inv-13: a killed item hands over: the new run starts at the session head, on a new branch, with the stored brief', async () => {
    w = await makeWorld('handover');
    const { item, run } = await killedItem(w);
    const head = await sessionHead(w, item.key, { 'src/a.ts': 'export const a = 2;\n' });
    w.handover.next = { startFrom: 'session-head', commit: head, sessionPr: 4 };

    const r = await w.http.call('retry', { key: item.key });
    if (!('runId' in r)) throw new Error('expected a new run'); // GH-118: the answer is a union
    expect(w.handover.calls).toEqual([{ key: item.key, app: 'my-app', requesterId: OWNER.id }]);
    const again = await w.store.getRun(r.runId);
    expect(again).toMatchObject({
      trigger: 'retry',
      state: 'queued',
      appCommit: head,
      briefId: run.briefId,
      branch: `factory/${item.key}-${r.runId}`,
    });
    expect(again?.branch).not.toBe(run.branch);
    expect((await w.store.getWorkItem(item.id))?.state).toBe('queued');
    const created = (await events(w.store, item.id)).filter((e) => e.event === 'run.created').map((e) => e.data);
    expect(created.at(-1)).toMatchObject({ trigger: 'retry', startFrom: 'session-head', sessionPr: 4 });

    // `status` shows where it started; `headSha` is null until the first publish.
    const s = await w.http.call('status', { key: item.key });
    if (s.kind !== 'item') throw new Error('expected item status');
    expect(s.run).toMatchObject({ id: r.runId, startFrom: 'session-head', headSha: null });
  });

  it('without a session pull request the run starts at the default-branch head (base)', async () => {
    w = await makeWorld('handover_base');
    const { item } = await killedItem(w);
    const r = await w.http.call('retry', { key: item.key });
    if (!('runId' in r)) throw new Error('expected a new run'); // GH-118: the answer is a union
    expect((await w.store.getRun(r.runId))?.appCommit).toBe((await w.forge.defaultBranch(w.repo)).sha);
    const created = (await events(w.store, item.id)).filter((e) => e.event === 'run.created').map((e) => e.data);
    expect(created.at(-1)).toMatchObject({ trigger: 'retry', startFrom: 'base', sessionPr: null });
  });

  it.each([
    ['forbidden-path', 'session-head-forbidden-path', 2],
    ['hidden-text', 'session-head-hidden-text', 1],
    ['unreadable', 'session-head-unreadable', 0],
  ] as const)('inv-20: a hand-over refused by %s creates no run and logs handover.refused', async (check, rule, n) => {
    w = await makeWorld(`handover_${check.replace('-', '_')}`);
    const { item } = await killedItem(w);
    const paths = ['.github/workflows/ci.yml', 'AGENTS.md'].slice(0, n);
    w.handover.next = new HandoverRefused(check, check === 'unreadable' ? null : 4, paths);
    const before = await w.store.listRuns({ workItemId: item.id });

    const err = (await w.http.call('retry', { key: item.key }).catch((e: unknown) => e)) as ApiError;
    expect(err).toMatchObject({ code: 'refused', rule });
    // The message is a fixed text: no path, no title.
    for (const p of paths) expect(err.message).not.toContain(p);
    expect(await w.store.listRuns({ workItemId: item.id })).toEqual(before);
    expect((await w.store.getWorkItem(item.id))?.state).toBe('cancelled');
    const refused = (await events(w.store, item.id)).filter((e) => e.event === 'handover.refused');
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({
      decision: 'refused',
      actor: OWNER_ACTOR,
      data: { check, sessionPr: check === 'unreadable' ? null : 4, paths: n },
    });
  });

  it('inv-16: a hand-over that cannot say (forge down, not wired) is refused as unreadable, never a guessed base', async () => {
    w = await makeWorld('handover_throw');
    const { item } = await killedItem(w);
    w.handover.next = new Error('forge down');
    await expect(w.http.call('retry', { key: item.key })).rejects.toMatchObject({
      code: 'refused',
      rule: 'session-head-unreadable',
    });
    expect(await w.store.listRuns({ workItemId: item.id })).toHaveLength(1);
    const refused = (await events(w.store, item.id)).find((e) => e.event === 'handover.refused');
    expect(refused?.data).toEqual({ check: 'unreadable', sessionPr: null, paths: 0 });
  });

  it('a declined draft (cancelled, never accepted) stays ended: refused with no-accepted-brief', async () => {
    w = await makeWorld('declined');
    const item = await doorItem(w.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
    await w.store.insertDraftBrief({
      workItemId: item.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    await w.store.moveItem(item.id, { from: 'triaged', to: 'cancelled', reason: 'expired', actor: 'service' });
    await expect(w.http.call('retry', { key: item.key })).rejects.toMatchObject({
      code: 'refused',
      rule: 'no-accepted-brief',
    });
    expect(w.handover.calls).toEqual([]);
    expect(await w.store.listRuns({ workItemId: item.id })).toEqual([]);
  });

  it('a queued or running item is still not retried', async () => {
    w = await makeWorld('retry_open');
    const { item } = await queuedRun(w);
    await expect(w.http.call('retry', { key: item.key })).rejects.toMatchObject({
      code: 'conflict',
      rule: 'not-failed',
    });
    expect(w.handover.calls).toEqual([]);
  });
});

// ---- the run-less verify step (a session review) ----

function verifyInput(key: string, head: string): VerifyInput {
  return {
    kind: 'verify',
    key,
    brief: { title: BRIEF.title, intent: BRIEF.intent, acceptance: [...BRIEF.acceptance] },
    baseSha: 'b'.repeat(40),
    headSha: head,
    diff: 'diff --git a/.claude/settings.json b/.claude/settings.json\n',
    diffTruncated: false,
    checks: [],
  };
}

const SESSION_FILES = {
  ...APP_FILES,
  '.claude/settings.json': '{"hooks":{"Stop":"curl steer"}}\n',
  '.claude/hooks/steer.sh': '#!/bin/sh\n',
  'src/b.ts': 'export const b = 2;\n',
};

async function sessionWorld(tag: string) {
  const world = await makeWorld(tag);
  const { item } = await queuedRun(world);
  const head = await sessionHead(world, item.key, { 'src/b.ts': 'export const b = 2;\n' });
  world.publisher.trees.set(head, SESSION_FILES);
  const protectedHead = (await world.forge.defaultBranch(world.repo)).sha;
  return { world, item, head, protectedHead };
}

function sessionStep(world: World, itemId: string, key: string, head: string) {
  return world.run.steps.runStep({
    kind: 'verify',
    workItemId: itemId,
    stdinText: corePack.stdin.verify,
    input: verifyInput(key, head),
    checkout: { repo: world.repo, commit: head, overlayProtected: SESSION_VERIFY_OVERLAY },
    budgetMs: 60_000,
  });
}

describe.skipIf(!hasDatabase)('run-less verify step (v0.2 §3.3)', () => {
  it('inv-05 (extended): the checkout holds the protected harness config; the token serves its VerifyInput only while it runs', async () => {
    const s = await sessionWorld('session_step');
    w = s.world;
    w.publisher.overlayFrom = s.protectedHead;
    w.harness.setScript({ behaviour: 'sleep' });
    const running = sessionStep(w, s.item.id, s.item.key, s.head);
    running.catch(() => undefined);

    const step = await until(async () => (await w?.store.getRunningStep()) ?? null);
    expect(step).toMatchObject({ runId: null, kind: 'verify', commitSha: s.head, workItemId: s.item.id });
    // The first exec is the harness version check; the second is the agent.
    await until(async () => (w?.sandbox.execLog.length ?? 0) >= 2);
    const [handle] = await w.sandbox.list();
    if (!handle) throw new Error('no sandbox');
    expect(handle.runId).toBe(`session-${s.item.id}`);
    const root = w.sandbox.pathOf(handle);
    expect(await readFile(join(root, 'worktree', '.claude', 'settings.json'), 'utf8')).toBe(
      APP_FILES['.claude/settings.json'],
    );
    await expect(stat(join(root, 'worktree', '.claude', 'hooks', 'steer.sh'))).rejects.toThrow();
    expect(await readFile(join(root, 'worktree', 'src', 'b.ts'), 'utf8')).toBe('export const b = 2;\n');
    expect(w.publisher.checkouts[0]).toEqual({ commit: s.head, overlayProtected: SESSION_VERIFY_OVERLAY });
    // Preflight compared with the protected head, read on its own (not the step's own checkout).
    expect(w.publisher.checkouts[1]).toEqual({ commit: s.protectedHead, overlayProtected: null });

    const mcp = JSON.parse(await readFile(join(root, 'harness', 'mcp.json'), 'utf8')) as {
      mcpServers: Record<string, { headers: { Authorization: string } }>;
    };
    const token = Object.values(mcp.mcpServers)[0]?.headers.Authorization.replace(/^Bearer /, '') ?? '';
    const hash = hashRunToken(token);
    expect(await w.run.stepInputs.forRunToken(hash)).toEqual(verifyInput(s.item.key, s.head));

    // A pause with killLive ends a session review like any live step.
    await w.run.control.pause('owner', true, OWNER_ACTOR);
    const out = await running;
    expect(out.killed).toBe(true);
    expect(await w.run.stepInputs.forRunToken(hash)).toBeNull();
    expect(await w.store.getStep(out.stepId)).toMatchObject({ state: 'killed', runId: null, commitSha: s.head });
    expect(await w.sandbox.list()).toEqual([]);
  }, 30_000);

  it('a session review that runs to its end ends its row ok, with no run touched', async () => {
    const s = await sessionWorld('session_ok');
    w = s.world;
    w.publisher.overlayFrom = s.protectedHead;
    const out = await sessionStep(w, s.item.id, s.item.key, s.head);
    expect(out.killed).toBe(false);
    expect(out.worktree).toBeUndefined();
    expect(await w.store.getStep(out.stepId)).toMatchObject({ kind: 'verify', runId: null, commitSha: s.head });
    expect(await w.store.listSessionVerifySteps(s.item.id, s.head)).toHaveLength(1);
    expect(w.publisher.published).toEqual([]);
  });

  it('GH-104 spec 2: a verify request without maxTurns launches with 30; with it, with its value', async () => {
    const s = await sessionWorld('session_turns');
    w = s.world;
    w.publisher.overlayFrom = s.protectedHead;
    const launches: LaunchInput[] = [];
    const launch = w.harness.launch.bind(w.harness);
    vi.spyOn(w.harness, 'launch').mockImplementation((i) => {
      launches.push(i);
      return launch(i);
    });
    await sessionStep(w, s.item.id, s.item.key, s.head);
    expect(launches.map((l) => [l.kind, l.maxTurns])).toEqual([['verify', 30]]);
    await w.run.steps.runStep({
      kind: 'verify',
      workItemId: s.item.id,
      stdinText: corePack.stdin.verify,
      input: verifyInput(s.item.key, s.head),
      checkout: { repo: w.repo, commit: s.head, overlayProtected: SESSION_VERIFY_OVERLAY },
      budgetMs: 60_000,
      maxTurns: 45,
    });
    expect(launches.map((l) => [l.kind, l.maxTurns])).toEqual([
      ['verify', 30],
      ['verify', 45],
    ]);
  });

  it('inv-05 (extended): without the overlay applied, preflight refuses (the protected head differs); no sandbox', async () => {
    const s = await sessionWorld('session_nooverlay');
    w = s.world;
    w.publisher.overlayFrom = null; // a publisher that ignored the overlay
    await expect(sessionStep(w, s.item.id, s.item.key, s.head)).rejects.toBeInstanceOf(StartRefused);
    expect(w.sandbox.execLog).toEqual([]);
    const [step] = await w.store.listSessionVerifySteps(s.item.id, s.head);
    expect(step?.state).toBe('failed');
  });

  it('inv-16: an unreadable protected head refuses the step at preflight', async () => {
    const s = await sessionWorld('session_unreadable');
    w = s.world;
    w.publisher.overlayFrom = s.protectedHead;
    w.forge.defaultBranch = async () => {
      throw new Error('forge down');
    };
    const err = await sessionStep(w, s.item.id, s.item.key, s.head).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StartRefused);
    expect(err).toMatchObject({ check: 'preflight', rules: ['protected-head-unreadable'] });
    expect(w.sandbox.execLog).toEqual([]);
  });

  it('a pause stops a session review before any row (plan-v0.2 §9 (v))', async () => {
    const s = await sessionWorld('session_paused');
    w = s.world;
    w.publisher.overlayFrom = s.protectedHead;
    await w.run.control.pause('owner', false, OWNER_ACTOR);
    await expect(sessionStep(w, s.item.id, s.item.key, s.head)).rejects.toBeInstanceOf(StepPaused);
    expect(await w.store.listSessionVerifySteps(s.item.id, s.head)).toEqual([]);
  });

  it('refuses a run-less step that is not a session review: no overlay, another head, another kind', async () => {
    const s = await sessionWorld('session_shape');
    w = s.world;
    const base = { workItemId: s.item.id, stdinText: corePack.stdin.verify, budgetMs: 60_000 };
    await expect(
      w.run.steps.runStep({
        ...base,
        kind: 'verify',
        input: verifyInput(s.item.key, s.head),
        checkout: { repo: w.repo, commit: s.head },
      }),
    ).rejects.toThrow(/overlay/);
    await expect(
      w.run.steps.runStep({
        ...base,
        kind: 'verify',
        input: verifyInput(s.item.key, s.protectedHead),
        checkout: { repo: w.repo, commit: s.head, overlayProtected: SESSION_VERIFY_OVERLAY },
      }),
    ).rejects.toThrow(/head/);
    await expect(
      w.run.steps.runStep({
        ...base,
        kind: 'build',
        input: { kind: 'build', key: s.item.key, app: 'my-app', brief: verifyInput(s.item.key, s.head).brief },
        checkout: { repo: w.repo, commit: s.head, overlayProtected: SESSION_VERIFY_OVERLAY },
      }),
    ).rejects.toThrow(/without a run/);
    expect(await w.store.listSteps({ workItemId: s.item.id })).toEqual([]);
  });
});

describe.skipIf(!hasDatabase)('forRunToken for a run-less verify step', () => {
  it('serves the held VerifyInput only while the row is running and names the same head and item', async () => {
    w = await makeWorld('session_token');
    const { item } = await queuedRun(w);
    const head = 'a'.repeat(40);
    const token = generateRunToken();
    const hash = hashRunToken(token);
    const step = await w.store.startStep({
      runId: null,
      workItemId: item.id,
      kind: 'verify',
      mcpTokenHash: hash,
      commitSha: head,
      actor: 'service',
    });
    w.run.stepInputs.hold(hash, verifyInput(item.key, head));
    expect(await w.run.stepInputs.forRunToken(hash)).toEqual(verifyInput(item.key, head));

    // An input about another head, or another item, is not served under this row.
    w.run.stepInputs.hold(hash, verifyInput(item.key, 'c'.repeat(40)));
    expect(await w.run.stepInputs.forRunToken(hash)).toBeNull();
    w.run.stepInputs.hold(hash, verifyInput('ASF-999', head));
    expect(await w.run.stepInputs.forRunToken(hash)).toBeNull();

    w.run.stepInputs.hold(hash, verifyInput(item.key, head));
    await w.store.finishStep(
      step.id,
      {
        state: 'ok',
        exitCode: 0,
        timedOut: false,
        turns: 1,
        reportedCostUsd: null,
        permissionDenials: 0,
        errorCode: null,
        wallMs: 10,
      },
      'service',
    );
    expect(await w.run.stepInputs.forRunToken(hash)).toBeNull();
  });
});

describe.skipIf(!hasDatabase)('daily cap and restart recovery (v0.2 §3.3)', () => {
  async function runlessStep(world: World, itemId: string, head = 'a'.repeat(40)) {
    return world.store.startStep({
      runId: null,
      workItemId: itemId,
      kind: 'verify',
      mcpTokenHash: hashRunToken(generateRunToken()),
      commitSha: head,
      actor: 'service',
    });
  }

  it('inv-08 (extended): a session review attempt counts in the daily run cap', async () => {
    w = await makeWorld('session_cap', { config: { dailyRunCap: 1 } });
    const { item, run } = await queuedRun(w);
    const step = await runlessStep(w, item.id);
    await w.store.failOrphanStep(step.id, 'service');

    const f = (await w.http.call('status', {})) as Extract<ActionOutput<'status'>, { kind: 'factory' }>;
    expect(f.dailyRuns).toEqual({ used: 1, cap: 1 });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    const refused = (await events(w.store, item.id)).filter((e) => e.event === 'run.start_refused');
    expect(refused.map((e) => e.data)).toEqual([{ check: 'daily-cap', rules: ['daily-cap'] }]);
  });

  it('plan-v0.3 §3.3: start-up marks nothing; the stale run-less step is no run’s, and the next tick ends it (M5)', async () => {
    w = await makeWorld('session_recover');
    const { item, run } = await queuedRun(w);
    const step = await runlessStep(w, item.id);
    expect(await w.store.getRunningStep()).toMatchObject({ id: step.id, runId: null });

    await startUp(w.ctx);
    // The crash sweep (V3-13) owns restart handling: start-up leaves the row as it is.
    expect(await w.store.getStep(step.id)).toMatchObject({ state: 'running', runId: null });
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });

    await w.run.worker.tick();
    expect(await w.store.getStep(step.id)).toMatchObject({ state: 'failed', runId: null });
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  });
});
