// Seam attributes to spans (plan 3.1 step 4; telemetry: "What is traced", "Security events").
// Pure: the caller passes the time and the drop counter. One run is one trace: a zero-length root
// `<lane>/<agent>`, a backdated span per step with its `generation`s under it (one per priced call
// from the proxy, or one from the harness result), zero-length event spans, and a closing
// `run.end`. Anything without a run goes on the day's `factory` trace.
import {
  checkValue,
  type Environment,
  EVENT_LEVELS,
  type EventAttrs,
  EXTRA_CLASSES,
  eventLevel,
  factoryRootSpanId,
  factoryTraceId,
  type GenAttrs,
  type Level,
  type ObservationType,
  type RunAttrs,
  type RunFields,
  SPAN_NAME_CLASS,
  type StepAttrs,
  spanIdFor,
  type TelemetryEventName,
  traceIdFor,
  utcDate,
} from '@asf/seams';
import { type Attributes, type DropCounts, guardAttributes } from './guard.js';

export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  start: Date;
  end: Date;
  attributes: Attributes;
  /** Set when the span is on a `factory` trace: the UTC date whose root goes with it. */
  factoryDay?: string;
}

export interface BuildContext {
  environment: Environment;
  /** The clock's now, used when a call carries no `at`. */
  now: Date;
  counts: DropCounts;
}

/** Trace-level attributes: the allow-list's neutral names and their `langfuse.trace.metadata.*` aliases. */
function traceAttributes(
  env: Environment,
  run: Partial<RunFields> | undefined,
  runId: string | undefined,
  workItemKey: string | undefined,
): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    run: runId ?? run?.runId,
    app: run?.app,
    agent: run?.agent,
    lane: run?.lane,
    trigger: run?.trigger,
    work_item: run?.workItemKey ?? workItemKey,
    harness: run?.harness,
    provider_plan: run?.providerPlan,
    app_commit: run?.appCommit,
  };
  const out: Record<string, unknown> = {
    'deployment.environment.name': env,
    'session.id': run?.workItemKey ?? workItemKey,
    'user.id': run?.requesterId,
    'factory.factory_commit': run?.factoryCommit,
    'langfuse.release': run?.factoryCommit,
  };
  for (const [k, v] of Object.entries(meta)) {
    out[`factory.${k}`] = v;
    out[`langfuse.trace.metadata.${k}`] = v;
  }
  return out;
}

/** Observation-level attributes: `factory.<k>`, `langfuse.observation.metadata.<k>`, type and level. */
function observationAttributes(
  type: ObservationType,
  level: Level,
  fields: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    'langfuse.observation.type': type,
    'langfuse.observation.level': level,
  };
  for (const [k, v] of Object.entries(fields)) {
    out[`factory.${k}`] = v;
    out[`langfuse.observation.metadata.${k}`] = v;
  }
  return out;
}

function spanName(name: string, fallback: string, counts: DropCounts): string {
  if (checkValue(SPAN_NAME_CLASS, name) === null) return name;
  counts['bad-value'] += 1;
  return fallback;
}

function validRunId(runId: string | undefined): string | undefined {
  if (runId === undefined) return undefined;
  try {
    traceIdFor(runId);
    return runId;
  } catch {
    return undefined;
  }
}

/** Where a span goes: the run's trace under `parent`, or the day's `factory` trace under its root. */
function placement(
  ctx: BuildContext,
  runId: string | undefined,
  at: Date,
  parent: string | undefined,
): Pick<SpanRecord, 'traceId' | 'parentSpanId' | 'factoryDay'> {
  if (runId !== undefined) {
    return { traceId: traceIdFor(runId), parentSpanId: parent ?? spanIdFor({ kind: 'run', id: runId }) };
  }
  return {
    traceId: factoryTraceId(ctx.environment, at),
    parentSpanId: factoryRootSpanId(ctx.environment, at),
    factoryDay: utcDate(at),
  };
}

/** `startRun`: the zero-length root, named `<lane>/<agent>`. */
export function runRootSpan(a: RunAttrs, ctx: BuildContext): SpanRecord | null {
  const runId = validRunId(a.runId);
  if (runId === undefined) {
    ctx.counts.span += 1;
    return null;
  }
  const at = a.at ?? ctx.now;
  return {
    traceId: traceIdFor(runId),
    spanId: spanIdFor({ kind: 'run', id: runId }),
    name: spanName(`${a.lane}/${a.agent}`, 'run', ctx.counts),
    start: at,
    end: at,
    attributes: guardAttributes(
      { ...traceAttributes(ctx.environment, a, runId, undefined), ...observationAttributes('span', 'DEFAULT', {}) },
      ctx.counts,
    ),
  };
}

