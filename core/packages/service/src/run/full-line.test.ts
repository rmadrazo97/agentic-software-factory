// V3-10 (plan-v0.3 §8): the step sequence per route on the seams fakes and the real store.
// inv-21 (questions are data, bounded, free while parked), inv-22 (a changed contract needs a new
// accept), one question round, Program with no build, onboarding order, write scopes, start
// checks `lock` and `agents-md`, the parked waits' expiry and `getStepInput` over HTTP.

import {
  type ActionOutput,
  ApiError,
  briefSha256,
  type DraftBrief,
  type EffectiveConfig,
  ownerActor,
  ProgramSpecsSchema,
  type Repo,
  type Run,
  type RunLogEntry,
  type SpecInput,
  START_REFUSED_HOLD_MS,
  type Store,
  secretFixturesKitText,
  TAKEOVER_CLOSED_RULE,
  TAKEOVER_MARKER_TTL_MS,
} from '@asf/api';
import { readTar, STEP_DIRS, type TarEntry } from '@asf/seams';
import {
  FAKE_CLAUDE_ADDED_CRITERION,
  FAKE_CLAUDE_CRITERION,
  type FakeClaudeScript,
  type FakeForge,
  onboardBehaviour,
  writeSpecBehaviour,
} from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { Caller, RunStepRequest } from '../context.js';
import { ALICE, commitAs } from '../onboard/testing/history.js';
import { KIT_DIR, specPathsValid } from './index.js';
import { lineCount } from './scope.js';
import {
  BRIEF,
  caller,
  DAY,
  hasDatabase,
  LOCK,
  makeWorld,
  OWNER,
  OWNER_ACTOR,
  PackRefused,
  queuedRun,
  type World,
} from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

const SPEC_BRIEF: DraftBrief = {
  route: 'spec',
  title: 'Design the export format',
  intent: 'SPEC-INTENT-MARKER: settle the export format first.',
  acceptance: [FAKE_CLAUDE_CRITERION],
  questions: [],
};
const PROGRAM_BRIEF: DraftBrief = { ...SPEC_BRIEF, route: 'program', title: 'Split the export work' };
const ANSWER_MARKER = 'ANSWER-TEXT-MARKER-7731';

async function events(store: Store, runId: string): Promise<RunLogEntry[]> {
  return store.listLog({ runId, limit: 1000 });
}

/** Issue #12: the `check` on the run's move to `failed`, if any. */
async function failCheck(store: Store, runId: string): Promise<unknown> {
  const row = (await events(store, runId)).find((e) => e.event === 'run.transition' && e.data.to === 'failed');
  return row?.event === 'run.transition' ? row.data.check : undefined;
}

/** Records every step request the executor gets (inputs included). */
function recordSteps(world: World): RunStepRequest[] {
  const seen: RunStepRequest[] = [];
  const real = world.run.steps.runStep.bind(world.run.steps);
  world.run.steps.runStep = (i) => {
    if (i.workItemId !== null) seen.push(i);
    return real(i);
  };
  return seen;
}

/** Records the files each step was given in one microVM folder (default the harness folder). */
function recordHarnessFiles(world: World, folder: string = STEP_DIRS.harness): TarEntry[][] {
  const out: TarEntry[][] = [];
  const real = world.sandbox.putFiles.bind(world.sandbox);
  world.sandbox.putFiles = async (h, tar, dest) => {
    if (dest !== folder) return real(h, tar, dest);
    const entries = await readTar(tar);
    out.push(entries);
    const { tarFromEntries } = await import('@asf/seams');
    return real(h, tarFromEntries(entries), dest);
  };
  return out;
}

function script(
  world: World,
  key: string,
  behaviour: FakeClaudeScript['behaviour'],
  extra: Partial<FakeClaudeScript> = {},
) {
  world.harness.setScript({ behaviour, key, ...extra });
}

/** The answer action's write (V3-9 format: exactly `SpecInput.answers`). */
async function answer(world: World, run: Run, answers: NonNullable<SpecInput['answers']>): Promise<Run> {
  return world.store.answerRun({
    runId: run.id,
    maskedAnswersJson: JSON.stringify(answers),
    count: answers.length,
    textExpiresAt: new Date(Date.now() + 30 * DAY),
    actor: OWNER_ACTOR,
  });
}

