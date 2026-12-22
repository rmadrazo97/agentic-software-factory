// Remote MCP door (spec 4, 5): the public listener a normal Claude chat reaches through the tunnel.
// A second loopback HTTP server, bound only when `McpDoorOptions.public` is passed. It is a resource
// server only: the protected-resource metadata of `<url>/mcp` (built from the configured URL, never
// from a request) and `POST /mcp`; no `/session`, no `/authorize`, `/token`, `/register` or consent
// page. Who may call:
//   - a bearer shaped like a GitHub App user token (`ghu_…`); anything else is `malformed`, free (no
//     forge call, no budget). So run tokens (`asfr_`) and retired `asfs.` tokens are never served.
//   - checked by `McpPublicOptions.verifyUser` (the remote door App's client, by name) on this
//     listener's own `OwnerSessions`: own cache, refused list, budget and re-check lane (5.4).
//   - the owner's forge ID on every call; `anyPerson` is never asked.
// What it serves: by default `MCP_PUBLIC_TOOLS` only (`whoami`, `needs_you`, `status`), the
// catalogue's input schemas, the invoker called with `InvokeCaller.remote`, every answer projected by
// `remoteView` (fields only). An action's error is its code alone. P6: the owner's local policy
// (`McpPublicOptions.policy`, read on every list and call) may widen it: `text`, the `/session` read
// tools answering in full (masked); `write`, the run-control tools (fields with `text` off,
// `remoteWriteView`); `ask` with both. `remoteMcpTools` is the only list; `MCP_REMOTE_NEVER_TOOLS`
// are never in it. Limits of 5.4 are kept here, apart from the loopback door's. `door.auth` outcomes
// go to this listener's own hook (`McpPublicOptions.onAuth`).
import { createHash } from 'node:crypto';
import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  ACTIONS,
  type ActionInvoker,
  API_ERROR_CODES,
  ApiError,
  checkPublicHostname,
  type DoorAuthOutcome,
  type InvokeCaller,
  LOOPBACK_HOST,
  MCP_PATH,
  MCP_PROTECTED_RESOURCE_PATH,
  MCP_PUBLIC_CALLS_PER_MINUTE,
  MCP_PUBLIC_HEADERS_TIMEOUT_MS,
  MCP_PUBLIC_MAX_CONNECTIONS,
  MCP_PUBLIC_RECHECK_MAX_TOKENS,
  MCP_PUBLIC_RECHECK_WINDOW_MS,
  MCP_PUBLIC_REQUEST_TIMEOUT_MS,
  MCP_PUBLIC_RESOURCE_NAME,
  MCP_PUBLIC_RETRY_AFTER_S,
  MCP_PUBLIC_TOOLS,
  MCP_PUBLIC_UNAUTHED_PER_MINUTE,
  MCP_PUBLIC_VERIFY_PER_MINUTE,
  MCP_PUBLIC_WRITE_CALLS_PER_MINUTE,
  MCP_REMOTE_WRITE_TOOLS,
  type McpActionName,
  type McpDoorOptions,
  type McpPublicTool,
  type McpRemoteTool,
  type McpRemoteWriteTool,
  maskDeep,
  OPTIONAL_ACTIONS,
  REMOTE_MCP_OFF,
  REMOTE_TOOL_ACTIONS,
  type RemoteMcpPolicy,
  remoteMcpTools,
  remoteView,
  remoteWriteView,
} from '@asf/api';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { type AuthRefusal, OwnerSessions, type Principal } from './authorize.js';
import { invokeCaller } from './calls.js';
import {
  BAD_ORIGIN,
  bearerToken,
  checkRequest,
  type GuardListener,
  type GuardRefusal,
  readJsonBody,
} from './http-guard.js';
import { ASK_DOOR_TOOL, actionTool, annotationsOf, type DoorTool } from './tools.js';

/** Spec 5.2: the only bearer shape the public listener sends to the forge (a GitHub App user token). */
export const PUBLIC_BEARER_RE = /^ghu_[A-Za-z0-9_]{30,251}$/;

