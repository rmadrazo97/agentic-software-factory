// The MCP door (v0.1 §10, v0.3 §3.6): a loopback HTTP server on the official MCP SDK's
// streamable HTTP transport in stateless JSON mode. One MCP server and transport per request,
// so a bearer is bound to exactly the request that carried it, and the owner check runs on every
// call. Two endpoints: `/mcp` (step runs with a run token; the owner's agent with an OAuth bearer)
// and `/session` (the launcher's session: read-only tools only). The door is a resource server
// only: it serves RFC 9728 metadata naming the authorization server and never issues a token.
// Remote MCP door (spec 4, 5): with `McpDoorOptions.public` a second loopback listener serves the
// public side (`public.ts`); without it nothing here changes and no second port is bound.
import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type ActionInvoker,
  API_ERROR_CODES,
  type DoorAuthOutcome,
  hashRunToken,
  isRaiseStepKind,
  LOOPBACK_HOST,
  MCP_FAULTS,
  MCP_PATH,
  MCP_PROTECTED_RESOURCE_PATH,
  MCP_REFUSALS,
  type McpDoor,
  type McpDoorOptions,
  type McpOAuthOptions,
  type McpRunCall,
  RAISE_REFUSALS,
  S3_DEFAULT_MCP_AUTH_MODE,
  SANDBOX_TOOL_REFUSALS,
  SANDBOX_TOOLS,
  type SandboxToolName,
} from '@asf/api';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { type AuthRefusal, identify, OwnerSessions, type Principal, readRunInput } from './authorize.js';
import { type CallDeps, callTool } from './calls.js';
import {
  BAD_ORIGIN,
  bearerToken,
  checkRequest,
  ENDPOINT_PATHS,
  type GuardListener,
  type GuardRefusal,
  type McpEndpoint,
  readJsonBody,
} from './http-guard.js';
import { type PublicListener, publicDeps, startPublicListener } from './public.js';
import { isSandboxToolName, kindMayCall, sinkServes } from './sandbox.js';
import { annotationsOf, type DoorTool, findTool, RAISE_DOOR_TOOL, sandboxDoorTool, toolsFor } from './tools.js';

export const MCP_SERVER_INFO = { name: 'asf-factory', version: '0.3.0' } as const;

/** What the door was started with, checked once. */
interface DoorDeps extends CallDeps {
  sessions: OwnerSessions | null;
  oauth: McpOAuthOptions | null;
  /** `McpDoorOptions.onAuth`, made safe: it never throws into a request. */
  onAuth: (outcome: DoorAuthOutcome) => void;
  /** `McpDoorOptions.onRunCall`, made safe (`safeOnRunCall`). */
  onRunCall: (call: McpRunCall) => void;
  /** The loopback guard; refuses proxy headers while the public listener is configured (spec 5.1). */
  guard: GuardListener;
}

/** The door as started; `publicUrl` only while the public listener is bound (`McpDoorOptions.public`). */
export interface McpDoorHandle extends McpDoor {
  readonly publicUrl?: string;
}

/** The `door.auth` outcome of a bearer refusal (request V3-5). */
export function authOutcome(code: AuthRefusal['code']): DoorAuthOutcome {
  switch (code) {
    case 'no-token':
    case 'not-owner':
    case 'session-token-retired':
    case 'unavailable':
      return code;
    default:
      // `malformed`, `expired` and any other token fault: the bearer was not accepted.
      return 'bad-token';
  }
}

function safeOnAuth(f: McpDoorOptions['onAuth']): (outcome: DoorAuthOutcome) => void {
  return (outcome) => {
    try {
      f?.(outcome);
    } catch {
      // A logging hook never changes the door's answer.
    }
  };
}

/**
 * `McpDoorOptions.onRunCall`, made safe: run in a microtask, so the answer never waits on it, and a
 * throw or a rejection is ignored (a logging hook never changes the door's answer).
 */
function safeOnRunCall(f: McpDoorOptions['onRunCall']): (call: McpRunCall) => void {
  if (!f) return () => undefined;
  return (call) => {
    queueMicrotask(() => {
      try {
        const r: unknown = f(call);
        // A hook typed `void` may still be async: its rejection is not the door's.
        if (r instanceof Promise) r.catch(() => undefined);
      } catch {
        // Ignored, as above.
      }
    });
  };
}

/** Issue #12: the codes a run-call log may carry; any other text in a result is not logged. */
const RUN_CALL_REFUSALS: ReadonlySet<string> = new Set([
  ...MCP_REFUSALS,
  ...MCP_FAULTS,
  ...SANDBOX_TOOL_REFUSALS,
  ...RAISE_REFUSALS,
  'unknown-tool',
]);
const RUN_CALL_ERRORS: ReadonlySet<string> = new Set(API_ERROR_CODES);

