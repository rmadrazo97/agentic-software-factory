// Validation of `DeployConfig.hooks` and the defaults each source gets. Strict: an unknown key, a
// bad name or an out-of-range number is a problem, never silently dropped.
//
// v0.8 agentic defence (plan-v0.8-security §5 VS-1; security README "Ingress and auth"): an alert
// source names its `app` and `lane` (both required: whose alert run starts), may use `auth: token`
// (TRG-2 amended: a static Bearer secret, alert sources only, exactly the log-watch fields so the
// ledger keys by `alert_id`), and carries the caps (`HOOK_ALERT_CAPS`, decision 78: a source may
// lower them, never raise them). An alert body is at most `HOOK_BODY_MAX_BYTES` (8 KiB).
import {
  ALERT_LEDGER_DAYS,
  HOOK_ALERT_CAPS,
  HOOK_AUTHS,
  HOOK_BODY_MAX_BYTES,
  type HookAlertCaps,
  type HookAuth,
  LOG_WATCH_ALERT_FIELDS,
  LaneNameSchema,
  TOKEN_AUTH_KINDS,
} from '@asf/api';
import {
  ALERT_FIELD_KINDS,
  type AlertFieldSpec,
  HOOK_SOURCE_KINDS,
  type HookSourceConfig,
  type HookSourceKind,
} from './contract.js';

export const SOURCE_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** Alert field names: lower snake case, so `__proto__`, `constructor` and the like cannot be declared. */
export const FIELD_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/;
const RESERVED_FIELD_NAMES = new Set(['constructor', 'prototype', 'hasownproperty', 'tostring', 'valueof']);
const SECRET_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** An app name, as `runs.app` and `alert_events.app` hold it. */
export const APP_NAME_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const CAP_KEYS = ['perRuleHour', 'perHour', 'perDay'] as const;

/** True when `fields` declares exactly the log-watch alert fields (`LOG_WATCH_ALERT_FIELDS`), each required. */
export function isLogWatchFields(fields: ReadonlyMap<string, AlertFieldSpec>): boolean {
  const want = Object.entries(LOG_WATCH_ALERT_FIELDS);
  return (
    fields.size === want.length &&
    want.every(([k, spec]) => fields.get(k)?.kind === spec.kind && fields.get(k)?.required === true)
  );
}

export const LIMITS = {
  /** Hard ceiling for any source's body cap. */
  maxBodyBytes: 4 * 1024 * 1024,
  maxPerHour: 10_000,
  maxAlertFields: 32,
  minWindowSeconds: 30,
  maxWindowSeconds: 900,
  /** GitHub lets a person redeliver a delivery for 3 days; remember at least that long. */
  minReplayRetentionHours: 72,
  maxReplayRetentionHours: 24 * 90,
  /** Minimum secret length in bytes: a short shared secret makes the HMAC guessable offline. */
  minSecretBytes: 32,
} as const;

export const DEFAULTS: Record<
  HookSourceKind,
  { maxBodyBytes: number; perHour: number; windowSeconds: number; replayRetentionHours: number }
> = {
  // Typical GitHub deliveries are tens of KiB; an oversized one is dropped and polling covers it.
  github: { maxBodyBytes: 1024 * 1024, perHour: 600, windowSeconds: 0, replayRetentionHours: 24 * 7 },
  // An alert carries a few fixed-shape fields; 8 KiB is generous.
  alert: { maxBodyBytes: 8 * 1024, perHour: 12, windowSeconds: 300, replayRetentionHours: 0 },
};

export interface ResolvedSource {
  name: string;
  kind: HookSourceKind;
  secretName: string;
  maxBodyBytes: number;
  perHour: number;
  /** alert: seconds of accepted clock difference (hmac only; 0 for token sources and github). */
  windowSeconds: number;
  /** v0.8 agentic defence: alert only (null for github): whose alert run starts, and its lane. */
  app: string | null;
  lane: string | null;
  /** v0.8 agentic defence: `hmac` (the signature headers) or `token` (alert sources only). */
  auth: HookAuth;
  /** v0.8 agentic defence: alert only (null for github): the caps, defaults filled. */
  caps: HookAlertCaps | null;
  /** The source declares exactly `LOG_WATCH_ALERT_FIELDS` (so its `app` field must equal `app`). */
  logWatch: boolean;
  /** How long ledger rows for this source live, in ms. */
  retentionMs: number;
  fields: ReadonlyMap<string, AlertFieldSpec>;
}

export interface ResolvedHooks {
  listen: { host: string; port: number };
  sources: ReadonlyMap<string, ResolvedSource>;
}

export class HooksConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`hooks config refused: ${problems.join('; ')}`);
    this.name = 'HooksConfigError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function extraKeys(o: Record<string, unknown>, allowed: readonly string[], at: string, problems: string[]): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) problems.push(`${at}: unknown key "${k}"`);
}

function intIn(v: unknown, lo: number, hi: number): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;
}

const LISTEN_HOST_RE = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-fA-F:]+\]|[0-9a-fA-F:]*:[0-9a-fA-F:]*)$/;

