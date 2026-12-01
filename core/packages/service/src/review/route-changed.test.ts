// Review fix C9 (plan 3.6 step 3): a waiting run whose route the applied model map no longer
// selects is cancelled into the digest with reason `route-changed`, not failed; a deferred step
// (review fixes S2, C2, C3) is its own outcome, never a refusal.
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { SandboxStartRefused, StepDeferred } from '../run/places.js';
import { failRun, runStep } from './steps.js';

function ctxWith(runStepImpl: () => Promise<never>) {
  const moves: unknown[] = [];
  const ctx = {
    store: {
      getRun: async () => ({ id: 'r1', state: 'waiting', workItemId: 'i1' }),
      getWorkItem: async () => ({ id: 'i1', state: 'running' }),
      moveRun: async (_id: string, m: unknown) => {
        moves.push(m);
        return {};
      },
    },
    steps: { runStep: runStepImpl },
    log: { info() {}, warn() {}, error() {} },
  } as unknown as ServiceContext;
  return { ctx, moves };
}

describe('review steps: route-changed and deferred', () => {
  it('a route-changed refusal cancels the waiting run (and its item), never fails it', async () => {
    const { ctx, moves } = ctxWith(async () => {
      throw new SandboxStartRefused('sandbox-refused', ['route-changed'], 'route-changed');
    });
    const out = await runStep(ctx, {
      kind: 'verify',
      workItemId: 'i1',
      runId: 'r1',
      stdinText: '',
      budgetMs: 1,
    } as never);
    expect(out).toEqual({ kind: 'refused', reason: 'route-changed' });
    await failRun(ctx, 'r1', 'route-changed');
    expect(moves).toEqual([
      expect.objectContaining({
        from: 'waiting',
        to: 'cancelled',
        reason: 'route-changed',
        item: { from: 'running', to: 'cancelled' },
      }),
    ]);
  });

  it('a deferred step is reported as deferred', async () => {
    const d = new StepDeferred('budget', ['budget'], true, 's1');
    const { ctx } = ctxWith(async () => {
      throw d;
    });
    expect(
      await runStep(ctx, { kind: 'verify', workItemId: 'i1', runId: 'r1', stdinText: '', budgetMs: 1 } as never),
    ).toEqual({
      kind: 'deferred',
      deferred: d,
    });
  });
});