/**
 * Issue #12: a run token's call as fixed fields: `tool` the served tool's name (`unknown` for none),
 * the outcome from the result's error flag, and the code from the result's own `refused: <code>` or
 * `error: <code>` prefix when the door knows it. Nothing else of the result, nor the arguments.
 */
export function runCallOf(tool: string | null, result: CallToolResult, stepId: string | null): McpRunCall {
  const name = tool ?? 'unknown';
  if (result.isError !== true) return { tool: name, outcome: 'ok', code: null, stepId };
  const first = result.content?.[0];
  const text = first && first.type === 'text' ? first.text : '';
  const refused = /^refused: ([a-z-]{1,40})$/.exec(text)?.[1];
  if (refused !== undefined) {
    return { tool: name, outcome: 'refused', code: RUN_CALL_REFUSALS.has(refused) ? refused : null, stepId };
  }
  const error = /^error: ([a-z-]{1,40})[ :]/.exec(text)?.[1];
  return {
    tool: name,
    outcome: 'error',
    code: error !== undefined && RUN_CALL_ERRORS.has(error) ? error : null,
    stepId,
  };
}

/** The step a run token's call is for, read from the source before the call (never throws). */
function runStepId(token: string, deps: DoorDeps): string | null {
  try {
    const id = deps.source.stepIdFor?.(hashRunToken(token));
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

/** RFC 9728 metadata of one endpoint; the resource is the URL the client reached it by. */
export function protectedResourceMetadata(host: string, endpoint: McpEndpoint, oauth: McpOAuthOptions) {
  return {
    resource: `http://${host}${ENDPOINT_PATHS[endpoint]}`,
    authorization_servers: [oauth.issuer],
    bearer_methods_supported: ['header'],
    resource_name: MCP_SERVER_INFO.name,
  };
}

function metadataUrl(host: string, endpoint: McpEndpoint): string {
  return `http://${host}${MCP_PROTECTED_RESOURCE_PATH}${ENDPOINT_PATHS[endpoint]}`;
}

function sendRefusal(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
}

function refuseGuard(res: ServerResponse, r: GuardRefusal): void {
  sendRefusal(res, r.status, r.message);
}

/** A 401 always names the scheme (RFC 6750 §3); with OAuth on it also names the metadata (RFC 9728 §5.1). */
function refuseAuth(res: ServerResponse, r: AuthRefusal, host: string, endpoint: McpEndpoint, deps: DoorDeps): void {
  const headers: Record<string, string> = {};
  if (r.status === 401) {
    const parts: string[] = [];
    if (r.challenge === 'invalid-token') parts.push('error="invalid_token"');
    if (deps.oauth) parts.push(`resource_metadata="${metadataUrl(host, endpoint)}"`);
    headers['www-authenticate'] = parts.length ? `Bearer ${parts.join(', ')}` : 'Bearer';
  }
  sendRefusal(res, r.status, `refused: ${r.code}`, headers);
}

type RunPrincipal = Extract<Principal, { kind: 'run' }>;

/** v0.5: whether `raise` is served to this caller at all (a run token on `/mcp`, a sink wired). */
function raiseServed(principal: Principal, endpoint: McpEndpoint, deps: DoorDeps): principal is RunPrincipal {
  return principal.kind === 'run' && endpoint === 'mcp' && !!deps.raises;
}

/** v0.6: whether the sandbox tools are served to this caller at all (a run token on `/mcp`, a sink wired). */
function sandboxServed(principal: Principal, endpoint: McpEndpoint, deps: DoorDeps): principal is RunPrincipal {
  return principal.kind === 'run' && endpoint === 'mcp' && !!deps.tools;
}

/**
 * What a run token's listing adds, from one read of its step: `raise` while the step is a running
 * `build` or `fix` step, and the kind's sandbox tools. Any failure of the source adds nothing.
 * v0.7 (3.5, inv-69): the sandbox tools only for a step the sink serves (`sinkServes`): on the
 * `sandbox` harness host the listing is `get_step_input` and, where allowed, `raise`.
 */
async function runExtras(
  principal: Principal,
  endpoint: McpEndpoint,
  deps: DoorDeps,
): Promise<{ mayRaise: boolean; sandbox: SandboxToolName[] }> {
  const none = { mayRaise: false, sandbox: [] };
  const raise = raiseServed(principal, endpoint, deps);
  const sandbox = sandboxServed(principal, endpoint, deps);
  if (principal.kind !== 'run' || (!raise && !sandbox)) return none;
  const r = await readRunInput(principal.token, deps.source);
  if (!r.ok) return none;
  const served = sandbox && !!deps.tools && (await sinkServes(deps.tools, hashRunToken(principal.token)));
  return {
    mayRaise: raise && isRaiseStepKind(r.input.kind),
    sandbox: served ? SANDBOX_TOOLS.filter((t) => kindMayCall(r.input.kind, t)) : [],
  };
}

/** `ask` is wired, and on now (the pinned core pack holds its agent). */
function askServed(deps: DoorDeps): boolean {
  return !!deps.ask && deps.askOn?.() !== false;
}

/** plan-ofs WP7c: `settingsPropose` is wired, and served now (the applied tree is OFS). */
function settingsServed(deps: DoorDeps): boolean {
  return !!deps.settingsPropose && deps.settingsOn?.() === true;
}

/** plan-ofs WP7b: `operations` is wired, and on now (the applied tree is OFS). */
function operationsServed(deps: DoorDeps): boolean {
  return !!deps.operations && deps.operationsOn?.() === true;
}

/** Decision 93: `slots` is wired (the service serves it with more than one sandbox slot). */
function slotsServed(deps: DoorDeps): boolean {
  return !!deps.slots;
}

/** The tool a call names. `raise` and the sandbox tools check the step themselves, so they are not "unknown". */
function calledTool(
  principal: Principal,
  endpoint: McpEndpoint,
  deps: DoorDeps,
  tools: readonly DoorTool[],
  name: string,
): DoorTool | null {
  if (raiseServed(principal, endpoint, deps) && name === RAISE_DOOR_TOOL.name) return RAISE_DOOR_TOOL;
  if (sandboxServed(principal, endpoint, deps) && isSandboxToolName(name)) return sandboxDoorTool(name);
  return findTool(tools, name);
}

function buildServer(principal: Principal, endpoint: McpEndpoint, deps: DoorDeps): Server {
  const tools = toolsFor(
    principal,
    endpoint,
    deps.invoke,
    false,
    [],
    askServed(deps),
    operationsServed(deps),
    settingsServed(deps),
    slotsServed(deps),
  );
  const server = new Server(MCP_SERVER_INFO, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    // `raise` and the sandbox tools are listed only while the token's step is running and may call them.
    const extra = await runExtras(principal, endpoint, deps);
    const listed =
      extra.mayRaise || extra.sandbox.length > 0
        ? toolsFor(
            principal,
            endpoint,
            deps.invoke,
            extra.mayRaise,
            extra.sandbox,
            askServed(deps),
            operationsServed(deps),
            settingsServed(deps),
            slotsServed(deps),
          )
        : tools;
    return {
      tools: listed.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: annotationsOf(t),
      })),
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = calledTool(principal, endpoint, deps, tools, req.params.name);
    // Issue #12: a run token's call is told to `onRunCall` (the tool, outcome and step only).
    const stepId = principal.kind === 'run' ? runStepId(principal.token, deps) : null;
    let result: CallToolResult | null = null;
    try {
      result = tool
        ? await callTool(principal, tool, req.params.arguments, deps, endpoint)
        : { isError: true, content: [{ type: 'text' as const, text: 'refused: unknown-tool' }] };
      return result;
    } finally {
      // A call that threw is logged too, as an `error` with no code.
      if (principal.kind === 'run') {
        const name = tool?.name ?? null;
        deps.onRunCall(
          result ? runCallOf(name, result, stepId) : { tool: name ?? 'unknown', outcome: 'error', code: null, stepId },
        );
      }
    }
  });
  return server;
}

