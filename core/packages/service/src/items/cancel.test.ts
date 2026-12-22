// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `cancel` on the real store. A running item
// has its run cancelled (as `kill`) and goes `cancelled`; a triaged person item closes with no key
// block; an agent item keeps its block; a merged item is `already-decided`. Owner only; on the
// console the nonce and the owner's proof. Each test asserts the row's event, door and identity.
// A failed item (its run or its triage failed) closes too and leaves "needs you"; its run stays
// failed; only an agent item nobody accepted keeps a key block; `retry` still behaves after.
import { type AdmitRaiseResult, ownerActor, type RaiseInput, type WorkItem } from '@asf/api';
import { decideRaise, prepareRaise } from '@asf/raise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cliPerson,
  closeDecisionWorld,
  consoleProof,
  type DecisionWorld,
  decisionWorld,
  drafted,
  lastRow,
  onConsole,
  refusal,
  running,
  SPEC_BRIEF,
  USER_TOKEN,
  withConsoleOff,
} from '../intake/testing/decisions.js';
import { caller, hasDatabase, OWNER } from '../intake/testing/harness.js';
import { triageNext } from '../intake/triage.js';
import { retry } from '../run/actions.js';
import { history } from '../run/history.js';
import { type ItemStatus, status } from '../run/status.js';

let raises = 0;
const RAISE_FACTS = { toolAllowed: true, appAllowed: true, hiddenText: false, caps: { perDay: 100, open: 100 } };
/** Each agent item's dedupe key, to raise it again. */
const dedupeKeys = new Map<string, string>();

/** A raise from a fresh running build, admitted by the store's transaction with the real decision. */
async function admit(w: DecisionWorld, dedupeKey: string): Promise<AdmitRaiseResult> {
  const { runId } = await running(w);
  const input: RaiseInput = {
    app: 'my-app',
    title: 'Export drops the last row',
    text: 'The export command drops the last row of every table.',
    dedupeKey,
    private: false,
    evidence: { kind: 'command', script: 'npm test -- --grep export' },
  };
  const now = w.t.clock.now();
  return w.db.store.admitRaise({
    runId,
    raisedBy: 'core:implementer',
    raise: prepareRaise(input),
    facts: RAISE_FACTS,
    now,
    decide: (snap) => decideRaise(RAISE_FACTS, snap, now),
  });
}

/** One admitted agent item (the raise module's admitting transaction), still undecided. */
async function agentItem(w: DecisionWorld): Promise<WorkItem> {
  raises += 1;
  const dedupeKey = `export-last-row-${raises}`;
  const r = await admit(w, dedupeKey);
  if (!('admitted' in r) || r.admitted !== 'new') throw new Error('raise not admitted as new');
  const item = await w.db.store.getWorkItem(r.itemId);
  if (!item) throw new Error('no item');
  dedupeKeys.set(item.id, dedupeKey);
  return item;
}

/** The same finding raised again by another run. */
const raiseAgain = (w: DecisionWorld, item: WorkItem) => admit(w, dedupeKeys.get(item.id) ?? '');

/** A person's item whose run failed (`checks`): the item is `failed`, no run is active. */
async function failedRun(w: DecisionWorld) {
  const r = await running(w);
  await w.db.store.moveRun(r.runId, {
    from: 'running',
    to: 'failed',
    reason: 'checks',
    actor: 'service',
    item: { from: 'running', to: 'failed' },
  });
  return r;
}

/** A person's request whose triage failed (bad output): `failed`, no run, no brief. */
async function failedTriage(w: DecisionWorld): Promise<WorkItem> {
  const { key } = await w.http.call('request', { app: 'my-app', text: 'Rename a flag' }, caller());
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: { bad: 'output' } } });
  expect(await triageNext(w.t.ctx)).toBe(key);
  const item = await w.db.store.getWorkItemByKey(key);
  if (item?.state !== 'failed') throw new Error('triage did not fail');
  return item;
}

/** An agent item the owner accepted (triaged, accepted: the requester is set) whose run failed. */
async function acceptedAgentFailed(w: DecisionWorld): Promise<{ item: WorkItem; runId: string }> {
  const raised = await agentItem(w);
  await w.db.store.setEvidence(raised.id, 'checked');
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: SPEC_BRIEF } });
  expect(await triageNext(w.t.ctx)).toBe(raised.key);
  const brief = await w.db.store.getLatestBrief(raised.id);
  if (!brief) throw new Error('no draft');
  const { runId } = await w.http.call(
    'accept',
    { key: raised.key, confirmKey: raised.key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN },
    caller(),
  );
  await w.db.store.moveRun(runId, {
    from: 'queued',
    to: 'failed',
    reason: 'checks',
    actor: 'service',
    item: { from: 'queued', to: 'failed' },
  });
  const item = await w.db.store.getWorkItem(raised.id);
  if (item?.state !== 'failed' || item.requesterId === null) throw new Error('not an accepted failed agent item');
  return { item, runId };
}

