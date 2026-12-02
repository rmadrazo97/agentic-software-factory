// v0.8 agentic defence (plan-v0.8-security §3, §4; ported from `v1x-wave23`, TRG's alert half):
// the `alert` trigger and the inbound endpoint. Off by default (inv-X-1): with `DeployConfig.hooks`
// absent no listener is bound; a Policy that lists `alert` starts nothing until a hook source names
// the app (X3). v1.x (TRG's clock half, D4): `schedule` lanes and `DeployConfig.schedules`; with
// `schedules` absent no clock tick runs, and `schedule` stays a refused run trigger
// (`REFUSED_APP_TRIGGERS`) until the clock is wired. The webhook names below moved verbatim from
// `@asf/webhooks`' proposed contract.
import { z } from 'zod';

// ---- lanes, and the clock half (v1.x D4) ----

/**
 * The triggers a lane may list (`factory.yaml` `lanes.<name>.triggers`): one per lane. `request`
 * and `session` as v0.1; `schedule` (v1.x) fires only with `DeployConfig.schedules[<lane>]`,
 * `alert` only through a hook source that names the lane (X3).
 */
export const LANE_TRIGGERS = ['request', 'session', 'schedule', 'alert'] as const;
export type LaneTrigger = (typeof LANE_TRIGGERS)[number];
/** The two lane triggers TRG adds; each lane of one of them is a scan lane (step kind `scan`). */
export const TRG_LANE_TRIGGERS = ['schedule', 'alert'] as const satisfies readonly LaneTrigger[];
export type TrgLaneTrigger = (typeof TRG_LANE_TRIGGERS)[number];

/** A lane's name in `factory.yaml`, and the key of `DeployConfig.schedules`. */
export const LaneNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** A cron line: five fields, UTC. Parsed by the clock's `parseCron` at start (X4); here only bounded. */
export const CronSchema = z.string().min(9).max(100);
/** *(ours)* A schedule fires at most once an hour: a tighter cron fails start. */
export const SCHEDULE_MIN_INTERVAL_MINUTES = 60;
/** At most this many scheduled lanes. */
export const SCHEDULES_MAX = 16;

/**
 * `DeployConfig.schedules` (code health: "cadence is deployment config"): lane name → cron.
 * Absent: no clock tick runs.
 */
export const DeploySchedulesSchema = z
  .record(LaneNameSchema, CronSchema)
  .refine((r) => Object.keys(r).length <= SCHEDULES_MAX, { message: `at most ${SCHEDULES_MAX} schedules` });
export type DeploySchedules = z.infer<typeof DeploySchedulesSchema>;

// ---- the inbound endpoint (moved from @asf/webhooks) ----

/** How a source signs. `github`: `X-Hub-Signature-256`. `alert`: the factory's own scheme (`ALERT_HEADERS`). */
export const HOOK_SOURCE_KINDS = ['github', 'alert'] as const;
export type HookSourceKind = (typeof HOOK_SOURCE_KINDS)[number];

/** A hook source's name: the URL segment (`POST /v1/hooks/<name>`) and the telemetry `hook_source`. */
export const HookSourceNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** TRG-1: an alert field is an ID, hex, a number or yes/no. Nothing else exists. */
export const ALERT_FIELD_KINDS = ['id', 'hex', 'number', 'bool'] as const;
export type AlertFieldKind = (typeof ALERT_FIELD_KINDS)[number];
export interface AlertFieldSpec {
  kind: AlertFieldKind;
  required?: boolean;
}
export type AlertFieldValue = string | number | boolean;
/** At most this many declared fields per alert source (TRG-1). */
export const ALERT_FIELDS_MAX = 32;

/** IDs: no spaces, no prose. Letters, digits and `._:-`, starting with a letter or digit, ≤ 64. */
export const ALERT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const ALERT_HEX_RE = /^[0-9a-f]{1,128}$/;
/** An alert field name: lower snake case, so `__proto__`, `constructor` and the like cannot be declared. */
export const ALERT_FIELD_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/;

/** One alert field value as stored and as a `scan` step reads it (TRG-1). */
export const AlertFieldValueSchema = z.union([
  z.string().regex(ALERT_ID_RE),
  z.string().regex(ALERT_HEX_RE),
  z.number().finite(),
  z.boolean(),
]);

/** A delivery ID: GitHub's `X-GitHub-Delivery` UUID or the alert scheme's `x-asf-delivery`. */
export const ALERT_DELIVERY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const DeliveryIdSchema = z.string().regex(ALERT_DELIVERY_RE);

/**
 * One source of `DeployConfig.hooks`. The URL is `POST /v1/hooks/<name>`. `secret` is a
 * credential-registry name of kind `hook-secret` (D2), never the value; one secret per source.
 */