/** `endRun`: the closing zero-length `run.end` under the root, carrying the outcome. */
export function runEndSpan(a: RunAttrs, ctx: BuildContext): SpanRecord | null {
  const runId = validRunId(a.runId);
  if (runId === undefined) {
    ctx.counts.span += 1;
    return null;
  }
  const at = a.at ?? ctx.now;
  return {
    traceId: traceIdFor(runId),
    spanId: spanIdFor(a.logId !== undefined ? { kind: 'log', id: a.logId } : { kind: 'anon', id: `run.end:${runId}` }),
    parentSpanId: spanIdFor({ kind: 'run', id: runId }),
    name: 'run.end',
    start: at,
    end: at,
    attributes: guardAttributes(
      {
        ...traceAttributes(ctx.environment, a, runId, undefined),
        ...observationAttributes('span', 'DEFAULT', { outcome: a.outcome, reason: a.reason }),
      },
      ctx.counts,
    ),
  };
}

/** `step`: one sandbox lifetime, backdated from `startedAt` to `endedAt`. */
export function stepSpan(a: StepAttrs, ctx: BuildContext): SpanRecord | null {
  const runId = validRunId(a.runId ?? a.run?.runId);
  if ((a.runId !== undefined && runId === undefined) || !(a.startedAt instanceof Date)) {
    ctx.counts.span += 1;
    return null;
  }
  const end = a.endedAt instanceof Date && a.endedAt >= a.startedAt ? a.endedAt : a.startedAt;
  return {
    ...placement(ctx, runId, end, undefined),
    spanId: spanIdFor({ kind: 'step', id: a.stepId }),
    name: spanName(`step/${a.kind}`, 'step/build', ctx.counts),
    start: a.startedAt,
    end,
    attributes: guardAttributes(
      {
        ...traceAttributes(ctx.environment, a.run, runId, a.workItemKey),
        ...observationAttributes('span', 'DEFAULT', {
          step: a.stepId,
          step_kind: a.kind,
          exit_code: a.exitCode ?? undefined,
          timed_out: a.timedOut,
          commits_exported: a.commitsExported,
        }),
      },
      ctx.counts,
    ),
  };
}

/**
 * What `generation` reads: the seam's `GenAttrs` (since request V4-2 a run-less step's item key and
 * an optional model), plus the per-call fields of request V7-9, local until seams carries them.
 * A `source: 'proxy'` generation is one priced call: one `model_calls` row, keyed `(stepId, seq)`.
 */
export type GenerationInput = GenAttrs & {
  /** The call's number within its step (`model_calls.seq`): with `stepId`, its identity. Proxy only. */
  seq?: number;
  /** The call's dollars were priced from proxy-read counts (`model_calls.priced`). Proxy only. */
  priced?: boolean;
  /** The dollars the ledger stored for the call (`model_calls.usd`), priced once. Proxy only. */
  costUsd?: number;
};

/** A model name, or nothing: an absent, null or empty model is no model (never counted as a drop). */
function modelAttr(model: string | null | undefined): string | undefined {
  return model === '' || model === null ? undefined : model;
}

function tokenAttributes(a: GenerationInput): Record<string, unknown> {
  return {
    'gen_ai.usage.input_tokens': a.inputTokens ?? undefined,
    'gen_ai.usage.output_tokens': a.outputTokens ?? undefined,
    'gen_ai.usage.cache_read_input_tokens': a.cacheReadTokens ?? undefined,
    'gen_ai.usage.cache_creation_input_tokens': a.cacheWriteTokens ?? undefined,
  };
}

/**
 * `generation`. Two kinds, never mixed (v0.7 §8, V7-9):
 * - `source: 'proxy'`: one span per priced call, under its step, keyed by `(stepId, seq)` so a
 *   replayed row is the same span. Model, the four token counts and the ledger's stored dollars;
 *   `priced` as stored, and `trust: truth` only when it is true (a lost count is charged at the
 *   highest `maxCallUsd`, a cap and not a reading). No turns and no harness figure: a sandbox's
 *   report never rides on a proxy span. A proxy generation without its `seq` is dropped and counted.
 * - `source: 'harness-result'`: one per step (count mode: one per model and step), numbers only,
 *   always `priced: false` and `trust: evidence`.
 * Only fixed fields are read: no prompt, answer or body field exists here, and any other key on the
 * input is never looked at (inv-29, inv-30).
 */
