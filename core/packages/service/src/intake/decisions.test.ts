// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `answer` on the decision doors, and the
// door-off rule, on the real store.
// - An owner's answer resumes the parked run (CLI, and the console with the nonce and the proof).
// - A non-owner is refused not-owner on the CLI and the console; the run stays parked.
// - With `console` removed from decisionDoors, console adjust, cancel and answer refuse door-off and
//   change nothing. Answer on MCP and Slack keeps today's rules whatever the setting.
// Each test asserts the run-log row's event, actor door and identity.
import { type AnswerItem, ownerActor } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cliPerson,
  closeDecisionWorld,
  consoleProof,
  type DecisionWorld,
  decisionWorld,
  drafted,
  HOLDER,
  HOLDER_TOKEN,
  lastRow,
  onConsole,
  parkedOnAnswer,
  refusal,
  withConsoleOff,
  withLevelHolders,
} from './testing/decisions.js';
import { caller, hasDatabase, OWNER } from './testing/harness.js';

const ANSWERS: AnswerItem[] = [
  { n: 1, text: 'CSV and TSV' },
  { n: 2, recommended: true },
];

describe.skipIf(!hasDatabase)('GH-115 part 3: answer on the decision doors', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('dans');
  });
  afterAll(() => closeDecisionWorld(w));

  const answer = (input: Record<string, unknown>, who = caller()) => w.http.call('answer', input as never, who);

  async function stillParked(runId: string) {
    expect(await w.db.store.getRun(runId)).toMatchObject({ state: 'waiting', waitKind: 'answer', answerTextId: null });
  }

  it('CLI: the owner’s answer resumes the parked run; the row names @cli', async () => {
    const p = await parkedOnAnswer(w);
    expect(await answer({ key: p.key, answers: ANSWERS })).toEqual({ key: p.key, runId: p.runId, state: 'queued' });
    expect(await w.db.store.getRun(p.runId)).toMatchObject({ state: 'queued' });
    const rows = await w.db.store.listLog({ runId: p.runId, limit: 1000 });
    expect(rows.find((r) => r.event === 'run.answered')).toMatchObject({ actor: ownerActor(OWNER.id, 'cli') });
  });

  it('console: the owner’s answer with a nonce bound to the key (no draft) and a fresh proof resumes the run', async () => {
    const p = await parkedOnAnswer(w);
    const proof = await consoleProof(w, p.key);
    expect(await answer({ key: p.key, answers: ANSWERS, ...proof }, onConsole())).toMatchObject({ state: 'queued' });
    const rows = await w.db.store.listLog({ runId: p.runId, limit: 1000 });
    expect(rows.find((r) => r.event === 'run.answered')).toMatchObject({ actor: ownerActor(OWNER.id, 'console') });
  });

  it('console: a non-owner (a v0.8 level-holder’s token) is refused not-owner; the row names them @console', async () => {
    await withLevelHolders(w, async () => {
      const p = await parkedOnAnswer(w);
      const proof = await consoleProof(w, p.key);
      const e = await refusal(answer({ key: p.key, answers: ANSWERS, ...proof, userToken: HOLDER_TOKEN }, onConsole()));
      expect(e.rule).toBe('not-owner');
      await stillParked(p.runId);
      const opaque = (await w.db.store.personId(5005)).id;
      const row = await lastRow(w.db.store, p.item.id);
      expect(row).toMatchObject({
        event: 'decision.refused',
        actor: `person:${opaque}@console`,
        data: { action: 'answer', check: 'not-owner' },
      });
      expect(row?.data).not.toHaveProperty('unverified');
    });
  });

  it('console: no nonce or a bad token refuse as the service, unverified', async () => {
    for (const [change, check] of [
      [{ nonce: undefined }, 'bad-nonce'],
      [{ userToken: 'ghu_NotAKnownToken' }, 'bad-token'],
    ] as const) {
      const p = await parkedOnAnswer(w);
      const proof = { ...(await consoleProof(w, p.key)), ...change };
      expect((await refusal(answer({ key: p.key, answers: ANSWERS, ...proof }, onConsole()))).rule).toBe(check);
      await stillParked(p.runId);
      expect(await lastRow(w.db.store, p.item.id)).toMatchObject({
        event: 'decision.refused',
        actor: 'service',
        data: { action: 'answer', check, unverified: true, door: 'console' },
      });
    }
  });

  it('plan item 15: an old, future or missing sign-in time is not read; the owner answers', async () => {
    for (const signedInAt of ['2020-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z', undefined]) {
      const p = await parkedOnAnswer(w);
      const { signedInAt: _s, ...proof } = await consoleProof(w, p.key);
      const out = await answer(
        { key: p.key, answers: ANSWERS, ...proof, ...(signedInAt ? { signedInAt } : {}) },
        onConsole(),
      );
      expect(out).toMatchObject({ state: 'queued' });
    }
  });

  it('plan item 15, off: a nonce shown to another person is refused bad-nonce, as the owner; the run stays parked', async () => {
    const p = await parkedOnAnswer(w);
    const proof = await consoleProof(w, p.key, HOLDER);
    expect((await refusal(answer({ key: p.key, answers: ANSWERS, ...proof }, onConsole()))).rule).toBe('bad-nonce');
    await stillParked(p.runId);
    const row = await lastRow(w.db.store, p.item.id);
    expect(row).toMatchObject({
      event: 'decision.refused',
      actor: ownerActor(OWNER.id, 'console'),
      data: { action: 'answer', check: 'bad-nonce' },
    });
    expect(row?.data).not.toHaveProperty('unverified');
    // The owner's own nonce (their token on status) answers.
    const own = await consoleProof(w, p.key, OWNER);
    expect(await answer({ key: p.key, answers: ANSWERS, ...own }, onConsole())).toMatchObject({ state: 'queued' });
  });

  it('plan item 15, off: the owner’s nonce presented with another person’s token is bad-nonce, the service’s row', async () => {
    const p = await parkedOnAnswer(w);
    const proof = await consoleProof(w, p.key, OWNER);
    const forgotten = await w.db.store.knownPersonId(HOLDER.id);
    if (forgotten !== null) await w.db.store.forgetPerson(forgotten);
    const e = await refusal(answer({ key: p.key, answers: ANSWERS, ...proof, userToken: HOLDER_TOKEN }, onConsole()));
    expect(e.rule).toBe('bad-nonce');
    await stillParked(p.runId);
    expect(await lastRow(w.db.store, p.item.id)).toMatchObject({
      event: 'decision.refused',
      actor: 'service',
      data: { action: 'answer', check: 'bad-nonce', door: 'console' },
    });
    expect(await w.db.store.knownPersonId(HOLDER.id)).toBeNull();
  });

  it('SA-7: the same refusal by a person the factory already knows names them (no door field)', async () => {
    const p = await parkedOnAnswer(w);
    const proof = await consoleProof(w, p.key, OWNER);
    const holder = (await w.db.store.personId(HOLDER.id)).id;
    const e = await refusal(answer({ key: p.key, answers: ANSWERS, ...proof, userToken: HOLDER_TOKEN }, onConsole()));
    expect(e.rule).toBe('bad-nonce');
    const row = await lastRow(w.db.store, p.item.id);
    expect(row).toMatchObject({
      event: 'decision.refused',
      actor: `person:${holder}@console`,
      data: { action: 'answer', check: 'bad-nonce' },
    });
    expect(row?.data).not.toHaveProperty('door');
  });

  it('CLI: a person’s own token through the CLI door is not the owner: not-owner, the run stays parked', async () => {
    const p = await parkedOnAnswer(w);
    const who = await cliPerson(w, 5005);
    expect((await refusal(answer({ key: p.key, answers: ANSWERS }, who))).rule).toBe('not-owner');
    await stillParked(p.runId);
    expect(await lastRow(w.db.store, p.item.id)).toMatchObject({
      event: 'decision.refused',
      actor: who.actor,
      data: { action: 'answer', check: 'not-owner' },
    });
  });

  it('a refused answer keeps its existing rules and now writes decision.refused (answers-incomplete)', async () => {
    const p = await parkedOnAnswer(w);
    const e = await refusal(answer({ key: p.key, answers: [{ n: 1, text: 'only one' }] }));
    expect(e.rule).toBe('answers-incomplete');
    await stillParked(p.runId);
    expect(await lastRow(w.db.store, p.item.id)).toMatchObject({
      event: 'decision.refused',
      actor: ownerActor(OWNER.id, 'cli'),
      data: { action: 'answer', check: 'answers-incomplete' },
    });
  });
});

