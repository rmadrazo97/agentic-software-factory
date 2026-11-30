// The MCP door (plan §10, decision 57): a loopback HTTP server with one tool, `get_step_input`,
// on the official MCP SDK's streamable HTTP transport in stateless JSON mode. One MCP server
// and transport per request, so a token is bound to exactly the request that carried it.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ACTIONS, GET_STEP_INPUT_TOOL, LOOPBACK_HOST, MCP_PATH, type McpDoor, type McpDoorOptions } from '@asf/api';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { type AuthorizeDeps, authorize } from './authorize.js';
import { bearerToken, checkRequest, type GuardRefusal, readJsonBody } from './http-guard.js';

export const MCP_SERVER_INFO = { name: 'asf-factory', version: '0.1.0' } as const;

const TOOL_DESCRIPTION =
  'Returns the input of the current factory step (or, in a session, the accepted brief) as JSON. Takes no arguments.';

/** Text of a refused or failed tool call: the code alone, never why in more detail. */
export function refusalText(code: string): string {
  return `refused: ${code}`;
}

async function callTool(token: string | null, deps: AuthorizeDeps): Promise<CallToolResult> {
  const result = await authorize(token, deps);
  if (result.ok) {
    return {
      content: [{ type: 'text', text: JSON.stringify(result.input) }],
      structuredContent: result.input,
    };
  }
  const code = 'refusal' in result ? result.refusal : result.fault;
  return { isError: true, content: [{ type: 'text', text: refusalText(code) }] };
}

function buildServer(token: string | null, deps: AuthorizeDeps): McpServer {
  const server = new McpServer(MCP_SERVER_INFO, { capabilities: { tools: {} } });
  server.registerTool(
    GET_STEP_INPUT_TOOL,
    {
      description: TOOL_DESCRIPTION,
      inputSchema: ACTIONS.getStepInput.input,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    () => callTool(token, deps),
  );
  return server;
}

function refuse(res: ServerResponse, r: GuardRefusal): void {
  res.writeHead(r.status, { 'content-type': 'application/json', connection: 'close' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: r.message }, id: null }));
}

async function handle(req: IncomingMessage, res: ServerResponse, deps: AuthorizeDeps): Promise<void> {
  const refused = checkRequest(req);
  if (refused) return refuse(res, refused);
  const body = await readJsonBody(req);
  if (!body.ok) return refuse(res, body.refusal);

  const server = buildServer(bearerToken(req), deps);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body.body);
}

/** Starts the MCP door on `127.0.0.1` only; any other host is refused before binding. */
export async function startMcpDoor(opts: McpDoorOptions): Promise<McpDoor> {
  if (opts.host !== LOOPBACK_HOST) throw new Error(`MCP door binds ${LOOPBACK_HOST} only`);
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) throw new Error('MCP door port invalid');
  const deps: AuthorizeDeps = { apiToken: opts.apiToken, source: opts.source, now: opts.now };

  const http: Server = createServer((req, res) => {
    handle(req, res, deps).catch(() => {
      if (!res.headersSent) refuse(res, { status: 400, message: 'bad request' });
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
  return {
    url: `http://${LOOPBACK_HOST}:${addr.port}${MCP_PATH}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        http.close((err) => (err ? reject(err) : resolve()));
        http.closeAllConnections();
      }),
  };
}