describe.skipIf(!hasDatabase)('route Spec', () => {
  it('inv-21: questions park the run with no sandbox; the answers reach only the second spec step input; then SPEC.md, build with specPath, CI', async () => {
    w = await makeWorld('spec_q');
    const steps = recordSteps(w);
    const harnessFiles = recordHarnessFiles(w);
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'ask-questions');
    await w.run.worker.tick();

    const parked = await w.store.getRun(run.id);
    expect(parked).toMatchObject({ state: 'waiting', waitKind: 'answer' });
    expect(parked?.questionTextId).not.toBeNull();
    expect(parked?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 13 * DAY);
    expect((await w.store.getWorkItem(item.id))?.state).toBe('running');
    expect(await w.sandbox.list()).toEqual([]);
    expect(await w.store.getRunningStep()).toBeNull();
    expect(w.publisher.published).toHaveLength(0);
    expect((await events(w.store, run.id)).find((e) => e.event === 'run.parked')?.data).toEqual({ count: 3 });

    // `status`: the questions (masked) for the CLI, never for Slack.
    const cli = (await w.http.call('status', { key: item.key })) as Extract<ActionOutput<'status'>, { kind: 'item' }>;
    expect(cli.run?.questions).toEqual([
      { n: 1, text: 'Question 1?', recommended: 'Answer 1.' },
      { n: 2, text: 'Question 2?', recommended: 'Answer 2.' },
      { n: 3, text: 'Question 3?', recommended: 'Answer 3.' },
    ]);
    expect(cli.run?.attempts).toBe(0);
    const slack = (await w.http.call('status', { key: item.key }, caller('slack'))) as Extract<
      ActionOutput<'status'>,
      { kind: 'item' }
    >;
    expect(slack.run?.questions).toBeUndefined();

    const answers = [
      { n: 1, question: 'Question 1?', answer: ANSWER_MARKER },
      { n: 2, question: 'Question 2?', answer: 'Answer 2.' },
      { n: 3, question: 'Question 3?', answer: 'Answer 3.' },
    ];
    await answer(w, parked as Run, answers);
    script(w, item.key, 'edit');
    await w.run.worker.tick();

    const done = await w.store.getRun(run.id);
    expect(done).toMatchObject({ state: 'waiting', waitKind: 'ci', prNumber: 1 });
    const kinds = (await w.store.listSteps({ runId: run.id })).map((s) => [s.kind, s.state]);
    expect(kinds).toEqual([
      ['spec', 'ok'],
      ['spec', 'ok'],
      ['build', 'ok'],
    ]);
    // The second spec step's input carries the answers; the first had none.
    const specInputs = steps.filter((s) => s.kind === 'spec').map((s) => s.input as SpecInput);
    expect(specInputs[0]?.answers).toBeUndefined();
    expect(specInputs[1]?.answers).toEqual(answers);
    expect(specInputs[1]).toMatchObject({ specDir: `specs/${item.key}`, key: item.key, route: 'spec' });
    expect(steps.find((s) => s.kind === 'spec')?.writeScope).toEqual([`specs/${item.key}/**`]);
    // The second spec step starts from the app commit (nothing was pushed), the build from the spec head.
    expect(steps.map((s) => s.checkout?.commit)).toEqual([run.appCommit, run.appCommit, 'd'.repeat(40)]);
    const build = steps.find((s) => s.kind === 'build');
    expect(build?.input).toMatchObject({ kind: 'build', specPath: `specs/${item.key}/SPEC.md` });
    // SPEC.md is the first publish (the pull request's first commit); the build updates the same PR.
    expect(w.publisher.published.map((p) => p.entries.some((e) => e.path === `specs/${item.key}/SPEC.md`))).toEqual([
      true,
      true,
    ]);

    // Invariant 21: the answer is in no argv, environment, stdin, harness file or log row.
    const blob = JSON.stringify({
      exec: w.sandbox.execLog.map((x) => ({ argv: x.req.argv, env: x.req.env, stdin: x.req.stdin })),
      files: harnessFiles.flat().map((e) => (e.type === 'file' ? e.content.toString('utf8') : e.path)),
      log: await w.store.listLog({ workItemId: item.id, limit: 1000 }),
      lines: w.log.lines,
    });
    expect(blob).not.toContain(ANSWER_MARKER);
    expect(blob).not.toContain('Question 1?');
  });

  it('a second question round fails the run `harness`', async () => {
    w = await makeWorld('spec_q2');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'ask-questions');
    await w.run.worker.tick();
    const parked = (await w.store.getRun(run.id)) as Run;
    await answer(w, parked, [
      { n: 1, question: 'Question 1?', answer: 'a' },
      { n: 2, question: 'Question 2?', answer: 'b' },
      { n: 3, question: 'Question 3?', answer: 'c' },
    ]);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect((await events(w.store, run.id)).filter((e) => e.event === 'run.parked')).toHaveLength(1);
    expect(w.publisher.published).toHaveLength(0);
    expect(await failCheck(w.store, run.id)).toBe('more-questions');
  });

  it('the parked questions do not run twice: a direct park of an already parked run is refused', async () => {
    w = await makeWorld('spec_park_once');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'ask-questions');
    await w.run.worker.tick();
    const [step] = await w.store.listSteps({ runId: run.id });
    await expect(w.run.parked.park(run.id, step?.id ?? '', [{ text: 'q', recommended: 'r' }])).rejects.toThrow();
  });

  it('inv-22: changed criteria wait (accept) with a new draft version; no build step before the accept; then build on the new brief', async () => {
    w = await makeWorld('spec_change');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'change-criteria');
    await w.run.worker.tick();

    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'accept', briefId: run.briefId });
    const draft = await w.store.getLatestBrief(item.id);
    expect(draft).toMatchObject({ status: 'draft', version: 2 });
    expect(draft?.body.acceptance).toEqual([FAKE_CLAUDE_CRITERION, FAKE_CLAUDE_ADDED_CRITERION]);
    expect(draft?.body.route).toBe('spec');
    expect((await w.store.getAcceptedBrief(item.id))?.id).toBe(run.briefId);
    expect((await events(w.store, run.id)).find((e) => e.event === 'brief.changed')?.data).toEqual({ version: 2 });
    expect((await w.store.listSteps({ runId: run.id })).map((s) => s.kind)).toEqual(['spec']);
    // SPEC.md is published for the person to read before the accept.
    expect(w.publisher.published).toHaveLength(1);

    // Nothing runs while it waits.
    await w.run.worker.tick();
    expect((await w.store.listSteps({ runId: run.id })).map((s) => s.kind)).toEqual(['spec']);

    // The CLI accept (V3-9) of the stored draft: the same run is queued again on the new brief.
    if (!draft) throw new Error('no draft');
    await w.store.resumeWithBrief({
      runId: run.id,
      briefId: draft.id,
      version: draft.version,
      sha256: draft.sha256,
      acceptedBy: OWNER.id,
      at: new Date(),
      actor: OWNER_ACTOR,
    });
    const steps = recordSteps(w);
    script(w, item.key, 'edit');
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', briefId: draft.id });
    expect((await w.store.listSteps({ runId: run.id })).map((s) => s.kind)).toEqual(['spec', 'build']);
    // The build reads the stored draft's criteria, never SPEC.md.
    expect(steps[0]?.input).toMatchObject({
      kind: 'build',
      brief: { acceptance: [FAKE_CLAUDE_CRITERION, FAKE_CLAUDE_ADDED_CRITERION] },
    });
  });

  it('inv-09 (extended): a spec step writing outside specs/<key>/ is refused `forbidden-path`; nothing is published', async () => {
    w = await makeWorld('spec_scope');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'touch-forbidden');
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'forbidden-path' });
    expect(w.publisher.published).toHaveLength(0);
  });

  it('a spec at another path than specs/<key>/SPEC.md fails `harness`', async () => {
    w = await makeWorld('spec_path');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'edit', {
      outputs: {
        spec: {
          status: 'spec',
          summary: 's',
          acceptance: [FAKE_CLAUDE_CRITERION],
          specs: [{ path: `specs/${item.key}/OTHER.md`, title: 't', intent: 'i', acceptance: ['a'] }],
        },
      },
    });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(w.publisher.published).toHaveLength(0);
    expect(await failCheck(w.store, run.id)).toBe('spec-paths');
  });

  it('a crash requeue before the decision redoes the spec step (its spec already on the branch), then builds', async () => {
    w = await makeWorld('spec_redo');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'edit');
    // First pass: the spec is published, then the build step's start is refused by a crash stand-in.
    const real = w.run.steps.runStep.bind(w.run.steps);
    let n = 0;
    w.run.steps.runStep = async (i) => {
      n += 1;
      if (i.kind === 'build' && n === 2) {
        // The service "dies" here: the run is left `running`; the sweep requeues it (V3-13's query).
        await w?.store.requeueRun({
          runId: run.id,
          fromSha: 'd'.repeat(40),
          stepCapMs: 60_000,
          now: new Date(),
          actor: 'service',
        });
        // This process is gone: nothing more happens on its side.
        return {
          stepId: 'gone',
          result: { ok: false, turns: 0, permissionDenials: 0 },
          timedOut: false,
          killed: true,
          wallMs: 0,
        };
      }
      return real(i);
    };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', attempts: 1 });
    // The redone spec step changes nothing on the branch: its publish is `unchanged`.
    const realPublish = w.publisher.publishStep.bind(w.publisher);
    let pubs = 0;
    w.publisher.publishStep = async (...a) => {
      pubs += 1;
      return pubs === 1 ? { kind: 'unchanged' } : realPublish(...a);
    };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', attempts: 1 });
    // Redone spec (unchanged: nothing pushed), criteria compared again, then the build.
    const kinds = (await w.store.listSteps({ runId: run.id })).map((s) => s.kind);
    expect(kinds).toEqual(['spec', 'spec', 'build']);
  });
});

