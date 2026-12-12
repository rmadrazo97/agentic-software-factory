// Shared helpers for intake (WP-11): the applied app lookup (invariant 1), fixed-text refusals
// that also write their run-log row, display lines and forge URLs.
import {
  type Actor,
  ApiError,
  type ApiErrorCode,
  type EffectiveConfig,
  type LogEventData,
  maskLine,
  type Repo,
  STEP_LIMITS,
  TEXT_TTL_DAYS,
} from '@asf/api';
import type { ServiceContext } from '../context.js';

/** Days the masked request text is kept: `TEXT_TTL_DAYS` (v0.4 §3.4; the observe module's sweep deletes it). */
export const REQUEST_TEXT_DAYS = TEXT_TTL_DAYS;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type RequestRefusalCheck = LogEventData<'request.refused'>['check'];
export type BriefRefusalCheck = LogEventData<'brief.refused'>['check'];

/** Why a request is refused. */
export type AppRefusal = { check: RequestRefusalCheck; rule: string; message: string };

/** Why an app cannot take a request or an accept: the same codes in both log events. */
export type AppTargetCheck = RequestRefusalCheck & BriefRefusalCheck;
export type AppTargetRefusal = AppRefusal & { check: AppTargetCheck };

/**
 * The app as a request target: it must be in the applied config, its Policy must allow the
 * `request` trigger, and the request lane must hold `request`. No applied config fails closed.
 */
export function requestApp(
  config: EffectiveConfig | null,
  app: string,
): { ok: true; repo: Repo } | { ok: false; refusal: AppTargetRefusal } {
  if (!config) {
    return {
      ok: false,
      refusal: {
        check: 'config-invalid',
        rule: 'config-invalid',
        message: 'no valid .factory configuration is applied',
      },
    };
  }
  const entry = Object.hasOwn(config.apps, app) ? config.apps[app] : undefined;
  if (!entry) return { ok: false, refusal: { check: 'unknown-app', rule: 'unknown-app', message: 'unknown app' } };
  const policy = Object.hasOwn(config.policy.apps, app) ? config.policy.apps[app] : undefined;
  if (!policy?.triggers.includes('request') || !config.lane.triggers.includes('request')) {
    return {
      ok: false,
      refusal: {
        check: 'trigger-not-allowed',
        rule: 'trigger-not-allowed',
        message: 'the app does not allow the request trigger',
      },
    };
  }
  return { ok: true, repo: entry.repo };
}

/** Logs `request.refused` and returns the ApiError to throw. Nothing else is written. */
export async function refuseRequest(
  ctx: ServiceContext,
  actor: Actor,
  requesterId: number | null,
  code: ApiErrorCode,
  refusal: AppRefusal,
): Promise<ApiError> {
  // v0.8 (3.5, call 4): the configured owner is stored by the opaque ID made at start; anyone else
  // stays unlinked (nothing is created for a refused person), so the field is null.
  const person =
    requesterId === null
      ? null
      : requesterId === ctx.config.owner.id
        ? (await ctx.store.personId(requesterId)).id
        : null;
  await ctx.store.appendLog({
    event: 'request.refused',
    data: { requesterId: person, check: refusal.check },
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'refused',
    reason: null,
    actor,
  });
  ctx.log.warn('intake.request.refused', { check: refusal.check, rule: refusal.rule });
  return new ApiError(code, refusal.message, refusal.rule);
}

/** Logs `brief.refused` and returns the ApiError to throw. */
export async function refuseAccept(
  ctx: ServiceContext,
  actor: Actor,
  workItemId: string | null,
  check: BriefRefusalCheck,
  err: { code: ApiErrorCode; rule: string; message: string },
  /**
   * GH-115 part 2: a console refusal's door, and `unverified` before the user token was verified
   * (the row's actor is then `service`, never the owner).
   */
  extra: Omit<LogEventData<'brief.refused'>, 'check'> = {},
): Promise<ApiError> {
  await ctx.store.appendLog({
    event: 'brief.refused',
    data: { check, ...extra },
    workItemId,
    runId: null,
    stepId: null,
    decision: 'refused',
    reason: null,
    actor,
  });
  ctx.log.warn('intake.accept.refused', { check, rule: err.rule });
  return new ApiError(err.code, err.message, err.rule);
}

/**
 * A masked single line of at most `max` UTF-16 units (the wire schemas count units; `maskLine`
 * counts code points, so a line of astral characters is cut again here).
 */
export function displayLine(text: string, max: number = STEP_LIMITS.title): string {
  let out = maskLine(text, max);
  while (out.length > max) out = `${[...out].slice(0, -2).join('')}…`;
  return out.length > 0 ? out : '-';
}

const FORGE_WEB = 'https://github.com';

function seg(s: string): string {
  return encodeURIComponent(s);
}

export function prUrl(repo: Repo, n: number): string {
  return `${FORGE_WEB}/${seg(repo.owner)}/${seg(repo.name)}/pull/${n}`;
}

export function branchUrl(repo: Repo, branch: string): string {
  return `${FORGE_WEB}/${seg(repo.owner)}/${seg(repo.name)}/tree/${branch.split('/').map(seg).join('/')}`;
}

export function repoOf(config: EffectiveConfig | null, app: string): Repo | null {
  if (!config || !Object.hasOwn(config.apps, app)) return null;
  return config.apps[app]?.repo ?? null;
}
