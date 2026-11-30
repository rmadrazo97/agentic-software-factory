// The review module (WP-14): no HTTP action of its own (ACTION_OWNERS), one tick that polls
// every run waiting on CI or review. WP-10 registers `createReviewModule()` with the others.
import type { Module } from '../context.js';
import { newPollerMemory, type PollerOptions, pollReviews } from './poller.js';

export function createReviewModule(opts: PollerOptions = {}): Module {
  const mem = newPollerMemory();
  return {
    name: 'review',
    register() {},
    async tick(ctx) {
      await pollReviews(ctx, mem, opts);
    },
  };
}