export function generationSpan(a: GenerationInput, ctx: BuildContext): SpanRecord | null {
  const runId = validRunId(a.runId ?? a.run?.runId);
  if (a.runId !== undefined && runId === undefined) {
    ctx.counts.span += 1;
    return null;
  }
  const proxy = a.source === 'proxy';
  if (proxy && !(Number.isSafeInteger(a.seq) && (a.seq as number) >= 0)) {
    ctx.counts.span += 1;
    return null;
  }
  const at = a.at ?? ctx.now;
  const parent = runId !== undefined ? spanIdFor({ kind: 'step', id: a.stepId }) : undefined;
  const spanId = proxy
    ? spanIdFor({ kind: 'anon', id: `call:${a.stepId}:${a.seq}` })
    : spanIdFor(a.logId !== undefined ? { kind: 'log', id: a.logId } : { kind: 'anon', id: `gen:${a.stepId}` });
  const priced = proxy && a.priced === true;
  const fields = proxy
    ? { step: a.stepId, source: 'proxy', priced, trust: priced ? 'truth' : 'evidence' }
    : { step: a.stepId, turns: a.turns, source: 'harness-result', priced: false, trust: 'evidence' };
  return {
    ...placement(ctx, runId, at, parent),
    spanId,
    name: 'generation',
    start: at,
    end: at,
    attributes: guardAttributes(
      {
        ...traceAttributes(ctx.environment, a.run, runId, a.workItemKey),
        ...observationAttributes('generation', 'DEFAULT', fields),
        'gen_ai.request.model': modelAttr(a.model),
        ...tokenAttributes(a),
        'gen_ai.usage.cost': proxy ? a.costUsd : a.reportedCostUsd,
      },
      ctx.counts,
    ),
  };
}

/** Event extras: only telemetry's extra keys; any other key is counted and never reaches a `factory.*` name. */
function knownExtras(
  extras: Readonly<Record<string, unknown>> | undefined,
  counts: DropCounts,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(extras ?? {})) {
    if (Object.hasOwn(EXTRA_CLASSES, k)) out[k] = v;
    else counts['unknown-key'] += 1;
  }
  return out;
}

function isTelemetryEvent(name: string): name is TelemetryEventName {
  return Object.hasOwn(EVENT_LEVELS, name);
}

/**
 * `event`: a zero-length span named after the event, under the step, else the run, else the day's
 * `factory` trace. A run-less event goes under the `factory` root even when it names a step, so
 * it never points at a span on another day's trace. An unknown event name drops the whole span.
 */
export function eventSpan(a: EventAttrs, ctx: BuildContext): SpanRecord | null {
  const runId = validRunId(a.runId ?? a.run?.runId);
  if (!isTelemetryEvent(a.event) || (a.runId !== undefined && runId === undefined)) {
    ctx.counts.span += 1;
    return null;
  }
  const at = a.at ?? ctx.now;
  const { type, level } = eventLevel(a.event, a.decision, a.extras);
  const parent = runId !== undefined && a.stepId !== undefined ? spanIdFor({ kind: 'step', id: a.stepId }) : undefined;
  const anonId = `evt:${a.event}:${runId ?? ''}:${a.stepId ?? ''}:${at.toISOString()}`;
  return {
    ...placement(ctx, runId, at, parent),
    spanId: spanIdFor(a.logId !== undefined ? { kind: 'log', id: a.logId } : { kind: 'anon', id: anonId }),
    name: a.event,
    start: at,
    end: at,
    attributes: guardAttributes(
      {
        ...traceAttributes(ctx.environment, a.run, runId, a.workItemKey),
        ...observationAttributes(type, level, {
          ...knownExtras(a.extras, ctx.counts),
          event: a.event,
          decision: a.decision,
          reason: a.reason,
          step: a.stepId,
        }),
      },
      ctx.counts,
    ),
  };
}

/** The day's zero-length `factory` root, at 00:00 UTC so every re-send is the same span. */
export function factoryRootSpan(environment: Environment, day: string, counts: DropCounts): SpanRecord {
  const at = new Date(`${day}T00:00:00.000Z`);
  return {
    traceId: factoryTraceId(environment, at),
    spanId: factoryRootSpanId(environment, at),
    name: 'factory',
    start: at,
    end: at,
    attributes: guardAttributes(
      { 'deployment.environment.name': environment, ...observationAttributes('span', 'DEFAULT', {}) },
      counts,
    ),
    factoryDay: day,
  };
}
