// V5-6: the evidence re-run on fakes (inv-40). Evidence is never believed: a fixed check re-runs
// it, per kind; the command runs in a fresh sandbox at the protected head with no token, no
// harness and no environment; pause and kill stop it; a check cut short counts a try.
import type { RaiseInput } from '@asf/api';
import { needsYouRaised } from '@asf/raise';
import { STEP_DIRS } from '@asf/seams';
import type { FakeProxy } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { closedEgressPlan, PENDING_READ_MAX } from './evidence.js';
import { GOOD_QUOTE, type RaiseWorld, raiseInput, raiseWorld } from './testing/world.js';

let w: RaiseWorld | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** v0.6: the world's run proxy (the service's `ServiceContext.proxy`; request V6-9 §3). */
function withProxy(world: RaiseWorld): FakeProxy {
  return world.proxy;
}

type EvidenceIn = NonNullable<ReturnType<typeof raiseInput>['evidence']>;

/** Raises with `evidence` from a new run; returns the item key and the raiser's run. */
async function raiseWith(world: RaiseWorld, evidence: EvidenceIn, o: { dedupeKey?: string } = {}) {
  const step = world.store.addRunningStep();
  const a = await world.parts.raise(
    step.tokenHash,
    raiseInput({ evidence, dedupeKey: o.dedupeKey ?? `k:${world.store.items.size + 1}` }) as RaiseInput,
  );
  if (!('key' in a)) throw new Error(`refused ${a.refused}`);
  return { key: a.key, runId: step.runId };
}

async function label(world: RaiseWorld, key: string) {
  return (await world.store.raisedItems()).find((i) => i.key === key)?.evidence;
}

function tries(world: RaiseWorld, key: string) {
  return [...world.store.items.values()].find((i) => i.key === key)?.tries;
}