const MINUTE_MS = 60_000;
/** Most tokens the per-token call limit tracks at once (only owner tokens reach it). */
const MAX_CALL_KEYS = 64;

/** The catalogue action behind each public tool. */
export const PUBLIC_TOOL_ACTIONS = {
  whoami: 'whoami',
  needs_you: 'needsYou',
  status: 'status',
} as const satisfies Record<McpPublicTool, McpActionName>;

/** The tools a public caller lists by default: the catalogue's names, summaries and input schemas, unchanged. */
export const PUBLIC_DOOR_TOOLS: readonly DoorTool[] = MCP_PUBLIC_TOOLS.map((t) => actionTool(PUBLIC_TOOL_ACTIONS[t]));

/** P6: the listed form of one remote tool (the catalogue's, or the optional `ask`'s), unchanged. */
export function remoteDoorTool(t: McpRemoteTool): DoorTool {
  return t === 'ask' ? ASK_DOOR_TOOL : actionTool(REMOTE_TOOL_ACTIONS[t]);
}

function isPublicTool(name: string): name is McpPublicTool {
  return (MCP_PUBLIC_TOOLS as readonly string[]).includes(name);
}

function isWriteTool(name: string): name is McpRemoteWriteTool {
  return (MCP_REMOTE_WRITE_TOOLS as readonly string[]).includes(name);
}

/** What the public listener serves now: the tools under the policy read once for this list or call. */
export interface RemoteServed {
  policy: RemoteMcpPolicy;
  tools: readonly McpRemoteTool[];
}

/** P6: the policy now (absent or throwing: `REMOTE_MCP_OFF`) and the tools it serves. */
export function remoteServed(d: Pick<PublicDeps, 'policy' | 'askOn'>): RemoteServed {
  let policy: RemoteMcpPolicy = REMOTE_MCP_OFF;
  try {
    const p = d.policy?.();
    if (p) policy = { text: p.text === true, write: p.write === true, mcpDecides: p.mcpDecides === true };
  } catch {
    policy = REMOTE_MCP_OFF;
  }
  let askOn = false;
  try {
    askOn = d.askOn();
  } catch {
    askOn = false;
  }
  return { policy, tools: remoteMcpTools(policy, askOn) };
}

/** A rolling-minute counter: `take` counts one and answers true, or answers false (nothing counted) when full. */
export class MinuteWindow {
  private hits: number[] = [];
  constructor(private readonly max: number) {}
  take(t: number): boolean {
    this.hits = this.hits.filter((at) => t - at < MINUTE_MS && at <= t);
    if (this.hits.length >= this.max) return false;
    this.hits.push(t);
    return true;
  }
}

/** A rolling-minute counter per token, keyed by the token's SHA-256 (never the token). */
export class PerKeyWindow {
  private readonly windows = new Map<string, MinuteWindow>();
  constructor(
    private readonly max: number,
    private readonly maxKeys = MAX_CALL_KEYS,
  ) {}
  take(key: string, t: number): boolean {
    let w = this.windows.get(key);
    if (!w) {
      while (this.windows.size >= this.maxKeys) {
        const oldest = this.windows.keys().next().value;
        if (oldest === undefined) break;
        this.windows.delete(oldest);
      }
      w = new MinuteWindow(this.max);
      this.windows.set(key, w);
    }
    return w.take(t);
  }
  hasKey(key: string): boolean {
    return this.windows.has(key);
  }
}

/** What the public listener runs with, checked once at start. */
export interface PublicDeps {
  /** The configured origin (`https://<host>`, no trailing slash). */
  origin: string;
  issuer: string;
  guard: Extract<GuardListener, { kind: 'public' }>;
  sessions: OwnerSessions;
  invoke: ActionInvoker;
  now: () => Date;
  onAuth: (outcome: DoorAuthOutcome) => void;
  /** 5.4: requests with no bearer or a refused one, all callers. */
  unauthed: MinuteWindow;
  /** 5.4: calls per passing token. */
  calls: PerKeyWindow;
  /** P6: calls of the write tools and `ask` per passing token (`MCP_PUBLIC_WRITE_CALLS_PER_MINUTE`). */
  writes: PerKeyWindow;
  /** P6: `McpPublicOptions.policy`; absent: `REMOTE_MCP_OFF`. */
  policy?: () => RemoteMcpPolicy;
  /** P6: `McpDoorOptions.ask`, served only with both switches and while `askOn`. */
  ask: McpDoorOptions['ask'] | null;
  /** `ask` is wired and on now (`McpDoorOptions.askOn`; absent: on while wired). */
  askOn: () => boolean;
}

