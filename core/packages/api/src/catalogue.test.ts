import { describe, expect, it } from 'vitest';
import { ACTION_NAMES, ACTIONS, doorHolds, HTTP_ACTION_NAMES } from './actions.js';
import { briefSha256, canonicalJson } from './canonical.js';
import { createApiClient } from './client.js';
import { ApiError } from './errors.js';
import { LOG_EVENTS, parseLogEntry } from './events.js';
import { STEP_KINDS, STEP_OUTPUT_SCHEMAS, stepOutputJsonSchema } from './steps.js';

describe('catalogue', () => {
  it('holds exactly the v0.1 actions', () => {
    expect([...ACTION_NAMES].sort()).toEqual(
      ['accept', 'config', 'getStepInput', 'kill', 'needsYou', 'pause', 'request', 'resume', 'retry', 'status'].sort(),
    );
  });
  it('gives the Slack door no accept and no retry (decision 57)', () => {
    expect(doorHolds('slack', 'accept')).toBe(false);
    expect(doorHolds('slack', 'retry')).toBe(false);
    for (const n of ['request', 'status', 'needsYou', 'pause', 'resume', 'kill'] as const)
      expect(doorHolds('slack', n)).toBe(true);
    expect(doorHolds('mcp', 'getStepInput')).toBe(true);
    expect(HTTP_ACTION_NAMES).not.toContain('getStepInput');
  });
  it('has unique paths', () => {
    const paths = HTTP_ACTION_NAMES.map((n) => ACTIONS[n].path);
    expect(new Set(paths).size).toBe(paths.length);
  });
  it('kill takes a key or all, never both', () => {
    expect(ACTIONS.kill.input.safeParse({ key: 'ASF-1' }).success).toBe(true);
    expect(ACTIONS.kill.input.safeParse({ all: true }).success).toBe(true);
    expect(ACTIONS.kill.input.safeParse({ key: 'ASF-1', all: true }).success).toBe(false);
    expect(ACTIONS.kill.input.safeParse({}).success).toBe(false);
  });
});

describe('step output schemas', () => {
  it.each(STEP_KINDS)('%s has a JSON Schema for --json-schema', (kind) => {
    const s = stepOutputJsonSchema(kind);
    expect(s.type).toBe('object');
    expect(s.additionalProperties).toBe(false);
    expect(s).not.toHaveProperty('$schema');
  });
  it('draft brief caps hold', () => {
    const ok = { route: 'direct', title: 't', intent: 'i', acceptance: ['a'], questions: [] };
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse(ok).success).toBe(true);
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse({ ...ok, title: 'x'.repeat(81) }).success).toBe(false);
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse({ ...ok, acceptance: [] }).success).toBe(false);
    expect(STEP_OUTPUT_SCHEMAS.triage.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('events', () => {
  it('refuse free text in data', () => {
    const base = {
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: 'service',
    } as const;
    expect(() => parseLogEntry({ ...base, event: 'factory.resumed', data: {} })).not.toThrow();
    expect(() =>
      parseLogEntry({
        ...base,
        event: 'factory.resumed',
        data: { note: 'free text' } as unknown as Record<string, never>,
      }),
    ).toThrow();
    expect(() =>
      parseLogEntry({ ...base, actor: 'mallory' as 'service', event: 'factory.resumed', data: {} }),
    ).toThrow();
    expect(Object.keys(LOG_EVENTS).length).toBeGreaterThan(10);
  });
});

describe('canonical brief hash', () => {
  it('ignores key order', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}');
    expect(briefSha256({ a: 1, b: 2 })).toBe(briefSha256({ b: 2, a: 1 }));
  });
});

describe('client', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fakeFetch = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/v1/retry')) {
      return new Response(JSON.stringify({ error: { code: 'conflict', message: 'run active', rule: 'run-active' } }), {
        status: 409,
      });
    }
    return new Response(JSON.stringify({ paused: true }), { status: 200 });
  }) as unknown as typeof fetch;

  it('sends the door kind and token, never the Slack pin', async () => {
    const c = createApiClient({
      baseUrl: 'http://127.0.0.1:7461',
      apiToken: 't0k',
      door: { kind: 'slack', pin: { workspaceId: 'T0123', userId: 'U0123' } },
      fetch: fakeFetch,
    });
    await expect(c.pause({})).resolves.toEqual({ paused: true });
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers['x-asf-door']).toBe('slack');
    expect(headers.authorization).toBe('Bearer t0k');
    expect(JSON.stringify(calls[0])).not.toContain('U0123');
  });
  it('refuses an action the door lacks before sending', async () => {
    const c = createApiClient({
      baseUrl: 'http://127.0.0.1:1',
      apiToken: 't',
      door: { kind: 'slack', pin: { workspaceId: 'T0123', userId: 'U0123' } },
      fetch: fakeFetch,
    });
    const n = calls.length;
    await expect(c.retry({ key: 'ASF-1' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(calls.length).toBe(n);
  });
  it('maps error bodies', async () => {
    const c = createApiClient({
      baseUrl: 'http://127.0.0.1:1',
      apiToken: 't',
      door: { kind: 'cli' },
      fetch: fakeFetch,
    });
    const e = await c.retry({ key: 'ASF-1' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ code: 'conflict', rule: 'run-active', status: 409 });
  });
  it('refuses a non-loopback URL', () => {
    expect(() => createApiClient({ baseUrl: 'http://example.com', apiToken: 't', door: { kind: 'cli' } })).toThrow();
  });
});