describe.skipIf(!hasDatabase)('route Program', () => {
  it('three specs, no build step, waiting (ci)', async () => {
    w = await makeWorld('program');
    const steps = recordSteps(w);
    const { item, run } = await queuedRun(w, PROGRAM_BRIEF);
    script(w, item.key, writeSpecBehaviour(3));
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', prNumber: 1 });
    expect((await w.store.listSteps({ runId: run.id })).map((s) => s.kind)).toEqual(['spec']);
    expect(steps.map((s) => s.kind)).toEqual(['spec']);
    const paths = w.publisher.published[0]?.entries.map((e) => e.path) ?? [];
    for (const n of [1, 2, 3]) expect(paths).toContain(`specs/${item.key}/${n}-part-${n}.md`);
    // Request V3-4: the step is told its layout. Request V3-14: the validated specs are stored.
    expect(steps[0]?.input).toMatchObject({ kind: 'spec', route: 'program' });
    const stored = await w.store.getRun(run.id);
    const text = await w.store.getText(stored?.specsTextId ?? '');
    const specs = ProgramSpecsSchema.parse(JSON.parse(text ?? 'null'));
    expect(specs.map((e) => e.path)).toEqual([1, 2, 3].map((n) => `specs/${item.key}/${n}-part-${n}.md`));
  });

  it('spec paths: Spec takes exactly SPEC.md; Program takes <n>-<slug>.md in order', () => {
    expect(specPathsValid('spec', 'ASF-1', ['specs/ASF-1/SPEC.md'])).toBe(true);
    expect(specPathsValid('spec', 'ASF-1', ['specs/ASF-2/SPEC.md'])).toBe(false);
    expect(specPathsValid('spec', 'ASF-1', ['specs/ASF-1/SPEC.md', 'specs/ASF-1/SPEC.md'])).toBe(false);
    expect(specPathsValid('program', 'ASF-1', ['specs/ASF-1/1-a.md', 'specs/ASF-1/2-b-c.md'])).toBe(true);
    expect(specPathsValid('program', 'ASF-1', ['specs/ASF-1/2-a.md'])).toBe(false);
    expect(specPathsValid('program', 'ASF-1', ['specs/ASF-1/1-A.md'])).toBe(false);
    expect(specPathsValid('program', 'ASF-1', ['specs/ASF-1/x/1-a.md'])).toBe(false);
    expect(specPathsValid('brief', 'ASF-1', ['specs/ASF-1/SPEC.md'])).toBe(false);
  });
});