function safeHook(f: ((outcome: DoorAuthOutcome) => void) | undefined): (outcome: DoorAuthOutcome) => void {
  return (outcome) => {
    try {
      f?.(outcome);
    } catch {
      // A logging hook never changes the door's answer.
    }
  };
}

/** The configured public URL as a bare https origin of a public host name, or null. */
function publicOrigin(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port !== '' || u.username !== '' || u.password !== '') return null;
  if ((u.pathname !== '/' && u.pathname !== '') || u.search !== '' || u.hash !== '') return null;
  return checkPublicHostname(u.hostname) === null ? u : null;
}

/**
 * Checks `McpDoorOptions.public` and builds the listener's deps; throws (before anything is bound)
 * on any fault. Needs `ownerId` and `invoke`; the port must differ from the loopback door's.
 */
export function publicDeps(opts: McpDoorOptions): PublicDeps | null {
  const pub = opts.public;
  if (pub === undefined) return null;
  const url = publicOrigin(pub.url);
  if (!url) throw new Error('MCP door public url must be an https origin of a public host name');
  if (!Number.isInteger(pub.port) || pub.port < 0 || pub.port > 65535) throw new Error('MCP door public port invalid');
  if (pub.port !== 0 && pub.port === opts.port) throw new Error('MCP door public port is the loopback door port');
  if (!Array.isArray(pub.origins) || !pub.origins.every((o) => typeof o === 'string' && o.length > 0)) {
    throw new Error('MCP door public origins invalid');
  }
  let issuer: URL;
  try {
    issuer = new URL(pub.issuer);
  } catch {
    throw new Error('MCP door public issuer invalid');
  }
  if (issuer.protocol !== 'https:' && !(issuer.protocol === 'http:' && issuer.hostname === LOOPBACK_HOST)) {
    throw new Error('MCP door public issuer must be https (or loopback http, for tests)');
  }
  if (typeof pub.verifyUser !== 'function') throw new Error('MCP door public verifyUser missing');
  const ownerId = opts.ownerId;
  if (ownerId === undefined || !Number.isSafeInteger(ownerId) || ownerId <= 0) {
    throw new Error('MCP door public listener needs the owner ID');
  }
  if (!opts.invoke) throw new Error('MCP door public listener needs the invoker');
  return {
    origin: url.origin,
    issuer: pub.issuer,
    guard: { kind: 'public', host: url.host, origins: [...pub.origins] },
    // Its own instance: own cache, refused list, budget and lane. `anyPerson` is never passed.
    sessions: new OwnerSessions({ verifyUser: pub.verifyUser, ownerId }, opts.now, {
      perMinute: MCP_PUBLIC_VERIFY_PER_MINUTE,
      recheck: { windowMs: MCP_PUBLIC_RECHECK_WINDOW_MS, maxTokens: MCP_PUBLIC_RECHECK_MAX_TOKENS },
    }),
    invoke: opts.invoke,
    now: opts.now,
    onAuth: safeHook(pub.onAuth),
    unauthed: new MinuteWindow(MCP_PUBLIC_UNAUTHED_PER_MINUTE),
    calls: new PerKeyWindow(MCP_PUBLIC_CALLS_PER_MINUTE),
    writes: new PerKeyWindow(MCP_PUBLIC_WRITE_CALLS_PER_MINUTE),
    ...(typeof pub.policy === 'function' ? { policy: pub.policy } : {}),
    ask: opts.ask ?? null,
    askOn: () => !!opts.ask && opts.askOn?.() !== false,
  };
}