async function handle(req: IncomingMessage, res: ServerResponse, deps: DoorDeps): Promise<void> {
  const checked = checkRequest(req, deps.guard);
  if (!checked.ok) {
    if (checked.refusal === BAD_ORIGIN) deps.onAuth('bad-origin');
    return refuseGuard(res, checked.refusal);
  }
  const { route } = checked;
  // `checkRequest` has checked the Host is loopback.
  const host = req.headers.host as string;

  if (route.kind === 'resource-metadata') {
    if (!deps.oauth) return refuseGuard(res, { status: 404, message: 'not found' });
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(protectedResourceMetadata(host, route.endpoint, deps.oauth)));
    return;
  }

  const who = await identify(bearerToken(req), route.endpoint, deps.sessions);
  if (!who.ok) {
    deps.onAuth(authOutcome(who.refusal.code));
    return refuseAuth(res, who.refusal, host, route.endpoint, deps);
  }
  // A run token's step is logged already; only owner sessions are reported (`door.auth`).
  if (who.principal.kind === 'owner') deps.onAuth('ok');
  const body = await readJsonBody(req);
  if (!body.ok) return refuseGuard(res, body.refusal);

  const server = buildServer(who.principal, route.endpoint, deps);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body.body);
}

/**
 * OAuth is on only with all of `verifyUser`, `ownerId` and `oauth`; with any one missing every
 * OAuth bearer is refused (closed). Spike S3-2 has not run: only `direct` is built.
 */
