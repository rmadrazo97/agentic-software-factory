// HTTP-level checks in front of the MCP transport. The door listens on loopback only; these
// checks also stop a browser page from reaching it (DNS rebinding: the Host header names the
// attacker's domain). v0.3 §3.6: any `Origin` header is refused (an agent's HTTP client sends
// none; a browser always does), as is a non-loopback `Host`: both answer `bad-origin`.
import type { IncomingMessage } from 'node:http';
import { MCP_PATH, MCP_PROTECTED_RESOURCE_PATH, MCP_SESSION_PATH } from '@asf/api';

/** Largest JSON-RPC request body accepted (a `request` text is at most 8000 characters). */
export const MAX_BODY_BYTES = 64 * 1024;

/** Longest bearer looked at: run tokens are 49 characters, GitHub user tokens far below this. */
export const MAX_BEARER_LENGTH = 512;

const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export type GuardRefusal = { status: 400 | 403 | 404 | 405 | 413 | 415; message: string };

/** The two MCP endpoints: `/mcp` (steps and the owner's agent) and `/session` (read-only tools). */
export type McpEndpoint = 'mcp' | 'session';

/** What a request that passed the guard asks for. */
export type DoorRoute = { kind: 'mcp'; endpoint: McpEndpoint } | { kind: 'resource-metadata'; endpoint: McpEndpoint };

export const ENDPOINT_PATHS: Readonly<Record<McpEndpoint, string>> = { mcp: MCP_PATH, session: MCP_SESSION_PATH };

/** Host value is loopback (any port: `ssh -R` may forward from another port). */
export function isLoopbackAuthority(authority: string): boolean {
  const m = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/.exec(authority);
  return m !== null && LOOPBACK_NAMES.has((m[1] as string).toLowerCase());
}

/**
 * RFC 9728 §3.1: the metadata of the resource at `/mcp` is at `<well-known>/mcp`. The bare
 * well-known path describes `/mcp`, the door's main resource.
 */
function metadataRoute(path: string): DoorRoute | null {
  if (path === MCP_PROTECTED_RESOURCE_PATH || path === `${MCP_PROTECTED_RESOURCE_PATH}${MCP_PATH}`) {
    return { kind: 'resource-metadata', endpoint: 'mcp' };
  }
  if (path === `${MCP_PROTECTED_RESOURCE_PATH}${MCP_SESSION_PATH}`) {
    return { kind: 'resource-metadata', endpoint: 'session' };
  }
  return null;
}

export const BAD_ORIGIN: GuardRefusal = { status: 403, message: 'refused: bad-origin' };

export function checkRequest(
  req: IncomingMessage,
): { ok: true; route: DoorRoute } | { ok: false; refusal: GuardRefusal } {
  const host = req.headers.host;
  if (host === undefined || !isLoopbackAuthority(host)) return { ok: false, refusal: BAD_ORIGIN };
  if (req.headers.origin !== undefined) return { ok: false, refusal: BAD_ORIGIN };

  const path = (req.url ?? '').split('?')[0] ?? '';
  const meta = metadataRoute(path);
  if (meta) {
    if (req.method !== 'GET') return { ok: false, refusal: { status: 405, message: 'method not allowed' } };
    return { ok: true, route: meta };
  }
  const endpoint: McpEndpoint | null = path === MCP_PATH ? 'mcp' : path === MCP_SESSION_PATH ? 'session' : null;
  if (endpoint === null) return { ok: false, refusal: { status: 404, message: 'not found' } };
  // Stateless JSON responses only: no standalone SSE stream (GET) and no session to end (DELETE).
  if (req.method !== 'POST') return { ok: false, refusal: { status: 405, message: 'method not allowed' } };
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type)) {
    return { ok: false, refusal: { status: 415, message: 'unsupported media type' } };
  }
  return { ok: true, route: { kind: 'mcp', endpoint } };
}

/**
 * The bearer from `Authorization`: null when absent; `''` when the header is there but is not a
 * single bearer credential of at most `MAX_BEARER_LENGTH` printable characters (refused as
 * `malformed`).
 */
export function bearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (header === undefined) return null;
  const m = /^Bearer[ ]+([\x21-\x7e]+)[ ]*$/i.exec(header);
  if (!m) return '';
  const token = m[1] as string;
  return token.length > MAX_BEARER_LENGTH ? '' : token;
}

export type BodyResult = { ok: true; body: unknown } | { ok: false; refusal: GuardRefusal };

/** Reads and parses the JSON body, refusing anything over `MAX_BODY_BYTES`. */
export async function readJsonBody(req: IncomingMessage): Promise<BodyResult> {
  const declared = Number(req.headers['content-length'] ?? '0');
  if (declared > MAX_BODY_BYTES) return { ok: false, refusal: { status: 413, message: 'body too large' } };
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) return { ok: false, refusal: { status: 413, message: 'body too large' } };
    chunks.push(buf);
  }
  try {
    return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown };
  } catch {
    return { ok: false, refusal: { status: 400, message: 'invalid json' } };
  }
}