/** Spec 4: the metadata of `<url>/mcp`, from config only. */
export function publicResourceMetadata(d: Pick<PublicDeps, 'origin' | 'issuer'>) {
  return {
    resource: `${d.origin}${MCP_PATH}`,
    authorization_servers: [d.issuer],
    bearer_methods_supported: ['header'],
    resource_name: MCP_PUBLIC_RESOURCE_NAME,
  };
}

/**
 * Spec 5.2: the bearer of one public request. No bearer: `no-token`; not `ghu_`-shaped: `malformed`
 * with no forge call and no budget used; otherwise this listener's `OwnerSessions`. A passing caller
 * is the owner, marked `remote`.
 */
export async function identifyPublic(
  token: string | null,
  sessions: OwnerSessions,
): Promise<{ ok: true; principal: Extract<Principal, { kind: 'owner' }> } | { ok: false; refusal: AuthRefusal }> {
  if (token === null) return { ok: false, refusal: { status: 401, code: 'no-token', challenge: 'sign-in' } };
  if (!PUBLIC_BEARER_RE.test(token)) {
    return { ok: false, refusal: { status: 401, code: 'malformed', challenge: 'invalid-token' } };
  }
  const v = await sessions.verify(token);
  return v.ok ? { ok: true, principal: { kind: 'owner', user: v.user, remote: true } } : v;
}

/** The `door.auth` outcome of a public refusal (the loopback door's mapping). */
function outcomeOf(code: AuthRefusal['code']): DoorAuthOutcome {
  switch (code) {
    case 'no-token':
    case 'not-owner':
    case 'unavailable':
      return code;
    default:
      return 'bad-token';
  }
}

function send(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
}

function refuseGuard(res: ServerResponse, r: GuardRefusal): void {
  send(res, r.status, r.message);
}

/** 5.4: over a limit, `refused: unavailable` with `Retry-After`. */
function tooMany(res: ServerResponse): void {
  send(res, 429, 'refused: unavailable', { 'retry-after': String(MCP_PUBLIC_RETRY_AFTER_S) });
}

/** Spec 4: a 401 names the public metadata URL, from config, never from the Host header. */
function refuseAuth(res: ServerResponse, r: AuthRefusal, d: PublicDeps): void {
  const headers: Record<string, string> = {};
  if (r.status === 401) {
    const parts: string[] = [];
    if (r.challenge === 'invalid-token') parts.push('error="invalid_token"');
    parts.push(`resource_metadata="${d.origin}${MCP_PROTECTED_RESOURCE_PATH}${MCP_PATH}"`);
    headers['www-authenticate'] = `Bearer ${parts.join(', ')}`;
  }
  // A full forge budget or a forge outage: tell the client when to try again.
  if (r.status === 503) headers['retry-after'] = String(MCP_PUBLIC_RETRY_AFTER_S);
  send(res, r.status, `refused: ${r.code}`, headers);
}

const ERROR_CODES: ReadonlySet<string> = new Set(API_ERROR_CODES);

function refusedResult(code: 'unavailable' | 'unknown-tool'): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: `refused: ${code}` }] };
}

/** An action's error on the public side: its code alone, never the message (it may hold run text). */
function errorResult(e: ApiError): CallToolResult {
  const code = ERROR_CODES.has(e.code) ? e.code : 'internal';
  return { isError: true, content: [{ type: 'text', text: `error: ${code}` }] };
}

function okResult(value: unknown): CallToolResult {
  const masked = maskDeep(value);
  return {
    content: [{ type: 'text', text: JSON.stringify(masked) }],
    structuredContent: masked as Record<string, unknown>,
  };
}

/** P6, `text` on: an action's error as the loopback door answers it (code, rule, masked message). */
function errorResultWithText(e: ApiError): CallToolResult {
  const body = maskDeep(e.toBody());
  const code = ERROR_CODES.has(body.error.code) ? body.error.code : 'internal';
  const rule = body.error.rule ? ` (${body.error.rule})` : '';
  return {
    isError: true,
    content: [{ type: 'text', text: `error: ${code}${rule}: ${body.error.message}` }],
    structuredContent: body as unknown as Record<string, unknown>,
  };
}

