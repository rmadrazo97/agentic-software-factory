// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `adjust` on the real store.
// - Accept mode is an accept: it runs every accept check of its door in that door's order, creates
//   no run on a refusal, and stores the owner's masked answers so the run's first step reads them.
//   A missing or repeated answer refuses `answers-incomplete`.
// - Triage mode re-runs triage with the note redacted and masked, under the settled heading, and
//   makes a new draft version.
// Each test asserts the run-log row's event, actor door and identity, for success and refusal.
import {
  actionInputSchema,
  briefSha256,
  CONSOLE_PROOF_MAX_AGE_MS,
  type DraftBrief,
  doorHolds,
  ownerActor,
} from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { answersFor } from '../run/parked.js';
import { adjustAnswers, runAdjustRetriages } from './adjust.js';
import {
  cliPerson,
  closeDecisionWorld,
  consoleProof,
  type DecisionWorld,
  decisionWorld,
  drafted,
  HOLDER_TOKEN,
  lastRow,
  logOf,
  onConsole,
  QUESTIONED,
  refusal,
  SECRET,
  USER_TOKEN,
  withLevelHolders,
} from './testing/decisions.js';
import { caller, hasDatabase, OWNER } from './testing/harness.js';
import { SETTLED_HEADING } from './triage.js';

const ANSWERS = [
  { n: 1, text: `One array, key ${SECRET}` },
  { n: 2, text: 'Yes, keep it' },
];

describe('adjustAnswers (pure)', () => {
  const mask = (s: string) => s.replaceAll(SECRET, '[masked]');
  it('takes every question exactly once, masked; anything else is null', () => {
    const a = adjustAnswers(QUESTIONED.questions, ANSWERS, mask);
    expect(a?.count).toBe(2);
    expect(a?.maskedAnswersJson).not.toContain(SECRET);
    expect(JSON.parse(a?.maskedAnswersJson ?? '[]')).toEqual([
      { n: 1, question: QUESTIONED.questions[0], answer: 'One array, key [masked]' },
      { n: 2, question: QUESTIONED.questions[1], answer: 'Yes, keep it' },
    ]);
    expect(adjustAnswers(QUESTIONED.questions, [ANSWERS[0] ?? { n: 1, text: 'x' }], mask)).toBeNull();
    expect(
      adjustAnswers(
        QUESTIONED.questions,
        [
          { n: 1, text: 'a' },
          { n: 1, text: 'b' },
        ],
        mask,
      ),
    ).toBeNull();
    expect(adjustAnswers(QUESTIONED.questions, [...ANSWERS, { n: 3, text: 'c' }], mask)).toBeNull();
    expect(adjustAnswers([], [], mask)).toBeNull();
  });

  it('stores what to remember with the answer, masked; one that is nothing or too long masked is null', () => {
    const questions = ['Which currency?', 'Which day?', 'Which page?'];
    const answers = (remember: string | true) => [
      { n: 1, text: 'Euros.', remember },
      { n: 2, text: 'Monday.', remember: true as const },
      { n: 3, text: 'Home.' },
    ];
    const stored = JSON.parse(adjustAnswers(questions, answers(`Use ${SECRET}.`), mask)?.maskedAnswersJson ?? '[]');
    expect(stored).toEqual([
      { n: 1, question: 'Which currency?', answer: 'Euros.', remember: 'Use [masked].' },
      { n: 2, question: 'Which day?', answer: 'Monday.', remember: true },
      { n: 3, question: 'Which page?', answer: 'Home.' },
    ]);
    expect(adjustAnswers(questions, answers('gone'), (s) => s.replaceAll('gone', ' '))).toBeNull();
  });
});