describe('command evidence (3.2)', () => {
  it('a script that runs and fails is `checked`; it ran at the protected head, with nothing of a run', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const { key, runId } = await raiseWith(w, {
      kind: 'command',
      script: 'grep -q "negative quantities" src/orders/parse.ts\nexit 3\n',
    });
    expect(await label(w, key)).toBeNull();
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('checked');

    expect(w.checkouts).toEqual([{ commit: (await w.forge.defaultBranch(w.repo)).sha }]);
    expect(w.sandbox.execLog).toHaveLength(1);
    const x = w.sandbox.execLog[0];
    // No harness, no token, no MCP config, no environment; the script on stdin only (inv-41).
    expect(x?.req).toMatchObject({ argv: ['/bin/sh', '-e', '-s'], env: {}, cwdRel: STEP_DIRS.worktree });
    expect(x?.handle.runId).toBe(runId);
    expect(x?.handle.stepId).not.toBe(runId);
    // No step row was made, and the sandbox is gone.
    expect([...w.store.steps.values()].map((s) => s.runId)).toEqual([runId]);
    expect(await w.sandbox.list()).toEqual([]);
    expect(w.store.log.filter((r) => r.event === 'evidence.checked')).toEqual([
      expect.objectContaining({ data: { kind: 'command', result: 'checked' } }),
    ]);
  });

  it('the script sees an empty environment: no token, no key, no path of the service', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    process.env.ASF_CANARY_SECRET = 'should-not-leak';
    try {
      // Fails (checked) only when the environment holds nothing of the service's.
      const { key } = await raiseWith(w, {
        kind: 'command',
        script: 'test -z "$ASF_CANARY_SECRET$ANTHROPIC_API_KEY$DATABASE_URL$HOME" || exit 0\nexit 4\n',
      });
      await w.parts.checkEvidence();
      expect(await label(w, key)).toBe('checked');
    } finally {
      delete process.env.ASF_CANARY_SECRET;
    }
  });

  it.each([
    ['exit 0', 'grep -q parseOrder src/orders/parse.ts\nexit 0'],
    ['exit 126', 'grep -q parseOrder src/orders/parse.ts\nexit 126'],
    ['exit 127 (not found)', 'grep -q parseOrder src/orders/parse.ts\n./no-such-tool'],
    ['a signal', 'grep -q parseOrder src/orders/parse.ts\nkill -9 $$'],
    ['a script that only fails by itself', '# repro\nexit 1'],
  ])('%s is `unverified`', async (_name, script) => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const { key } = await raiseWith(w, { kind: 'command', script });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('unverified');
  });

  it('review F6: a script for another app than the raiser’s run is `unverified`, and never runs', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const step = w.store.addRunningStep({ app: 'my-app' });
    const a = await w.parts.raise(
      step.tokenHash,
      raiseInput({
        app: 'other-app',
        dedupeKey: 'cross:1',
        evidence: { kind: 'command', script: 'grep -q "negative quantities" src/orders/parse.ts\nexit 3\n' },
      }) as RaiseInput,
    );
    if (!('key' in a)) throw new Error(`refused ${a.refused}`);
    await w.parts.checkEvidence();
    expect(await label(w, a.key)).toBe('unverified');
    expect(w.sandbox.execLog).toEqual([]);
    expect(w.checkouts).toEqual([]);
  });

  it('a timeout is `unverified`', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 300 } });
    const { key } = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md || sleep 5\nexit 1' });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('unverified');
    expect(await w.sandbox.list()).toEqual([]);
  });

  it('a pause before the check leaves it pending with no try; while it runs, it is cut short and tried again', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const { key } = await raiseWith(w, { kind: 'command', script: 'sleep 10\nexit 1' });
    w.store.paused = true;
    await w.parts.checkEvidence();
    expect(w.sandbox.execLog).toEqual([]);
    expect(tries(w, key)).toBe(0);

    w.store.paused = false;
    const world = w;
    const started = Date.now();
    const check = w.parts.checkEvidence();
    await until(() => world.sandbox.execLog.length === 1);
    w.store.paused = true;
    await check;
    expect(Date.now() - started).toBeLessThan(8000);
    expect(await label(w, key)).toBeNull();
    expect(tries(w, key)).toBe(1);
    expect(await w.sandbox.list()).toEqual([]);
  });

  it('three checks cut short make it `unverified`', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const { key } = await raiseWith(w, { kind: 'command', script: 'sleep 10\nexit 1' });
    const world = w;
    for (let n = 1; n <= 3; n += 1) {
      w.store.paused = false;
      const check = w.parts.checkEvidence();
      await until(() => world.sandbox.execLog.length === n);
      w.store.paused = true;
      await check;
    }
    expect(await label(w, key)).toBe('unverified');
    expect(tries(w, key)).toBe(3);
  });

  it('a kill of the raiser’s run stops its running check', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const { key, runId } = await raiseWith(w, { kind: 'command', script: 'sleep 10\nexit 1' });
    const world = w;
    const check = w.parts.checkEvidence();
    await until(() => world.sandbox.execLog.length === 1);
    const run = w.store.runs.get(runId);
    if (run) Object.assign(run, { state: 'cancelled', reason: 'killed' });
    await check;
    expect(await label(w, key)).toBeNull();
    expect(tries(w, key)).toBe(1);
  });

  it('a sandbox the reaper destroyed under the check is cut short, not a signal of the script', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const { key, runId } = await raiseWith(w, { kind: 'command', script: 'sleep 10\nexit 1' });
    const world = w;
    const check = w.parts.checkEvidence();
    await until(() => world.sandbox.execLog.length === 1);
    for (const h of await w.sandbox.list(runId)) await w.sandbox.destroy(h);
    await check;
    expect(await label(w, key)).toBeNull();
    expect(tries(w, key)).toBe(1);
  });

  it('waits for the sandbox slot without taking a try; one check at a time', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const { key } = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md\nexit 1' });
    w.store.slotHeld = true;
    await w.parts.checkEvidence();
    expect(tries(w, key)).toBe(0);
    expect(w.sandbox.execLog).toEqual([]);
    w.store.slotHeld = false;
    await Promise.all([w.parts.checkEvidence(), w.parts.checkEvidence()]);
    expect(w.sandbox.execLog).toHaveLength(1);
    expect(await label(w, key)).toBe('checked');
  });

  it('a command waiting for the slot does not hold up a quote check behind it', async () => {
    w = await raiseWorld();
    const cmd = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md\nexit 1' });
    const quote = await raiseWith(w, { kind: 'quote', path: 'src/orders/parse.ts', quote: GOOD_QUOTE });
    w.store.slotHeld = true;
    await w.parts.checkEvidence();
    expect(await label(w, quote.key)).toBe('checked');
    expect(await label(w, cmd.key)).toBeNull();
    expect(tries(w, cmd.key)).toBe(0);
  });

  it('a check the service died in three times is labelled `unverified`, not left pending forever', async () => {
    w = await raiseWorld();
    const { key } = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md\nexit 1' });
    const item = [...w.store.items.values()].find((i) => i.key === key);
    if (item) item.tries = 3;
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('unverified');
    expect(w.sandbox.execLog).toEqual([]);
  });
});