describe.skipIf(!hasDatabase)('GH-115 part 3: cancel', () => {
  let w: DecisionWorld;
  beforeAll(async () => {
    w = await decisionWorld('cncl');
  });
  afterAll(() => closeDecisionWorld(w));

  const cancel = (input: Record<string, unknown>, who = caller()) => w.http.call('cancel', input as never, who);

  it('a running item: its run is cancelled as kill does it, and the item goes cancelled', async () => {
    const { key, item, runId } = await running(w);
    const out = await cancel({ key });
    expect(out).toEqual({ key, state: 'cancelled', runId });
    expect(w.killed).toContain(runId);
    expect((await w.db.store.getRun(runId))?.state).toBe('cancelled');
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('cancelled');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'item.cancelled',
      actor: ownerActor(OWNER.id, 'cli'),
      runId,
      data: { via: 'run' },
    });
    // GitHub sign-in plan item 15: the sign-in time is no longer written.
    expect((await lastRow(w.db.store, item.id))?.data).not.toHaveProperty('signedInAt');
  });

  it('a triaged person item closes with its reason and no key block', async () => {
    const { key, item } = await drafted(w);
    expect(await cancel({ key, reason: 'duplicate' })).toEqual({ key, state: 'cancelled' });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('cancelled');
    // No close reason is stored on a person's item, so nothing blocks its key.
    const rows = await w.db.store.listLog({ workItemId: item.id, limit: 1000 });
    expect(rows.some((r) => r.event === 'raise.closed')).toBe(false);
    expect((await w.db.store.raisedItems()).some((r) => r.itemId === item.id)).toBe(false);
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'item.cancelled',
      actor: ownerActor(OWNER.id, 'cli'),
      data: { via: 'close', reason: 'duplicate' },
    });
  });

  it('an agent item closes through the raise path and keeps its key block (default reason not-worth-it)', async () => {
    const item = await agentItem(w);
    expect(await cancel({ key: item.key })).toEqual({ key: item.key, state: 'cancelled' });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('cancelled');
    // The close reason and time are what block its key (`KEY_BLOCK_DAYS`).
    const view = (await w.db.store.raisedItems()).find((r) => r.itemId === item.id);
    expect(view?.closeReason).toBe('not-worth-it');
    expect(view?.closedAt).not.toBeNull();
    const rows = await w.db.store.listLog({ workItemId: item.id, limit: 1000 });
    expect(rows.some((r) => r.event === 'raise.closed')).toBe(true);
    expect(rows.at(-1)).toMatchObject({
      event: 'item.cancelled',
      actor: ownerActor(OWNER.id, 'cli'),
      data: { via: 'close', reason: 'not-worth-it' },
    });
  });

  it('a merged item is already-decided; nothing changes', async () => {
    const { key, item, runId } = await running(w);
    await w.db.store.moveRun(runId, {
      from: 'running',
      to: 'waiting',
      waitKind: 'ci',
      expiresAt: new Date(w.t.clock.now().getTime() + 86_400_000),
      actor: 'service',
      item: { from: 'running', to: 'in_review' },
    });
    await w.db.store.moveRun(runId, {
      from: 'waiting',
      to: 'done',
      actor: 'service',
      item: { from: 'in_review', to: 'merged' },
    });
    const e = await refusal(cancel({ key }));
    expect(e).toMatchObject({ code: 'conflict', rule: 'already-decided' });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('merged');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      actor: ownerActor(OWNER.id, 'cli'),
      data: { action: 'cancel', check: 'already-decided' },
    });
  });

  it('CLI: a person who is not the owner is refused not-owner; nothing changes', async () => {
    const { key, item, runId } = await running(w);
    const who = await cliPerson(w, 5005);
    expect((await refusal(cancel({ key }, who))).rule).toBe('not-owner');
    expect(w.killed).not.toContain(runId);
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('running');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      actor: who.actor,
      data: { action: 'cancel', check: 'not-owner' },
    });
  });

  it('console: a running item (nonce bound to the key alone) cancels with the owner’s proof', async () => {
    const { key, item, runId } = await running(w);
    const proof = await consoleProof(w, key);
    expect(await cancel({ key, ...proof }, onConsole())).toEqual({ key, state: 'cancelled', runId });
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'item.cancelled',
      actor: ownerActor(OWNER.id, 'console'),
      data: { via: 'run' },
    });
  });

  it('console: no nonce refuses bad-nonce as the service, unverified; a used nonce too', async () => {
    const { key, item } = await drafted(w);
    const { nonce, ...noNonce } = await consoleProof(w, key);
    expect((await refusal(cancel({ key, ...noNonce }, onConsole()))).rule).toBe('bad-nonce');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      actor: 'service',
      data: { action: 'cancel', check: 'bad-nonce', unverified: true, door: 'console' },
    });
    // Consumed by a refusal after the nonce check (a bad token): never accepted again.
    expect((await refusal(cancel({ key, ...noNonce, nonce, userToken: 'ghu_NotAKnownToken' }, onConsole()))).rule).toBe(
      'bad-token',
    );
    expect((await refusal(cancel({ key, ...noNonce, nonce }, onConsole()))).rule).toBe('bad-nonce');
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('triaged');
  });

  it('door off: with console removed, a console cancel refuses door-off and changes nothing', async () => {
    const { key, item } = await drafted(w);
    const proof = await consoleProof(w, key);
    await withConsoleOff(w, async () => {
      const e = await refusal(cancel({ key, ...proof }, onConsole()));
      expect(e).toMatchObject({ code: 'forbidden', rule: 'door-off' });
    });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('triaged');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      actor: 'service',
      data: { action: 'cancel', check: 'door-off', unverified: true, door: 'console' },
    });
    // The CLI is always on.
    await withConsoleOff(w, async () => {
      expect(await cancel({ key })).toEqual({ key, state: 'cancelled' });
    });
  });

  // `status { key }` on the CLI (the decision world registers intake only; status reads no health here).
  const itemPlain = async (key: string) =>
    ((await status(w.t.ctx, { key }, async () => ({}) as never, { door: 'cli' })) as ItemStatus).item.plain;
  const needsYouRows = async (key: string) =>
    (await w.http.call('needsYou', {}, caller())).rows.filter((r) => r.key === key).map((r) => r.kind);

  it('a failed run: the item closes with its reason, leaves needs you, and its run stays failed', async () => {
    const { key, item, runId } = await failedRun(w);
    expect(await needsYouRows(key)).toEqual(['failed-run']);
    expect((await itemPlain(key))?.who).toBe('owner');
    expect(await cancel({ key, reason: 'later' })).toEqual({ key, state: 'cancelled' });
    // `status` says it is closed: no longer a failure waiting on the owner.
    expect(await itemPlain(key)).toEqual({ text: 'Closed', who: 'nobody' });
    const after = await w.db.store.getWorkItem(item.id);
    expect(after?.state).toBe('cancelled');
    expect(after?.raise ?? null).toBeNull(); // a person's item: no close reason, no key block
    expect((await w.db.store.getRun(runId))?.state).toBe('failed');
    expect(w.killed).not.toContain(runId);
    expect(await needsYouRows(key)).toEqual([]);
    const rows = await w.db.store.listLog({ workItemId: item.id, limit: 1000 });
    expect(rows.some((r) => r.event === 'raise.closed')).toBe(false);
    expect(rows.at(-2)).toMatchObject({ event: 'item.transition', data: { from: 'failed', to: 'cancelled' } });
    expect(rows.at(-1)).toMatchObject({
      event: 'item.cancelled',
      actor: ownerActor(OWNER.id, 'cli'),
      runId: null,
      data: { via: 'close', reason: 'later' },
    });
    // History: one row, now `cancelled`; its reason is the failed run's (the item's own is cleared).
    const ended = (await history(w.t.ctx, {}, caller())).items.filter((r) => r.key === key);
    expect(ended).toMatchObject([{ state: 'cancelled', reason: 'checks', actor: ownerActor(OWNER.id, 'cli') }]);
  });

  it('retry after cancelling a failed run: a new queued run from the same accepted brief', async () => {
    const { key, item, runId } = await failedRun(w);
    await cancel({ key });
    const out = await retry(w.t.ctx, { key }, caller());
    expect(out).toMatchObject({ key, state: 'queued' });
    expect('runId' in out && out.runId).not.toBe(runId);
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('queued');
  });

  it('a failed triage: closes with the default reason and leaves needs you; retry then refuses', async () => {
    const item = await failedTriage(w);
    expect(await needsYouRows(item.key)).toEqual(['failed-triage']);
    expect(await cancel({ key: item.key })).toEqual({ key: item.key, state: 'cancelled' });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('cancelled');
    expect(await needsYouRows(item.key)).toEqual([]);
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'item.cancelled',
      data: { via: 'close', reason: 'not-worth-it' },
    });
    // Cancelled, it is no failed triage any more: no re-triage, no accepted brief, so it stays ended.
    const e = await refusal(retry(w.t.ctx, { key: item.key }, caller()));
    expect(e).toMatchObject({ code: 'refused', rule: 'no-accepted-brief' });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('cancelled');
  });

  it('an agent item whose triage failed (nobody accepted it) closes through the raise path: key blocked', async () => {
    const raised = await agentItem(w);
    await w.db.store.setEvidence(raised.id, 'checked');
    await w.db.store.moveItem(raised.id, { from: 'created', to: 'failed', reason: 'harness', actor: 'service' });
    expect(await needsYouRows(raised.key)).toEqual(['failed-triage']);
    expect(await cancel({ key: raised.key, reason: 'wrong' })).toEqual({ key: raised.key, state: 'cancelled' });
    const view = (await w.db.store.raisedItems()).find((r) => r.itemId === raised.id);
    expect(view).toMatchObject({ state: 'cancelled', closeReason: 'wrong', accepted: false });
    expect(view?.closedAt).not.toBeNull();
    const rows = await w.db.store.listLog({ workItemId: raised.id, limit: 1000 });
    expect(rows.some((r) => r.event === 'raise.closed')).toBe(true);
    expect(rows.at(-1)).toMatchObject({ event: 'item.cancelled', data: { via: 'close', reason: 'wrong' } });
    expect(await needsYouRows(raised.key)).toEqual([]);
    // The block holds: the same finding raised again is refused, and no item is made.
    expect(await raiseAgain(w, raised)).toMatchObject({ refused: 'key-blocked' });
  });

  it('an agent item the owner accepted whose run failed: closes with no key block (accepting was the decision)', async () => {
    const { item, runId } = await acceptedAgentFailed(w);
    expect(await needsYouRows(item.key)).toEqual(['failed-run']);
    expect(await cancel({ key: item.key, reason: 'duplicate' })).toEqual({ key: item.key, state: 'cancelled' });
    const view = (await w.db.store.raisedItems()).find((r) => r.itemId === item.id);
    expect(view).toMatchObject({ state: 'cancelled', closeReason: null, closedAt: null, accepted: true });
    expect((await w.db.store.getRun(runId))?.state).toBe('failed');
    const rows = await w.db.store.listLog({ workItemId: item.id, limit: 1000 });
    expect(rows.some((r) => r.event === 'raise.closed')).toBe(false);
    expect(rows.at(-1)).toMatchObject({ event: 'item.cancelled', data: { via: 'close', reason: 'duplicate' } });
    expect(await needsYouRows(item.key)).toEqual([]);
    // No block: the same finding raised again is a new item, not this one.
    const again = await raiseAgain(w, item);
    expect(again).toMatchObject({ admitted: 'new', regressionOf: null });
    expect('itemId' in again && again.itemId).not.toBe(item.id);
  });

  it('console: a failed item cancels with the owner’s proof; without a nonce it is refused and stays failed', async () => {
    const { key, item } = await failedRun(w);
    const { nonce: _used, ...noNonce } = await consoleProof(w, key);
    expect((await refusal(cancel({ key, ...noNonce }, onConsole()))).rule).toBe('bad-nonce');
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('failed');
    const proof = await consoleProof(w, key);
    expect(await cancel({ key, ...proof }, onConsole())).toEqual({ key, state: 'cancelled' });
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'item.cancelled',
      actor: ownerActor(OWNER.id, 'console'),
      data: { via: 'close', reason: 'not-worth-it' },
    });
  });

  it('a failed item retried meanwhile is already-decided; nothing is closed', async () => {
    const { key, item, runId } = await failedRun(w);
    const store = w.t.ctx.store;
    const getActiveRun = store.getActiveRun.bind(store);
    let retried: Awaited<ReturnType<typeof retry>> | undefined;
    // The owner's `retry` lands between the cancel's item read and its close (the active-run read is
    // in between, and still says none).
    store.getActiveRun = async () => {
      store.getActiveRun = getActiveRun;
      retried = await retry(w.t.ctx, { key }, caller());
      return null;
    };
    try {
      const e = await refusal(cancel({ key }));
      expect(e).toMatchObject({ code: 'conflict', rule: 'already-decided' });
    } finally {
      store.getActiveRun = getActiveRun;
    }
    expect(retried).toMatchObject({ key, state: 'queued' });
    const active = await w.db.store.getActiveRun(item.id);
    expect(active?.state).toBe('queued');
    expect(active?.id).not.toBe(runId);
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('queued');
    expect(await lastRow(w.db.store, item.id)).toMatchObject({
      event: 'decision.refused',
      data: { action: 'cancel', check: 'already-decided' },
    });
  });

  it('an already cancelled item stays already-decided', async () => {
    const { key, item } = await failedRun(w);
    await cancel({ key });
    const e = await refusal(cancel({ key }));
    expect(e).toMatchObject({ code: 'conflict', rule: 'already-decided' });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('cancelled');
  });
});
