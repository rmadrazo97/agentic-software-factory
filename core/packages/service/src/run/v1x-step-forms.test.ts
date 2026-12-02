// v1.x step forms at the executor (correctness review 9; wave 1 wiring): a step kind runs only on
// its own run form, refused `preflight` before any step row or sandbox exists. `context-review`
// has no core kit text until CUR's wiring (wave 2); an `ask` step only on an `ask` run with the ask
// form; a `scan` step only on an `alert` or `schedule` run with the scan form.
import { afterEach, describe, expect, it } from 'vitest';
import { StartRefused } from '../context.js';
import { hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe.skipIf(!hasDatabase)('v1.x step forms (no-kit-text, fail closed)', () => {
  it('a context-review, ask or scan step of an item run is refused before it starts', async () => {
    w = await makeWorld('v1xforms');
    const { item, run } = await queuedRun(w);
    const steps = w.ctx.steps;
    const base = { workItemId: item.id, runId: run.id, stdinText: 'x', budgetMs: 60_000 };
    for (const kind of ['context-review', 'ask', 'scan'] as const) {
      const p = steps.runStep({ ...base, kind, input: { kind } } as never);
      await expect(p, kind).rejects.toBeInstanceOf(StartRefused);
      await expect(steps.runStep({ ...base, kind, input: { kind } } as never), kind).rejects.toMatchObject({
        check: 'preflight',
        rules: ['no-kit-text'],
      });
    }
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
  });

  it('an ask request without the ask form is refused first (no checkout, a mount, the literal)', async () => {
    w = await makeWorld('v1xaskform');
    const { run } = await queuedRun(w);
    const ask = {
      kind: 'ask',
      workItemId: null,
      runId: run.id,
      stdinText: '',
      input: { kind: 'ask', question: 'q', scopes: [{ scope: 'control', commit: 'a'.repeat(40) }] },
      budgetMs: 60_000,
    };
    for (const bad of [
      ask,
      { ...ask, ask: true },
      { ...ask, ask: true, mount: [], checkout: { repo: w.repo, commit: 'a'.repeat(40) } },
    ]) {
      await expect(w.ctx.steps.runStep(bad as never)).rejects.toMatchObject({
        check: 'preflight',
        rules: ['ask-form'],
      });
    }
    // The form right, but the run is not an ask run: no kit text.
    await expect(w.ctx.steps.runStep({ ...ask, ask: true, mount: [] } as never)).rejects.toMatchObject({
      check: 'preflight',
      rules: ['no-kit-text'],
    });
  });
});
