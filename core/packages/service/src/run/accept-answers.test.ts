// A plain accept of a plan with questions, through the real accept and the worker: the build gets each
// question with its suggestion. Route Spec is as before: nothing is stored, its own round stays open.
import { ACTIONS, type BuildInput, briefSha256, type DraftBrief } from '@asf/api';
import { git } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import type { Caller, Publisher, RunStepRequest } from '../context.js';
import { handleAccept, handleChatAccept } from '../intake/accept.js';
import { handleAdjust } from '../intake/adjust.js';
import { decisionNoncesOf } from '../intake/decision-nonce.js';
import { doorItem } from '../items/testing/door-item.js';
import { createPublisher } from '../publish/index.js';
import { BRIEF, caller, DAY, hasDatabase, makeWorld, OWNER, OWNER_ACTOR, type World } from './testing/env.js';

const USER_TOKEN = 'ghu_AnswersOwnerToken0123456789abcdefABCD';
const QUESTIONS = ['Which format? [JSON]', 'Keep the header?'];
const SUGGESTED = [
  { n: 1, question: 'Which format? [JSON]', answer: 'JSON' },
  { n: 2, question: 'Keep the header?', answer: 'No answer given: use your judgement.' },
];

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

async function world(tag: string) {
  const made = await makeWorld(tag);
  w = made;
  made.forge.addUser(USER_TOKEN, { ...OWNER });
  const steps: RunStepRequest[] = [];
  const real = made.run.steps.runStep.bind(made.run.steps);
  made.run.steps.runStep = (i) => {
    if (i.workItemId !== null) steps.push(i);
    return real(i);
  };
  return { w: made, steps };
}