describe.skipIf(!hasDatabase)('parked waits expire', () => {
  it('(ab) a run parked on answer past 14 days is cancelled `expired`', async () => {
    w = await makeWorld('spec_expire');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'ask-questions');
    await w.run.worker.tick();
    await w.run.module.tick?.(w.ctx);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting' });
    w.clock.set(new Date(Date.now() + 15 * DAY));
    await w.run.module.tick?.(w.ctx);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
    expect((await w.store.getWorkItem(item.id))?.state).toBe('cancelled');
  });
});

describe.skipIf(!hasDatabase)('a build step that reports a blocker (GH-143, spec GH-121/3)', () => {
  const REASON_MARKER = 'BLOCKER-REASON-MARKER-5521';
  const blockedReport = (reason: string) => ({
    summary: 'Could not finish.',
    testsRun: [],
    blocker: { kind: 'rule-conflict', reason },
  });

  it('publishes nothing, parks the run waiting (blocked) on the owner with the masked reason, and starts no later step', async () => {
    w = await makeWorld('build_blocked');
    const steps = recordSteps(w);
    const { item, run } = await queuedRun(w);
    // The step changed a file: still nothing is published.
    script(w, item.key, 'edit', {
      outputs: { build: blockedReport(`${REASON_MARKER} token ghp_${'a'.repeat(36)} ${'y'.repeat(200)}`) },
    });
    await w.run.worker.tick();

    const parked = await w.store.getRun(run.id);
    expect(parked).toMatchObject({ state: 'waiting', waitKind: 'blocked', prNumber: null, headSha: null });
    expect(parked?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 13 * DAY);
    expect(parked?.expiresAt?.getTime()).toBeLessThan(Date.now() + 15 * DAY);
    expect((await w.store.getWorkItem(item.id))?.state).toBe('running');
    expect(w.publisher.published).toHaveLength(0);
    expect(await w.store.getRunningStep()).toBeNull();
    expect(steps.map((s) => s.kind)).toEqual(['build']);

    // One `blocker` text row, masked and capped at 300; the log holds the kinds only, never the text.
    const stored = await w.store.getText(parked?.blockerTextId as string);
    expect(stored).toContain(REASON_MARKER);
    expect(stored).not.toContain(`ghp_${'a'.repeat(36)}`);
    expect(stored?.length).toBeLessThanOrEqual(300);
    const log = await events(w.store, run.id);
    expect(log.filter((e) => e.event === 'run.blocked').map((e) => e.data)).toEqual([
      { step: 'build', kind: 'rule-conflict' },
    ]);
    expect(JSON.stringify(log)).not.toContain(REASON_MARKER);

    // `status` shows it waiting on the owner with the kind and the masked reason (CLI, not Slack).
    const cli = (await w.http.call('status', { key: item.key })) as Extract<ActionOutput<'status'>, { kind: 'item' }>;
    expect(cli.run).toMatchObject({ state: 'waiting', waitKind: 'blocked' });
    expect(cli.run?.blocker).toEqual({ kind: 'rule-conflict', reason: stored });
    const slack = (await w.http.call('status', { key: item.key }, caller('slack'))) as Extract<
      ActionOutput<'status'>,
      { kind: 'item' }
    >;
    expect(slack.run?.blocker).toBeUndefined();

    // Nothing else starts on later ticks; only expiry (14 days) or a kill ends it.
    await w.run.worker.tick();
    await w.run.module.tick?.(w.ctx);
    expect(steps.map((s) => s.kind)).toEqual(['build']);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'blocked' });
    w.clock.set(new Date(Date.now() + 15 * DAY));
    await w.run.module.tick?.(w.ctx);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
    expect((await w.store.getWorkItem(item.id))?.state).toBe('cancelled');
    expect(w.publisher.published).toHaveLength(0);
  });

  it('a build step without a blocker publishes and waits on CI as before', async () => {
    w = await makeWorld('build_unblocked');
    const { item, run } = await queuedRun(w);
    script(w, item.key, 'edit');
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(w.publisher.published).toHaveLength(1);
    expect((await events(w.store, run.id)).some((e) => e.event === 'run.blocked')).toBe(false);
  });
});

