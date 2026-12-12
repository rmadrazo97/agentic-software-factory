// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `cancel` on the real store. A running item
// has its run cancelled (as `kill`) and goes `cancelled`; a triaged person item closes with no key
// block; an agent item keeps its block; a merged item is `already-decided`. Owner only; on the
// console the nonce and the owner's proof. Each test asserts the row's event, door and identity.
import { ownerActor, type RaiseInput, type WorkItem } from '@asf/api';
import { prepareRaise } from '@asf/raise';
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
  withConsoleOff,
} from '../intake/testing/decisions.js';
import { caller, hasDatabase, OWNER } from '../intake/testing/harness.js';

let raises = 0;
/** One admitted agent item (the raise module's admitting transaction), still undecided. */
async function agentItem(w: DecisionWorld): Promise<WorkItem> {
  const { runId } = await running(w);
  raises += 1;
  const input: RaiseInput = {
    app: 'my-app',
    title: 'Export drops the last row',
    text: 'The export command drops the last row of every table.',
    dedupeKey: `export-last-row-${raises}`,
    private: false,
    evidence: { kind: 'command', script: 'npm test -- --grep export' },
  };
  const r = await w.db.store.admitRaise({
    runId,
    raisedBy: 'core:implementer',
    raise: prepareRaise(input),
    facts: { toolAllowed: true, appAllowed: true, hiddenText: false, caps: { perDay: 100, open: 100 } },
    now: w.t.clock.now(),
    decide: () => ({ kind: 'new', regressionOf: null }),
  });
  if (!('admitted' in r)) throw new Error(`raise refused: ${r.refused}`);
  const item = await w.db.store.getWorkItem(r.itemId);
  if (!item) throw new Error('no item');
  return item;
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
      data: { via: 'run', signedInAt: proof.signedInAt },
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
});
