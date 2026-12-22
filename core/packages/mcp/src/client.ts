// The reference MCP client: the official SDK client calling the door the way `claude` does
// (streamable HTTP, `Authorization: Bearer <token>`), and the SDK's OAuth flow for signing in with
// a pre-registered client ID. Tests and e2e use it; it is not a door.
import {
  type ApiErrorBody,
  ApiErrorBodySchema,
  GET_STEP_INPUT_TOOL,
  type McpFault,
  type McpRefusal,
  type RaiseRefusal,
  type SandboxToolRefusal,
  type StepInput,
  StepInputSchema,
} from '@asf/api';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';

/**
 * Remote MCP door: how the client reaches the network. Absent: the global `fetch`. Tests pass one
 * that stands in for the tunnel (the public https URL to the loopback listener, with its Host).
 */
export type DoorFetch = FetchLike;

/**
 * v0.5: a `raise` call may also be refused with a `RaiseRefusal` code (the sink's answer); v0.6: a
 * sandbox tool call with a `SandboxToolRefusal` code.
 */
export type DoorRefusalCode = McpRefusal | McpFault | RaiseRefusal | SandboxToolRefusal | 'unknown-tool' | 'unknown';

/** A tool call's outcome: the value, the door's refusal, or the action's `ApiError` body. */
export type ToolCallResult =
  | { ok: true; value: unknown }
  | { ok: false; refusal: DoorRefusalCode }
  | { ok: false; error: ApiErrorBody };

export interface ListedTool {
  name: string;
  inputSchema: Record<string, unknown>;
  readOnlyHint: boolean | undefined;
}

const REFUSED_RE = /refused: ([a-z-]+)/;

function refusalOf(text: string): DoorRefusalCode {
  const m = REFUSED_RE.exec(text);
  return m ? (m[1] as DoorRefusalCode) : 'unknown';
}

async function withClient<T>(
  url: string,
  token: string | null,
  f: (c: Client) => Promise<T>,
  fetch?: DoorFetch,
): Promise<T> {
  const headers: Record<string, string> = token === null ? {} : { authorization: `Bearer ${token}` };
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers },
    ...(fetch ? { fetch } : {}),
  });
  const client = new Client({ name: 'asf-reference-client', version: '0.3.0' });
  await client.connect(transport);
  try {
    return await f(client);
  } finally {
    await client.close();
  }
}

/** Lists the tools `token` sees at `url` (`/mcp` or `/session`); a refused request throws. */
export async function listDoorTools(i: {
  url: string;
  token: string | null;
  fetch?: DoorFetch;
}): Promise<ListedTool[]> {
  return withClient(
    i.url,
    i.token,
    async (c) => {
      const { tools } = await c.listTools();
      return tools.map((t) => ({
        name: t.name,
        inputSchema: t.inputSchema as Record<string, unknown>,
        readOnlyHint: t.annotations?.readOnlyHint,
      }));
    },
    i.fetch,
  );
}

/** Connects, calls one tool and disconnects. A request the door refused reads as its refusal code. */
export async function callDoorTool(i: {
  url: string;
  token: string | null;
  name: string;
  args?: Record<string, unknown>;
  fetch?: DoorFetch;
}): Promise<ToolCallResult> {
  try {
    return await withClient(
      i.url,
      i.token,
      async (c) => {
        const r = await c.callTool({ name: i.name, arguments: i.args ?? {} });
        const first = (r.content as { type: string; text?: string }[] | undefined)?.[0];
        const text = first?.type === 'text' ? (first.text ?? '') : '';
        if (!r.isError) return { ok: true as const, value: JSON.parse(text) as unknown };
        const body = ApiErrorBodySchema.safeParse(r.structuredContent);
        if (body.success) return { ok: false as const, error: body.data };
        return { ok: false as const, refusal: refusalOf(text) };
      },
      i.fetch,
    );
  } catch (e) {
    // A refusal before any tool ran (HTTP 401/403/503) carries `refused: <code>` in its message.
    return { ok: false, refusal: refusalOf(e instanceof Error ? e.message : '') };
  }
}

export type ReadStepInputResult = { ok: true; input: StepInput } | { ok: false; refusal: DoorRefusalCode };

/** Calls `get_step_input` once (with `key` for an owner session). */
export async function readStepInput(i: {
  url: string;
  token: string | null;
  key?: string;
}): Promise<ReadStepInputResult> {
  const r = await callDoorTool({
    url: i.url,
    token: i.token,
    name: GET_STEP_INPUT_TOOL,
    args: i.key === undefined ? {} : { key: i.key },
  });
  if (r.ok) {
    const parsed = StepInputSchema.safeParse(r.value);
    return parsed.success ? { ok: true, input: parsed.data } : { ok: false, refusal: 'unknown' };
  }
  return { ok: false, refusal: 'refusal' in r ? r.refusal : 'unknown' };
}

export interface SignInOptions {
  /** The door URL the agent is configured with (`/mcp` or `/session`). */
  url: string;
  /** The App's pre-registered OAuth client ID. */
  clientId: string;
  /**
   * Remote MCP door: the App's client secret, sent to the token endpoint only, as a confidential
   * client (claude.ai's "your own OAuth client"; GitHub issues no App user token without it).
   * Absent: a public client with PKCE alone, as `claude` signs in at the loopback door.
   */
  clientSecret?: string;
  /** Remote MCP door: how the client reaches the door and the issuer (default: the global `fetch`). */
  fetch?: DoorFetch;
  /** A loopback redirect URI (RFC 8252). */
  redirectUrl: string;
  /** The person's browser: opens the authorization URL and returns the `code` it was redirected with. */
  browse: (authorizationUrl: URL) => Promise<string>;
}

/**
 * Signs in the way an agent does: discovers the door's protected-resource metadata, then the
 * authorization server it names, runs PKCE with the pre-registered client ID, and returns the
 * access token. The door is only the resource: it serves the metadata and issues nothing.
 */
export async function signInToDoor(o: SignInOptions): Promise<string> {
  let tokens: OAuthTokens | undefined;
  let verifier = '';
  let code: string | undefined;
  const provider: OAuthClientProvider = {
    get redirectUrl() {
      return o.redirectUrl;
    },
    get clientMetadata() {
      return {
        client_name: 'asf-reference-client',
        redirect_uris: [o.redirectUrl],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: o.clientSecret === undefined ? 'none' : 'client_secret_post',
      };
    },
    clientInformation: (): OAuthClientInformationMixed =>
      o.clientSecret === undefined
        ? { client_id: o.clientId }
        : { client_id: o.clientId, client_secret: o.clientSecret },
    tokens: () => tokens,
    saveTokens: (t) => {
      tokens = t;
    },
    redirectToAuthorization: async (u) => {
      code = await o.browse(u);
    },
    saveCodeVerifier: (v) => {
      verifier = v;
    },
    codeVerifier: () => verifier,
  };
  const fetchFn = o.fetch ? { fetchFn: o.fetch } : {};
  const first = await auth(provider, { serverUrl: o.url, ...fetchFn });
  if (first !== 'REDIRECT' || code === undefined) throw new Error('sign-in did not reach the authorization server');
  const second = await auth(provider, { serverUrl: o.url, authorizationCode: code, ...fetchFn });
  const t = tokens as OAuthTokens | undefined;
  if (second !== 'AUTHORIZED' || !t) throw new Error('sign-in failed');
  return t.access_token;
}