describe.skipIf(!hasDatabase)('start checks lock and agents-md', () => {
  it('inv-24: no lock keeps every run queued (`lock`, no fallback); a refused or unlocked pack too; the step runs the locked pack', async () => {
    w = await makeWorld('lock');
    const { run } = await queuedRun(w);
    const cfg = w.applied.config;
    if (!cfg) throw new Error('no config');
    w.applied.config = { ...cfg, pack: null };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    w.applied.config = cfg;
    w.packSource.next = new PackRefused('hash');
    w.clock.advance(START_REFUSED_HOLD_MS);
    await w.run.worker.tick();
    w.packSource.next = 'wrong-commit';
    w.clock.advance(START_REFUSED_HOLD_MS);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    const refused = (await events(w.store, run.id)).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused).toEqual([
      { check: 'lock', rules: ['no-lock'] },
      { check: 'lock', rules: ['pack-hash'] },
      { check: 'lock', rules: ['pack-not-locked'] },
    ]);
    expect(w.sandbox.execLog).toHaveLength(0);

    w.packSource.next = null;
    const files = recordHarnessFiles(w);
    w.clock.advance(START_REFUSED_HOLD_MS);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(w.packSource.loads.at(-1)).toEqual(LOCK);
    const kit = files[0]?.find((e) => e.path === 'kit.md');
    expect(kit?.type === 'file' && kit.content.toString('utf8')).toContain(w.packSource.marker);
  });

  it('(af) an app without AGENTS.md at its protected head is not live: the run stays queued (`agents-md`)', async () => {
    w = await makeWorld('agents_md');
    const { run } = await queuedRun(w);
    w.forge.readProtected = async (_r, paths) => ({
      commit: 'c'.repeat(40),
      files: new Map(paths.map((p) => [p, null])),
    });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
    const refused = (await events(w.store, run.id)).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused).toEqual([{ check: 'agents-md', rules: ['agents-md-missing'] }]);
    w.forge.readProtected = async () => {
      throw new Error('forge down');
    };
    w.clock.advance(START_REFUSED_HOLD_MS);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued' });
  });

  it('a resumed run starts although another run took its app’s last slot, and the daily cap does not stop it', async () => {
    w = await makeWorld('lane_own', { config: { dailyRunCap: 1 } });
    const cfg = w.applied.config;
    if (!cfg) throw new Error('no config');
    w.applied.config = { ...cfg, lane: { ...cfg.lane, maxOpenPRs: 1 } };
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    script(w, item.key, 'change-criteria');
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'accept', prNumber: 1 });
    // Meanwhile another run of the app waits on its CI: the limit (1) is reached.
    const other = await queuedRun(w);
    await w.store.moveRun(other.run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    await w.store.updateRun(other.run.id, { prNumber: 7 });
    await w.store.moveRun(other.run.id, {
      from: 'running',
      to: 'waiting',
      waitKind: 'ci',
      expiresAt: new Date(Date.now() + DAY),
      actor: 'service',
    });
    const draft = await w.store.getLatestBrief(item.id);
    if (!draft) throw new Error('no draft');
    await w.store.resumeWithBrief({
      runId: run.id,
      briefId: draft.id,
      version: draft.version,
      sha256: draft.sha256,
      acceptedBy: OWNER.id,
      at: new Date(),
      actor: OWNER_ACTOR,
    });
    script(w, item.key, 'edit');
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  });
});

