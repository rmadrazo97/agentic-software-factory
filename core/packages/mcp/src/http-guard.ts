// HTTP-level checks in front of the MCP transport. The door listens on loopback only; these
// checks also stop a browser page from reaching it (DNS rebinding: the Host header names the
// attacker's domain; cross-origin: an Origin header that is not loopback).
import type { IncomingMessage } from 'node:http';
import { MCP_PATH } from '@asf/api';

/** Largest JSON-RPC request body accepted. `get_step_input` takes no arguments. */
export const MAX_BODY_BYTES = 64 * 1024;

const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export type GuardRefusal = { status: 400 | 403 | 404 | 405 | 413 | 415; message: string };

/** Host or `Origin` value is loopback (any port: `ssh -R` may forward from another port). */
function isLoopbackAuthority(authority: string): boolean {
  const m = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/.exec(authority);
  return m !== null && LOOPBACK_NAMES.has((m[1] as string).toLowerCase());
}

function isLoopbackOrigin(origin: string): boolean {
  const m = /^https?:\/\/(.+)$/.exec(origin);
  return m !== null && isLoopbackAuthority(m[1] as string);
}

export function checkRequest(req: IncomingMessage): GuardRefusal | null {
  const path = (req.url ?? '').split('?')[0];
  if (path !== MCP_PATH) return { status: 404, message: 'not found' };
  const host = req.headers.host;
  if (host === undefined || !isLoopbackAuthority(host)) return { status: 403, message: 'forbidden host' };
  const origin = req.headers.origin;
  if (origin !== undefined && !isLoopbackOrigin(origin)) return { status: 403, message: 'forbidden origin' };
  // Stateless JSON responses only: no standalone SSE stream (GET) and no session to end (DELETE).
  if (req.method !== 'POST') return { status: 405, message: 'method not allowed' };
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type)) return { status: 415, message: 'unsupported media type' };
  return null;
}

/** The bearer token from `Authorization`, or null when absent or not a bearer credential. */
export function bearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (header === undefined) return null;
  const m = /^Bearer[ ]+(\S+)[ ]*$/i.exec(header);
  return m ? (m[1] as string) : null;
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
