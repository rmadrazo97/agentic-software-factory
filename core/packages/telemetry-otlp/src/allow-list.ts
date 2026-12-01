// The attribute allow-list (telemetry: "Attribute allow-list and Langfuse mapping"; plan 3.1 and
// inv-29). Proposed for `packages/api/src/export.ts` as `ATTRIBUTE_ALLOW_LIST`, `EVENT_LEVELS`
// and `OBSERVATION_TYPES` (request ahead-v04-otlp); kept here until wave A, because this package
// may import `@asf/seams` only.
//
// Every key names its value class. No class admits free text: no spaces, no `/` outside the two
// `<a>/<b>` name shapes, no `@`, nothing longer than a registered name. `guard.ts` drops and
// counts any key not listed here and any value that fails its class or changes under `mask`.

import { STEP_KINDS } from '@asf/seams';

export type ValueClass =
  | { readonly kind: 'enum'; readonly values: readonly string[] }
  | { readonly kind: 'pattern'; readonly name: string; readonly re: RegExp }
  | { readonly kind: 'count' }
  | { readonly kind: 'int'; readonly min: number; readonly max: number }
  | { readonly kind: 'amount' }
  | { readonly kind: 'bool' };

const pattern = (name: string, re: RegExp): ValueClass => ({ kind: 'pattern', name, re });
const oneOf = (values: readonly string[]): ValueClass => ({ kind: 'enum', values });