describe.skipIf(!hasDatabase)('route onboard', () => {
  async function onboardRun(world: World, history?: (repo: Repo) => Promise<unknown>) {
    const repo = { owner: OWNER.login, name: 'shop' };
    await world.forge.addRepo(repo, { 'README.md': '# shop\n', 'src/x.ts': 'x\n' });
    await history?.(repo);
    const body = {
      route: 'onboard' as const,
      title: 'Onboard shop',
      intent: 'Onboard https://github.com/owner/shop as shop.',
      acceptance: ['Two pull requests'],
      questions: [],
    };
    const { item, brief } = await world.store.createOnboardItem({
      app: 'shop',
      repo,
      requesterId: OWNER.id,
      brief: body,
      sha256: briefSha256(body),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: OWNER_ACTOR,
    });
    const head = await world.forge.defaultBranch(repo);
    const { run } = await world.store.acceptBrief({
      briefId: brief.id,
      version: brief.version,
      sha256: brief.sha256,
      acceptedBy: OWNER.id,
      at: new Date(),
      run: {
        workItemId: item.id,
        app: 'shop',
        lane: 'development',
        agent: 'core:implementer',
        route: 'seat',
        spendNote: 'seat, uncounted',
        isolationDelivered: 'poc-vm',
        egressDelivered: 'open',
        harnessType: 'claude-code',
        harnessVersion: '2.1.332',
        modelTier: 'tier/coding-mid',
        modelId: 'claude-model-mid',
        factoryCommit: 'c'.repeat(40),
        appCommit: head.sha,
        branch: `factory/${item.key}-pending`,
        startClass: 'person-accepted',
      },
      actor: OWNER_ACTOR,
    });
    return { item, run, repo, head };
  }

  it('inv-26: one onboard step with the fixed scripts beside the worktree; control PR first, then the app PR; waiting (ci)', async () => {
    w = await makeWorld('onboard');
    const steps = recordSteps(w);
    // V6-11 fix: the scripts go to the microVM's own `kit/` folder, never `harness/` (the seat
    // box's guard refuses a harness folder in the microVM, so onboarding failed under it).
    const harnessFiles = recordHarnessFiles(w);
    const files = recordHarnessFiles(w, KIT_DIR);
    const order: string[] = [];
    const realPublish = w.publisher.publishStep.bind(w.publisher);
    w.publisher.publishStep = async (...a) => {
      order.push('app');
      return realPublish(...a);
    };
    const realControl = w.controlPublisher.publishOnboarding.bind(w.controlPublisher);
    w.controlPublisher.publishOnboarding = async (...a) => {
      order.push('control');
      return realControl(...a);
    };
    const { item, run, repo, head } = await onboardRun(w);
    script(w, item.key, onboardBehaviour(2));
    await w.run.worker.tick();

    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(order).toEqual(['control', 'app']);
    expect(w.controlPublisher.calls[0]?.report.level).toBe(2);
    // V3-15 fix: `onboard.published` (§5) once both pull requests exist.
    const published = (await w.store.listLog({ runId: run.id, limit: 100 })).filter(
      (e) => e.event === 'onboard.published',
    );
    const after = await w.store.getRun(run.id);
    expect(published.map((e) => e.data)).toEqual([{ controlPr: expect.any(Number), appPr: after?.prNumber, level: 2 }]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      kind: 'onboard',
      input: { kind: 'onboard', app: 'shop', repo, scriptsDir: '../kit/onboard-scripts', history: null },
      checkout: { repo, commit: head.sha },
      writeScope: ['AGENTS.md', '**/AGENTS.md', 'context/product.md', 'context/terms.md'],
    });
    const names = files[0]?.map((e) => e.path) ?? [];
    expect(names).toEqual(expect.arrayContaining(['onboard-scripts/detect', 'onboard-scripts/level']));
    const detect = files[0]?.find((e) => e.path === 'onboard-scripts/detect');
    expect(detect?.type === 'file' && (detect.mode ?? 0) & 0o100).toBeTruthy();
    expect(harnessFiles.flat().map((e) => e.path)).not.toContain('onboard-scripts/detect');
    expect(w.publisher.published[0]?.entries.map((e) => e.path)).toContain('AGENTS.md');
  });

  it('v0.8 (onboarding §3, request ahead-v08-onboard §5): the step gets the history aggregates, never history', async () => {
    w = await makeWorld('onboard_history');
    const steps = recordSteps(w);
    const files = recordHarnessFiles(w, KIT_DIR);
    const cfg = w.applied.config as EffectiveConfig;
    w.applied.config = { ...cfg, policy: { ...cfg.policy, history: 'aggregates' } };
    const { item, run } = await onboardRun(w, (repo) =>
      commitAs(w?.forge as FakeForge, repo, [{ author: ALICE, files: { 'src/y.ts': 'y\n' } }]),
    );
    script(w, item.key, onboardBehaviour(2));
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const input = steps[0]?.input;
    expect(input?.kind === 'onboard' && input.history).toMatchObject({
      head: run.appCommit,
      window: { commits: expect.any(Number) },
    });
    expect(JSON.stringify(input)).not.toContain('Alice');
    // AU-9: the app's real commit reaches the step as a kit file beside the scripts (the sandbox's
    // git re-init is not it); the step input is unchanged (inv-X-1).
    expect(input).not.toHaveProperty('appCommit');
    const kit = files[0]?.find((e) => e.path === 'onboard-scripts/source-commit');
    expect(kit?.type === 'file' && kit.content.toString()).toBe(`${run.appCommit}\n`);
  });

  it('v0.8: with `history: none` the step gets `history: null`', async () => {
    w = await makeWorld('onboard_nohistory');
    const steps = recordSteps(w);
    const { item } = await onboardRun(w);
    script(w, item.key, onboardBehaviour(2));
    await w.run.worker.tick();
    expect(steps[0]?.input).toMatchObject({ kind: 'onboard', history: null });
  });

  it('inv-77 (third clause): a secret in history the accepted estimate does not acknowledge fails `checks` before any model call', async () => {
    w = await makeWorld('onboard_histsecret');
    const steps = recordSteps(w);
    const key = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
    const { item, run } = await onboardRun(w, async (repo) => {
      const forge = w?.forge as FakeForge;
      await commitAs(forge, repo, [{ author: ALICE, files: { 'config/settings.py': `KEY = "${key}"\n` } }]);
      await commitAs(forge, repo, [{ author: ALICE, files: { 'config/settings.py': 'KEY = env()\n' } }]);
    });
    script(w, item.key, onboardBehaviour(2));
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
    expect(steps).toHaveLength(0);
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
    expect(w.controlPublisher.calls).toHaveLength(0);
    expect(w.publisher.published).toHaveLength(0);
  });

  it('issue 24: declared fixtures reach the step as the kit file only; a history secret in them needs no acknowledgement', async () => {
    w = await makeWorld('onboard_fixtures');
    const steps = recordSteps(w);
    const files = recordHarnessFiles(w, KIT_DIR);
    const cfg = w.applied.config as EffectiveConfig;
    const declared = { fixtures: ['config/**/*.test.py', 'test/**'], reason: 'fake keys for tests' };
    w.applied.config = {
      ...cfg,
      policy: { ...cfg.policy, onboarding: { secretScan: { [`https://github.com/${OWNER.login}/shop`]: declared } } },
    };
    const key = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
    const { item, run } = await onboardRun(w, async (repo) => {
      const forge = w?.forge as FakeForge;
      await commitAs(forge, repo, [{ author: ALICE, files: { 'test/keys.json': `{"k": "${key}"}\n` } }]);
      await commitAs(forge, repo, [{ author: ALICE, files: { 'test/keys.json': '{}\n' } }]);
    });
    script(w, item.key, onboardBehaviour(2));
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(steps[0]?.input).not.toHaveProperty('secretFixtures');
    const kit = files[0]?.find((e) => e.path === 'onboard-scripts/secret-fixtures');
    expect(kit?.type === 'file' && kit.content.toString()).toBe(secretFixturesKitText(declared.fixtures));
  });

  it('a secret finding opens no pull request', async () => {
    w = await makeWorld('onboard_secret');
    const { item, run } = await onboardRun(w);
    script(w, item.key, onboardBehaviour(1), {
      outputs: {
        onboard: {
          level: 1,
          commands: [],
          baseline: { build: true, failing: 0, flaky: 0 },
          secretFindings: 1,
          gaps: [],
          agentsMd: ['AGENTS.md'],
        },
      },
    });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'checks' });
    expect(w.controlPublisher.calls).toHaveLength(0);
    expect(w.publisher.published).toHaveLength(0);
    expect(
      (await events(w.store, run.id)).find((e) => e.event === 'run.transition' && e.data.to === 'failed')?.data,
    ).toMatchObject({ check: 'secret-findings' });
    // AU-9 (issue #12): the check that failed it, as fixed fields in the service log.
    expect(w.log.lines.find((l) => l.event === 'run.onboard_check_failed')?.fields).toMatchObject({
      runId: run.id,
      check: 'secret-findings',
      issues: 0,
      paths: '',
    });
  });

  it('AU-9 (issue #12): a report that does not parse fails `harness` and logs the zod paths and codes, never values', async () => {
    w = await makeWorld('onboard_badreport');
    const { item, run } = await onboardRun(w);
    script(w, item.key, onboardBehaviour(2), {
      outputs: {
        onboard: {
          level: 3,
          commands: [{ kind: 'install', command: 'pnpm i', extra: 'Alice' }],
          baseline: { build: true, failing: 0, flaky: 0 },
          secretFindings: 0,
          gaps: [],
          agentsMd: ['AGENTS.md'],
        },
      },
    });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    const logged = w.log.lines.find((l) => l.event === 'run.onboard_check_failed');
    expect(logged?.level).toBe('warn');
    const data = logged?.fields as { check: string; issues: number; paths: string };
    expect(data.check).toBe('report-parse');
    expect(data.issues).toBeGreaterThan(0);
    expect(data.paths.split(' ').map((x) => x.split(':')[0])).toContain('level');
    expect(data.paths).toMatch(/^[A-Za-z0-9_.?:\s-]*$/);
    expect(JSON.stringify(data)).not.toContain('Alice');
    expect(JSON.stringify(data)).not.toContain('pnpm');
    // inv-X-1: no new run-log event name (`status`'s served schema does not grow).
    const rows = await events(w.store, run.id);
    expect(rows.map((e) => e.event)).not.toContain('onboard.check_failed');
    // Issue #12: the check rides on the run's move to `failed` (served by `status`); the paths do not.
    const moved = rows.find((e) => e.event === 'run.transition' && e.data.to === 'failed');
    expect(moved?.data).toEqual({ from: 'running', to: 'failed', waitKind: null, check: 'report-parse' });
    const served = await w.http.call('status', { key: item.key });
    expect(JSON.stringify(served)).toContain('"check":"report-parse"');
    expect(JSON.stringify(served)).not.toContain('level:');
  });

  it('AU-9 (issue #12): a failed onboarding item retries from its accepted estimate, from the repo head; a taken name refuses', async () => {
    w = await makeWorld('onboard_retry');
    const { item, run } = await onboardRun(w);
    script(w, item.key, onboardBehaviour(2), { outputs: { onboard: { level: 9 } } });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    const head = await w.forge.defaultBranch({ owner: OWNER.login, name: 'shop' });
    const r = await w.http.call('retry', { key: item.key });
    expect(r).toMatchObject({ key: item.key, state: 'queued' });
    if (!('runId' in r)) throw new Error('expected a new run'); // GH-118: the answer is a union
    const again = await w.store.getRun(r.runId);
    expect(again).toMatchObject({ app: 'shop', appCommit: head.sha, state: 'queued' });
    expect(again?.id).not.toBe(run.id);
    // The run ran once more with the same estimate (no new accept): it fails the same way here.
    await w.run.worker.tick();
    expect(await w.store.getRun(r.runId)).toMatchObject({ state: 'failed', reason: 'harness' });
    // Once the name is configured (another onboarding merged meanwhile) a retry refuses.
    const cfg = w.applied.config;
    if (!cfg) throw new Error('no config');
    w.applied.config = { ...cfg, apps: { ...cfg.apps, shop: { repo: { owner: OWNER.login, name: 'shop' } } } };
    await expect(w.http.call('retry', { key: item.key })).rejects.toMatchObject({ rule: 'app-exists' });
  });

  it('(ag) an onboard step that edits another file opens no pull request (`forbidden-path`)', async () => {
    w = await makeWorld('onboard_scope');
    const { item, run } = await onboardRun(w);
    script(w, item.key, 'touch-forbidden');
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'forbidden-path' });
    expect(w.controlPublisher.calls).toHaveLength(0);
    expect(w.publisher.published).toHaveLength(0);
  });

  it('an app name already in factory.yaml fails the onboarding run at the start checks', async () => {
    w = await makeWorld('onboard_exists');
    const { run } = await onboardRun(w);
    const cfg = w.applied.config;
    if (!cfg) throw new Error('no config');
    w.applied.config = { ...cfg, apps: { ...cfg.apps, shop: { repo: w.repo } } };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(w.sandbox.execLog).toHaveLength(0);
  });
});