export interface HookSourceConfig {
  name: string;
  kind: HookSourceKind;
  secret: string;
  /**
   * v0.8 agentic defence (TRG-2 amended, call 1): how a delivery proves its source. `hmac` (the
   * default): the signature headers. `token`: `Authorization: Bearer <secret>`, checked before the
   * body is parsed; alert sources only (a tool that cannot sign). Absent: `hmac`.
   */
  auth?: HookAuth;
  /** v0.8 agentic defence: the alert caps (`HOOK_ALERT_CAPS`, decision 78); absent: those defaults. */
  caps?: HookAlertCaps;
  /** *(ours, V1x design D4)* Required for kind `alert`: whose alert lane runs. */
  app?: string;
  /** *(ours, V1x design D4)* Required for kind `alert`: the `alert` lane it starts. */
  lane?: string;
  /** Body cap in bytes, checked before parsing (Content-Length first, then while streaming). */
  maxBodyBytes?: number;
  /** Wake-ups per source per sliding hour (TRG-6). Over it: `capped`, counted, one notice per hour. */
  perHour?: number;
  /** `alert` only: the fixed-shape fields this source may send (TRG-1). */
  fields?: Record<string, AlertFieldSpec>;
  /** `alert` only: accepted clock difference for the signed timestamp, in seconds. */
  windowSeconds?: number;
  /** `github` only: how long delivery IDs and body digests are remembered, in hours. */
  replayRetentionHours?: number;
}

/** v0.8 agentic defence: a hook source's proof of origin (`HookSourceConfig.auth`). */
export const HOOK_AUTHS = ['hmac', 'token'] as const;
export type HookAuth = (typeof HOOK_AUTHS)[number];
/** The kinds that may use `token` auth: alert sources only (a forge always signs). */
export const TOKEN_AUTH_KINDS = ['alert'] as const satisfies readonly HookSourceKind[];

/**
 * v0.8 agentic defence *(ours; decision 78: kept)*: an alert source's caps. Past any of them the
 * alert is counted `capped` (no run), with one notice per source and hour.
 */
export interface HookAlertCaps {
  /** Runs per (source, rule) per sliding hour. */
  perRuleHour: number;
  /** Runs per source per sliding hour. */
  perHour: number;
  /** Runs per source per UTC day (review A2: spend bounded). */
  perDay: number;
}
export const HOOK_ALERT_CAPS = { perRuleHour: 2, perHour: 6, perDay: 24 } as const satisfies HookAlertCaps;
/** The inbound body cap *(ours)*, checked before parsing (Content-Length first, then while reading). */
export const HOOK_BODY_MAX_BYTES = 8 * 1024;
/** How long an alert's `alert_id` is remembered in the replay ledger *(ours)*. */
export const ALERT_LEDGER_DAYS = 7;

/**
 * `DeployConfig.hooks`. Absent (or `sources` empty): no listener is bound, nothing is read. `listen`
 * passes v0.8's `checkListen` (loopback or private; X4): no public listener.
 */
export interface HooksConfig {
  listen: { host: string; port: number };
  sources: HookSourceConfig[];
}

/**
 * Replay ledger. One row per (source, key) until `expiresAt`. Records every key unless any is
 * already present and unexpired: `seen` (nothing recorded), `new` (all recorded), `full` (the
 * ledger refuses new rows; the intake then rejects: fail closed). The store's `claimHookDelivery`.
 */
export interface DeliveryLedger {
  claim(source: string, keys: readonly string[], expiresAt: Date): Promise<'new' | 'seen' | 'full'>;
  /** Security review 3 (defence-fix §1): gives back the keys of a delivery that did not wake. */
  release?(source: string, keys: readonly string[]): Promise<void>;
}

/**
 * The only thing a delivery produces (TRG-5). Fixed fields; no free text from the body or a
 * header ever appears here. A `forge` wake-up makes the service re-read facts from the forge.
 */
export type WakeUp = ForgeWakeUp | AlertWakeUp;

export interface ForgeWakeUp {
  kind: 'forge';
  forge: 'github';
  /** Configured source name. */
  source: string;
  /** From `GITHUB_WAKE_EVENTS`; the header is not signed, so this is a hint only. */
  event: GithubWakeEvent;
  /** Lower-case UUID from `X-GitHub-Delivery`. */
  deliveryId: string;
  receivedAt: Date;
  /** Lookup narrowing only: positive integers from the signed body; they never reach a run or a store. */
  lookup: { repositoryId?: number; number?: number };
}

export interface AlertWakeUp {
  kind: 'alert';
  source: string;
  deliveryId: string;
  receivedAt: Date;
  /** Only declared names, each value of its declared kind (TRG-1). Frozen, null-prototype. */
  fields: Readonly<Record<string, AlertFieldValue>>;
}

/** GitHub events that wake the service; any other authentic event is acknowledged and ignored. */
export const GITHUB_WAKE_EVENTS = [
  'check_run',
  'check_suite',
  'issue_comment',
  'issues',
  'pull_request',
  'pull_request_review',
  'pull_request_review_comment',
  'push',
  'status',
  'workflow_run',
] as const;
export type GithubWakeEvent = (typeof GITHUB_WAKE_EVENTS)[number];