describe.skipIf(!hasDatabase)('GH-115 part 3: door off', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('doff');
  });
  afterAll(() => closeDecisionWorld(w));

  async function doorOff(p: Promise<unknown>, itemId: string, action: string) {
    const e = await refusal(p);
    expect(e).toMatchObject({ code: 'forbidden', rule: 'door-off' });
    expect(await lastRow(w.db.store, itemId)).toMatchObject({
      event: 'decision.refused',
      actor: 'service',
      data: { action, check: 'door-off', unverified: true, door: 'console' },
    });
  }

  it('with console removed, console adjust (both modes), cancel and answer refuse door-off and change nothing', async () => {
    const d = await drafted(w);
    const p = await parkedOnAnswer(w);
    const dProof = await consoleProof(w, d.key);
    const pProof = await consoleProof(w, p.key);
    await withConsoleOff(w, async () => {
      const triage = { key: d.key, mode: 'triage', version: d.brief.version, note: 'x', ...dProof };
      await doorOff(w.http.call('adjust', triage as never, onConsole()), d.item.id, 'adjust');
      const accept = {
        key: d.key,
        mode: 'accept',
        confirmKey: d.key,
        version: d.brief.version,
        sha256: d.brief.sha256,
        answers: [
          { n: 1, text: 'a' },
          { n: 2, text: 'b' },
        ],
        ...dProof,
      };
      await doorOff(w.http.call('adjust', accept as never, onConsole()), d.item.id, 'adjust');
      await doorOff(w.http.call('cancel', { key: d.key, ...dProof } as never, onConsole()), d.item.id, 'cancel');
      await doorOff(
        w.http.call('answer', { key: p.key, answers: ANSWERS, ...pProof } as never, onConsole()),
        p.item.id,
        'answer',
      );
    });
    expect((await w.db.store.getWorkItem(d.item.id))?.state).toBe('triaged');
    expect(await w.db.store.listRuns({ workItemId: d.item.id })).toEqual([]);
    expect(await w.db.store.getRun(p.runId)).toMatchObject({ state: 'waiting', waitKind: 'answer' });
  });

  it('answer on MCP and Slack keeps today’s rules whatever the setting', async () => {
    await withConsoleOff(w, async () => {
      // The requester (the configured owner) answers on MCP: no nonce, no proof, no door-off.
      const p = await parkedOnAnswer(w);
      expect(await w.http.call('answer', { key: p.key, answers: ANSWERS }, caller('mcp'))).toMatchObject({
        state: 'queued',
      });
      // Anyone else on Slack: not-requester, as before.
      const q = await parkedOnAnswer(w);
      const e = await refusal(
        w.http.call('answer', { key: q.key, answers: ANSWERS }, caller('slack', { login: 'other', id: 77 })),
      );
      expect(e.rule).toBe('not-requester');
      expect(await w.db.store.getRun(q.runId)).toMatchObject({ state: 'waiting', waitKind: 'answer' });
    });
  });
});