describe('quote evidence (3.2)', () => {
  it('a verbatim quote of 40+ characters at the protected head is `checked`', async () => {
    w = await raiseWorld();
    const { key } = await raiseWith(w, { kind: 'quote', path: 'src/orders/parse.ts', quote: GOOD_QUOTE });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('checked');
    expect(w.sandbox.execLog).toEqual([]);
  });

  it.each([
    ['a 39-character quote', 'src/orders/parse.ts', GOOD_QUOTE.slice(0, 39)],
    ['a denied path', 'secrets/key.txt', 'the quick brown fox jumps over the lazy dog in a denied file'],
    ['a `../` path', '../src/orders/parse.ts', GOOD_QUOTE],
    ['a forbidden path', '.github/workflows/ci.yml', GOOD_QUOTE],
    ['a missing file', 'src/none.ts', GOOD_QUOTE],
    ['a quote not in the file', 'src/orders/parse.ts', `${GOOD_QUOTE} and more words that are not there`],
    ['a case-folded quote', 'src/orders/parse.ts', GOOD_QUOTE.toUpperCase()],
  ])('%s is `unverified`', async (_name, path, quote) => {
    w = await raiseWorld();
    const { key } = await raiseWith(w, { kind: 'quote', path, quote });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('unverified');
  });

  it('a denied path is never read', async () => {
    w = await raiseWorld();
    const reads: string[][] = [];
    const real = w.forge.readProtected.bind(w.forge);
    w.forge.readProtected = async (r, paths) => {
      reads.push(paths);
      return real(r, paths);
    };
    await raiseWith(w, {
      kind: 'quote',
      path: 'secrets/key.txt',
      quote: 'the quick brown fox jumps over the lazy dog',
    });
    await raiseWith(w, {
      kind: 'quote',
      path: 'Secrets/key.txt',
      quote: 'the quick brown fox jumps over the lazy dog',
    });
    await w.parts.checkEvidence();
    await w.parts.checkEvidence();
    expect(reads).toEqual([]);
  });

  it('a failed forge read is cut short and tried again', async () => {
    w = await raiseWorld();
    const { key } = await raiseWith(w, { kind: 'quote', path: 'src/orders/parse.ts', quote: GOOD_QUOTE });
    const real = w.forge.readProtected.bind(w.forge);
    w.forge.readProtected = async () => {
      throw new Error('forge down');
    };
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBeNull();
    expect(tries(w, key)).toBe(1);
    w.forge.readProtected = real;
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('checked');
  });
});