const SEG = '[a-z0-9][a-z0-9._-]{0,62}';
/** Lowercase UUID, as Postgres prints `gen_random_uuid()`. */
export const UUID = pattern('uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
/** Work-item key (api `WorkItemKeySchema`). */
export const KEY = pattern('key', /^ASF-[1-9][0-9]{0,9}$/);
/** Git object ID (api `ShaSchema`). */
export const SHA = pattern('sha', /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
/** A fixed code: lowercase words joined by `-`, `_` or `.`, at most 64 characters. */
export const CODE = pattern('code', /^(?=.{1,64}$)[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)*$/);
/** A registered name (app, lane, trigger, harness, tool, component; api `AppNameSchema`). */
export const NAME = pattern('name', /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/);
/** `<pack>:<agent>` or `<agent>`. */
export const AGENT = pattern('agent', new RegExp(`^${SEG}(?::${SEG})?$`));
/** `<provider>/<plan>`, e.g. `anthropic/seat`. */
export const PLAN = pattern('plan', new RegExp(`^${SEG}/${SEG}$`));
/** A model ID: no `/`, so never a path. */
export const MODEL = pattern('model', /^[a-z0-9][a-z0-9._:@-]{0,99}$/);
/** A lowercase DNS host name: no scheme, port, path or user. */
export const HOST = pattern(
  'host',
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/,
);
/** Credential names (`GITHUB_TOKEN`), comma-joined, at most 20. */
export const CREDENTIAL_NAMES = pattern('names', /^[A-Z][A-Z0-9_]{0,63}(?:,[A-Z][A-Z0-9_]{0,63}){0,19}$/);
/** `<lane>/<agent>` (a run trace) or `factory` (the day's trace). */
const TRACE_NAME_SRC = `factory|[A-Za-z0-9][A-Za-z0-9._-]{0,62}/${SEG}(?::${SEG})?`;
export const TRACE_NAME = pattern('trace-name', new RegExp(`^(?:${TRACE_NAME_SRC})$`));

export const COUNT: ValueClass = { kind: 'count' };
export const AMOUNT: ValueClass = { kind: 'amount' };
export const BOOL: ValueClass = { kind: 'bool' };

export const ENVIRONMENTS = ['production', 'pilot', 'local'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const OBSERVATION_TYPES = ['span', 'generation', 'guardrail', 'event'] as const;
export type ObservationType = (typeof OBSERVATION_TYPES)[number];
export const LEVELS = ['DEFAULT', 'WARNING', 'ERROR'] as const;
export type Level = (typeof LEVELS)[number];

/**
 * Security events (telemetry: "Security events"), their observation type and level. `level` is
 * always set, never inferred. Two events depend on a field: `merge.decision` is a warning
 * guardrail when declined; `tamper.signal` is an error except `webhook_signature`.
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
  gate: CODE,
  check: CODE,
  tier: CODE,
  checks: COUNT,
  never_auto_merge: BOOL,
  scope: CODE,
  actor: UUID,
  acceptor: UUID,
  operator: UUID,
  credentials_shown: CREDENTIAL_NAMES,
  requested: CODE,
  available: CODE,
  name: CREDENTIAL_NAMES,
  class: CODE,
  expiry: COUNT,
  host: HOST,
  method: oneOf(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']),
  count: COUNT,
  port: { kind: 'int', min: 1, max: 65535 },
  internal: BOOL,
  cap: CODE,
  tool: NAME,
  signal: CODE,
  component: NAME,
  age_days: COUNT,
} as const satisfies Record<string, ValueClass>;
export type ExtraKey = keyof typeof EXTRA_CLASSES;

/** Trace-level fields: `factory.<k>` and `langfuse.trace.metadata.<k>` (telemetry's table). */
export const TRACE_METADATA_CLASSES = {
  run: UUID,
  app: NAME,
  agent: AGENT,
  lane: NAME,
  trigger: NAME,
  work_item: KEY,
  harness: NAME,
  provider_plan: PLAN,
  app_commit: SHA,
} as const satisfies Record<string, ValueClass>;

/** Observation-level fields: `factory.<k>` and `langfuse.observation.metadata.<k>`. */
export const OBSERVATION_METADATA_CLASSES = {
  event: oneOf(TELEMETRY_EVENTS),
  decision: CODE,
  reason: CODE,
  step: UUID,
  step_kind: oneOf([...STEP_KINDS, 'session']),
  exit_code: { kind: 'int', min: -1, max: 255 },
  timed_out: BOOL,
  commits_exported: COUNT,
  outcome: oneOf(['done', 'failed', 'cancelled']),
  turns: COUNT,
  source: oneOf(['harness-result', 'proxy']),
  trust: oneOf(['evidence', 'truth']),
  ...EXTRA_CLASSES,
} as const satisfies Record<string, ValueClass>;

function prefixed(prefixes: readonly string[], classes: Record<string, ValueClass>): Record<string, ValueClass> {
  const out: Record<string, ValueClass> = {};
  for (const p of prefixes) for (const [k, c] of Object.entries(classes)) out[`${p}${k}`] = c;
  return out;
}

/** Every span attribute that may leave, with its value class. Nothing else is exported. */
export const ATTRIBUTE_ALLOW_LIST: Readonly<Record<string, ValueClass>> = Object.freeze({
  'session.id': KEY,
  'user.id': UUID,
  'deployment.environment.name': oneOf(ENVIRONMENTS),
  'factory.factory_commit': SHA,
  'langfuse.release': SHA,
  'langfuse.observation.type': oneOf(OBSERVATION_TYPES),
  'langfuse.observation.level': oneOf(LEVELS),
  'gen_ai.request.model': MODEL,
  'gen_ai.usage.input_tokens': COUNT,
  'gen_ai.usage.output_tokens': COUNT,
  'gen_ai.usage.cache_read_input_tokens': COUNT,
  'gen_ai.usage.cache_creation_input_tokens': COUNT,
  'gen_ai.usage.cost': AMOUNT,
  ...prefixed(['factory.', 'langfuse.trace.metadata.'], TRACE_METADATA_CLASSES),
  ...prefixed(['factory.', 'langfuse.observation.metadata.'], OBSERVATION_METADATA_CLASSES),
});

/** The fixed resource (plan 3.1 step 7): these two keys only; no host, process or user attribute. */
export const RESOURCE_ALLOW_LIST: Readonly<Record<string, ValueClass>> = Object.freeze({
  'service.name': NAME,
  'deployment.environment.name': oneOf(ENVIRONMENTS),
});

/** Span names: the trace names, `run.end`, `step/<kind>`, `generation` and the event names. */
export const SPAN_NAME_CLASS: ValueClass = pattern(
  'span-name',
  new RegExp(
    `^(?:${TRACE_NAME_SRC}|run\\.end|generation|step/(?:${[...STEP_KINDS, 'session'].join('|')})|${TELEMETRY_EVENTS.map((e) => e.replaceAll('.', '\\.')).join('|')})$`,
  ),
);
