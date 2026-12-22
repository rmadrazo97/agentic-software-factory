// The review module (WP-14): no HTTP action of its own (ACTION_OWNERS), one tick that polls
// every run waiting on CI or review. WP-10 registers `createReviewModule()` with the others.
// v0.8 (V8-6): after the poll, the hourly value work (`value/tick.ts`: the no-owner notice, the
// tracker's "Merged" sweep, the value pull requests). Its failures are its own: logged, never thrown.
// Context pull request split (docs/context/context-pr-split.md 3.3, WP4): after the poll, the split
// pass, at most once every 5 minutes (`context/split-tick.ts`); it loads nothing and reads no forge
// while no run's split is unfinished.

import { contextSplitTick, newSplitTickMemory } from '../context/split-tick.js';
import type { Module } from '../context.js';
import { newValueMemory, valueTick } from '../value/tick.js';
import { newPollerMemory, type PollerOptions, pollReviews } from './poller.js';

export interface ReviewModuleOptions extends PollerOptions {
  /** v0.8: the value work's interval; `false` turns it off (tests of the poller alone). */
  valueEveryMs?: number | false;
  /** Context pull request split: the pass's interval; `false` turns it off (tests of the poller alone). */
  splitEveryMs?: number | false;
}

export function createReviewModule(opts: ReviewModuleOptions = {}): Module {
  const mem = newPollerMemory();
  const valueMem = newValueMemory();
  const splitMem = newSplitTickMemory();
  return {
    name: 'review',
    register() {},
    async tick(ctx) {
      await pollReviews(ctx, mem, opts);
      if (opts.splitEveryMs !== false) await contextSplitTick(ctx, splitMem, opts.splitEveryMs);
      if (opts.valueEveryMs !== false) await valueTick(ctx, valueMem, opts.valueEveryMs);
    },
  };
}