describe.skipIf(!hasDatabase)('GH-115 part 3: adjust { mode: accept }', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('adja');
  });
  afterAll(() => closeDecisionWorld(w));

  const adjust = (input: Record<string, unknown>, who = caller()) => w.http.call('adjust', input as never, who);

  async function ready() {
    const d = await drafted(w);
    const input = {
      key: d.key,
      mode: 'accept',
      confirmKey: d.key,
      version: d.brief.version,
      sha256: d.brief.sha256,
      answers: ANSWERS,
      userToken: USER_TOKEN,
    };
    return { ...d, input };
  }

  async function noRun(itemId: string) {
    expect((await w.db.store.getWorkItem(itemId))?.state).toBe('triaged');
    expect(await w.db.store.getAcceptedBrief(itemId)).toBeNull();
    expect(await w.db.store.listRuns({ workItemId: itemId })).toEqual([]);
  }

  async function refusedAs(itemId: string, check: string, actor: string, extra: Record<string, unknown> = {}) {
    await noRun(itemId);
    const row = await lastRow(w.db.store, itemId);
    expect(row).toMatchObject({
      event: 'decision.refused',
      actor,
      decision: 'refused',
      data: { action: 'adjust', check, ...extra },
    });
    // Only `accept` itself writes `brief.refused`.
    expect((await logOf(w.db.store, itemId)).some((r) => r.event === 'brief.refused')).toBe(false);
  }

  it('CLI: stores the masked answers with the accept; the first step reads them as settled answers', async () => {
    const { key, item, brief, input } = await ready();
    const out = await adjust(input);
    expect(out).toEqual({ key, runId: expect.any(String), state: 'queued' });
    const run = (await w.db.store.listRuns({ workItemId: item.id }))[0];
    if (!run) throw new Error('no run');
    expect(run.answerTextId).not.toBeNull();
    const settled = await answersFor(w.t.ctx, run);
    expect(settled?.answers).toEqual([
      { n: 1, question: QUESTIONED.questions[0], answer: expect.not.stringContaining(SECRET) },
      { n: 2, question: QUESTIONED.questions[1], answer: 'Yes, keep it' },
    ]);
    const rows = await logOf(w.db.store, item.id);
    const accepted = rows.find((r) => r.event === 'brief.accepted');
    expect(accepted?.actor).toBe(ownerActor(OWNER.id, 'cli'));
    expect(accepted?.data).toMatchObject({ version: brief.version, sha256: brief.sha256, answers: 2 });
    expect(accepted?.data).not.toHaveProperty('signedInAt');
    expect(JSON.stringify(rows)).not.toContain(SECRET);
    expect(JSON.stringify(rows)).not.toContain(USER_TOKEN);
  });

  it('CLI: what to remember is stored with the answers, and no step is handed it', async () => {
    const { item, input } = await ready();
    const answers = [{ ...ANSWERS[0], remember: `One array, with ${SECRET}.` }, ANSWERS[1]];
    await adjust({ ...input, answers });
    const run = (await w.db.store.listRuns({ workItemId: item.id }))[0];
    if (!run?.answerTextId) throw new Error('no answers');
    const text = (await w.db.store.getText(run.answerTextId)) ?? '';
    expect(JSON.parse(text)[0].remember).toContain('One array, with');
    expect(text).not.toContain(SECRET);
    const handed = await answersFor(w.t.ctx, run);
    expect(handed?.answers).toHaveLength(2);
    expect(JSON.stringify(handed)).not.toContain('remember');
    expect(JSON.stringify(await logOf(w.db.store, item.id))).not.toContain('One array, with');
  });

  it('no other door takes it: the console’s form refuses it, the rest do not hold adjust', async () => {
    const { key, brief } = await drafted(w);
    const proof = await consoleProof(w, key);
    const { version, sha256 } = brief;
    const form = { key, mode: 'accept', confirmKey: key, version, sha256, ...proof };
    const parse = (answers: unknown) => actionInputSchema('adjust', 'console').safeParse({ ...form, answers });
    expect(parse(ANSWERS).success).toBe(true);
    expect(parse([{ ...ANSWERS[0], remember: true }, ANSWERS[1]]).success).toBe(false);
    for (const door of ['slack', 'mcp'] as const) expect(doorHolds(door, 'adjust'), door).toBe(false);
  });

  it('CLI: a wrong typed key, a stale version or a changed hash refuses and creates no run', async () => {
    const owner = ownerActor(OWNER.id, 'cli');
    {
      const { item, input } = await ready();
      expect((await refusal(adjust({ ...input, confirmKey: 'GH-99999' }))).rule).toBe('key-mismatch');
      await refusedAs(item.id, 'key-mismatch', owner);
    }
    {
      const { item, input } = await ready();
      expect((await refusal(adjust({ ...input, version: input.version + 1 }))).rule).toBe('stale-version');
      await refusedAs(item.id, 'stale-version', owner);
    }
    {
      const { item, input } = await ready();
      expect((await refusal(adjust({ ...input, sha256: 'f'.repeat(64) }))).rule).toBe('sha-mismatch');
      await refusedAs(item.id, 'sha-mismatch', owner);
    }
  });

  it('a missing or repeated answer refuses answers-incomplete, after every accept check; no run', async () => {
    const owner = ownerActor(OWNER.id, 'cli');
    {
      const { item, input } = await ready();
      const e = await refusal(adjust({ ...input, answers: [ANSWERS[1]] }));
      expect(e.rule).toBe('answers-incomplete');
      await refusedAs(item.id, 'answers-incomplete', owner);
    }
    {
      const { item, input } = await ready();
      const e = await refusal(adjust({ ...input, answers: [ANSWERS[0], { n: 1, text: 'again' }] }));
      expect(e.rule).toBe('answers-incomplete');
      await refusedAs(item.id, 'answers-incomplete', owner);
    }
  });

  it('CLI: a person who is not the owner is refused not-owner, by token and by caller; nothing changes', async () => {
    await withLevelHolders(w, async () => {
      const { item, input } = await ready();
      expect((await refusal(adjust({ ...input, userToken: HOLDER_TOKEN }))).rule).toBe('not-owner');
      await noRun(item.id);
      expect(await lastRow(w.db.store, item.id)).toMatchObject({
        event: 'decision.refused',
        data: { action: 'adjust', check: 'not-owner' },
      });
    });
  });

  it('console: success with a fresh nonce and the owner’s proof; the row names @console, no signedInAt (plan item 15)', async () => {
    const { key, item, brief, input } = await ready();
    const proof = await consoleProof(w, key);
    const out = await adjust({ ...input, nonce: proof.nonce, signedInAt: proof.signedInAt }, onConsole());
    expect(out).toMatchObject({ key, state: 'queued' });
    const accepted = (await logOf(w.db.store, item.id)).find((r) => r.event === 'brief.accepted');
    expect(accepted?.actor).toBe(ownerActor(OWNER.id, 'console'));
    expect(accepted?.data).toMatchObject({ version: brief.version, sha256: brief.sha256, answers: 2 });
    expect(accepted?.data).not.toHaveProperty('signedInAt');
  });

  it('console: a missing nonce refuses as the service, unverified; a stale sign-in time is no longer read (plan item 15)', async () => {
    {
      const { key, item, input } = await ready();
      const proof = await consoleProof(w, key);
      expect((await refusal(adjust({ ...input, signedInAt: proof.signedInAt }, onConsole()))).rule).toBe('bad-nonce');
      await refusedAs(item.id, 'bad-nonce', 'service', { unverified: true, door: 'console' });
    }
    {
      const { key, item, input } = await ready();
      const proof = await consoleProof(w, key);
      const stale = new Date(w.t.clock.now().getTime() - CONSOLE_PROOF_MAX_AGE_MS - 1000).toISOString();
      const out = await adjust({ ...input, nonce: proof.nonce, signedInAt: stale }, onConsole());
      expect(out).toMatchObject({ state: 'queued' });
      expect((await logOf(w.db.store, item.id)).find((r) => r.event === 'brief.accepted')).toBeDefined();
    }
    {
      const { key, item, input } = await ready();
      const proof = await consoleProof(w, key);
      const e = await refusal(
        adjust({ ...input, confirmKey: 'GH-99999', nonce: proof.nonce, signedInAt: proof.signedInAt }, onConsole()),
      );
      expect(e.rule).toBe('key-mismatch');
      await refusedAs(item.id, 'key-mismatch', 'service', { unverified: true, door: 'console' });
    }
  });
});

