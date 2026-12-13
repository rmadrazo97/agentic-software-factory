// Short memory through the poller, on the real store: a build or fix leaves its masked report; a later fix
// of the same run gets the newest of them and the owner's answers, a verify the answers; each only when
// the locked pack's text has the line that explains the field.
import {
  type CorePack,
  type EarlierStep,
  type EffectiveConfig,
  earlierChars,
  FIELD_LABELS,
  FixInputSchema,
  type Run,
  STEP_LIMITS,
  VerifyInputSchema,
} from '@asf/api';
import { systemClock } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, STEP_REPORT, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const d = baseUrl ? describe : describe.skip;

const TOKEN = `ghp_${'c'.repeat(36)}`;
const LATER = () => new Date(Date.now() + 60 * 60_000);
const OLD_KIT = 'An older kit.\n';
const NEW_KIT = `A kit.\n- ${FIELD_LABELS.earlier}\n- ${FIELD_LABELS.answers}\n`;
const QUESTIONS = [{ text: 'Which flag name?', recommended: '--json' }];
const ANSWERS = [{ n: 1, question: 'Which flag name?', answer: 'Use --json' }];

d('short memory', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });

  beforeAll(async () => {
    db = await freshDatabase('short_memory');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
    // The database checks a text's expiry with its own clock.
    Object.assign(h.ctx, { clock: systemClock });
    lockPack({ fix: NEW_KIT, verify: NEW_KIT });
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service');
    }
    await h.forge.cleanup();
  });

  /** The locked pack the run's steps get their kit from, with these kit texts. */
  function lockPack(kit: { fix: string; verify: string }, policy: Partial<EffectiveConfig['policy']> = {}) {
    const source = { ref: 'v1', commit: 'a'.repeat(40), contentHash: `sha256:${'b'.repeat(64)}` };
    const lock = { alias: 'core' as const, git: 'https://github.com/asf-packs/core', ...source };
    const commit = (h.config.current as EffectiveConfig).commit;
    h.config.current = { ...effectiveConfig(h.repo, commit, policy), pack: lock };
    const pack = { ...h.ctx.pack, kitText: { ...h.ctx.pack.kitText, ...kit }, source } as CorePack;
    Object.assign(h.ctx, { packSource: { load: async () => pack } });
  }

  /** A step of `run` before the one under test, with `body` as its stored report. */
  async function storedStep(run: Run, kind: 'build' | 'fix', body: unknown) {
    const ids = { runId: run.id, workItemId: run.workItemId };
    const step = await db.store.startStep({ ...ids, kind, mcpTokenHash: null, actor: 'service' });
    const end = { exitCode: 0, timedOut: false, turns: 1, reportedCostUsd: null, permissionDenials: 0 };
    await db.store.finishStep(step.id, { ...end, state: 'ok', errorCode: null, wallMs: 1 }, 'service');
    const maskedReport = typeof body === 'string' ? body : JSON.stringify(body);
    await db.store.setStepReport({ runId: run.id, stepId: step.id, maskedReport, expiresAt: LATER() });
  }
  const build = (summary = 'Added the flag.') => ({
    summary,
    testsRun: [{ command: 'pnpm test', passed: true }],
    outcome: 'published',
  });
  const BUILD: EarlierStep = { kind: 'build', ...build(), outcome: 'published' };

  /** The owner's settled answers on the run, as an accept with answers stores them. */
  async function answered(run: Run) {
    const q = await db.store.putText('question', JSON.stringify(QUESTIONS), LATER());
    const a = await db.store.putText('answer', JSON.stringify(ANSWERS), LATER());
    await db.sql(`UPDATE runs SET question_text_id = '${q}', answer_text_id = '${a}' WHERE id = '${run.id}'`);
    return a;
  }

  const reports = async (run: Run) =>
    (await db.store.listStepReports(run.id)).map((r) => ({ kind: r.kind, ...JSON.parse(r.body) }));

  /** One red tick on the run's head: the input its fix got. */
  async function redFix(run: Run, report: object = STEP_REPORT) {
    const before = h.steps.calls.length;
    const head = (await db.store.getRun(run.id))?.headSha as string;
    h.forge.setCheck(h.repo, head, 'ci/test', 'failure');
    h.steps.push({ edit: true, result: { structured: report } });
    await tick();
    expect(h.steps.calls.slice(before).map((c) => c.kind)).toEqual(['fix']);
    return FixInputSchema.parse(h.steps.calls.at(-1)?.input);
  }

  it('a fix that changed the factory’s own notes: its comment and the next fix say they were put back', async () => {
    const { run } = await waitingRun(h);
    const publish = h.publisher.publishStep.bind(h.publisher);
    h.publisher.publishStep = async (...a) => ({ ...(await publish(...a)), notesPutBack: 1 }) as never;
    await redFix(run);
    const said = "1 change to the factory's own notes";
    expect((await h.forge.ownComments(h.repo, run.prNumber as number)).at(-1)).toContain(said);
    const [fix] = (await redFix(run)).earlier ?? [];
    expect(fix?.summary).toContain(said);
    expect(fix?.summary).toContain(STEP_REPORT.summary);
    // What a person can do about it is not for the agent.
    expect(fix?.summary).not.toContain('pull request');
  });

  it('a fix gets the build’s report and the answers; the next fix gets the first one’s too, masked', async () => {
    const { run } = await waitingRun(h);
    await storedStep(run, 'build', build());
    await answered(run);
    const secret = {
      summary: `Used \u001b[31m${TOKEN}\u001b[39m to call the API.`,
      testsRun: [{ command: `TOKEN=${TOKEN} pnpm test`, passed: false }],
    };
    const first = await redFix(run, secret);
    expect(first.earlier).toEqual([BUILD]);
    expect(first.answers).toEqual(ANSWERS);

    expect(JSON.stringify(await reports(run))).not.toContain('ghp_');
    const second = await redFix(run);
    expect(second.earlier).toEqual([
      BUILD,
      {
        kind: 'fix',
        cause: 'checks',
        outcome: 'published',
        summary: 'Used [github-token] to call the API.',
        testsRun: [{ command: expect.stringContaining('pnpm test'), passed: false }],
      },
    ]);
    expect(JSON.stringify(second)).not.toContain('ghp_');
  });

  it('a pack without the lines gets exactly the input from before, and the report is kept all the same', async () => {
    const plain = await waitingRun(h);
    const before = await redFix(plain.run);
    await h.control.kill(plain.run.id, 'killed', 'service');
    expect(Object.keys(before)).toEqual(['kind', 'key', 'app', 'brief', 'failedChecks']);

    lockPack({ fix: OLD_KIT, verify: OLD_KIT });
    const { run, item } = await waitingRun(h);
    await storedStep(run, 'build', build());
    await answered(run);
    expect(await redFix(run)).toEqual({ ...before, key: item.key });
    expect((await reports(run)).map((r) => r.kind)).toEqual(['build', 'fix']);
  });

  it('each field needs its own line', async () => {
    for (const field of ['earlier', 'answers'] as const) {
      lockPack({ fix: `A kit.\n- ${FIELD_LABELS[field]}\n`, verify: OLD_KIT });
      const { run } = await waitingRun(h);
      await storedStep(run, 'build', build());
      await answered(run);
      const input = await redFix(run);
      expect(['earlier', 'answers'].filter((f) => f in input)).toEqual([field]);
      await h.control.kill(run.id, 'killed', 'service');
    }
  });

  it('the last build and the two newest fixes, oldest first, within every limit; a whole secret is masked before the cut', async () => {
    const { run } = await waitingRun(h);
    const long = (n: number) => ({
      summary: `${n} ${'s'.repeat(STEP_LIMITS.earlierSummary - 12)} ${TOKEN} ${'t'.repeat(300)}`,
      testsRun: Array.from({ length: 10 }, (_, i) => ({ command: `${n}.${i} ${'c'.repeat(290)}`, passed: i > 0 })),
      outcome: 'published',
    });
    await storedStep(run, 'build', long(0));
    await storedStep(run, 'build', long(1));
    for (const n of [2, 3, 4]) await storedStep(run, 'fix', { ...long(n), cause: n === 3 ? 'review' : 'checks' });
    const earlier = (await redFix(run)).earlier ?? [];
    expect(earlier.map((e) => [e.kind, e.cause, e.summary.slice(0, 1)])).toEqual([
      ['build', undefined, '1'],
      ['fix', 'review', '3'],
      ['fix', 'checks', '4'],
    ]);
    expect(earlierChars(earlier)).toBeLessThanOrEqual(STEP_LIMITS.earlierTotal);
    // The oldest step's commands went first.
    expect(earlier[0]?.testsRun.length).toBeLessThan(STEP_LIMITS.earlierTestsMax);
    expect(earlier[2]?.testsRun).toHaveLength(STEP_LIMITS.earlierTestsMax);
    expect(JSON.stringify(earlier)).not.toContain('ghp_');
  });

  it('a report that is broken, or cannot be read or stored, changes nothing else', async () => {
    const { run } = await waitingRun(h);
    for (const body of ['{', 'null', '{"summary":1}', { ...build(), outcome: 'lost' }]) {
      await storedStep(run, 'build', body);
    }
    // A fix always has a cause.
    await storedStep(run, 'fix', build());
    const first = await redFix(run);
    expect(Object.keys(first)).toEqual(['kind', 'key', 'app', 'brief', 'failedChecks']);
    expect(h.warnings).toEqual([]);

    const down = async () => {
      throw new Error(`down ${TOKEN}`);
    };
    const store = Object.assign(Object.create(db.store), { listStepReports: down, setStepReport: down });
    Object.assign(h.ctx, { store });
    expect(await redFix(run)).not.toHaveProperty('earlier');
    expect(h.warnings).toEqual(['run.memory_unreadable', 'run.report_not_kept']);
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 2 });
  });

  it('a build redone after a crash that found its work published: the fix is told of the try that published', async () => {
    const { run } = await waitingRun(h);
    await storedStep(run, 'build', build());
    await storedStep(run, 'build', { ...build('Nothing left to do.'), outcome: 'unchanged' });
    expect((await redFix(run)).earlier).toEqual([BUILD]);
  });

  it('characters nobody sees are dropped, and the text is masked all the same', async () => {
    const { run } = await waitingRun(h);
    const hidden = `Added\u0007 it,\r\nwith ${TOKEN.slice(0, 12)}\b${TOKEN.slice(12)}.`;
    const shown = 'Added it,\nwith [github-token].';
    const report = { summary: hidden, testsRun: [{ command: 'pnpm\u0000 test', passed: true }] };
    await storedStep(run, 'build', { ...report, outcome: 'published' });
    expect((await redFix(run, report)).earlier).toEqual([{ ...BUILD, summary: shown }]);
    expect((await reports(run)).at(-1)).toMatchObject({ kind: 'fix', summary: shown, testsRun: BUILD.testsRun });
  });

  it('an empty text gets fixed words, never a refused input', async () => {
    const { run } = await waitingRun(h);
    await storedStep(run, 'build', { summary: ' ', testsRun: [{ command: '​\b', passed: true }], outcome: 'unchanged' });
    expect((await redFix(run)).earlier).toEqual([
      {
        kind: 'build',
        outcome: 'unchanged',
        summary: '(no summary)',
        testsRun: [{ command: '(no command)', passed: true }],
      },
    ]);
  });

  it('a fix that changed nothing is kept as such; a refused, failed or killed one leaves no report', async () => {
    const same = await waitingRun(h);
    h.publisher.next = 'unchanged';
    await redFix(same.run);
    expect(await reports(same.run)).toEqual([{ kind: 'fix', ...STEP_REPORT, outcome: 'unchanged', cause: 'checks' }]);
    await h.control.kill(same.run.id, 'killed', 'service');

    h.publisher.next = 'refuse-forbidden';
    const refused = await waitingRun(h);
    await redFix(refused.run);
    h.publisher.next = 'published';
    const invalid = await waitingRun(h);
    await redFix(invalid.run, { summary: '' });
    const killed = await waitingRun(h);
    h.steps.abortNext = true;
    await redFix(killed.run);
    for (const { run } of [refused, invalid, killed]) expect(await reports(run)).toEqual([]);
  });

  it('a conflict fix gets the same, and leaves its own report', async () => {
    lockPack({ fix: NEW_KIT, verify: NEW_KIT }, { conflictSteps: 1 });
    const { run } = await waitingRun(h);
    await storedStep(run, 'build', build(`Added the flag with ${TOKEN}.`));
    await answered(run);
    const main = await h.forge.defaultBranch(h.repo);
    await h.forge.pushAs(h.repo, main.name, {
      authorId: h.forge.owner.id,
      files: { 'src/export.ts': 'export const x = 3;\n' },
    });
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    const input = FixInputSchema.parse(h.steps.calls[0]?.input);
    expect(input.conflict?.paths).toEqual(['src/export.ts']);
    expect(input.earlier).toEqual([{ ...BUILD, summary: 'Added the flag with [github-token].' }]);
    expect(input.answers).toEqual(ANSWERS);
    expect((await reports(run)).at(-1)).toEqual({
      kind: 'fix',
      ...STEP_REPORT,
      outcome: 'published',
      cause: 'conflict',
    });
  });

  it('a verify gets the answers only, by its own kit; the review agent gets neither', async () => {
    lockPack({ fix: OLD_KIT, verify: NEW_KIT }, { reviewAgent: { fixOn: ['high'] } });
    const { run } = await waitingRun(h);
    await storedStep(run, 'build', build());
    await answered(run);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'success');
    const approve = { verdict: 'approve', summary: 'Fine.', findings: [] };
    h.steps.push({ result: { structured: reviewBrief('pass') } }, { result: { structured: approve } });
    await tick();
    await tick();
    expect(h.steps.calls.map((c) => [c.kind, c.reviewAgent === true])).toEqual([
      ['verify', false],
      ['verify', true],
    ]);
    const [verify, agent] = h.steps.calls.map((c) => VerifyInputSchema.parse(c.input));
    expect(verify?.answers).toEqual(ANSWERS);
    expect(verify).not.toHaveProperty('earlier');
    expect(agent).not.toHaveProperty('answers');
    await h.control.kill(run.id, 'killed', 'service');

    lockPack({ fix: NEW_KIT, verify: OLD_KIT });
    const old = await waitingRun(h);
    await answered(old.run);
    h.forge.setCheck(h.repo, old.run.headSha as string, 'ci/test', 'success');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(h.steps.calls.at(-1)?.input).not.toHaveProperty('answers');
  });

  it('answers whose text is gone stop no fix and no verify', async () => {
    const { run } = await waitingRun(h);
    const textId = await answered(run);
    await db.sql(`UPDATE run_text SET expires_at = now() - interval '1 day' WHERE id = '${textId}'`);
    expect(await redFix(run)).not.toHaveProperty('answers');
    const now = await db.store.getRun(run.id);
    h.forge.setCheck(h.repo, now?.headSha as string, 'ci/test', 'success');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(h.steps.calls.at(-1)?.kind).toBe('verify');
    expect(h.steps.calls.at(-1)?.input).not.toHaveProperty('answers');
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'review' });
  });

  it('a Spec run’s answers went into its spec: no later step gets them, as its build does not', async () => {
    const { run } = await waitingRun(h, { route: 'spec' });
    await answered(run);
    expect(await redFix(run)).not.toHaveProperty('answers');
  });
});
