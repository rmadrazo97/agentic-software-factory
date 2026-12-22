// Trace export contract (plan-v0.4 §3.1, §5; telemetry "Attribute allow-list", "Security events";
// invariants 29 to 31). Moved here from `telemetry-otlp` (request ahead-v04-otlp items 4 and 5)
// and tightened: every code field is an enumeration built from the api's own lists, and every
// person field is an opaque UUID. `seams` re-exports this file for the adapter, which may import
// `seams` only.
//
// - `ATTRIBUTE_ALLOW_LIST`: every span attribute that may leave, with its value class. No class
//   admits free text: no spaces, no `/` outside the two `<a>/<b>` name shapes, no `@`.
// - `checkValue`: the one check of a value against its class (the adapter's guard, the contract).
// - `EXPORT_MAP`: one entry per run-log event, `null` or the span rule(s) the export mapper (V4-6)
//   applies. Exhaustive: a new log event does not compile until it is classified here.
// - `traceIdFor`, `spanIdFor`, `factoryTraceId`, `factoryRootSpanId`: derived IDs, so a replayed
//   row is the same span (plan 3.1 step 3, *ours*).
import { createHash } from 'node:crypto';
import {
  BRIEF_REFUSAL_CHECKS,
  DECISIONS,
  type LogEventName,
  MERGE_CHECKS,
  PUBLISH_CHECKS,
  REQUEST_REFUSAL_CHECKS,
  START_CHECKS,
} from './events.js';
import { CLAUDE_HARNESS_TYPE } from './harness.js';
import { WORK_ITEM_KEY_RE } from './ids.js';
import { KILL_SCOPES } from './launch.js';
import { mask } from './mask.js';
import { RAISE_CAPS } from './raise.js';
import { LANES, RUN_REASONS, RUN_TRIGGERS, type RunState, TERMINAL_RUN_STATES, TIERS } from './states.js';
import { RUN_STEP_KINDS } from './steps.js';
import { REJECT_REASONS } from './triggers.js';

// ---- value classes ----

export type ValueClass =
  | { readonly kind: 'enum'; readonly values: readonly string[] }
  | { readonly kind: 'pattern'; readonly name: string; readonly re: RegExp }
  | { readonly kind: 'count' }
  | { readonly kind: 'int'; readonly min: number; readonly max: number }
  | { readonly kind: 'amount' }
  | { readonly kind: 'bool' };

const pattern = (name: string, re: RegExp): ValueClass => ({ kind: 'pattern', name, re });
const oneOf = (values: readonly string[]): ValueClass => ({
  kind: 'enum',
  values: Object.freeze([...new Set(values)]),
});

const SEG = '[a-z0-9][a-z0-9._-]{0,62}';
/**
 * Lowercase UUID, as Postgres prints `gen_random_uuid()`. The only class of a person field
 * (`user.id`, `actor`, `acceptor`, `operator`): the `person_ids` opaque ID, never a forge ID,
 * login or email (invariant 31).
 */