describe('run evidence (3.2)', () => {
  it.each([
    ['a failed step', 'step.ended', 'failed'],
    ['a red CI check', 'ci_check.result', 'refused'],
  ] as const)('another run of the app with %s is `checked`', async (_name, event, decision) => {
    w = await raiseWorld();
    const cited = w.store.addRunningStep();
    w.store.addLogRow(cited.runId, 'step.ended', 'ok');
    w.store.addLogRow(cited.runId, event, decision);
    const { key } = await raiseWith(w, { kind: 'run', runId: cited.runId });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('checked');
  });

  it.each([
    ['a refused publish (a forbidden path the agent touched)', 'publish.refused', 'refused'],
    ['a refused start', 'run.start_refused', 'refused'],
    ['a failed run transition alone', 'run.transition', 'failed'],
  ] as const)('review F5: a run whose only failure is %s is `unverified`', async (_name, event, decision) => {
    w = await raiseWorld();
    const cited = w.store.addRunningStep();
    w.store.addLogRow(cited.runId, 'step.ended', 'ok');
    w.store.addLogRow(cited.runId, event, decision);
    const { key } = await raiseWith(w, { kind: 'run', runId: cited.runId });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('unverified');
  });

  it.each([
    ['the raiser’s own run', 'own'],
    ['an unknown run', 'unknown'],
    ['a run of another app', 'other-app'],
    ['a run with no failed or refused row', 'clean'],
    ['a run whose only refusal is a raise refusal', 'raise-refusal'],
  ])('%s is `unverified`', async (_name, which) => {
    w = await raiseWorld();
    const other = w.store.addRunningStep({ app: which === 'other-app' ? 'other-app' : 'my-app' });
    if (which === 'other-app') w.store.addLogRow(other.runId, 'step.ended', 'failed');
    if (which === 'clean') w.store.addLogRow(other.runId, 'step.ended', 'ok');
    if (which === 'raise-refusal') w.store.addLogRow(other.runId, 'raise.refused', 'refused');
    const step = w.store.addRunningStep();
    w.store.addLogRow(step.runId, 'run.failed', 'failed');
    const runId =
      which === 'own' ? step.runId : which === 'unknown' ? '00000000-0000-4000-8000-00000000abcd' : other.runId;
    const a = await w.parts.raise(step.tokenHash, raiseInput({ evidence: { kind: 'run', runId } }) as RaiseInput);
    if (!('key' in a)) throw new Error('refused');
    await w.parts.checkEvidence();
    expect(await label(w, a.key)).toBe('unverified');
  });
});

describe('labels and what they reach (inv-40)', () => {
  it('a raise with no evidence and one whose check fails are `unverified`: counted, in no row', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const step = w.store.addRunningStep();
    await w.parts.raise(step.tokenHash, raiseInput({ dedupeKey: 'none:1' }) as RaiseInput);
    await raiseWith(w, { kind: 'command', script: 'grep -q parseOrder src/orders/parse.ts\nexit 0' });
    await w.parts.checkEvidence();
    const view = needsYouRaised(await w.store.raisedItems());
    expect(view).toMatchObject({ rows: [], checkedTotal: 0, unverified: 2, pending: 0 });
    expect(w.store.log.filter((r) => r.event === 'evidence.checked').map((r) => r.data)).toEqual([
      { kind: 'command', result: 'unverified' },
    ]);
  });

  it('the raiser never learns the result: the answer is the key, whatever the check says', async () => {
    w = await raiseWorld();
    const step = w.store.addRunningStep();
    const a = await w.parts.raise(
      step.tokenHash,
      raiseInput({ evidence: { kind: 'quote', path: 'src/orders/parse.ts', quote: GOOD_QUOTE } }) as RaiseInput,
    );
    expect(a).toEqual({ key: 'ASF-1' });
  });

  it('review F8: past the store’s read limit, no unlabelled item is labelled without its check', async () => {
    w = await raiseWorld();
    await raiseWith(w, { kind: 'quote', path: 'src/orders/parse.ts', quote: GOOD_QUOTE });
    const [one] = await w.store.raisedItems();
    if (!one) throw new Error('no item');
    // More unlabelled items than one read returns; the read returns none of them (as if the due
    // ones sorted past the limit).
    const many = Array.from({ length: PENDING_READ_MAX + 1 }, (_, n) => ({ ...one, itemId: `${one.itemId}-${n}` }));
    w.store.raisedItems = async () => many;
    const limits: number[] = [];
    w.store.pendingEvidence = async (limit: number) => {
      limits.push(limit);
      return [];
    };
    const labelled: string[] = [];
    w.store.setEvidence = async (id: string) => {
      labelled.push(id);
    };
    await w.parts.checkEvidence();
    expect(limits).toEqual([PENDING_READ_MAX]);
    expect(labelled).toEqual([]);
  });

  it('never throws', async () => {
    w = await raiseWorld();
    await raiseWith(w, { kind: 'quote', path: 'src/orders/parse.ts', quote: GOOD_QUOTE });
    w.store.raisedItems = async () => {
      throw new Error('database down');
    };
    await expect(w.parts.checkEvidence()).resolves.toBeUndefined();
    expect(w.log.lines.at(-1)).toMatchObject({ level: 'error', event: 'raise.evidence_failed' });
  });
});

