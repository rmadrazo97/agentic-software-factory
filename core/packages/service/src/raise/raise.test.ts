// V5-6: the `raise` sink and the `Raises` part on fakes (`@asf/raise`'s in-memory store, the
// seams fakes). inv-38 (no run before a person accepts), inv-39 (the checks in order, both caps,
// dedupe, one per run, a bounded log, concurrency under the lock), inv-41 (raised text is data).
import {
  ApiError,
  ownerActor,
  RAISED_EXPIRY_DAYS,
  type RaiseInput,
  type RaiseRefusal,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import { DAY_MS, needsYouRaised } from '@asf/raise';
import { afterEach, describe, expect, it } from 'vitest';
import type { Caller, ServiceContext } from '../context.js';
import { retry } from '../run/actions.js';
import { handleClose } from './index.js';
import { type RaiseWorld, raiseInput, raiseWorld } from './testing/world.js';

let w: RaiseWorld | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

const CALLER: Caller = { door: 'cli', owner: { login: 'owner', id: 1001 }, actor: ownerActor(1001, 'cli') };

async function raise(world: RaiseWorld, over: Record<string, unknown> = {}, step = world.store.addRunningStep()) {
  return world.parts.raise(step.tokenHash, raiseInput(over) as RaiseInput);
}

function rows(world: RaiseWorld, event: string) {
  return world.store.log.filter((r) => r.event === event);
}

function setCeilings(world: RaiseWorld, c: { maxRaisedPerDay?: number; maxOpenRaised?: number }) {
  const cfg = world.config.current;
  if (!cfg) throw new Error('no config');
  Object.assign(cfg.policy.ceilings, c);
}

describe('raise sink: the checks of 3.1 step 3, in order (inv-39)', () => {
  it('admits a raise from a running build step: an agent item, no requester, stamped from the token', async () => {
    w = await raiseWorld();
    const step = w.store.addRunningStep({ agent: 'core:implementer' });
    const runsBefore = w.store.runs.size;
    expect(await raise(w, {}, step)).toEqual({ key: 'ASF-1' });
    const [item] = await w.store.raisedItems();
    expect(item).toMatchObject({
      raisedBy: 'core:implementer',
      raisedRunId: step.runId,
      state: 'created',
      accepted: false,
    });
    // inv-38: a raise makes an item, never a run.
    expect(w.store.runs.size).toBe(runsBefore);
    expect(rows(w, 'raise.admitted')).toEqual([
      expect.objectContaining({ data: { evidence: 'unverified', private: false, occurrence: false } }),
    ]);
  });

  it('v1.x ASK (security review 5): an ask run’s raise is always private, and only its ask step raises', async () => {
    w = await raiseWorld();
    const ask = w.store.addRunningStep({ kind: 'ask', trigger: 'ask', agent: 'core:answer' });
    expect(await raise(w, { private: false }, ask)).toEqual({ key: 'ASF-1' });
    const [item] = await w.store.raisedItems();
    expect(item).toMatchObject({ raisedBy: 'core:answer', private: true });
    expect(rows(w, 'raise.admitted')).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ private: true }) }),
    ]);
    // An ask step of another run, or another step of an ask run, raises nothing.
    expect(await raise(w, { dedupeKey: 'b' }, w.store.addRunningStep({ kind: 'ask' }))).toEqual({
      refused: 'not-allowed',
    });
    expect(await raise(w, { dedupeKey: 'c' }, w.store.addRunningStep({ kind: 'build', trigger: 'ask' }))).toEqual({
      refused: 'not-allowed',
    });
    expect(w.store.items.size).toBe(1);
  });

  it('a fix step may raise as well', async () => {
    w = await raiseWorld();
    expect(await raise(w, {}, w.store.addRunningStep({ kind: 'fix' }))).toEqual({ key: 'ASF-1' });
  });

  it('`not-allowed`: an unknown token, an ended step or a run not running store and log nothing', async () => {
    w = await raiseWorld();
    expect(await w.parts.raise('0'.repeat(64), raiseInput() as RaiseInput)).toEqual({ refused: 'not-allowed' });
    const ended = w.store.addRunningStep();
    w.store.endStep(ended.tokenHash);
    expect(await raise(w, {}, ended)).toEqual({ refused: 'not-allowed' });
    expect(await raise(w, {}, w.store.addRunningStep({ runState: 'waiting' }))).toEqual({ refused: 'not-allowed' });
    expect(w.store.items.size).toBe(0);
    expect(w.store.log).toEqual([]);
  });

  it('`not-allowed`: triage, verify, spec and onboard steps cannot raise; logged once per run', async () => {
    w = await raiseWorld();
    for (const kind of ['triage', 'verify', 'spec', 'onboard'] as const) {
      const step = w.store.addRunningStep({ kind });
      expect(await raise(w, {}, step)).toEqual({ refused: 'not-allowed' });
      expect(await raise(w, { dedupeKey: 'other' }, step)).toEqual({ refused: 'not-allowed' });
    }
    expect(w.store.items.size).toBe(0);
    expect(rows(w, 'raise.refused')).toHaveLength(4);
  });

  it('`not-allowed`: `raise` must be in both the agent `tools` and `ceilings.tools`; absent allows nothing', async () => {
    w = await raiseWorld();
    const cases: { agentTools?: string[]; ceilingsTools?: string[] | null }[] = [
      { agentTools: [] },
      { ceilingsTools: [] },
      { ceilingsTools: null },
    ];
    const cfg = w.config.current;
    if (!cfg) throw new Error('no config');
    for (const c of cases) {
      if (c.agentTools) cfg.lane.agentTools = c.agentTools;
      else cfg.lane.agentTools = ['raise'];
      cfg.policy.ceilings.tools = c.ceilingsTools === undefined ? ['raise'] : c.ceilingsTools;
      expect(await raise(w)).toEqual({ refused: 'not-allowed' });
    }
    delete cfg.lane.agentTools;
    cfg.policy.ceilings.tools = ['raise'];
    expect(await raise(w)).toEqual({ refused: 'not-allowed' });
    cfg.lane.agentTools = ['raise'];
    delete cfg.policy.ceilings.tools;
    expect(await raise(w)).toEqual({ refused: 'not-allowed' });
    // With no applied config at all, nothing is allowed either.
    w.config.current = null;
    expect(await raise(w)).toEqual({ refused: 'not-allowed' });
    expect(w.store.items.size).toBe(0);
  });

  it('`raise-paused`: `maxRaisedPerDay: 0` pauses all raising, before one-per-run', async () => {
    w = await raiseWorld();
    setCeilings(w, { maxRaisedPerDay: 0 });
    expect(await raise(w)).toEqual({ refused: 'raise-paused' });
  });

  it('`one-per-run`: one admitted call per run, an occurrence included', async () => {
    w = await raiseWorld();
    const a = w.store.addRunningStep();
    expect(await raise(w, {}, a)).toEqual({ key: 'ASF-1' });
    expect(await raise(w, { dedupeKey: 'another:key' }, a)).toEqual({ refused: 'one-per-run' });
    // A run that added an occurrence cannot raise again.
    const b = w.store.addRunningStep();
    expect(await raise(w, {}, b)).toEqual({ key: 'ASF-1' });
    expect(await raise(w, { dedupeKey: 'third:key' }, b)).toEqual({ refused: 'one-per-run' });
    expect(w.store.items.size).toBe(1);
  });

  it('`bad-app`: an unknown app, or one whose policy does not allow `request`', async () => {
    w = await raiseWorld();
    expect(await raise(w, { app: 'nope' })).toEqual({ refused: 'bad-app' });
    expect(await raise(w, { app: 'no-request' })).toEqual({ refused: 'bad-app' });
    expect(await raise(w, { app: 'constructor' })).toEqual({ refused: 'bad-app' });
    // Another known app with `request` is a fine target (agent requests: "target app").
    expect(await raise(w, { app: 'other-app' })).toEqual({ key: 'ASF-1' });
  });

  it('`hidden-text`: title or text that hides text is refused before the mask', async () => {
    w = await raiseWorld();
    expect(await raise(w, { title: 'fine​title' })).toEqual({ refused: 'hidden-text' });
    expect(await raise(w, { text: 'see \u001b[2Jhere' })).toEqual({ refused: 'hidden-text' });
    expect(await raise(w, { text: 'a <!-- hidden --> b' })).toEqual({ refused: 'hidden-text' });
    expect(await raise(w, { text: 'bidi ‮ text' })).toEqual({ refused: 'hidden-text' });
    expect(w.store.items.size).toBe(0);
  });

  it('dedupe: an open item takes an occurrence and uses no cap', async () => {
    w = await raiseWorld();
    setCeilings(w, { maxRaisedPerDay: 1, maxOpenRaised: 1 });
    expect(await raise(w)).toEqual({ key: 'ASF-1' });
    for (let n = 0; n < 4; n += 1) expect(await raise(w)).toEqual({ key: 'ASF-1' });
    const [item] = await w.store.raisedItems();
    expect(item?.occurrences).toBe(5);
    expect(rows(w, 'raise.admitted').filter((r) => r.data.occurrence)).toHaveLength(4);
    expect(rows(w, 'raise.cap_hit')).toEqual([]);
  });

  it('`key-blocked`: `close --reason wrong` blocks the key 90 days; day 91 admits it; `later` blocks 14', async () => {
    w = await raiseWorld();
    expect(await raise(w)).toEqual({ key: 'ASF-1' });
    await handleClose(w.ctx as unknown as ServiceContext, { key: 'ASF-1', reason: 'wrong' }, CALLER);
    expect(await raise(w)).toEqual({ refused: 'key-blocked' });
    w.clock.advance(89 * DAY_MS);
    expect(await raise(w)).toEqual({ refused: 'key-blocked' });
    w.clock.advance(2 * DAY_MS);
    expect(await raise(w)).toEqual({ key: 'ASF-2' });

    await handleClose(w.ctx as unknown as ServiceContext, { key: 'ASF-2', reason: 'later' }, CALLER);
    w.clock.advance(13 * DAY_MS);
    expect(await raise(w)).toEqual({ refused: 'key-blocked' });
    w.clock.advance(2 * DAY_MS);
    expect(await raise(w)).toEqual({ key: 'ASF-3' });
  });

  it('a merged item takes a regression; a killed (reasonless cancel) item blocks nothing', async () => {
    w = await raiseWorld();
    expect(await raise(w)).toEqual({ key: 'ASF-1' });
    w.store.moveItem('ASF-1', 'merged', { accepted: true });
    expect(await raise(w)).toEqual({ key: 'ASF-2' });
    const regression = [...w.store.items.values()].find((i) => i.key === 'ASF-2');
    expect(regression?.regressionOf).toBe([...w.store.items.values()].find((i) => i.key === 'ASF-1')?.itemId);
    w.store.moveItem('ASF-2', 'cancelled');
    w.clock.advance(DAY_MS);
    expect(await raise(w)).toEqual({ key: 'ASF-3' });
  });

  it('`cap-per-day`: a third raise of one agent in a UTC day is refused, with `raise.cap_hit`; the next day admits', async () => {
    w = await raiseWorld();
    setCeilings(w, { maxOpenRaised: 10 });
    expect(await raise(w, { dedupeKey: 'k:1' })).toEqual({ key: 'ASF-1' });
    expect(await raise(w, { dedupeKey: 'k:2' })).toEqual({ key: 'ASF-2' });
    expect(await raise(w, { dedupeKey: 'k:3' })).toEqual({ refused: 'cap-per-day' });
    expect(rows(w, 'raise.cap_hit')).toEqual([expect.objectContaining({ data: { cap: 'per-day' } })]);
    // Another agent has its own tally.
    expect(await raise(w, { dedupeKey: 'k:3' }, w.store.addRunningStep({ agent: 'core:reviewer' }))).toEqual({
      key: 'ASF-3',
    });
    w.clock.advance(DAY_MS);
    expect(await raise(w, { dedupeKey: 'k:4' })).toEqual({ key: 'ASF-4' });
  });

  it('`cap-open`: undecided agent items at `maxOpenRaised` refuse a new key, with `raise.cap_hit`', async () => {
    w = await raiseWorld();
    expect(await raise(w, { dedupeKey: 'k:1' })).toEqual({ key: 'ASF-1' });
    expect(await raise(w, { dedupeKey: 'k:2' })).toEqual({ key: 'ASF-2' });
    w.clock.advance(2 * DAY_MS);
    expect(await raise(w, { dedupeKey: 'k:3' })).toEqual({ key: 'ASF-3' });
    expect(await raise(w, { dedupeKey: 'k:4' })).toEqual({ refused: 'cap-open' });
    expect(rows(w, 'raise.cap_hit')).toEqual([expect.objectContaining({ data: { cap: 'open' } })]);
    // A person deciding one frees a slot.
    w.store.moveItem('ASF-1', 'queued', { accepted: true });
    expect(await raise(w, { dedupeKey: 'k:4' })).toEqual({ key: 'ASF-4' });
  });

  it('private items have their own tally against the same numbers and never share a key with public ones', async () => {
    w = await raiseWorld();
    expect(await raise(w, { dedupeKey: 'k:1' })).toEqual({ key: 'ASF-1' });
    expect(await raise(w, { dedupeKey: 'k:2' })).toEqual({ key: 'ASF-2' });
    expect(await raise(w, { dedupeKey: 'k:1', private: true })).toEqual({ key: 'ASF-3' });
    expect(await raise(w, { dedupeKey: 'k:2', private: true })).toEqual({ key: 'ASF-4' });
    expect(await raise(w, { dedupeKey: 'k:3', private: true })).toEqual({ refused: 'cap-per-day' });
    expect(rows(w, 'raise.admitted').map((r) => r.data.private)).toEqual([false, false, true, true]);
  });

  it('concurrent raises at the cap admit exactly the remainder', async () => {
    w = await raiseWorld();
    setCeilings(w, { maxRaisedPerDay: 3, maxOpenRaised: 10 });
    expect(await raise(w, { dedupeKey: 'k:0' })).toEqual({ key: 'ASF-1' });
    const world = w;
    const answers = await Promise.all(Array.from({ length: 10 }, (_, n) => raise(world, { dedupeKey: `k:${n + 1}` })));
    expect(answers.filter((a) => 'key' in a)).toHaveLength(2);
    expect(answers.filter((a) => 'refused' in a && a.refused === 'cap-per-day')).toHaveLength(8);
    expect(w.store.items.size).toBe(3);
  });

  it('concurrent raises of one run admit one; of one key make one item and occurrences', async () => {
    w = await raiseWorld();
    const world = w;
    const step = w.store.addRunningStep();
    const same = await Promise.all(Array.from({ length: 5 }, (_, n) => raise(world, { dedupeKey: `r:${n}` }, step)));
    expect(same.filter((a) => 'key' in a)).toHaveLength(1);
    const keys = await Promise.all(Array.from({ length: 6 }, () => raise(world, { dedupeKey: 'shared:key' })));
    expect(new Set(keys.map((a) => ('key' in a ? a.key : a.refused)))).toEqual(new Set(['ASF-2']));
    expect((await w.store.raisedItems()).find((i) => i.key === 'ASF-2')?.occurrences).toBe(6);
  });

  it('100 refused calls of one run write one row per code, and one operator line each', async () => {
    w = await raiseWorld();
    const step = w.store.addRunningStep();
    expect(await raise(w, {}, step)).toEqual({ key: 'ASF-1' });
    for (let n = 0; n < 100; n += 1) {
      const a = await raise(w, { dedupeKey: `loop:${n}`, ...(n % 2 ? { app: 'nope' } : {}) }, step);
      expect(a).toEqual({ refused: 'one-per-run' });
    }
    expect(rows(w, 'raise.refused')).toEqual([expect.objectContaining({ data: { check: 'one-per-run' } })]);
    expect(w.log.lines.filter((l) => l.event === 'raise.refused')).toHaveLength(1);
    // A second run looping on the day cap: one `raise.refused` and one `raise.cap_hit`.
    setCeilings(w, { maxRaisedPerDay: 1 });
    const other = w.store.addRunningStep();
    for (let n = 0; n < 100; n += 1) await raise(w, { dedupeKey: `day:${n}` }, other);
    const codes = rows(w, 'raise.refused').map((r) => r.data.check as RaiseRefusal);
    expect(codes).toEqual(['one-per-run', 'cap-per-day']);
    expect(rows(w, 'raise.cap_hit')).toHaveLength(1);
  });

  it('never throws: a store failure is `not-allowed` and one operator line with no text', async () => {
    w = await raiseWorld();
    w.store.failReads = true;
    expect(await raise(w, { title: 'CANARY-TITLE-1' })).toEqual({ refused: 'not-allowed' });
    expect(w.log.lines).toEqual([{ level: 'error', event: 'raise.failed', fields: { error: 'Error' } }]);
  });

  it('a backstop `unique` conflict is retried once under the lock, never a second item', async () => {
    w = await raiseWorld();
    expect(await raise(w)).toEqual({ key: 'ASF-1' });
    const store = w.store;
    const real = store.admitRaise.bind(store);
    let thrown = 0;
    store.admitRaise = async (i) => {
      if (thrown === 0) {
        thrown += 1;
        throw new StoreConflictError('unique', 'an open item holds this key');
      }
      return real(i);
    };
    expect(await raise(w)).toEqual({ key: 'ASF-1' });
    expect(w.store.items.size).toBe(1);
  });

  it('a payload that skipped the door’s parse is refused and stores nothing', async () => {
    w = await raiseWorld();
    const step = w.store.addRunningStep();
    const bad = { ...raiseInput(), dedupeKey: 'has spaces and a sentence' } as RaiseInput;
    expect(await w.parts.raise(step.tokenHash, bad)).toEqual({ refused: 'not-allowed' });
    const extra = { ...raiseInput(), raisedBy: 'core:owner' } as unknown as RaiseInput;
    expect(await w.parts.raise(step.tokenHash, extra)).toEqual({ refused: 'not-allowed' });
    expect(w.store.items.size).toBe(0);
    expect(w.store.log).toEqual([]);
  });
});

