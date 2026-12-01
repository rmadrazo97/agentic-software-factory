// MCP token kinds (plan §10, decision 57). Both are presented to the MCP door as
// `Authorization: Bearer <token>`. Neither is ever logged. v0.3 (plan-v0.3 §3.6): `session`
// tokens are retired (the door refuses them); a person reaches the door with an OAuth forge
// session instead, and a `run` token still reaches only its own step's input.
//
// - `run`: random, written into the step's generated `--mcp-config` file; only its SHA-256 is
//   stored (`run_steps.mcp_token_hash`). Works only while that step is `running`.
// - `session`: `HMAC(api token, key, expiry)`, at most 8 hours (review m6), read-only, one item.
//   The launcher derives it locally from the API token file; nothing is stored, no service
//   action. It serves nothing once the item is merged, failed or cancelled, except:
// - a `session` token bound to a takeover (v0.2 close-out, owner call on review M1): the launcher
//   mints it only after `factory start`'s takeover check passed for the item's latest run, and
//   names that run in the token (`.t-<run id>`, under its own MAC label). It is served the item's
//   accepted brief while the item is `failed` or `cancelled` and that run is still its latest
//   run, and never otherwise (a new run, `merged`, or any other state revokes it).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { WorkItemKeySchema } from './ids.js';

export const TOKEN_KINDS = ['run', 'session'] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

export const RUN_TOKEN_PREFIX = 'asfr_';
export const SESSION_TOKEN_PREFIX = 'asfs.';
/** A session token lives at most this long (and a verifier refuses a later expiry). Review m6: a working day. */
export const SESSION_TOKEN_MAX_MS = 8 * 60 * 60 * 1000;
const SESSION_MAC_LABEL = 'asf-session-v1';
/** A different label: a takeover token's MAC can never verify as a plain session token's, or the reverse. */
const TAKEOVER_MAC_LABEL = 'asf-session-takeover-v1';
const RUN_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const RUN_TOKEN_RE = /^asfr_[A-Za-z0-9_-]{43}$/;
const SESSION_TOKEN_RE =
  /^asfs\.([A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9})\.([1-9][0-9]{0,12})(?:\.t-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?\.([A-Za-z0-9_-]{43})$/;

export function tokenKind(token: string): TokenKind | null {
  if (RUN_TOKEN_RE.test(token)) return 'run';
  if (SESSION_TOKEN_RE.test(token)) return 'session';
  return null;
}

/** 32 random bytes, base64url. */
export function generateRunToken(): string {
  return RUN_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

/** What the store keeps for a run token: lowercase hex SHA-256 of the whole token string. */
export function hashRunToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function sessionMac(apiToken: string, key: string, expirySec: number, takeoverRunId: string | null): string {
  const text =
    takeoverRunId === null
      ? `${SESSION_MAC_LABEL}\n${key}\n${expirySec}`
      : `${TAKEOVER_MAC_LABEL}\n${key}\n${expirySec}\n${takeoverRunId}`;
  return createHmac('sha256', apiToken).update(text, 'utf8').digest('base64url');
}

/**
 * @deprecated v0.3 (plan-v0.3 §3.6): the `session` HMAC token is retired. The launcher's config
 * holds no secret, the MCP door refuses `asfs.` tokens (`session-token-retired`), and nothing in
 * v0.3 calls this. Kept only so v0.2 tests and tools compile; remove at v0.4.
 *
 * Derives a session token for one item. `expiresAt` is rounded down to the second and must be
 * after `now` and at most `SESSION_TOKEN_MAX_MS` from it. `takeoverRunId` (the launcher, only
 * after its takeover check passed) binds the token to the failed or cancelled run it took over.
 */
export function deriveSessionToken(i: {
  apiToken: string;
  key: string;
  expiresAt: Date;
  now: Date;
  takeoverRunId?: string;
}): string {
  WorkItemKeySchema.parse(i.key);
  if (i.apiToken.length < 32) throw new Error('api token too short to key a session token');
  const run = i.takeoverRunId ?? null;
  if (run !== null && !RUN_ID_RE.test(run)) throw new Error('takeover run id must be a lower-case UUID');
  const expirySec = Math.floor(i.expiresAt.getTime() / 1000);
  const ms = expirySec * 1000 - i.now.getTime();
  if (ms <= 0 || ms > SESSION_TOKEN_MAX_MS) throw new Error('session token expiry must be within 8 hours');
  const bound = run === null ? '' : `.t-${run}`;
  return `${SESSION_TOKEN_PREFIX}${i.key}.${expirySec}${bound}.${sessionMac(i.apiToken, i.key, expirySec, run)}`;
}

export type SessionTokenCheck =
  | {
      ok: true;
      key: string;
      expiresAt: Date;
      /** The run a takeover token is bound to; null for a plain session token. */
      takeoverRunId: string | null;
    }
  | { ok: false; reason: 'malformed' | 'bad-signature' | 'expired' | 'too-long' };

/**
 * @deprecated v0.3 (plan-v0.3 §3.6): session tokens are retired; the door refuses them before
 * any check. Unused in v0.3.
 *
 * Verifies a session token in constant time. A token valid for longer than `SESSION_TOKEN_MAX_MS` is refused. */
export function verifySessionToken(token: string, i: { apiToken: string; now: Date }): SessionTokenCheck {
  const m = SESSION_TOKEN_RE.exec(token);
  if (!m) return { ok: false, reason: 'malformed' };
  const key = m[1] as string;
  const expirySec = Number(m[2]);
  const takeoverRunId = m[3] ?? null;
  const given = Buffer.from(m[4] as string, 'utf8');
  const want = Buffer.from(sessionMac(i.apiToken, key, expirySec, takeoverRunId), 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { ok: false, reason: 'bad-signature' };
  const ms = expirySec * 1000 - i.now.getTime();
  if (ms <= 0) return { ok: false, reason: 'expired' };
  if (ms > SESSION_TOKEN_MAX_MS) return { ok: false, reason: 'too-long' };
  return { ok: true, key, expiresAt: new Date(expirySec * 1000), takeoverRunId };
}
