// Typed client of the loopback API, used by every HTTP door (CLI, Slack). It sends the door
// kind for the logs, never the Slack pin; the service ignores that header and knows the door by
// the API token (each door has its own: review m2). Inputs are validated before sending and outputs after receiving,
// so a door renders only fields the catalogue declares.
import { ACTIONS, type ActionInput, type ActionOutput, HTTP_ACTION_NAMES, type HttpActionName } from './actions.js';
import type { DoorIdentity } from './door.js';
import { DOOR_HEADER, USER_TOKEN_HEADER } from './door.js';
import { ApiError, ApiErrorBodySchema } from './errors.js';

export interface ApiClientOptions {
  /** e.g. `http://127.0.0.1:7461`. Must be a loopback URL (refused otherwise). */
  baseUrl: string;
  /** This door's API bearer token (`LOCAL_FILES.apiToken` for the CLI, `slackApiToken` for Slack). */
  apiToken: string;
  door: Exclude<DoorIdentity, { kind: 'mcp' }>;
  /** Injected for tests; defaults to global `fetch`. */
  fetch?: typeof fetch;
  /** Per-call timeout; default 30 s. */
  timeoutMs?: number;
  /**
   * v0.8 (3.5): the person's forge user token, sent as `USER_TOKEN_HEADER` on every call so the
   * service acts as that person at their level. Absent: the call is the API token's (the owner's).
   */
  userToken?: string;
}

export type ApiClient = {
  [N in HttpActionName]: (input: ActionInput<N>) => Promise<ActionOutput<N>>;
} & {
  call<N extends HttpActionName>(name: N, input: ActionInput<N>): Promise<ActionOutput<N>>;
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function createApiClient(o: ApiClientOptions): ApiClient {
  const base = new URL(o.baseUrl);
  if (base.protocol !== 'http:' || !LOOPBACK_HOSTS.has(base.hostname)) {
    throw new ApiError('invalid-input', 'the API URL must be http on loopback');
  }
  const doFetch = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 30_000;

  async function call<N extends HttpActionName>(name: N, input: ActionInput<N>): Promise<ActionOutput<N>> {
    const def = ACTIONS[name];
    if (!(def.doors as readonly string[]).includes(o.door.kind)) {
      throw new ApiError('forbidden', `the ${o.door.kind} door does not hold ${name}`, 'door');
    }
    const body = def.input.parse(input);
    const res = await doFetch(new URL(def.path as string, base), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${o.apiToken}`,
        [DOOR_HEADER]: o.door.kind,
        ...(o.userToken ? { [USER_TOKEN_HEADER]: o.userToken } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = ApiErrorBodySchema.safeParse(json);
      if (parsed.success) {
        const e = parsed.data.error;
        throw new ApiError(e.code, e.message, e.rule, res.status);
      }
      throw new ApiError('internal', `unexpected answer ${res.status}`, undefined, res.status);
    }
    return def.output.parse(json) as ActionOutput<N>;
  }

  const client = { call } as Record<string, unknown>;
  for (const n of HTTP_ACTION_NAMES) client[n] = (input: never) => call(n, input);
  return client as ApiClient;
}