/**
 * Spec 5.3: one public tool call. Any name outside `remoteMcpTools` under the policy now (by default
 * `MCP_PUBLIC_TOOLS`) is `unknown-tool` and calls nothing. The input is parsed with the catalogue's
 * schema; the invoker is called with `InvokeCaller.remote`. With `text` off the answer is
 * `remoteView`'s projection (a write tool's: `remoteWriteView`), masked once more, or `refused:
 * unavailable` when it does not parse, and an error is its code alone. With `text` on (P6) the answer
 * is the catalogue's, parsed with its output schema and masked, as `/session` answers.
 */
export async function callPublicTool(
  principal: Extract<Principal, { kind: 'owner' }>,
  name: string,
  args: unknown,
  d: Pick<PublicDeps, 'invoke' | 'origin'> &
    Partial<Pick<PublicDeps, 'policy' | 'ask' | 'askOn'>> & {
      /** P6: takes one write call from this token's `writes` window; false: over it. Absent: no cap. */
      takeWrite?: () => boolean;
    },
): Promise<CallToolResult> {
  const served = remoteServed({ policy: d.policy, askOn: d.askOn ?? (() => false) });
  if (principal.remote !== true || !(served.tools as readonly string[]).includes(name)) {
    return refusedResult('unknown-tool');
  }
  const tool = name as McpRemoteTool;
  // P6: a tool that changes something has its own, much lower cap; over it nothing is called.
  if ((tool === 'ask' || isWriteTool(tool)) && d.takeWrite && !d.takeWrite()) return refusedResult('unavailable');
  const text = served.policy.text;
  const caller: InvokeCaller = invokeCaller(principal, 'mcp');
  if (caller.remote !== true) return refusedResult('unavailable');
  const fail = (e: unknown): CallToolResult =>
    e instanceof ApiError ? (text ? errorResultWithText(e) : errorResult(e)) : refusedResult('unavailable');

  if (tool === 'ask') {
    // Listed only with `text` and `write` on and `ask` served; its answer is text, masked.
    const ask = d.ask;
    if (!ask || !text) return refusedResult('unavailable');
    const parsed = OPTIONAL_ACTIONS.ask.input.safeParse(args ?? {});
    if (!parsed.success) return { isError: true, content: [{ type: 'text', text: 'error: invalid-input' }] };
    try {
      return okResult(await ask(parsed.data, caller));
    } catch (e) {
      return fail(e);
    }
  }

  const action: McpActionName = REMOTE_TOOL_ACTIONS[tool];
  const parsed = ACTIONS[action].input.safeParse(args ?? {});
  if (!parsed.success) return { isError: true, content: [{ type: 'text', text: 'error: invalid-input' }] };
  // P6: no HTML mock from the internet (the service refuses it too).
  if (tool === 'request' && (parsed.data as { design?: unknown }).design !== undefined) {
    return { isError: true, content: [{ type: 'text', text: 'error: forbidden' }] };
  }
  let output: unknown;
  try {
    output = await d.invoke.call(action, parsed.data as never, caller);
  } catch (e) {
    return fail(e);
  }
  if (text) {
    // As `/session`: the catalogue's answer in full, checked against its output schema, masked.
    const full = ACTIONS[action].output.safeParse(output);
    return full.success ? okResult(full.data) : refusedResult('unavailable');
  }
  if (isPublicTool(tool)) {
    const view = remoteView(tool, output as never, { origin: d.origin });
    return view.ok ? okResult(view.value) : refusedResult('unavailable');
  }
  if (isWriteTool(tool)) {
    const view = remoteWriteView(tool, output);
    return view.ok ? okResult(view.value) : refusedResult('unavailable');
  }
  // `config` is listed only with `text` on; anything else never reaches here.
  return refusedResult('unavailable');
}

