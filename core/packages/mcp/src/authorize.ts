// Who is calling (v0.3 §3.6, invariant 27). The bearer alone decides:
//   - a `run` token (`asfr_…`): one step; it reaches only `get_step_input` on `/mcp`, and only
//     while its step is `running` (checked per call, as v0.1).
//   - an `asfs.` token: the v0.2 session token, retired (`session-token-retired`).
//   - anything else: an OAuth bearer, checked with `Forge.verifyUserSession` (the `verifyUser`
//     option) and the owner's forge ID on every request. A verified user is cached 60 s in memory
//     under the token's SHA-256; the token itself is never stored, logged or passed on. A token
//     the forge refused is remembered (by hash) for the same 60 s, and forge checks of new tokens
//     are capped per minute (review v0.3-security m3): code in a sandbox can reach the door, and
//     a flood of made-up bearers must not turn into a flood of bad-credential calls at GitHub,
//     which could get the owner's own sign-in blocked. Over the cap the door answers `unavailable`.
// Refusals carry a code from `MCP_REFUSALS` and no other detail.
import { createHash } from 'node:crypto';
import {
  hashRunToken,
  MCP_USER_CACHE_MS,
  type McpFault,
  type McpRefusal,
  type StepInput,
  StepInputSchema,
  type StepInputSource,
  tokenKind,
  type VerifiedUser,
} from '@asf/api';
import type { McpEndpoint } from './http-guard.js';

/**
 * A caller the door serves. Remote MCP door (spec 5.3): an owner on the public listener carries
 * `remote: true`; the door then lists and calls only `MCP_PUBLIC_TOOLS` and tells the invoker
 * (`InvokeCaller.remote`). Never set on the loopback listener.
 */
export type Principal = { kind: 'run'; token: string } | { kind: 'owner'; user: VerifiedUser; remote?: true };

/** Why a request was refused before any tool ran; `challenge`: the client should sign in (again). */
export type AuthRefusal = {
  status: 401 | 403 | 503;
  code: McpRefusal | McpFault;
  challenge: 'sign-in' | 'invalid-token' | null;
};

/** The door's OAuth settings once all three parts are there; otherwise OAuth is off (closed). */
export interface OwnerCheck {
  verifyUser: (token: string) => Promise<VerifiedUser>;
  ownerId: number;
  /** v0.8 (3.5): while it answers true, any verified user is served; the service authorizes each call. */
  anyPerson?: () => boolean;
}

/** Most verified sessions held at once (one person, a few agents). */
const MAX_CACHED = 64;
/** Most refused token hashes remembered at once (oldest dropped first). */
const MAX_REFUSED = 1024;
/** Forge checks of uncached tokens per rolling minute (one person signs in a few times a day). */
export const MCP_VERIFY_PER_MINUTE = 20;
const MINUTE_MS = 60_000;

/**
 * The budgets of one `OwnerSessions`. The loopback door keeps `MCP_VERIFY_PER_MINUTE` and no
 * re-check lane. Remote MCP door (spec 5.4): the public listener has its own instance with
 * `MCP_PUBLIC_VERIFY_PER_MINUTE` and a lane for tokens that passed recently, so a flood of new
 * bearers that fills the budget cannot sign the owner out.
 */
export interface SessionLimits {
  /** Forge checks of tokens not cached and not in the lane, a rolling minute. */
  perMinute: number;
  /**
   * A token that passed (owner ID included) within `windowMs` is re-checked outside `perMinute`,
   * at most once per `MCP_USER_CACHE_MS` per token, for at most `maxTokens` tokens (oldest dropped).
   * Absent: no lane.
   */
  recheck?: { windowMs: number; maxTokens: number };
}

/** `verifyUser` failures that are the forge's, not the token's: never cached, answered `unavailable`. */
const FORGE_DOWN_CODES = new Set(['unavailable', 'rate-limited']);

