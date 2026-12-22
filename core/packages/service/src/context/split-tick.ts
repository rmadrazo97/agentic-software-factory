// Context pull request split (docs/context/context-pr-split.md 3.3; WP4): the review module's tick
// runs the split pass at most once every `CONTEXT_SPLIT_PASS_SPACING_MINUTES`. Light: one indexed log
// read (`split-facts.ts`), and the pass (`split-pass.ts`) is loaded by a dynamic import only when a
// run's split has not finished (inv-X-2). The setting alone loads nothing: with it on and nothing
// held, there is nothing to open. Turned off with a branch held, the pass still runs, so its pull
// request opens after the code merges and a person merges it (2). A failure is logged, never thrown.
import { CONTEXT_SPLIT_PASS_SPACING_MINUTES } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { errorName } from '../review/steps.js';
import { anyUnfinished, readSplits } from './split-facts.js';
import type { SplitPassMemory } from './split-pass.js';

export const SPLIT_PASS_EVERY_MS = CONTEXT_SPLIT_PASS_SPACING_MINUTES * 60_000;

export interface SplitTickMemory {
  /** When the pass last ran (the service's clock, ms); null: not yet. */
  lastAt: number | null;
  /** The pass's own memory, made when it is first loaded. */
  pass: SplitPassMemory | null;
}

export function newSplitTickMemory(): SplitTickMemory {
  return { lastAt: null, pass: null };
}

export async function contextSplitTick(
  ctx: ServiceContext,
  mem: SplitTickMemory,
  everyMs: number = SPLIT_PASS_EVERY_MS,
): Promise<void> {
  const now = ctx.clock.now();
  if (mem.lastAt !== null && now.getTime() - mem.lastAt < everyMs) return;
  mem.lastAt = now.getTime();
  try {
    const config = ctx.factory.current();
    if (!config) return;
    const splits = await readSplits(ctx.store, now);
    if (!anyUnfinished(splits)) return;
    const { contextSplitPass, newSplitPassMemory } = await import('./split-pass.js');
    mem.pass ??= newSplitPassMemory();
    await contextSplitPass(ctx, mem.pass, config, splits);
  } catch (err) {
    ctx.log.warn('context.split_pass_failed', { error: errorName(err) });
  }
}
