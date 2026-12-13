// The team door's client waits as long for an answer as every other door's (`ASK_LIMITS`).
import { ASK_LIMITS } from '@asf/api';
import { afterEach, expect, it, vi } from 'vitest';
import { createTeamApiClient } from './team-api.js';

afterEach(() => vi.restoreAllMocks());

it('waits for an answer as long as the other doors, and two minutes for anything else', async () => {
  const waits = vi.spyOn(AbortSignal, 'timeout');
  const api = createTeamApiClient({
    baseUrl: 'http://127.0.0.1:7461',
    apiToken: 'T'.repeat(48),
    fetch: async () => new Response(JSON.stringify({ claims: [], notFound: true })),
  });
  const as = { chatUser: 'T0TEAM01:U0ALICE01' };
  await api.ask(as, { question: 'When do deploys go out?' });
  await api.whoami(as).catch(() => undefined);
  expect(waits.mock.calls.map(([ms]) => ms)).toEqual([ASK_LIMITS.clientTimeoutSeconds * 1000, 120_000]);
});