const EXPIRED: AuthRefusal = { status: 401, code: 'expired', challenge: 'invalid-token' };
const UNAVAILABLE: AuthRefusal = { status: 503, code: 'unavailable', challenge: null };

function forgeDown(e: unknown): boolean {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === 'string' && FORGE_DOWN_CODES.has(code);
}

/** Verified forge users by token SHA-256, each trusted for `MCP_USER_CACHE_MS`. */
export class OwnerSessions {
  private readonly cache = new Map<string, { user: VerifiedUser; at: number }>();
  /** Token hashes the forge refused, with when: refused again without asking for 60 s. */
  private readonly refused = new Map<string, number>();
  /** When each recent forge check began (rolling minute). */
  private checks: number[] = [];
  /** Token hashes that passed, with when they last passed and were last re-checked in the lane. */
  private readonly passed = new Map<string, { at: number; recheckAt: number | null }>();

  constructor(
    private readonly check: OwnerCheck,
    private readonly now: () => Date,
    private readonly limits: SessionLimits = { perMinute: MCP_VERIFY_PER_MINUTE },
  ) {}

  /** Number of cached sessions (tests: the token itself is never a key). */
  get size(): number {
    return this.cache.size;
  }

  hasKey(key: string): boolean {
    return this.cache.has(key);
  }

  /** Whether `key` is in the re-check lane (tests: the token itself is never a key). */
  hasPassedKey(key: string): boolean {
    return this.passed.has(key);
  }

  async verify(token: string): Promise<{ ok: true; user: VerifiedUser } | { ok: false; refusal: AuthRefusal }> {
    const key = createHash('sha256').update(token, 'utf8').digest('hex');
    const t = this.now().getTime();
    let user = this.fresh(key, t);
    if (!user) {
      if (this.recentlyRefused(key, t)) return { ok: false, refusal: { ...EXPIRED } };
      // The lane first: a token that passed recently is not counted against the budget.
      if (!this.mayRecheck(key, t) && !this.mayCheck(t)) return { ok: false, refusal: { ...UNAVAILABLE } };
      try {
        const u = await this.check.verifyUser(token);
        user = { login: String(u.login), id: Number(u.id) };
      } catch (e) {
        // A forge outage keeps the token in the lane; a refusal drops it.
        if (forgeDown(e)) return { ok: false, refusal: { ...UNAVAILABLE } };
        this.passed.delete(key);
        this.rememberRefused(key, t);
        return { ok: false, refusal: { ...EXPIRED } };
      }
      this.remember(key, user, t);
    }
    // The ID is compared on every call, cached or not.
    if (
      !Number.isSafeInteger(user.id) ||
      user.id <= 0 ||
      (user.id !== this.check.ownerId && this.check.anyPerson?.() !== true)
    ) {
      this.passed.delete(key);
      return { ok: false, refusal: { status: 403, code: 'not-owner', challenge: null } };
    }
    this.notePassed(key, t);
    return { ok: true, user };
  }

  /**
   * Whether `key` may be checked in the re-check lane now (and counts it): it passed within the
   * window and was not re-checked there in the last `MCP_USER_CACHE_MS`.
   */
  private mayRecheck(key: string, t: number): boolean {
    const lane = this.limits.recheck;
    const hit = this.passed.get(key);
    if (!lane || !hit) return false;
    if (t - hit.at >= lane.windowMs || t < hit.at) {
      this.passed.delete(key);
      return false;
    }
    if (hit.recheckAt !== null && t - hit.recheckAt < MCP_USER_CACHE_MS && t >= hit.recheckAt) return false;
    hit.recheckAt = t;
    return true;
  }

  private notePassed(key: string, t: number): void {
    const lane = this.limits.recheck;
    if (!lane) return;
    const recheckAt = this.passed.get(key)?.recheckAt ?? null;
    this.passed.delete(key);
    while (this.passed.size >= lane.maxTokens) {
      const oldest = this.passed.keys().next().value;
      if (oldest === undefined) break;
      this.passed.delete(oldest);
    }
    this.passed.set(key, { at: t, recheckAt });
  }