describe.skipIf(!hasDatabase)('getStepInput over HTTP (factory brief)', () => {
  it('serves an item’s accepted brief by key; refuses without a key or a brief', async () => {
    w = await makeWorld('brief_http');
    const { item } = await queuedRun(w, SPEC_BRIEF);
    const out = await w.http.call('getStepInput', { key: item.key });
    expect(out).toMatchObject({ kind: 'session', key: item.key, brief: { title: SPEC_BRIEF.title } });
    await expect(w.http.call('getStepInput', {})).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(w.http.call('getStepInput', { key: 'ASF-999' })).rejects.toBeInstanceOf(ApiError);
  });
});

describe.skipIf(!hasDatabase)('the takeover marker (v0.2 review M1 under OAuth)', () => {
  const session = (uid: number = OWNER.id): Caller => ({
    ...caller(),
    door: 'mcp',
    actor: ownerActor(OWNER.id, 'mcp'),
    sessionUserId: uid,
  });

  async function failedItem(world: World) {
    const { item, run } = await queuedRun(world, BRIEF);
    await world.store.moveRun(run.id, {
      from: 'queued',
      to: 'failed',
      reason: 'harness',
      actor: 'service',
      item: { from: 'queued', to: 'failed' },
    });
    return { item, run };
  }

  it('an ended item’s brief reaches /session only after factory start records a passed takeover', async () => {
    const world = await makeWorld('takeover_marker');
    w = world;
    const { item, run } = await failedItem(world);
    const read = (c: Caller) => world.http.call('getStepInput', { key: item.key }, c);
    // Ended item: nothing for anyone (review m6), /session included, before the marker.
    await expect(read(session())).rejects.toMatchObject({ code: 'not-found' });

    const m = await world.http.call('takeover', { key: item.key, runId: run.id });
    expect(m).toMatchObject({ key: item.key, runId: run.id });
    expect(new Date(m.expiresAt).getTime()).toBeGreaterThan(world.clock.now().getTime());
    expect(await read(session())).toMatchObject({ kind: 'session', key: item.key, brief: { title: BRIEF.title } });
    // Only /session, only the owner who recorded it: /mcp, the HTTP API, another ID serve nothing.
    const { sessionUserId: _drop, ...onMcp } = session();
    await expect(read(onMcp)).rejects.toMatchObject({ code: 'not-found' });
    await expect(read(caller())).rejects.toMatchObject({ code: 'not-found' });
    await expect(read(session(OWNER.id + 1))).rejects.toMatchObject({ code: 'not-found' });
    // Nothing moved.
    expect(await world.store.getRun(run.id)).toMatchObject({ state: 'failed' });

    // Expired: nothing again.
    world.clock.advance(TAKEOVER_MARKER_TTL_MS);
    await expect(read(session())).rejects.toMatchObject({ code: 'not-found' });
  });

  it('a retry revokes it; another door or an unknown item is refused', async () => {
    const world = await makeWorld('takeover_refused');
    w = world;
    const { item, run } = await failedItem(world);
    await world.http.call('takeover', { key: item.key, runId: run.id });
    await world.store.createRetryRun({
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
        appCommit: run.appCommit,
        branch: `factory/${item.key}-retry`,
        startClass: 'person-accepted',
      },
      actor: OWNER_ACTOR,
      startFrom: 'base',
    });
    // The item is live again: a plain session read serves it; the old marker plays no part.
    expect(await world.http.call('getStepInput', { key: item.key }, session())).toMatchObject({ key: item.key });
    await expect(world.http.call('takeover', { key: item.key, runId: run.id })).rejects.toMatchObject({
      code: 'conflict',
      rule: TAKEOVER_CLOSED_RULE,
    });
    await expect(world.http.call('takeover', { key: item.key, runId: run.id }, caller('slack'))).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(world.http.call('takeover', { key: 'ASF-999', runId: run.id })).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});

describe('write scope helpers', () => {
  it('counts lines', () => {
    expect(lineCount(Buffer.from(''))).toBe(0);
    expect(lineCount(Buffer.from('a'))).toBe(1);
    expect(lineCount(Buffer.from('a\nb\n'))).toBe(2);
    expect(lineCount(Buffer.from('a\nb'))).toBe(2);
  });
});
