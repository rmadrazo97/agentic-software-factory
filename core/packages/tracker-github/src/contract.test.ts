// The proposed `trackerContract` on both implementations: the in-memory `FakeTracker` (proposed
// for `@asf/seams/fakes`) and the GitHub adapter on the stateful fake Issues server, with a page
// size of 2 so every list call paginates.
import { vi } from 'vitest';
import { FakeTracker } from './testing/fake-tracker.js';
import { contractEnv } from './testing/setup.js';
import { trackerContract } from './testing/tracker-contract.js';

vi.setConfig({ testTimeout: 30_000 });

trackerContract('FakeTracker', async () => {
  const t = new FakeTracker();
  return {
    tracker: t,
    file: async (a, text) => t.fileAs(a, text),
    complete: async (k) => t.complete(k),
    cancel: async (k) => t.cancel(k),
    reopen: async (k) => t.reopen(k),
    advance: () => t.advance(3),
    prUrl: 'https://github.com/acme/app/pull/12',
    writtenText: () => t.written.map((w) => w.text),
    statusWritesByAdapter: () => 0,
    cleanup: async () => {},
  };
});

trackerContract('GitHubTracker on the fake Issues server', async () => contractEnv());