function buildPublicServer(
  principal: Extract<Principal, { kind: 'owner' }>,
  d: PublicDeps,
  takeWrite: () => boolean,
): Server {
  const server = new Server({ name: MCP_PUBLIC_RESOURCE_NAME, version: '0.3.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    // P6: the tools the policy serves now (by default `PUBLIC_DOOR_TOOLS`).
    tools: remoteServed(d)
      .tools.map(remoteDoorTool)
      .map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: annotationsOf(t),
      })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) =>
    callPublicTool(principal, req.params.name, req.params.arguments, { ...d, takeWrite }),
  );
  return server;
}

async function handlePublic(req: IncomingMessage, res: ServerResponse, d: PublicDeps): Promise<void> {
  const checked = checkRequest(req, d.guard);
  if (!checked.ok) {
    if (checked.refusal === BAD_ORIGIN) d.onAuth('bad-origin');
    return refuseGuard(res, checked.refusal);
  }
  if (checked.route.kind === 'resource-metadata') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(publicResourceMetadata(d)));
    return;
  }

  const token = bearerToken(req);
  const who = await identifyPublic(token, d.sessions);
  const t = d.now().getTime();
  if (!who.ok) {
    // 5.4: requests with no bearer or a refused one share one budget, all callers together.
    if (!d.unauthed.take(t)) {
      d.onAuth('unavailable');
      return tooMany(res);
    }
    d.onAuth(outcomeOf(who.refusal.code));
    return refuseAuth(res, who.refusal, d);
  }
  // `identifyPublic` passed, so `token` is a `ghu_` string; it is kept only as its SHA-256.
  const key = createHash('sha256')
    .update(token as string, 'utf8')
    .digest('hex');
  if (!d.calls.take(key, t)) {
    d.onAuth('unavailable');
    return tooMany(res);
  }
  d.onAuth('ok');
  const body = await readJsonBody(req);
  if (!body.ok) return refuseGuard(res, body.refusal);
  // One JSON-RPC message per request: a batch would carry many calls past the per-token limit.
  if (body.body === null || typeof body.body !== 'object' || Array.isArray(body.body)) {
    return refuseGuard(res, { status: 400, message: 'one JSON-RPC message per request' });
  }

  const server = buildPublicServer(who.principal, d, () => d.writes.take(key, d.now().getTime()));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body.body);
}

/** A bound public listener. */
export interface PublicListener {
  readonly url: string;
  close(): Promise<void>;
}

/** Binds the public listener on `127.0.0.1:<public.port>` with the 5.4 socket limits. */
export async function startPublicListener(port: number, d: PublicDeps): Promise<PublicListener> {
  // `requireHostHeader: false`: a request with no Host reaches the guard, which refuses it `bad-origin`
  // (and reports it), instead of Node's bare 400. `connectionsCheckingInterval`: Node checks the two
  // timeouts only this often (30 s by default), so a slow request would hold a slot far past 5 s.
  const http: HttpServer = createServer(
    { requireHostHeader: false, connectionsCheckingInterval: 1_000 },
    (req, res) => {
      handlePublic(req, res, d).catch(() => {
        if (!res.headersSent) refuseGuard(res, { status: 400, message: 'bad request' });
        else res.destroy();
      });
    },
  );
  http.maxConnections = MCP_PUBLIC_MAX_CONNECTIONS;
  http.headersTimeout = MCP_PUBLIC_HEADERS_TIMEOUT_MS;
  http.requestTimeout = MCP_PUBLIC_REQUEST_TIMEOUT_MS;
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen({ host: LOOPBACK_HOST, port, exclusive: true }, () => {
      http.off('error', reject);
      resolve();
    });
  });
  const addr = http.address() as AddressInfo;
  if (addr.address !== LOOPBACK_HOST) {
    http.close();
    throw new Error('MCP door public listener is not bound to loopback');
  }
  return {
    url: `http://${LOOPBACK_HOST}:${addr.port}${MCP_PATH}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        http.close((err) => (err ? reject(err) : resolve()));
        http.closeAllConnections();
      }),
  };
}