async function draftOf(made: World, body: DraftBrief) {
  const item = await doorItem(made.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
  const sha256 = briefSha256(body);
  const expiresAt = new Date(Date.now() + 14 * DAY);
  const { version } = await made.store.insertDraftBrief({
    workItemId: item.id,
    body,
    sha256,
    expiresAt,
    actor: 'service',
  });
  return { item, input: { key: item.key, confirmKey: item.key, version, sha256, userToken: USER_TOKEN } };
}

async function buildInput(made: World, steps: RunStepRequest[], key: string): Promise<BuildInput> {
  made.harness.setScript({ behaviour: 'edit', key });
  await made.run.worker.tick();
  const build = steps.filter((s) => s.kind === 'build').at(-1);
  if (!build) throw new Error('no build step');
  return build.input as BuildInput;
}

describe.skipIf(!hasDatabase)('a plain accept of a plan with questions', () => {
  for (const route of ['direct', 'brief'] as const) {
    it(`route ${route}: the build input holds each question with its suggestion`, async () => {
      const { w: made, steps } = await world(`ans_${route}`);
      const { item, input } = await draftOf(made, { ...BRIEF, route, questions: QUESTIONS });
      await handleAccept(made.ctx, input, caller());
      expect((await buildInput(made, steps, item.key)).answers).toEqual(SUGGESTED);
    });
  }

  it('an answer to remember goes from adjust to a file on the branch, and status says so', async () => {
    const { w: made } = await world('ans_keep');
    const { store, forge, ctx, applied, repo } = made;
    (ctx as { publisher: Publisher }).publisher = createPublisher({ store, forge, factory: applied, mask: ctx.mask });
    const { item, input } = await draftOf(made, { ...BRIEF, questions: QUESTIONS });
    const answers = [
      { n: 1, text: 'CSV', remember: 'Exports are CSV.' },
      { n: 2, text: 'Yes.' },
    ];
    await handleAdjust(ctx, { ...input, mode: 'accept', answers }, caller());
    const said = async () => {
      const s = ACTIONS.status.output.parse(await made.http.call('status', { key: item.key }));
      return s.kind === 'item' ? s.remembers : null;
    };
    expect(await said()).toEqual({ count: 1, state: 'when-merged' });
    made.harness.setScript({ behaviour: 'edit', key: item.key });
    await made.run.worker.tick();
    const run = (await store.listRuns({ workItemId: item.id }))[0];
    const path = `context/decisions/${item.key}-1.md`;
    const shown = await git(['show', `${run?.headSha}:${path}`], { gitDir: forge.originDir(repo) });
    expect(shown.stdout).toBe('# Which format?\n\nDecided: Exports are CSV.\n');
    const done = await store.latestRunLog({ runId: run?.id as string, event: 'publish.done' });
    expect(done?.data).toMatchObject({ remember: { kept: 1, lost: 0 } });
    expect(await said()).toEqual({ count: 1, state: 'when-merged' });
  });

  it('a build that only changed the factory’s own notes ends with that as its reason', async () => {
    const { w: made } = await world('ans_back');
    const { store, ctx } = made;
    const publishStep = async () => ({ kind: 'unchanged' as const, notesPutBack: 1 });
    (ctx as { publisher: Publisher }).publisher = {
      ...ctx.publisher,
      checkout: ctx.publisher.checkout.bind(ctx.publisher),
      publishStep,
    };
    const { item, input } = await draftOf(made, BRIEF);
    const { runId } = await handleAccept(ctx, input, caller());
    made.harness.setScript({ behaviour: 'edit', key: item.key });
    await made.run.worker.tick();
    expect(await store.getRun(runId)).toMatchObject({ state: 'failed', reason: 'no-change' });
    const row = await store.latestRunLog({ runId, event: 'run.no_change' });
    expect(row?.data).toMatchObject({ next: 'close', reason: expect.stringContaining("the factory's own notes") });
  });

  it('every door that accepts one stores the same: the page, the console and chat', async () => {
    const { w: made } = await world('ans_doors');
    const body = { ...BRIEF, questions: QUESTIONS };
    const stored = async (accept: (d: Awaited<ReturnType<typeof draftOf>>) => Promise<unknown>) => {
      const d = await draftOf(made, body);
      await accept(d);
      const run = (await made.store.listRuns({ workItemId: d.item.id }))[0];
      return JSON.parse((await made.store.getText(run?.answerTextId ?? '')) ?? 'null');
    };
    const page: Caller = { ...caller(), via: 'page' };
    expect(await stored((d) => handleAccept(made.ctx, d.input, page))).toEqual(SUGGESTED);
    const chat = ({ input }: Awaited<ReturnType<typeof draftOf>>) =>
      handleChatAccept(made.ctx, { key: input.key, version: input.version, sha256: input.sha256 }, caller('slack'));
    expect(await stored(chat)).toEqual(SUGGESTED);
    const signed = ({ input }: Awaited<ReturnType<typeof draftOf>>) => {
      const now = made.ctx.clock.now();
      const shown = {
        key: input.key,
        version: input.version,
        sha256: input.sha256,
        door: 'console' as const,
        head: null,
      };
      const nonce = decisionNoncesOf(made.ctx).issue(shown, now);
      return handleAccept(
        made.ctx,
        { ...input, nonce, signedInAt: now.toISOString() },
        { ...caller(), door: 'console' },
      );
    };
    expect(await stored(signed)).toEqual(SUGGESTED);
  });

  it("a retry's build gets the same answers", async () => {
    const { w: made, steps } = await world('ans_retry');
    const { item, input } = await draftOf(made, { ...BRIEF, questions: QUESTIONS });
    const { runId } = await handleAccept(made.ctx, input, caller());
    made.harness.setScript({ behaviour: 'max-turns' });
    await made.run.worker.tick();
    expect(await made.store.getRun(runId)).toMatchObject({ state: 'failed' });
    await made.http.call('retry', { key: item.key }, caller());
    expect((await buildInput(made, steps, item.key)).answers).toEqual(SUGGESTED);
    const builds = steps.filter((s) => s.kind === 'build');
    expect(new Set(builds.map((s) => s.runId)).size).toBe(2);
  });

  it('no question, no answers: the build input is as before', async () => {
    const { w: made, steps } = await world('ans_none');
    const { item, input } = await draftOf(made, BRIEF);
    await handleAccept(made.ctx, input, caller());
    expect(await buildInput(made, steps, item.key)).not.toHaveProperty('answers');
  });

  it("the owner's own answers win over the suggestions", async () => {
    const { w: made, steps } = await world('ans_adjust');
    const { item, input } = await draftOf(made, { ...BRIEF, questions: QUESTIONS });
    const answers = [
      { n: 1, text: 'CSV' },
      { n: 2, text: 'Yes' },
    ];
    await handleAdjust(made.ctx, { ...input, mode: 'accept', answers }, caller());
    expect((await buildInput(made, steps, item.key)).answers?.map((a) => a.answer)).toEqual(['CSV', 'Yes']);
  });

  for (const route of ['spec', 'program'] as const) {
    it(`route ${route} stores nothing: its first step may still ask its one round`, async () => {
      const { w: made, steps } = await world(`ans_${route}`);
      const { item, input } = await draftOf(made, { ...BRIEF, route, questions: QUESTIONS });
      const { runId } = await handleAccept(made.ctx, input, caller());
      expect(await made.store.getRun(runId)).toMatchObject({ questionTextId: null, answerTextId: null });
      made.harness.setScript({ behaviour: 'ask-questions', key: item.key });
      await made.run.worker.tick();
      expect(steps.map((s) => s.kind)).toEqual(['spec']);
      expect(steps[0]?.input).not.toHaveProperty('answers');
      expect(await made.store.getRun(runId)).toMatchObject({ state: 'waiting', waitKind: 'answer' });
    });
  }
});
