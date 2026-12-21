// GitHub sign-in plan item 14: the decision nonce names the person; the sign-in age is retiring.
// Contract only: the console may ask `status` as the person, so plan item 15 can bind the nonce to
// them; `signedInAt` stays accepted (and, until item 15, required on the console's typed decisions),
// and every older call and stored row still parses.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { ACTIONS, actionInputSchema } from './actions.js';
import {
  type ConsoleAcceptInput,
  type ConsoleApiClient,
  type ConsoleProofed,
  createConsoleApiClient,
} from './client.js';
import { USER_TOKEN_HEADER } from './door.js';
import { BRIEF_REFUSAL_CHECKS, LOG_EVENTS } from './events.js';

const SHA = 'a'.repeat(64);
const NONCE = 'N'.repeat(43);
const KEY = 'SHOP-17';
const AT = '2026-12-21T10:00:00.000Z';
const PROOF = { nonce: NONCE, userToken: 'ghu_ana', signedInAt: AT };

function recordingClient() {
  const sent: { url: string; headers: Headers }[] = [];
  const client = createConsoleApiClient({
    baseUrl: 'http://127.0.0.1:7461',
    apiToken: 'console-token',
    fetch: (async (url: URL, init: RequestInit) => {
      sent.push({ url: String(url), headers: new Headers(init.headers) });
      return Response.json({});
    }) as unknown as typeof fetch,
  });
  return { client, sent };
}

describe('the decision nonce names the person (plan item 14)', () => {
  it('the console asks status as the person, so the nonce can be bound to them', async () => {
    const { client, sent } = recordingClient();
    await client.status({ key: KEY }, 'ghu_ana').catch(() => undefined);
    expect(sent[0]?.url).toBe('http://127.0.0.1:7461/v1/status');
    expect(sent[0]?.headers.get(USER_TOKEN_HEADER)).toBe('ghu_ana');
  });

  it('without a person the status call is the console token alone, as before', async () => {
    const { client, sent } = recordingClient();
    await client.status({ key: KEY }).catch(() => undefined);
    expect(sent[0]?.headers.get(USER_TOKEN_HEADER)).toBeNull();
    expect(sent[0]?.headers.get('authorization')).toBe('Bearer console-token');
  });

  it('a person’s token rides only the call made as that person', async () => {
    const { client, sent } = recordingClient();
    await client.status({ key: KEY }, 'ghu_ana').catch(() => undefined);
    await client.needsYou({}).catch(() => undefined);
    expect(sent[1]?.headers.get(USER_TOKEN_HEADER)).toBeNull();
  });

  it('a decision’s token travels in its body, never in the user-token header', async () => {
    const { client, sent } = recordingClient();
    const base = { key: KEY, confirmKey: KEY, version: 1, sha256: SHA };
    await client.accept({ ...base, ...PROOF }).catch(() => undefined);
    await client.adjust({ ...base, mode: 'accept', answers: [{ n: 1, text: 'yes' }], ...PROOF }).catch(() => undefined);
    await client.adjust({ key: KEY, mode: 'triage', version: 1, note: 'smaller', ...PROOF }).catch(() => undefined);
    await client.cancel({ key: KEY, ...PROOF }).catch(() => undefined);
    await client.answer({ key: KEY, answers: [{ n: 1, text: 'yes' }], ...PROOF }).catch(() => undefined);
    expect(sent.map((s) => new URL(s.url).pathname)).toEqual([
      '/v1/accept',
      '/v1/adjust',
      '/v1/adjust',
      '/v1/cancel',
      '/v1/answer',
    ]);
    for (const s of sent) expect(s.headers.get(USER_TOKEN_HEADER)).toBeNull();
  });

  it('the person’s token is optional on status, so an older console compiles unchanged', () => {
    expectTypeOf<Parameters<ConsoleApiClient['status']>[1]>().toEqualTypeOf<string | undefined>();
    expect(ACTIONS.status.doors).toContain('console');
  });
});

describe('the sign-in age is retiring (plan item 14)', () => {
  it('the console’s typed decisions still require signedInAt until plan item 15 drops the check', () => {
    expectTypeOf<ConsoleAcceptInput['signedInAt']>().toEqualTypeOf<string>();
    expectTypeOf<
      ConsoleProofed<{ nonce?: string; userToken?: string; signedInAt?: string }>['signedInAt']
    >().toEqualTypeOf<string>();
  });

  it('every console decision parses with and without signedInAt', () => {
    const proof = { nonce: NONCE, userToken: 'ghu_ana' };
    const fields = { key: KEY, confirmKey: KEY, version: 1, sha256: SHA };
    const inputs = {
      accept: { ...fields, userToken: 'ghu_ana', nonce: NONCE },
      adjustAccept: { ...fields, mode: 'accept', answers: [{ n: 1, text: 'yes' }], ...proof },
      adjustTriage: { key: KEY, mode: 'triage', version: 1, note: 'smaller', ...proof },
      cancel: { key: KEY, ...proof },
      answer: { key: KEY, answers: [{ n: 1, text: 'yes' }], ...proof },
    } as const;
    for (const [name, input] of Object.entries(inputs)) {
      const action = name.startsWith('adjust') ? 'adjust' : (name as 'accept' | 'cancel' | 'answer');
      const schema = actionInputSchema(action, 'console');
      expect(schema.safeParse(input).success, name).toBe(true);
      expect(schema.safeParse({ ...input, signedInAt: AT }).success, `${name} + signedInAt`).toBe(true);
    }
    expect(actionInputSchema('whoami', 'console').safeParse({ signedInAt: AT }).success).toBe(true);
  });

  it('no other door carries it: the CLI’s cancel still refuses signedInAt', () => {
    expect(actionInputSchema('cancel', 'cli').safeParse({ key: KEY, signedInAt: AT }).success).toBe(false);
  });

  it('stored rows that carry the sign-in time or a stale-proof refusal still parse', () => {
    const accepted = { briefId: '0b1e5c3a-7d2f-4e8a-9c61-5f0a2b3c4d5e', version: 2, sha256: SHA, acceptorId: 1 };
    expect(LOG_EVENTS['brief.accepted'].safeParse({ ...accepted, signedInAt: AT }).success).toBe(true);
    expect(LOG_EVENTS['brief.accepted'].safeParse(accepted).success).toBe(true);
    expect(
      LOG_EVENTS['brief.adjusted'].safeParse({ mode: 'triage', version: 2, sha256: SHA, signedInAt: AT }).success,
    ).toBe(true);
    expect(LOG_EVENTS['item.cancelled'].safeParse({ via: 'run', signedInAt: AT }).success).toBe(true);
    expect(LOG_EVENTS['brief.refused'].safeParse({ check: 'stale-proof' }).success).toBe(true);
    expect(LOG_EVENTS['decision.refused'].safeParse({ action: 'cancel', check: 'stale-proof' }).success).toBe(true);
    expect(
      LOG_EVENTS['decision.refused'].safeParse({ action: 'answer', check: 'bad-nonce', unverified: true }).success,
    ).toBe(true);
    expect(BRIEF_REFUSAL_CHECKS).toContain('bad-nonce');
  });
});