export const UUID_CLASS = pattern('uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
/** Work-item key (`WorkItemKeySchema`). */
export const KEY_CLASS = pattern('key', WORK_ITEM_KEY_RE);
/** Git object ID (`ShaSchema`). */
export const SHA_CLASS = pattern('sha', /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
/** A registered name (app, tool, component; `AppNameSchema`). A name, never a code field. */
export const NAME_CLASS = pattern('name', /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/);
/** `<pack>:<agent>`: the colon is required, so a login never passes. */
export const AGENT_CLASS = pattern('agent', new RegExp(`^${SEG}:${SEG}$`));
/** `<provider>/<plan>`, e.g. `anthropic/seat`. */
export const PLAN_CLASS = pattern('plan', new RegExp(`^${SEG}/${SEG}$`));
/** A model ID: no `/`, so never a path; `@` only before an 8-digit date (a Vertex-style version), so never an email. */
export const MODEL_CLASS = pattern('model', /^[a-z0-9][a-z0-9._:-]{0,99}(?:@[0-9]{8})?$/);
/** A lowercase DNS host name: no scheme, port, path or user. */
export const HOST_CLASS = pattern(
  'host',
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/,
);
/** Credential names (`GITHUB_TOKEN`), comma-joined, at most 20. */
export const CREDENTIAL_NAMES_CLASS = pattern('names', /^[A-Z][A-Z0-9_]{0,63}(?:,[A-Z][A-Z0-9_]{0,63}){0,19}$/);
/** `<lane>/<agent>` (a run trace) or `factory` (the day's trace). */
const TRACE_NAME_SRC = `factory|(?:${LANES.join('|')})/${SEG}:${SEG}`;

export const COUNT_CLASS: ValueClass = { kind: 'count' };
export const AMOUNT_CLASS: ValueClass = { kind: 'amount' };
export const BOOL_CLASS: ValueClass = { kind: 'bool' };

/** `deployment.environment.name` (telemetry: lowercase, at most 40 characters). */
export const ENVIRONMENTS = ['production', 'pilot', 'local'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const OBSERVATION_TYPES = ['span', 'generation', 'guardrail', 'event'] as const;
export type ObservationType = (typeof OBSERVATION_TYPES)[number];
export const LEVELS = ['DEFAULT', 'WARNING', 'ERROR'] as const;
export type Level = (typeof LEVELS)[number];

// ---- code enumerations (request ahead-v04-otlp item 4: enums, not shapes) ----

/**
 * `factory.decision`: the run-log row's `decision` column, or a word an `EXPORT_MAP` rule sets
 * (`merged`/`declined` for `merge.decision`, `paused` for a factory-level kill).
 */
export const EXPORT_DECISIONS = [...DECISIONS, 'merged', 'declined', 'paused'] as const;
export type ExportDecision = (typeof EXPORT_DECISIONS)[number];
/** `gate.refused`'s `gate`: the check that refused, from the four refusing rows, or `door-auth`. */
export const EXPORT_GATES = [
  ...new Set([...REQUEST_REFUSAL_CHECKS, ...BRIEF_REFUSAL_CHECKS, ...START_CHECKS, 'door-auth'] as const),
];
/** `publish.refused` and `merge.decision`'s `check`. */
export const EXPORT_CHECKS = [...new Set([...PUBLISH_CHECKS, ...MERGE_CHECKS] as const)];
/** `kill_switch`'s `scope`: `KILL_SCOPES` (`launch.ts`; v0.8 adds `app`). */
/** `tamper.signal`'s `signal` (telemetry's event table; none is written before v0.6). */
export const TAMPER_SIGNALS = ['proxy_stopped', 'orphan', 'webhook_signature'] as const;
/** `isolation.unavailable`'s `requested` and `available`: an isolation level, `poc-vm` (decision 55) or `none`. */
export const ISOLATION_CODES = ['vm', 'gvisor', 'container', 'poc-vm', 'none'] as const;
/**
 * `credential.issued`'s `class`. v0.7 writes the event for the key route's key only
 * (`model-key`); any other value is dropped and counted. `raise.cap_hit`'s `cap` is
 * `RAISE_CAPS` (`raise.ts`) from v0.5.
 */
export const CREDENTIAL_CLASSES = ['model-key'] as const satisfies readonly string[];

/**
 * Security events (telemetry "Security events"), their observation type and level. `level` is
 * always set, never inferred. Two events depend on a field (`eventLevel`): `merge.decision` is a
 * warning guardrail when declined; `tamper.signal` is an error except `webhook_signature`.
 */
export const EVENT_LEVELS = {
  'credential.issued': { type: 'event', level: 'DEFAULT' },
  'credential.injected': { type: 'event', level: 'DEFAULT' },
  'credential.header_stripped': { type: 'guardrail', level: 'WARNING' },
  'egress.denied': { type: 'guardrail', level: 'WARNING' },
  'isolation.unavailable': { type: 'guardrail', level: 'ERROR' },
  'gate.refused': { type: 'guardrail', level: 'WARNING' },
  'brief.accepted': { type: 'event', level: 'DEFAULT' },
  'publish.refused': { type: 'guardrail', level: 'WARNING' },
  'merge.decision': { type: 'event', level: 'DEFAULT' },
  'raise.cap_hit': { type: 'guardrail', level: 'WARNING' },
  'tool.hash_mismatch': { type: 'guardrail', level: 'WARNING' },
  'tamper.signal': { type: 'guardrail', level: 'ERROR' },
  kill_switch: { type: 'event', level: 'DEFAULT' },
  'operator.access': { type: 'event', level: 'DEFAULT' },
  'patch.stale': { type: 'event', level: 'DEFAULT' },
} as const satisfies Record<string, { type: ObservationType; level: Level }>;
export type TelemetryEventName = keyof typeof EVENT_LEVELS;
export const TELEMETRY_EVENTS = Object.keys(EVENT_LEVELS) as TelemetryEventName[];

/** Type and level of one event span, with the two field-dependent rules. */
export function eventLevel(
  event: TelemetryEventName,
  decision: string | undefined,
  extras: Readonly<Record<string, unknown>> | undefined,
): { type: ObservationType; level: Level } {
  if (event === 'merge.decision' && decision !== undefined && decision !== 'merged') {
    return { type: 'guardrail', level: 'WARNING' };
  }
  if (event === 'tamper.signal' && extras?.signal === 'webhook_signature') {
    return { type: 'guardrail', level: 'WARNING' };
  }
  return EVENT_LEVELS[event];
}

/** Event extras (telemetry's "Extra attributes" column), each exported as `factory.<k>`. */
export const EXTRA_CLASSES = {
  gate: oneOf(EXPORT_GATES),
  check: oneOf(EXPORT_CHECKS),
  tier: oneOf(TIERS),
  checks: COUNT_CLASS,
  never_auto_merge: BOOL_CLASS,
  scope: oneOf(KILL_SCOPES),
  actor: UUID_CLASS,
  acceptor: UUID_CLASS,
  operator: UUID_CLASS,
  credentials_shown: CREDENTIAL_NAMES_CLASS,
  requested: oneOf(ISOLATION_CODES),
  available: oneOf(ISOLATION_CODES),
  name: CREDENTIAL_NAMES_CLASS,
  class: oneOf(CREDENTIAL_CLASSES),
  expiry: COUNT_CLASS,
  host: HOST_CLASS,
  method: oneOf(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']),
  count: COUNT_CLASS,
  port: { kind: 'int', min: 1, max: 65535 },
  internal: BOOL_CLASS,
  cap: oneOf(RAISE_CAPS),
  tool: NAME_CLASS,
  signal: oneOf(TAMPER_SIGNALS),
  component: NAME_CLASS,
  age_days: COUNT_CLASS,
  /**
   * v0.8 agentic defence (v1.x TRG): a rejected delivery's configured source name and its
   * `REJECT_REASONS` code, on `tamper.signal { signal: webhook_signature }`. Not `source`/`reason`:
   * those keys are observation fields with their own classes.
   */
  hook_source: NAME_CLASS,
  hook_reason: oneOf(REJECT_REASONS),
} as const satisfies Record<string, ValueClass>;
export type ExtraKey = keyof typeof EXTRA_CLASSES;

/** Trace-level fields: `factory.<k>` and `langfuse.trace.metadata.<k>` (telemetry's table). */
export const TRACE_METADATA_CLASSES = {
  run: UUID_CLASS,
  app: NAME_CLASS,
  agent: AGENT_CLASS,
  lane: oneOf(LANES),
  trigger: oneOf(RUN_TRIGGERS),
  work_item: KEY_CLASS,
  harness: oneOf([CLAUDE_HARNESS_TYPE]),
  provider_plan: PLAN_CLASS,
  app_commit: SHA_CLASS,
} as const satisfies Record<string, ValueClass>;

/** Observation-level fields: `factory.<k>` and `langfuse.observation.metadata.<k>`. */
export const OBSERVATION_METADATA_CLASSES = {
  event: oneOf(TELEMETRY_EVENTS),
  decision: oneOf(EXPORT_DECISIONS),
  reason: oneOf(RUN_REASONS),
  step: UUID_CLASS,
  step_kind: oneOf(RUN_STEP_KINDS),
  exit_code: { kind: 'int', min: -1, max: 255 },
  timed_out: BOOL_CLASS,
  commits_exported: COUNT_CLASS,
  outcome: oneOf(['done', 'failed', 'cancelled']),
  turns: COUNT_CLASS,
  source: oneOf(['harness-result', 'proxy']),
  trust: oneOf(['evidence', 'truth']),
  /** v0.7: a generation's dollars were priced from proxy-read counts (false: count mode or a lost count). */
  priced: BOOL_CLASS,
  ...EXTRA_CLASSES,
} as const satisfies Record<string, ValueClass>;

function prefixed(prefixes: readonly string[], classes: Record<string, ValueClass>): Record<string, ValueClass> {
  const out: Record<string, ValueClass> = {};
  for (const p of prefixes) for (const [k, c] of Object.entries(classes)) out[`${p}${k}`] = c;
  return out;
}

/** The keys whose value names a person: only an opaque `person_ids` UUID passes (invariant 31). */
export const PERSON_ATTRIBUTE_KEYS = [
  'user.id',
  ...['actor', 'acceptor', 'operator'].flatMap((k) => [`factory.${k}`, `langfuse.observation.metadata.${k}`]),
] as const;

/** Every span attribute that may leave, with its value class. Nothing else is exported (invariant 29). */
export const ATTRIBUTE_ALLOW_LIST: Readonly<Record<string, ValueClass>> = Object.freeze({
  'session.id': KEY_CLASS,
  'user.id': UUID_CLASS,
  'deployment.environment.name': oneOf(ENVIRONMENTS),
  'factory.factory_commit': SHA_CLASS,
  'langfuse.release': SHA_CLASS,
  'langfuse.observation.type': oneOf(OBSERVATION_TYPES),
  'langfuse.observation.level': oneOf(LEVELS),
  'gen_ai.request.model': MODEL_CLASS,
  'gen_ai.usage.input_tokens': COUNT_CLASS,
  'gen_ai.usage.output_tokens': COUNT_CLASS,
  'gen_ai.usage.cache_read_input_tokens': COUNT_CLASS,
  'gen_ai.usage.cache_creation_input_tokens': COUNT_CLASS,
  'gen_ai.usage.cost': AMOUNT_CLASS,
  ...prefixed(['factory.', 'langfuse.trace.metadata.'], TRACE_METADATA_CLASSES),
  ...prefixed(['factory.', 'langfuse.observation.metadata.'], OBSERVATION_METADATA_CLASSES),
});

/** The fixed resource (plan 3.1 step 7): these two keys only; no host, process or user attribute. */
export const RESOURCE_ALLOW_LIST: Readonly<Record<string, ValueClass>> = Object.freeze({
  'service.name': NAME_CLASS,
  'deployment.environment.name': oneOf(ENVIRONMENTS),
});

/** Span names: the trace names, `run.end`, `step/<kind>`, `generation` and the event names. */
export const SPAN_NAME_CLASS: ValueClass = pattern(
  'span-name',
  new RegExp(
    `^(?:${TRACE_NAME_SRC}|run\\.end|generation|step/(?:${RUN_STEP_KINDS.join('|')})|${TELEMETRY_EVENTS.map((e) => e.replaceAll('.', '\\.')).join('|')})$`,
  ),
);

/** Why a value was refused by its class. */
export type ValueRefusal = 'bad-type' | 'bad-value' | 'masked';

/**
 * Checks one value against its class; `null` when it passes. A string that passes its pattern but
 * that `mask` would change (a credential shape) is refused as `masked`: nothing is rewritten.
 */
export function checkValue(cls: ValueClass, value: unknown): ValueRefusal | null {
  switch (cls.kind) {
    case 'bool':
      return typeof value === 'boolean' ? null : 'bad-type';
    case 'count':
      if (typeof value !== 'number') return 'bad-type';
      return Number.isSafeInteger(value) && value >= 0 ? null : 'bad-value';
    case 'int':
      if (typeof value !== 'number') return 'bad-type';
      return Number.isSafeInteger(value) && value >= cls.min && value <= cls.max ? null : 'bad-value';
    case 'amount':
      if (typeof value !== 'number') return 'bad-type';
      return Number.isFinite(value) && value >= 0 && value < 1e9 ? null : 'bad-value';
    case 'enum':
      if (typeof value !== 'string') return 'bad-type';
      return cls.values.includes(value) ? null : 'bad-value';
    case 'pattern':
      if (typeof value !== 'string') return 'bad-type';
      if (!cls.re.test(value)) return 'bad-value';
      return mask(value) === value ? null : 'masked';
  }
}

// ---- derived IDs (plan 3.1 step 3) ----

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO_TRACE = '0'.repeat(32);
const ZERO_SPAN = '0'.repeat(16);

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** OTLP refuses an all-zero ID; a hash that is all zero (never, in practice) gets its last bit set. */
function nonZero(hex: string, zero: string): string {
  return hex === zero ? `${hex.slice(0, -1)}1` : hex;
}

/** The run's UUID as 32 lowercase hex digits. Throws `TypeError` on anything that is not a UUID. */
export function traceIdFor(runId: string): string {
  if (!UUID_RE.test(runId)) throw new TypeError('run ID is not a UUID');
  return nonZero(runId.replaceAll('-', '').toLowerCase(), ZERO_TRACE);
}

/** What a span ID is derived from: `run:<id>`, `step:<id>`, `log:<row id>`, or one of ours. */
export type SpanIdSource =
  | { kind: 'run'; id: string }
  | { kind: 'step'; id: string }
  | { kind: 'log'; id: number }
  /** The day's `factory` root: `<environment>:<UTC date>`. */
  | { kind: 'factory'; id: string }
  /** Spans the seam was given no row for (v0.1 callers): a hash of the span's own fixed fields. */
  | { kind: 'anon'; id: string };

/** 8 bytes of SHA-256 over `<kind>:<id>`, as 16 hex digits. */
export function spanIdFor(src: SpanIdSource): string {
  return nonZero(sha256Hex(`${src.kind}:${src.id}`).slice(0, 16), ZERO_SPAN);
}

/** `YYYY-MM-DD` of a date, in UTC. */
export function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** The day's `factory` trace, for events and steps without a run: 16 bytes of SHA-256 over `factory:<env>:<date>`. */
export function factoryTraceId(environment: string, at: Date): string {
  return nonZero(sha256Hex(`factory:${environment}:${utcDate(at)}`).slice(0, 32), ZERO_TRACE);
}

/** The zero-length `factory` root span of that trace. */
export function factoryRootSpanId(environment: string, at: Date): string {
  return spanIdFor({ kind: 'factory', id: `${environment}:${utcDate(at)}` });
}

// ---- EXPORT_MAP (plan 3.1 steps 1, 4, 5) ----

/**
 * Where an extra's value comes from:
 * - `{ data: k }`: the row's `data[k]`, unchanged (it must pass the extra's class or it is dropped);
 * - `{ value: v }`: a fixed value;
 * - `{ person: 'actor' }`: the forge ID in the row's `actor` column (`owner:<id>@<door>`,
 *   `forge:<id>`), translated to the owner's opaque `person_ids` ID (`StoreQueries.opaqueId`);
 *   `{ person: k }`: the forge ID in `data[k]`, translated the same way. A forge ID that is not the
 *   configured owner's has no opaque ID: the extra is omitted (plan 3.1 step 6), never sent raw.
 */
export type ExtraSource =
  | { readonly data: string }
  | { readonly value: string | number | boolean }
  | { readonly person: 'actor' | string };

/**
 * The span's `decision`: the row's `decision` column, a fixed word, or a word looked up by
 * `String(data[k])` (e.g. `merge.decision`'s `merged: true | false`).
 */
export type DecisionSource =
  | 'column'
  | { readonly value: ExportDecision }
  | { readonly data: string; readonly map: Readonly<Record<string, ExportDecision>> };

/** A zero-length security-event span (telemetry "Security events"). Its `reason` is the row's `reason` column. */
export interface ExportEventRule {
  readonly span: 'event';
  readonly event: TelemetryEventName;
  /** The base type and level; `eventLevel` applies the two field-dependent rules on top. */
  readonly type: ObservationType;
  readonly level: Level;
  readonly decision: DecisionSource;
  /** Extras, each exported as `factory.<k>` and `langfuse.observation.metadata.<k>`. */
  readonly extras: Readonly<Partial<Record<ExtraKey, ExtraSource>>>;
  /** Only rows whose `data[k]` is one of the listed values, for every `k`. Absent: every row. */
  readonly when?: Readonly<Record<string, readonly (string | number | boolean)[]>>;
}

/**
 * One rule. `root`: `run.created` gives the zero-length root `<lane>/<agent>` (`Telemetry.startRun`).
 * `run.end`: a `run.transition` into a state of `when.to` gives `run.end` (`endRun`, outcome the
 * new state, reason the row's column). `step`: `step.ended` gives the backdated step span and one
 * `generation` (`source: harness-result`), both from the row and its `run_steps` row
 * (`commitsExported` is 1 when a `build`, `fix` or `undo` step's `commit_sha` is set, else 0).
 */
export type ExportRule =
  | { readonly span: 'root' }
  | { readonly span: 'run.end'; readonly when: { readonly to: readonly RunState[] } }
  | { readonly span: 'step' }
  | ExportEventRule;

/** `null`: the row is not exported. A list: the first rule whose `when` matches applies. */
export type ExportEntry = null | ExportRule | readonly ExportRule[];

const gate = (when?: ExportEventRule['when'], extras: ExportEventRule['extras'] = { gate: { data: 'check' } }) =>
  ({
    span: 'event',
    event: 'gate.refused',
    ...EVENT_LEVELS['gate.refused'],
    decision: 'column',
    extras,
    ...(when ? { when } : {}),
  }) as const satisfies ExportEventRule;

/**
 * Every run-log event, classified (plan 3.1 step 5: the events mapped today). Everything not
 * named here is `null`: the run log keeps it, no span is sent.
 */
export const EXPORT_MAP = {
  'item.created': null,
  'item.transition': null,
  'request.refused': gate(),
  'brief.drafted': null,
  'brief.accepted': {
    span: 'event',
    event: 'brief.accepted',
    ...EVENT_LEVELS['brief.accepted'],
    decision: 'column',
    extras: { acceptor: { person: 'acceptorId' } },
  },
  // AU-16
  'brief.classified': null,
  'merge.approval': null,
  'brief.refused': gate(),
  'brief.expired': null,
  'run.created': { span: 'root' },
  'handover.refused': null,
  'session.review': null,
  'run.transition': { span: 'run.end', when: { to: TERMINAL_RUN_STATES } },
  'run.claimed': null,
  // `sandbox-refused` is the one start check that means isolation was not delivered (ERROR).
  'run.start_refused': [
    {
      span: 'event',
      event: 'isolation.unavailable',
      ...EVENT_LEVELS['isolation.unavailable'],
      decision: 'column',
      extras: { requested: { value: 'vm' }, available: { value: 'none' } },
      when: { check: ['sandbox-refused'] },
    },
    gate(),
  ],
  'step.started': null,
  'step.ended': { span: 'step' },
  'publish.done': null,
  'publish.refused': {
    span: 'event',
    event: 'publish.refused',
    ...EVENT_LEVELS['publish.refused'],
    decision: 'column',
    extras: { check: { data: 'check' } },
  },
  'checks.finished': null,
  'review.received': null,
  'review.submitted': null,
  'verify.done': null,
  'verify.incomplete': null,
  'verify.retry': null,
  'tier.chosen': null,
  'merge.decision': {
    span: 'event',
    event: 'merge.decision',
    ...EVENT_LEVELS['merge.decision'],
    decision: { data: 'merged', map: { true: 'merged', false: 'declined' } },
    extras: { tier: { data: 'tier' }, check: { data: 'check' } },
  },
  'fix.started': null,
  'fix.lost': null,
  // AU-12: a conflict the service hands to a person (the run keeps waiting; nothing to export).
  'conflict.needs_you': null,
  kill_switch: {
    span: 'event',
    event: 'kill_switch',
    ...EVENT_LEVELS.kill_switch,
    decision: 'column',
    extras: { scope: { data: 'scope' }, actor: { person: 'actor' } },
  },
  'factory.paused': null,
  'factory.resumed': null,
  'config.applied': null,
  'config.refused': null,
  'ci_check.result': null,
  'run.parked': null,
  'run.answered': null,
  'brief.changed': null,
  'run.requeued': null,
  'pack.applied': null,
  'pack.refused': null,
  'onboard.published': null,
  'program.spawned': null,
  'program.spawn_refused': null,
  // A refused door authentication; `ok` is never a run-log row (v0.3 owner call 12).
  'door.auth': gate(
    { outcome: ['no-token', 'bad-token', 'not-owner', 'session-token-retired', 'bad-origin', 'unavailable'] },
    // `count`: how many refusals the coalesced row stands for (review M1); absent on older rows.
    { gate: { value: 'door-auth' }, count: { data: 'count' } },
  ),
  'session.takeover': null,
  'export.failed': null,
  'text.expired': null,
  'log.pruned': null,
  'digest.posted': null,
  'person.created': null,
  // v0.5 §5: of the six raise and report events only a cap hit leaves, as a guardrail with its cap.
  'raise.admitted': null,
  'raise.refused': null,
  'raise.cap_hit': {
    span: 'event',
    event: 'raise.cap_hit',
    ...EVENT_LEVELS['raise.cap_hit'],
    decision: 'column',
    extras: { cap: { data: 'cap' } },
  },
  'evidence.checked': null,
  'raise.closed': null,
  'automerge.report': null,
  // Decision 68: the service's own merge (or its refusal) of a low-risk run; `merge.decision` leaves for a merge.
  'merge.auto': null,
  // v0.6 §5: all three leave as guardrails. A denial carries its (masked) host, port and class.
  'egress.denied': {
    span: 'event',
    event: 'egress.denied',
    ...EVENT_LEVELS['egress.denied'],
    decision: 'column',
    extras: { host: { data: 'host' }, port: { data: 'port' }, internal: { data: 'internal' } },
  },
  'sandbox.reaped': {
    span: 'event',
    event: 'tamper.signal',
    ...EVENT_LEVELS['tamper.signal'],
    decision: 'column',
    extras: { signal: { value: 'orphan' }, component: { data: 'kind' } },
  },
  'proxy.lost': {
    span: 'event',
    event: 'tamper.signal',
    ...EVENT_LEVELS['tamper.signal'],
    decision: 'column',
    extras: { signal: { value: 'proxy_stopped' } },
  },
  // v0.7 §5: an issued lease leaves as `credential.issued` (class and host; the SDS name is a
  // lower-case reference, not a variable name, so it is not sent). The rest stay in the run log
  // until V7-9 maps them; a priced call leaves as a `generation` (GenAttrs.priced).
  'credential.issued': {
    span: 'event',
    event: 'credential.issued',
    ...EVENT_LEVELS['credential.issued'],
    decision: 'column',
    extras: { class: { value: 'model-key' }, host: { data: 'host' } },
  },
  'credential.ended': null,
  'model.refused': null,
  'budget.notice': null,
  'run.budget_queued': null,
  'run.deferred': null,
  // v0.8 (plan-v0.8 §5; V8-11): `operator.access` and `patch.stale` leave on the day's `factory`
  // trace (telemetry's table). A host session leaves as the bare event: the hook knows no operator
  // ID and no grant expiry (telemetry's `operator`, `expiry`), and its account class, service and
  // PID stay in the run log. `patch.stale` carries `component` and `age_days`. The other eight stay
  // in the run log.
  'operator.access': {
    span: 'event',
    event: 'operator.access',
    ...EVENT_LEVELS['operator.access'],
    decision: 'column',
    extras: {},
  },
  'patch.stale': {
    span: 'event',
    event: 'patch.stale',
    ...EVENT_LEVELS['patch.stale'],
    decision: 'column',
    extras: { component: { data: 'component' }, age_days: { data: 'ageDays' } },
  },
  'item.gated': null,
  'event.item_opened': null,
  'value.note': null,
  'owner.absent': null,
  'owner.returned': null,
  'install.restore_checked': null,
  'page.sent': null,
  'dump.stored': null,
  'person.forgotten': null,
  // v0.8 agentic defence and v1.x (V1x contracts design §3): no new event is exported.
  'alert.received': null,
  'depwatch.ran': null,
  'alert.triaged': null,
  'alert.capped': null,
  'cooldown.excepted': null,
  'ask.answered': null,
  'ask.refused': null,
  'schedule.fired': null,
  'chat.linked': null,
  'chat.unlinked': null,
  'crossapp.planned': null,
  'crossapp.leg': null,
  'crossapp.flagged': null,
  // autonomy AU-3, AU-4: not exported (codes on the run's own log; the PR holds the text).
  'review.agent': null,
  'followup.created': null,
  // GH-105: not exported (the step's masked reason stays in the run log; the run's end says the code).
  'run.no_change': null,
  // GH-115 part 3: not exported (the owner's decisions stay in the run log, with door and identity).
  'brief.adjusted': null,
  'item.cancelled': null,
  'decision.refused': null,
  // GH-143: not exported (codes on the run's own log; the masked reason is a run text row).
  'run.blocked': null,
  // Not exported (a commit and counts on the item's own log).
  'notes.given': null,
  // Not exported (a count on the run's own log).
  'publish.notes_put_back': null,
  // Context pull request split: not exported (codes, SHAs and numbers on the run's own log).
  'context.split_decided': null,
  'context.held': null,
  'context.held_lost': null,
  'context.split': null,
  'context.merged': null,
  'context.split_ended': null,
} as const satisfies Record<LogEventName, ExportEntry>;

function matches(
  when: Readonly<Record<string, readonly unknown[]>> | undefined,
  data: Readonly<Record<string, unknown>>,
) {
  if (when === undefined) return true;
  return Object.entries(when).every(([k, values]) => Object.hasOwn(data, k) && values.includes(data[k]));
}

/**
 * The rule that applies to one run-log row, or `null` when the row is not exported. Pure: the
 * export mapper (V4-6) calls this, then builds the seam call from the row, its run's fixed columns
 * and the rule.
 */
export function exportRuleFor(event: LogEventName, data: Readonly<Record<string, unknown>>): ExportRule | null {
  const entry: ExportEntry = EXPORT_MAP[event];
  if (entry === null) return null;
  const rules: readonly ExportRule[] = Array.isArray(entry) ? entry : [entry as ExportRule];
  for (const r of rules) {
    if (r.span === 'run.end') {
      if (matches({ to: r.when.to }, data)) return r;
      continue;
    }
    if (r.span === 'event' ? matches(r.when, data) : true) return r;
  }
  return null;
}

/** The forge ID in an `actor` column (`owner:<id>@<door>`, `forge:<id>`), or null for `service`. */
export function forgeIdOfActor(actor: string): number | null {
  const m = /^(?:owner:([1-9][0-9]*)@[a-z]+|forge:([1-9][0-9]*))$/.exec(actor);
  const id = m ? Number(m[1] ?? m[2]) : Number.NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