describe('raised text is data (inv-41)', () => {
  it('canary: title, text, key and script reach no log row, operator line, answer or argv', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const input = raiseInput({
      title: 'CANARYTITLE parse bug',
      text: 'CANARYTEXT details',
      dedupeKey: 'CANARYKEY:src/a.ts#f',
      evidence: { kind: 'command', script: 'echo CANARYSCRIPT > /dev/null\ngrep -q CANARYSCRIPT README.md || exit 1' },
    });
    const step = w.store.addRunningStep();
    const answer = await w.parts.raise(step.tokenHash, input as RaiseInput);
    expect(answer).toEqual({ key: 'ASF-1' });
    await w.parts.checkEvidence();
    expect((await w.store.raisedItems())[0]?.evidence).toBe('checked');
    const visible = JSON.stringify({
      answer,
      log: w.store.log,
      ops: w.log.lines,
      items: await w.store.raisedItems(),
      needsYou: needsYouRaised(await w.store.raisedItems()),
      argv: w.sandbox.execLog.map((x) => ({ argv: x.req.argv, env: x.req.env, cwd: x.req.cwdRel })),
    });
    // `raisedItems` and `needsYou` name the item key (ASF-1), never the dedupe key.
    for (const canary of ['CANARYTITLE', 'CANARYTEXT', 'CANARYKEY', 'CANARYSCRIPT'])
      expect(visible).not.toContain(canary);
    // The script went to the sandbox on stdin only.
    expect(w.sandbox.execLog.map((x) => x.req.stdin)).toEqual([expect.stringContaining('CANARYSCRIPT')]);
    // Stored text is masked, in the raised text row only.
    expect(w.store.runText.get(step.runId)).toMatchObject({ title: 'CANARYTITLE parse bug' });
  });

  it('secret-like values are masked before storage; evidence the mask would change is not kept', async () => {
    w = await raiseWorld();
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const step = w.store.addRunningStep();
    const a = await w.parts.raise(
      step.tokenHash,
      raiseInput({
        text: `the token ${token} is logged`,
        evidence: { kind: 'command', script: `curl -H "Authorization: token ${token}" x` },
      }) as RaiseInput,
    );
    expect(a).toEqual({ key: 'ASF-1' });
    const stored = w.store.runText.get(step.runId);
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored?.evidence).toBeNull();
    // Nothing to check: `unverified` at once, and the check never runs it.
    expect((await w.store.raisedItems())[0]?.evidence).toBe('unverified');
    await w.parts.checkEvidence();
    expect(w.sandbox.execLog).toEqual([]);
  });

  it('a dedupe key outside the pattern is refused by the schema', async () => {
    w = await raiseWorld();
    for (const dedupeKey of ['two words', 'a'.repeat(129), 'x\ny', 'user@example.com', '']) {
      expect(await raise(w, { dedupeKey })).toEqual({ refused: 'not-allowed' });
    }
    expect(w.store.items.size).toBe(0);
  });
});

