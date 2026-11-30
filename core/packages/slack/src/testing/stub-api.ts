// A stub of the loopback API made from the catalogue, served through an injected `fetch` (no
// socket). It checks the bearer token and the door header, validates each body with the action's
// input schema and each canned answer with its output schema, and records every call. Test code only.
import {
  ACTIONS,
  type ActionInput,
  type ActionOutput,
  ApiError,
  createApiClient,
  DOOR_HEADER,
  HTTP_ACTION_NAMES,
  type HttpActionName,
} from '@asf/api';
import type { SlackApi } from '../door.js';
import { PIN } from './fake-slack.js';

export const API_TOKEN = 'asf-api-token-for-tests-0123456789';
export const BASE_URL = 'http://127.0.0.1:7461';

export type StubHandler<N extends HttpActionName> = (
  input: ActionInput<N>,
  n: number,
) => ActionOutput<N> | Promise<ActionOutput<N>>;

export interface StubCall {
  name: HttpActionName;
  body: unknown;
  door: string | null;
}

export interface StubApi {
  fetch: typeof fetch;
  calls: StubCall[];
  on<N extends HttpActionName>(name: N, h: StubHandler<N>): void;
  /** Every call fails at the transport (the service is down) while true. */
  down: boolean;
  callsOf(name: HttpActionName): StubCall[];
  client(): SlackApi;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export function createStubApi(): StubApi {
  const handlers = new Map<HttpActionName, StubHandler<HttpActionName>>();
  const counts = new Map<HttpActionName, number>();
  const calls: StubCall[] = [];
  const byPath = new Map<string, HttpActionName>(HTTP_ACTION_NAMES.map((n) => [ACTIONS[n].path as string, n]));

  const stub: StubApi = {
    calls,
    down: false,
    on(name, h) {
      handlers.set(name, h as unknown as StubHandler<HttpActionName>);
    },
    callsOf: (name) => calls.filter((c) => c.name === name),
    client: () =>
      createApiClient({ baseUrl: BASE_URL, apiToken: API_TOKEN, door: { kind: 'slack', pin: PIN }, fetch: stub.fetch }),
    fetch: async (input, init) => {
      if (stub.down) throw new TypeError('fetch failed');
      const url = new URL(input instanceof Request ? input.url : String(input));
      const headers = new Headers(init?.headers);
      const name = byPath.get(url.pathname);
      if (init?.method !== 'POST' || !name) return json(404, new ApiError('not-found', 'no such action').toBody());
      if (headers.get('authorization') !== `Bearer ${API_TOKEN}`) {
        return json(401, new ApiError('unauthorized', 'bad API token').toBody());
      }
      let body: unknown;
      try {
        body = JSON.parse(String(init.body));
      } catch {
        return json(400, new ApiError('invalid-input', 'not JSON').toBody());
      }
      const door = headers.get(DOOR_HEADER);
      calls.push({ name, body, door });
      if (door !== 'slack' || !(ACTIONS[name].doors as readonly string[]).includes(door)) {
        return json(403, new ApiError('forbidden', 'door does not hold the action', 'door').toBody());
      }
      const parsed = ACTIONS[name].input.safeParse(body);
      if (!parsed.success) return json(400, new ApiError('invalid-input', 'bad input').toBody());
      const h = handlers.get(name);
      if (!h) return json(500, new ApiError('internal', `stub has no handler for ${name}`).toBody());
      const n = (counts.get(name) ?? 0) + 1;
      counts.set(name, n);
      try {
        const out = await h(parsed.data as never, n);
        // The stub must answer only what the real service may answer.
        return json(200, ACTIONS[name].output.parse(out));
      } catch (e) {
        if (e instanceof ApiError) return json(e.status, e.toBody());
        throw e;
      }
    },
  };
  return stub;
}
