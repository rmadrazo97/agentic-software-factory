import type { ModelRoute } from '../types.js';

/** A `seat`-shaped route for tests: no key, no proxy, spend uncounted. */
export const fakeSeatRoute: ModelRoute = {
  name: 'seat',
  countsSpend: false,
  prepare: async () => ({ env: {} }),
};