describe('agent items start no run before a person accepts (inv-38)', () => {
  it('`retry` of an agent item with no requester is refused, and creates nothing', async () => {
    const item = {
      id: 'i-1',
      key: 'ASF-7',
      app: 'my-app',
      state: 'cancelled',
      requesterId: null,
      origin: 'agent',
    } as unknown as WorkItem;
    let created = 0;
    const ctx = {
      config: { owner: { login: 'owner', id: 1001 } },
      store: {
        getWorkItemByKey: async () => item,
        createRetryRun: async () => {
          created += 1;
          throw new Error('must not be called');
        },
      },
    } as unknown as ServiceContext;
    for (const state of ['cancelled', 'failed', 'created', 'triaged'] as const) {
      Object.assign(item, { state });
      const e = await retry(ctx, { key: 'ASF-7' }, CALLER).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ApiError);
    }
    expect(created).toBe(0);
  });
});

describe('close and the daily expiry (3.3)', () => {
  it('`close` maps the store refusals to the action errors', async () => {
    w = await raiseWorld();
    const ctx = w.ctx as unknown as ServiceContext;
    expect(await raise(w)).toEqual({ key: 'ASF-1' });
    await expect(handleClose(ctx, { key: 'ASF-1', reason: 'duplicate' }, CALLER)).resolves.toEqual({
      key: 'ASF-1',
      state: 'cancelled',
      reason: 'duplicate',
    });
    await expect(handleClose(ctx, { key: 'ASF-1', reason: 'wrong' }, CALLER)).rejects.toMatchObject({
      rule: 'already-decided',
    });
    await expect(handleClose(ctx, { key: 'ASF-404', reason: 'wrong' }, CALLER)).rejects.toMatchObject({
      code: 'not-found',
    });
    w.store.addPersonItem('my-app', w.clock.now());
    await expect(handleClose(ctx, { key: 'ASF-2', reason: 'wrong' }, CALLER)).rejects.toMatchObject({
      rule: 'not-agent-raised',
    });
  });

  it('day 15: undecided public items expire; private ones stay; the sweep never throws', async () => {
    w = await raiseWorld();
    expect(await raise(w, { dedupeKey: 'k:1' })).toEqual({ key: 'ASF-1' });
    expect(await raise(w, { dedupeKey: 'k:2', private: true })).toEqual({ key: 'ASF-2' });
    w.clock.advance((RAISED_EXPIRY_DAYS - 1) * DAY_MS);
    expect(await w.parts.sweep()).toEqual({ expired: 0 });
    w.clock.advance(DAY_MS);
    expect(await w.parts.sweep()).toEqual({ expired: 1 });
    const byKey = Object.fromEntries((await w.store.raisedItems()).map((i) => [i.key, i]));
    expect(byKey['ASF-1']).toMatchObject({ state: 'cancelled', closeReason: 'expired' });
    expect(byKey['ASF-2']).toMatchObject({ state: 'created', closeReason: null });
    // An expired key blocks nothing.
    expect(await raise(w, { dedupeKey: 'k:1' })).toEqual({ key: 'ASF-3' });

    w.store.expireRaised = async () => {
      throw new Error('database down');
    };
    expect(await w.parts.sweep()).toEqual({ expired: 0 });
    expect(w.log.lines.at(-1)).toMatchObject({ level: 'error', event: 'raise.sweep_failed' });
  });
});