/** Over the cap: sent at most once per source per hour (TRG-6), as the existing page kind `tamper.signal` (C8). */
export interface CapNotice {
  source: string;
  perHour: number;
  at: Date;
}

/**
 * Fixed rejection codes. Each rejection is telemetry's existing `tamper.signal` with
 * `signal: webhook_signature` (not a new event), plus `hook_source` and `hook_reason` (this code).
 */
export const REJECT_REASONS = [
  'method',
  'unknown_source',
  'content_type',
  'too_large',
  'timeout',
  'aborted',
  'busy',
  'bad_headers',
  'bad_signature',
  'stale',
  'bad_shape',
  'replay',
  'ledger_full',
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

/** Telemetry value for `extras.signal` on a rejected delivery (`TAMPER_SIGNALS`). */
export const WEBHOOK_TAMPER_SIGNAL = 'webhook_signature';

/** The alert scheme's headers. */
export const ALERT_HEADERS = {
  signature: 'x-asf-signature',
  delivery: 'x-asf-delivery',
  timestamp: 'x-asf-timestamp',
} as const;

/** The alert signing scheme's name: the first line of the signed base. */
export const ALERT_SIGNING_SCHEME = 'asf-hook-v1';

/**
 * The signed base of an alert delivery, before the raw body: `asf-hook-v1\n<source>\n<timestamp>\n
 * <delivery id>\n`. Source, timestamp and delivery ID are all signed, so none can be swapped on a
 * captured delivery and one source's delivery cannot be replayed on another.
 */
export function alertSignedPrefix(source: string, timestamp: string, deliveryId: string): string {
  return `${ALERT_SIGNING_SCHEME}\n${source}\n${timestamp}\n${deliveryId}\n`;
}

// ---- the digest (C8) ----

/**
 * The one digest line about alerts. TRG defines it and fills `alerts` and `capped` (TRG-6's capped
 * deliveries plus `raise.cap_hit` of `alert` runs, counted once); SEC fills the optional two.
 */
export interface AlertWeekCounts {
  alerts: number;
  capped: number;
  benign?: number;
  raised?: number;
}
const weekCount = z.number().int().nonnegative();
/** `AlertWeekCounts` as the digest's output schema holds it (`DigestView.alerts`). */
export const AlertWeekCountsSchema = z
  .object({ alerts: weekCount, capped: weekCount, benign: weekCount.optional(), raised: weekCount.optional() })
  .strict() satisfies z.ZodType<AlertWeekCounts>;

// ---- v0.8 agentic defence: log watch (plan-v0.8-security §4; decision 77: generic alert input) ----

/**
 * The fields a log-watch alert source declares (`DeployConfig.hooks.sources[].fields`), all
 * required, each of an existing kind (TRG-1). No `link` (review A3): the rule's `dashboard` comes
 * from the person-merged `rules.yaml`. `rule` must name a rule in `rules.yaml` at the protected
 * commit; `alert_id` is unique per firing (the replay ledger's key).
 */
export const LOG_WATCH_ALERT_FIELDS = {
  app: { kind: 'id', required: true },
  rule: { kind: 'id', required: true },
  severity: { kind: 'id', required: true },
  count: { kind: 'number', required: true },
  window: { kind: 'number', required: true },
  alert_id: { kind: 'id', required: true },
} as const satisfies Readonly<Record<string, AlertFieldSpec>>;
export type LogWatchField = keyof typeof LOG_WATCH_ALERT_FIELDS;

/** At most this many rules in one app's `rules.yaml` *(ours; decision 78: kept)*. */
export const LOG_RULES_MAX = 10;
/** A log-watch rule's ID: what an alert's `rule` field names. */
export const LogRuleIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
/** One rule's runbook text: a person's words, read by `log-triage` as data. */
export const LOG_RUNBOOK_MAX = 2000;

/**
 * One app's `rules.yaml` (VS-5's kit; read at the protected commit, so only a merged change adds a
 * rule): each rule's ID, its owner (a role or team, never a person's name), the dashboard a page
 * links to (https only) and the runbook text. Strict.
 */
export const LogRulesSchema = z
  .object({
    rules: z
      .array(
        z
          .object({
            id: LogRuleIdSchema,
            owner: z.string().regex(/^[a-z@][a-z0-9/_-]{0,63}$/),
            dashboard: z.url({ protocol: /^https$/ }).max(500),
            runbook: z.string().min(1).max(LOG_RUNBOOK_MAX),
          })
          .strict(),
      )
      .max(LOG_RULES_MAX)
      .refine((r) => new Set(r.map((x) => x.id)).size === r.length, { message: 'rule ids are unique' }),
  })
  .strict();
export type LogRules = z.infer<typeof LogRulesSchema>;

/** The raise key of a log-watch alert run: one open item per app and rule (later alerts add an occurrence). */
export function logRaiseKey(app: string, rule: string): string {
  return `log:${app}#${rule}`;
}