/**
 * Validates `DeployConfig.hooks`. Returns `null` when hooks are off (absent, or no source): the
 * caller then binds nothing. Throws `HooksConfigError` listing every problem otherwise.
 */
export function resolveHooksConfig(raw: unknown): ResolvedHooks | null {
  if (raw === undefined || raw === null) return null;
  const problems: string[] = [];
  if (!isRecord(raw)) throw new HooksConfigError(['hooks: must be an object']);
  extraKeys(raw, ['listen', 'sources'], 'hooks', problems);
  const sourcesRaw = raw.sources;
  if (sourcesRaw === undefined || (Array.isArray(sourcesRaw) && sourcesRaw.length === 0)) {
    if (problems.length) throw new HooksConfigError(problems);
    return null;
  }
  let listen = { host: '', port: 0 };
  if (!isRecord(raw.listen)) problems.push('hooks.listen: must be {host, port}');
  else {
    extraKeys(raw.listen, ['host', 'port'], 'hooks.listen', problems);
    const { host, port } = raw.listen;
    if (typeof host !== 'string' || !LISTEN_HOST_RE.test(host)) {
      problems.push('hooks.listen.host: an IP literal or "localhost"');
    }
    if (!intIn(port, 1, 65535)) problems.push('hooks.listen.port: 1..65535');
    if (typeof host === 'string' && typeof port === 'number') listen = { host, port };
  }
  if (!Array.isArray(sourcesRaw)) throw new HooksConfigError([...problems, 'hooks.sources: must be a list']);

  const sources = new Map<string, ResolvedSource>();
  const secrets = new Set<string>();
  sourcesRaw.forEach((s: unknown, i: number) => {
    const at = `hooks.sources[${i}]`;
    if (!isRecord(s)) {
      problems.push(`${at}: must be an object`);
      return;
    }
    const src = s as Partial<HookSourceConfig> & Record<string, unknown>;
    extraKeys(
      src,
      [
        'name',
        'kind',
        'secret',
        'auth',
        'caps',
        'app',
        'lane',
        'maxBodyBytes',
        'perHour',
        'fields',
        'windowSeconds',
        'replayRetentionHours',
      ],
      at,
      problems,
    );
    const name = src.name;
    if (typeof name !== 'string' || !SOURCE_NAME_RE.test(name)) problems.push(`${at}.name: ${SOURCE_NAME_RE}`);
    else if (sources.has(name)) problems.push(`${at}.name: "${name}" is listed twice`);
    const kind = src.kind;
    if (!HOOK_SOURCE_KINDS.includes(kind as HookSourceKind)) {
      problems.push(`${at}.kind: one of ${HOOK_SOURCE_KINDS.join(', ')}`);
      return;
    }
    const k = kind as HookSourceKind;
    const secret = src.secret;
    if (typeof secret !== 'string' || !SECRET_NAME_RE.test(secret)) {
      problems.push(`${at}.secret: a credential-registry name`);
    } else if (secrets.has(secret)) {
      // GitHub's signature does not bind the source, so a shared secret lets one source's
      // deliveries be replayed on another.
      problems.push(`${at}.secret: "${secret}" is already used by another source (one secret per source)`);
    } else secrets.add(secret);
    const d = DEFAULTS[k];
    const auth = (src.auth ?? 'hmac') as HookAuth;
    if (!HOOK_AUTHS.includes(auth)) problems.push(`${at}.auth: one of ${HOOK_AUTHS.join(', ')}`);
    else if (auth === 'token' && !(TOKEN_AUTH_KINDS as readonly string[]).includes(k)) {
      problems.push(`${at}.auth: token is for alert sources only (a forge always signs)`);
    }
    const maxBodyBytes = src.maxBodyBytes ?? d.maxBodyBytes;
    // An alert carries a few fixed fields: its cap is at most 8 KiB (ours), whatever is configured.
    const bodyCeiling = k === 'alert' ? HOOK_BODY_MAX_BYTES : LIMITS.maxBodyBytes;
    if (!intIn(maxBodyBytes, 64, bodyCeiling)) problems.push(`${at}.maxBodyBytes: 64..${bodyCeiling}`);
    const perHour = src.perHour ?? d.perHour;
    if (!intIn(perHour, 1, LIMITS.maxPerHour)) problems.push(`${at}.perHour: 1..${LIMITS.maxPerHour}`);

    const fields = new Map<string, AlertFieldSpec>();
    let windowSeconds = 0;
    let retentionMs = 0;
    let app: string | null = null;
    let lane: string | null = null;
    let caps: HookAlertCaps | null = null;
    if (k === 'alert') {
      if (src.replayRetentionHours !== undefined) problems.push(`${at}.replayRetentionHours: github sources only`);
      if (typeof src.app !== 'string' || !APP_NAME_RE.test(src.app)) {
        problems.push(`${at}.app: an alert source names its app (${APP_NAME_RE})`);
      } else app = src.app;
      if (typeof src.lane !== 'string' || !LaneNameSchema.safeParse(src.lane).success) {
        problems.push(`${at}.lane: an alert source names its alert lane`);
      } else lane = src.lane;
      caps = resolveCaps(src.caps, `${at}.caps`, problems);
      if (auth === 'token') {
        // No signed timestamp: the ledger keys the body's `alert_id` for 7 days instead (ours).
        if (src.windowSeconds !== undefined) problems.push(`${at}.windowSeconds: hmac sources only`);
        retentionMs = ALERT_LEDGER_DAYS * 24 * 3600 * 1000;
      } else {
        windowSeconds = src.windowSeconds ?? d.windowSeconds;
        if (!intIn(windowSeconds, LIMITS.minWindowSeconds, LIMITS.maxWindowSeconds)) {
          problems.push(`${at}.windowSeconds: ${LIMITS.minWindowSeconds}..${LIMITS.maxWindowSeconds}`);
        }
        // A delivery ID must outlive the whole window on both sides of `now`, plus slack.
        retentionMs = (2 * windowSeconds + 60) * 1000;
      }
      // A token source takes exactly the log-watch fields (decision 77: the generic alert input);
      // absent, they are filled in.
      const rawFields = auth === 'token' && src.fields === undefined ? LOG_WATCH_ALERT_FIELDS : src.fields;
      if (!isRecord(rawFields) || Object.keys(rawFields).length === 0) {
        problems.push(`${at}.fields: an alert source declares its fields`);
      } else {
        const entries = Object.entries(rawFields);
        if (entries.length > LIMITS.maxAlertFields) problems.push(`${at}.fields: at most ${LIMITS.maxAlertFields}`);
        for (const [fname, spec] of entries) {
          const fat = `${at}.fields.${fname}`;
          if (!FIELD_NAME_RE.test(fname) || RESERVED_FIELD_NAMES.has(fname)) {
            problems.push(`${fat}: name must match ${FIELD_NAME_RE} and not be reserved`);
            continue;
          }
          if (!isRecord(spec)) {
            problems.push(`${fat}: must be {kind, required?}`);
            continue;
          }
          extraKeys(spec, ['kind', 'required'], fat, problems);
          if (!ALERT_FIELD_KINDS.includes(spec.kind as AlertFieldSpec['kind'])) {
            problems.push(`${fat}.kind: one of ${ALERT_FIELD_KINDS.join(', ')}`);
            continue;
          }
          if (spec.required !== undefined && typeof spec.required !== 'boolean')
            problems.push(`${fat}.required: yes/no`);
          fields.set(fname, { kind: spec.kind as AlertFieldSpec['kind'], required: spec.required === true });
        }
        if (auth === 'token' && !isLogWatchFields(fields)) {
          problems.push(`${at}.fields: a token source declares exactly the log-watch fields, each required`);
        }
      }
    } else {
      for (const key of ['app', 'lane', 'caps'] as const) {
        if (src[key] !== undefined) problems.push(`${at}.${key}: alert sources only`);
      }
      if (src.fields !== undefined) problems.push(`${at}.fields: alert sources only`);
      if (src.windowSeconds !== undefined) problems.push(`${at}.windowSeconds: alert sources only`);
      const hours = src.replayRetentionHours ?? d.replayRetentionHours;
      if (!intIn(hours, LIMITS.minReplayRetentionHours, LIMITS.maxReplayRetentionHours)) {
        problems.push(
          `${at}.replayRetentionHours: ${LIMITS.minReplayRetentionHours}..${LIMITS.maxReplayRetentionHours}`,
        );
      }
      retentionMs = hours * 3600 * 1000;
    }
    if (typeof name === 'string' && typeof secret === 'string') {
      sources.set(name, {
        name,
        kind: k,
        secretName: secret,
        maxBodyBytes,
        perHour,
        windowSeconds,
        retentionMs,
        fields,
        app,
        lane,
        auth,
        caps,
        logWatch: k === 'alert' && isLogWatchFields(fields),
      });
    }
  });
  if (problems.length) throw new HooksConfigError(problems);
  return { listen, sources };
}

/**
 * An alert source's caps (`HOOK_ALERT_CAPS` for an absent key). Each a whole number from 1 to its
 * default (decision 78 keeps the limits: a source may lower a cap, never raise it), and
 * `perRuleHour <= perHour <= perDay`.
 */
function resolveCaps(raw: unknown, at: string, problems: string[]): HookAlertCaps {
  const caps: HookAlertCaps = { ...HOOK_ALERT_CAPS };
  if (raw === undefined) return caps;
  if (!isRecord(raw)) {
    problems.push(`${at}: must be {perRuleHour?, perHour?, perDay?}`);
    return caps;
  }
  extraKeys(raw, CAP_KEYS, at, problems);
  for (const key of CAP_KEYS) {
    const v = raw[key];
    if (v === undefined) continue;
    if (!intIn(v, 1, HOOK_ALERT_CAPS[key])) problems.push(`${at}.${key}: 1..${HOOK_ALERT_CAPS[key]} (decision 78)`);
    else caps[key] = v;
  }
  if (caps.perRuleHour > caps.perHour || caps.perHour > caps.perDay) {
    problems.push(`${at}: perRuleHour <= perHour <= perDay`);
  }
  return caps;
}
