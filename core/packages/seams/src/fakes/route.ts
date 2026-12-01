import type { ModelRoute } from '../types.js';

/**
 * The model and login hosts the fake `seat` route passes through on the seat listener (v0.6 §3.4;
 * spike PoC-4 confirms the real list).
 */
export const FAKE_SEAT_PASS_THROUGH = ['api.anthropic.com', 'console.anthropic.com'] as const;

/** A `seat`-shaped route for tests: no key, spend uncounted, the harness in the seat box (v0.6 §5). */
export const fakeSeatRoute: ModelRoute = {
  name: 'seat',
  countsSpend: false,
  prepare: async () => ({ env: {}, passThroughHosts: [...FAKE_SEAT_PASS_THROUGH], harnessHost: 'seat-box' }),
};