async function until(fn: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('v0.6: the evidence re-run behind a closed proxy (V6-9)', () => {
  it('the microVM gets a proxy that allows nothing, started first and stopped after it; no secret', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const px = withProxy(w);
    const order: string[] = [];
    const destroy = w.sandbox.destroy.bind(w.sandbox);
    w.sandbox.destroy = async (h) => {
      order.push('sandbox.destroy');
      return destroy(h);
    };
    const stop = px.stop.bind(px);
    px.stop = async (h) => {
      order.push('proxy.stop');
      return stop(h);
    };
    const { key, runId } = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md\nexit 1' });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBe('checked');

    expect(px.starts).toEqual([{ plan: closedEgressPlan(runId), secretNames: [], handle: expect.any(Object) }]);
    expect(closedEgressPlan(runId)).toEqual({
      runId,
      sandbox: { mirrors: [], tunnels: [], open: false, inject: [] },
      seat: null,
    });
    // inv-47: the create names the live proxy's sandbox listener; nothing outlives the check.
    expect(w.sandbox.createLog).toEqual([{ runId, stepId: expect.any(String), proxy: px.starts[0]?.handle?.sandbox }]);
    expect(await w.sandbox.list()).toEqual([]);
    expect(await px.list()).toEqual([]);
    expect(order).toEqual(['sandbox.destroy', 'proxy.stop']);
    // The script gets no proxy variables: its egress is closed, not routed.
    expect(w.sandbox.execLog[0]?.req.env).toEqual({});
  });

  it('a proxy that exits mid-check destroys the sandbox; the try is cut short', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const px = withProxy(w);
    const { key } = await raiseWith(w, { kind: 'command', script: 'sleep 10\nexit 1' });
    const world = w;
    const check = w.parts.checkEvidence();
    await until(() => world.sandbox.execLog.length === 1);
    const [h] = await px.list();
    if (!h) throw new Error('no proxy');
    await px.crash(h);
    await check;
    expect(await label(w, key)).toBeNull();
    expect(tries(w, key)).toBe(1);
    expect(await w.sandbox.list()).toEqual([]);
  });

  it('review M1: a destroy that fails keeps the proxy (the reaper ends both); one that left no VM stops it', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const px = withProxy(w);
    const destroy = w.sandbox.destroy.bind(w.sandbox);
    w.sandbox.destroy = async () => {
      throw new Error('E2B answered 500');
    };
    const first = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md\nexit 1' });
    await w.parts.checkEvidence();
    expect(await label(w, first.key)).toBe('checked');
    // The microVM may live: its proxy (a closed plan, its port held) is not stopped.
    expect(await w.sandbox.list()).toHaveLength(1);
    expect(await px.list()).toHaveLength(1);

    // A destroy that fails after the VM went: confirmed by `list`, so the proxy stops.
    w.sandbox.destroy = async (h) => {
      await destroy(h);
      throw new Error('the answer timed out');
    };
    for (const h of await w.sandbox.list()) await destroy(h);
    const kept = await px.list();
    const second = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md\nexit 1' });
    await w.parts.checkEvidence();
    expect(await label(w, second.key)).toBe('checked');
    expect(await w.sandbox.list()).toEqual([]);
    expect(await px.list()).toEqual(kept);
  });

  it('a refused proxy start runs nothing and cuts the try short', async () => {
    w = await raiseWorld({ evidence: { commandTimeoutMs: 20_000 } });
    const px = withProxy(w);
    px.refuseNextStart([{ rule: 'bad-plan', message: 'refused' }]);
    const { key } = await raiseWith(w, { kind: 'command', script: 'grep -q x README.md\nexit 1' });
    await w.parts.checkEvidence();
    expect(await label(w, key)).toBeNull();
    expect(tries(w, key)).toBe(1);
    expect(w.sandbox.createLog).toEqual([]);
    expect(w.sandbox.execLog).toEqual([]);
  });
});