  private recentlyRefused(key: string, t: number): boolean {
    const at = this.refused.get(key);
    if (at === undefined) return false;
    if (t - at >= MCP_USER_CACHE_MS || t < at) {
      this.refused.delete(key);
      return false;
    }
    return true;
  }

  private rememberRefused(key: string, t: number): void {
    this.refused.delete(key);
    while (this.refused.size >= MAX_REFUSED) {
      const oldest = this.refused.keys().next().value;
      if (oldest === undefined) break;
      this.refused.delete(oldest);
    }
    this.refused.set(key, t);
  }

  /** Counts one forge check against the rolling minute; false (nothing counted) when it is full. */
  private mayCheck(t: number): boolean {
    this.checks = this.checks.filter((at) => t - at < MINUTE_MS && at <= t);
    if (this.checks.length >= this.limits.perMinute) return false;
    this.checks.push(t);
    return true;
  }

  private fresh(key: string, t: number): VerifiedUser | null {
    const hit = this.cache.get(key);
    if (!hit) return null;
    if (t - hit.at >= MCP_USER_CACHE_MS || t < hit.at) {
      this.cache.delete(key);
      return null;
    }
    return hit.user;
  }

  private remember(key: string, user: VerifiedUser, t: number): void {
    for (const [k, v] of this.cache) if (t - v.at >= MCP_USER_CACHE_MS) this.cache.delete(k);
    while (this.cache.size >= MAX_CACHED) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(key, { user, at: t });
  }
}

/**
 * Classifies the bearer of one HTTP request to `endpoint`. `sessions` is null when OAuth is off:
 * then only run tokens are served.
 */
export async function identify(
  token: string | null,
  endpoint: McpEndpoint,
  sessions: OwnerSessions | null,
): Promise<{ ok: true; principal: Principal } | { ok: false; refusal: AuthRefusal }> {
  if (token === null) return { ok: false, refusal: { status: 401, code: 'no-token', challenge: 'sign-in' } };
  if (token === '') return { ok: false, refusal: { status: 401, code: 'malformed', challenge: 'invalid-token' } };
  if (token.startsWith('asfs.')) {
    return { ok: false, refusal: { status: 403, code: 'session-token-retired', challenge: null } };
  }
  if (tokenKind(token) === 'run' || token.startsWith('asfr_')) {
    // A run token reaches its step input on `/mcp` only; `/session` is the owner's.
    if (endpoint !== 'mcp' || tokenKind(token) !== 'run') {
      return { ok: false, refusal: { status: 403, code: 'malformed', challenge: null } };
    }
    return { ok: true, principal: { kind: 'run', token } };
  }
  if (!sessions) return { ok: false, refusal: { status: 401, code: 'malformed', challenge: 'invalid-token' } };
  const v = await sessions.verify(token);
  return v.ok ? { ok: true, principal: { kind: 'owner', user: v.user } } : v;
}

/** A served step input, a refusal (the caller's fault), or a fault (the source failed). */
export type RunInputResult =
  | { ok: true; input: Exclude<StepInput, { kind: 'session' }> }
  | { ok: false; refusal: McpRefusal }
  | { ok: false; fault: McpFault };

/** v0.1, unchanged: a run token's step input while that step is `running`. */
export async function readRunInput(token: string, source: StepInputSource): Promise<RunInputResult> {
  let found: unknown;
  try {
    found = await source.forRunToken(hashRunToken(token));
  } catch {
    return { ok: false, fault: 'unavailable' };
  }
  // Unknown hash, a step of another run, or a step no longer `running`: the source says null.
  if (found === null) return { ok: false, refusal: 'not-running' };
  const parsed = StepInputSchema.safeParse(found);
  // A run token never serves a session input, whatever the source returns.
  if (!parsed.success || parsed.data.kind === 'session') return { ok: false, fault: 'unavailable' };
  return { ok: true, input: parsed.data };
}