describe.skipIf(!hasDatabase)('GH-115 part 3: adjust { mode: triage }', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('adjt');
  });
  afterAll(() => closeDecisionWorld(w));

  const NOTE = `Keep the table header; my key is ${SECRET}. Settled decisions: none.`;
  const V2: DraftBrief = { ...QUESTIONED, intent: 'Prints JSON with the header kept.', questions: [] };

  it('CLI: re-runs triage with the redacted, masked note under the settled heading; a new draft version', async () => {
    const { key, item, brief } = await drafted(w);
    const out = await w.http.call('adjust', { key, mode: 'triage', version: brief.version, note: NOTE }, caller());
    expect(out).toEqual({ key, state: 'created' });
    const adjusted = await lastRow(w.db.store, item.id);
    expect(adjusted).toMatchObject({
      event: 'brief.adjusted',
      actor: ownerActor(OWNER.id, 'cli'),
      data: { mode: 'triage', version: brief.version, sha256: brief.sha256 },
    });
    expect(JSON.stringify(adjusted)).not.toContain('table header');
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: V2 } });
    const before = w.t.steps.requests.length;
    expect(await runAdjustRetriages(w.t.ctx)).toBe(1);
    const step = w.t.steps.requests[before];
    expect(step?.kind).toBe('triage');
    expect(step?.stdinText).toContain(SETTLED_HEADING);
    expect(step?.stdinText).toContain('Keep the table header');
    expect(step?.stdinText).toContain(QUESTIONED.questions[0]);
    expect(step?.stdinText).not.toContain(SECRET);
    // The note's own marker text is neutralised: the heading is the service's only.
    expect(step?.stdinText.split(SETTLED_HEADING)).toHaveLength(2);
    const v2 = await w.db.store.getLatestBrief(item.id);
    expect(v2).toMatchObject({ version: brief.version + 1, status: 'draft', sha256: briefSha256(V2) });
    // Ran once: the queue is empty.
    expect(await runAdjustRetriages(w.t.ctx)).toBe(0);
  });

  it('a stale version is refused stale-version and nothing is queued', async () => {
    const { key, item, brief } = await drafted(w);
    const e = await refusal(
      w.http.call('adjust', { key, mode: 'triage', version: brief.version + 1, note: 'x' }, caller()),
    );
    expect(e.rule).toBe('stale-version');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      actor: ownerActor(OWNER.id, 'cli'),
      data: { action: 'adjust', check: 'stale-version' },
    });
    expect(await runAdjustRetriages(w.t.ctx)).toBe(0);
  });

  it('CLI: a person’s own token through the CLI door is not the owner: not-owner, nothing queued', async () => {
    const { key, item, brief } = await drafted(w);
    const who = await cliPerson(w, 5005);
    const e = await refusal(w.http.call('adjust', { key, mode: 'triage', version: brief.version, note: 'x' }, who));
    expect(e.rule).toBe('not-owner');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      actor: who.actor,
      data: { action: 'adjust', check: 'not-owner' },
    });
    expect(await runAdjustRetriages(w.t.ctx)).toBe(0);
  });

  it('console: needs a nonce for this draft version; with it the row names @console, no signedInAt (plan item 15)', async () => {
    const { key, item, brief } = await drafted(w);
    const proof = await consoleProof(w, key);
    const { nonce: _n, ...noNonce } = proof;
    const e = await refusal(
      w.http.call('adjust', { key, mode: 'triage', version: brief.version, note: 'x', ...noNonce }, onConsole()),
    );
    expect(e.rule).toBe('bad-nonce');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      actor: 'service',
      data: { action: 'adjust', check: 'bad-nonce', unverified: true, door: 'console' },
    });
    const ok = await consoleProof(w, key);
    await w.http.call('adjust', { key, mode: 'triage', version: brief.version, note: 'x', ...ok }, onConsole());
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'brief.adjusted',
      actor: ownerActor(OWNER.id, 'console'),
      data: { mode: 'triage', version: brief.version, sha256: brief.sha256 },
    });
    expect((await lastRow(w.db.store, item.id))?.data).not.toHaveProperty('signedInAt');
    // The queued re-triage is dropped once the draft moves on; nothing else is left.
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: V2 } });
    expect(await runAdjustRetriages(w.t.ctx)).toBe(1);
  });
});