function oauthDeps(opts: McpDoorOptions): { sessions: OwnerSessions | null; oauth: McpOAuthOptions | null } {
  if (!opts.verifyUser || opts.ownerId === undefined || !opts.oauth) return { sessions: null, oauth: null };
  const mode = opts.oauth.mode ?? S3_DEFAULT_MCP_AUTH_MODE;
  if (mode !== 'direct') throw new Error('MCP door OAuth mode proxy is not built (spike S3-2 has not run)');
  if (!Number.isSafeInteger(opts.ownerId) || opts.ownerId <= 0) throw new Error('MCP door owner ID invalid');
  let issuer: URL;
  try {
    issuer = new URL(opts.oauth.issuer);
  } catch {
    throw new Error('MCP door OAuth issuer invalid');
  }
  if (issuer.protocol !== 'https:' && !(issuer.protocol === 'http:' && issuer.hostname === LOOPBACK_HOST)) {
    throw new Error('MCP door OAuth issuer must be https (or loopback http, for tests)');
  }
  return {
    sessions: new OwnerSessions(
      { verifyUser: opts.verifyUser, ownerId: opts.ownerId, ...(opts.anyPerson ? { anyPerson: opts.anyPerson } : {}) },
      opts.now,
    ),
    oauth: opts.oauth,
  };
}

/**
 * Starts the MCP door on `127.0.0.1` only; any other host is refused before binding. With
 * `opts.public` the public listener is bound too, on its own port; its options are checked before
 * either port is bound, and if it cannot bind the loopback door is closed again.
 */
export async function startMcpDoor(opts: McpDoorOptions): Promise<McpDoorHandle> {
  if (opts.host !== LOOPBACK_HOST) throw new Error(`MCP door binds ${LOOPBACK_HOST} only`);
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) throw new Error('MCP door port invalid');
  const pub = publicDeps(opts);
  const invoke: ActionInvoker | null = opts.invoke ?? null;
  const deps: DoorDeps = {
    source: opts.source,
    invoke,
    raises: opts.raises ?? null,
    tools: opts.tools ?? null,
    acceptLink: opts.acceptLink ?? null,
    ask: opts.ask ?? null,
    ...(opts.askOn ? { askOn: opts.askOn } : {}),
    settingsPropose: opts.settingsPropose ?? null,
    ...(opts.settingsOn ? { settingsOn: opts.settingsOn } : {}),
    operations: opts.operations ?? null,
    ...(opts.operationsOn ? { operationsOn: opts.operationsOn } : {}),
    slots: opts.slots ?? null,
    onAuth: safeOnAuth(opts.onAuth),
    onRunCall: safeOnRunCall(opts.onRunCall),
    guard: { kind: 'loopback', refuseProxyHeaders: pub !== null },
    ...oauthDeps(opts),
  };

  const http: HttpServer = createServer((req, res) => {
    handle(req, res, deps).catch(() => {
      if (!res.headersSent) refuseGuard(res, { status: 400, message: 'bad request' });
      else res.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen({ host: LOOPBACK_HOST, port: opts.port, exclusive: true }, () => {
      http.off('error', reject);
      resolve();
    });
  });
  const addr = http.address() as AddressInfo;
  if (addr.address !== LOOPBACK_HOST) {
    http.close();
    throw new Error('MCP door is not bound to loopback');
  }
  const closeLoopback = () =>
    new Promise<void>((resolve, reject) => {
      http.close((err) => (err ? reject(err) : resolve()));
      http.closeAllConnections();
    });
  let listener: PublicListener | null = null;
  if (pub !== null && opts.public !== undefined) {
    try {
      listener = await startPublicListener(opts.public.port, pub);
    } catch (e) {
      await closeLoopback().catch(() => undefined);
      throw e;
    }
  }
  const publicListener = listener;
  return {
    url: `http://${LOOPBACK_HOST}:${addr.port}${MCP_PATH}`,
    ...(publicListener ? { publicUrl: publicListener.url } : {}),
    close: async () => {
      const r = await Promise.allSettled([closeLoopback(), ...(publicListener ? [publicListener.close()] : [])]);
      const failed = r.find((x): x is PromiseRejectedResult => x.status === 'rejected');
      if (failed) throw failed.reason;
    },
  };
}
