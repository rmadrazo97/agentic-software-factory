// The review module (WP-14): no HTTP action of its own (ACTION_OWNERS), one tick that polls
// every run waiting on CI or review. WP-10 registers `createReviewModule()` with the others.
// v0.8 (V8-6): after the poll, the hourly value work (`value/tick.ts`: the no-owner notice, the
// tracker's "Merged" sweep, the value pull requests). Its failures are its own: logged, never thrown.
import type { Module } from '../context.js';
import { newValueMemory, valueTick } from '../value/tick.js';
import { newPollerMemory, type PollerOptions, pollReviews } from './poller.js';

export interface ReviewModuleOptions extends PollerOptions {
  /** v0.8: the value work's interval; `false` turns it off (tests of the poller alone). */
  valueEveryMs?: number | false;
}

export function createReviewModule(opts: ReviewModuleOptions = {}): Module {
  const mem = newPollerMemory();
  const valueMem = newValueMemory();
  return {
    name: 'review',
    register() {},
    async tick(ctx) {
      await pollReviews(ctx, mem, opts);
      if (opts.valueEveryMs !== false) await valueTick(ctx, valueMem, opts.valueEveryMs);
    },
  };
}
