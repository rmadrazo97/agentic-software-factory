// v1.x CHT (wave 2 wiring): the team door's port to the service (`@asf/chat-team`'s `TeamApi`) over
// the loopback API, with the team door's own API token (`LOCAL_FILES.slackTeamApiToken`;
// fix-cht-shd: it reaches the team routes and the link actions only, never an owner action). Every
// call names the chat account it acts for (`chatUser`); the service resolves it to the linked
// person, refuses an unlinked one (`forbidden`, rule `unlinked`) and acts at that
// person's level. Inputs are checked before sending and outputs after receiving, with the
// catalogue's schemas (the door renders declared fields only).
import {
  API_ERROR_STATUS,
  ApiError,
  ApiErrorBodySchema,
  DOOR_HEADER,
  LOOPBACK_HOST,
  OPTIONAL_ACTIONS,
  TEAM_CHAT_ACTIONS,
} from '@asf/api';
import type { TeamApi } from '@asf/chat-team';

export interface TeamApiClientOptions {
  baseUrl: string;
  /** The team door's own API token (`LOCAL_FILES.slackTeamApiToken`). */
  apiToken: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

interface Def {
  path: string | null;
  input: { parse(v: unknown): unknown };
  output: { parse(v: unknown): unknown };
}

const LOOPBACK = new Set([LOOPBACK_HOST, 'localhost', '[::1]']);

export function createTeamApiClient(o: TeamApiClientOptions): TeamApi {
  const base = new URL(o.baseUrl);
  if (base.protocol !== 'http:' || !LOOPBACK.has(base.hostname)) {
    throw new ApiError('invalid-input', 'the API URL must be http on loopback');
  }
  const doFetch = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 120_000;
  async function post(def: Def, input: unknown): Promise<unknown> {
    const body = def.input.parse(input);
    const res = await doFetch(new URL(def.path as string, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${o.apiToken}`, [DOOR_HEADER]: 'slack' },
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
      throw new ApiError(res.status === API_ERROR_STATUS.unavailable ? 'unavailable' : 'internal', 'unexpected answer');
    }
    return def.output.parse(json);
  }
  return {
    async whoami(as) {
      return (await post(OPTIONAL_ACTIONS.chatWhoami, { chatUser: as.chatUser })) as { linked: boolean };
    },
    async linkCode(as, shown) {
      const r = (await post(OPTIONAL_ACTIONS.chatLinkCode, { chatUser: as.chatUser, shown })) as {
        code: string;
        expiresAt: string;
      };
      return { code: r.code, expiresAt: new Date(r.expiresAt) };
    },
    async unlink(as) {
      return (await post(OPTIONAL_ACTIONS.chatUnlink, { chatUser: as.chatUser })) as { unlinked: boolean };
    },
    async request(as, input) {
      return (await post(TEAM_CHAT_ACTIONS.request, {
        chatUser: as.chatUser,
        text: input.text,
        ...(input.app === null ? {} : { app: input.app }),
      })) as { key: string };
    },
    async status(as, input) {
      return (await post(TEAM_CHAT_ACTIONS.status, {
        chatUser: as.chatUser,
        ...(input.key === null ? {} : { key: input.key }),
      })) as Awaited<ReturnType<TeamApi['status']>>;
    },
    async needsYou(as) {
      return (await post(TEAM_CHAT_ACTIONS.needsYou, { chatUser: as.chatUser })) as Awaited<
        ReturnType<TeamApi['needsYou']>
      >;
    },
    async ask(as, input) {
      return (await post(TEAM_CHAT_ACTIONS.ask, { chatUser: as.chatUser, question: input.question })) as Awaited<
        ReturnType<TeamApi['ask']>
      >;
    },
  };
}
