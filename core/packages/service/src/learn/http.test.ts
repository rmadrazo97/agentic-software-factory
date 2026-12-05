// AU-17: the `learnSuggestions` optional action over HTTP. Off (the applied policy has no
// `learn: true`) its route answers exactly as an unbound one, before any handler or check (X-1: the
// served surface is the default install's); on, the CLI door reads the suggestions.
import { ACTIONS, HTTP_ACTION_NAMES, type HttpActionName } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceLogger } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';

const TOKEN = 'T'.repeat(48);
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

let api: HttpApi | null = null;
afterEach(async () => {
  await api?.close();
  api = null;
});

async function start(on: { value: boolean }) {
  let calls = 0;
  api = createHttpApi({
    apiToken: TOKEN,
    owner: { login: 'octo', id: 4242 },
    log: quiet,
    optional: {
      learnSuggestions: async () => {
        calls += 1;
        return { suggestions: [] };
      },
    },
    learnOn: () => on.value,
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async () => ({}) as never;
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  const url = await api.listen(0);
  const post = async (path: string, body: unknown, token = TOKEN) => {
    const r = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: r.status, text: await r.text() };
  };
  return { post, calls: () => calls };
}

describe('AU-17 learnSuggestions (http)', () => {
  it('off: answers byte for byte as an unbound route, for any body or door, and reaches no handler', async () => {
    const on = { value: false };
    const { post, calls } = await start(on);
    const unbound = await post('/v1/no-such-action', {});
    expect(unbound.status).toBe(404);
    expect(await post('/v1/learn/suggestions', {})).toEqual(unbound);
    expect(await post('/v1/learn/suggestions', { app: 'x', junk: true })).toEqual(unbound);
    expect(calls()).toBe(0);
    expect(Object.values(ACTIONS).map((a) => a.path as string)).not.toContain('/v1/learn/suggestions');
  });

  it('on: the CLI door reads the suggestions; the switch is read on every call', async () => {
    const on = { value: true };
    const { post, calls } = await start(on);
    const r = await post('/v1/learn/suggestions', {});
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual({ suggestions: [] });
    expect(calls()).toBe(1);
    on.value = false;
    expect((await post('/v1/learn/suggestions', {})).status).toBe(404);
    expect(calls()).toBe(1);
  });
});
