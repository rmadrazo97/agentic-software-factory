// The two halves of the app's memory, joined: what the publisher writes from an owner's answer is what
// the next planning step is handed. Real store, real worker and publisher, the built-in pack, and a fake
// forge over a real git repository; only the planning step's own run is stood in for.
import { ACTIONS, briefSha256, type DraftBrief, decisionNotePath, recentNotePath, type StepEnd } from '@asf/api';
import { git } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import type { Publisher, RunStepRequest, ServiceContext } from '../context.js';
import { handleAdjust } from '../intake/adjust.js';
import { triageNext } from '../intake/triage.js';
import { doorItem } from '../items/testing/door-item.js';
import { createPublisher } from '../publish/index.js';
import {
  BRIEF,
  caller,
  DAY,
  DEPLOY,
  hasDatabase,
  makeWorld,
  OWNER,
  OWNER_ACTOR,
  type World,
} from '../run/testing/env.js';

const USER_TOKEN = 'ghu_RememberOwnerToken0123456789abcdefABC';
const ISSUES = { owner: 'owner', name: 'tracker' };
const TRACKER = { adapter: 'github-issues', repo: ISSUES, label: 'factory', keyPrefix: 'GH' };
/** The owner's own words: in no request, no question and no answer, so one place alone can hold them. */
const SENTENCE = 'Exports are CSV with a header row & never <b>JSON</b>.';
const SENTENCE_IN_NOTE = 'Exports are CSV with a header row &amp; never &lt;b&gt;JSON&lt;/b&gt;.';
const QUESTION = 'Which format does the export write?';
const NEXT_REQUEST = 'Add an export of the invoices';
const PLAN: DraftBrief = {
  route: 'direct',
  title: 'Export the invoices',
  intent: 'The invoices can be exported.',
  acceptance: ['`export invoices` writes a file'],
  questions: [],
};
const STEP_END: StepEnd = {
  state: 'ok',
  exitCode: 0,
  timedOut: false,
  turns: 1,
  reportedCostUsd: null,
  permissionDenials: 0,
  errorCode: null,
  wallMs: 1,
};

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe.skipIf(!hasDatabase)('an answer the owner asked to remember', () => {
  it('is written on the run’s branch, and once merged the next plan is handed it once and status says what it knew', async () => {
    const made = await makeWorld('nts_join', { config: { deploy: { ...DEPLOY, tracker: TRACKER } as never } });
    w = made;
    const { store, forge, ctx, repo } = made;
    forge.addUser(USER_TOKEN, { ...OWNER });
    // Both private, so the recent note is written and a private note may go to this item's planning.
    await forge.addRepo(ISSUES, { 'README.md': '# issues\n' }, { private: true });
    (ctx as { publisher: Publisher }).publisher = createPublisher({
      store,
      forge,
      factory: made.applied,
      mask: ctx.mask,
    });
    const itemStatus = async (key: string) => {
      const s = ACTIONS.status.output.parse(await made.http.call('status', { key }));
      if (s.kind !== 'item') throw new Error('not one item’s status');
      return s;
    };

    // ---- the writer: a plan with one question, accepted with an answer to remember ----
    const first = await doorItem(store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
    const body: DraftBrief = { ...BRIEF, questions: [`${QUESTION} [JSON]`] };
    const sha256 = briefSha256(body);
    const { version } = await store.insertDraftBrief({
      workItemId: first.id,
      body,
      sha256,
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    await handleAdjust(
      ctx,
      {
        key: first.key,
        confirmKey: first.key,
        version,
        sha256,
        userToken: USER_TOKEN,
        mode: 'accept',
        answers: [{ n: 1, text: 'CSV', remember: SENTENCE }],
      },
      caller(),
    );
    made.harness.setScript({ behaviour: 'edit', key: first.key });
    await made.run.worker.tick();
    const run = (await store.listRuns({ workItemId: first.id }))[0];
    if (!run?.headSha || run.prNumber === null) throw new Error('the build was not published');
    const acceptedAt = (await store.getBrief(run.briefId))?.acceptedAt;
    if (!acceptedAt) throw new Error('the plan was not accepted');
    const decision = decisionNotePath(first.key, 1);
    const recent = recentNotePath(acceptedAt.toISOString().slice(0, 10), first.key);
    const origin = forge.originDir(repo);
    const onBranch = async (commit: string, path: string) =>
      (await git(['show', `${commit}:${path}`], { gitDir: origin })).stdout;
    expect(await onBranch(run.headSha, decision)).toBe(`# ${QUESTION}\n\nDecided: ${SENTENCE_IN_NOTE}\n`);
    expect(await onBranch(run.headSha, recent)).toContain(`- Asked: ${QUESTION}\n  Answer: CSV\n`);
    expect((await itemStatus(first.key)).remembers).toEqual({ count: 1, state: 'when-merged' });

    // ---- the next request, planned before the merge: the branch's notes are no one's yet ----
    const stdin: string[] = [];
    const real = made.run.steps.runStep.bind(made.run.steps);
    made.run.steps.runStep = async (i: RunStepRequest) => {
      if (i.kind !== 'triage' || i.workItemId === null) return real(i);
      stdin.push(i.stdinText ?? '');
      const step = await store.startStep({
        runId: null,
        workItemId: i.workItemId,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      await store.finishStep(step.id, STEP_END, 'service');
      const result = { ok: true as const, turns: 1, permissionDenials: 0, structured: PLAN };
      return { stepId: step.id, result, timedOut: false, killed: false, wallMs: 1 };
    };
    const texts = new Map<string, string>();
    (ctx as { tracker: ServiceContext['tracker'] }).tracker = {
      ...ctx.tracker,
      rawText: async (key) => ({ title: texts.get(key) ?? '', body: '', truncated: false }),
    };
    const planned = async (text: string) => {
      const item = await doorItem(store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
      texts.set(item.key, text);
      expect(await triageNext(ctx)).toBe(item.key);
      expect((await store.getWorkItem(item.id))?.state).toBe('triaged');
      return { key: item.key, stdin: stdin.at(-1) as string };
    };
    const early = await planned('Rename the export command');
    expect(early.stdin).not.toContain('Exports are CSV');
    expect(early.stdin).not.toMatch(/^----- (?:NOTE|RECENT ANSWERS) /mu);
    const before = (await forge.defaultBranch(repo)).sha;
    expect((await itemStatus(early.key)).knew).toEqual({ commit: before, notes: 0, recent: 0 });

    // ---- the owner merges the change: the notes are on the protected branch ----
    forge.addReview(repo, run.prNumber, { authorId: OWNER.id, state: 'approved', commitSha: run.headSha });
    await forge.mergeByOwner(repo, run.prNumber, run.headSha, 'Add a --json flag to export');
    const head = (await forge.defaultBranch(repo)).sha;
    expect(head).not.toBe(before);
    expect(await onBranch(head, decision)).toContain(SENTENCE_IN_NOTE);

    // ---- the reader: the next plan is handed both files, and the sentence once ----
    const next = await planned(NEXT_REQUEST);
    const [notes, request, ...more] = next.stdin.split('\n----- REQUEST -----\n');
    expect(more).toEqual([]);
    expect(request).toBe(NEXT_REQUEST);
    expect(next.stdin.split(SENTENCE_IN_NOTE)).toHaveLength(2);
    expect(notes).toContain(`----- NOTE ${decision} -----\n# ${QUESTION}\n\nDecided: ${SENTENCE_IN_NOTE}\n`);
    expect(notes).toContain(`----- RECENT ANSWERS ${recent} -----\n# ${first.key}: `);
    expect(notes).toContain(`- Asked: ${QUESTION}\n  Answer: CSV\n----- END OF NOTES -----\n`);
    // The recent note holds the answer, never the sentence: that one is a rule, in one place.
    expect(notes?.slice(notes.indexOf('----- RECENT ANSWERS '))).not.toContain('Exports are CSV');
    expect((await itemStatus(next.key)).knew).toEqual({ commit: head, notes: 1, recent: 1 });
    // What the earlier plan knew is still its own.
    expect((await itemStatus(early.key)).knew).toEqual({ commit: before, notes: 0, recent: 0 });
    expect(made.log.lines.filter((l) => JSON.stringify(l).includes('notes-unavailable'))).toEqual([]);
  });
});
