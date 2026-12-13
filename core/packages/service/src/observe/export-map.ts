// The row-to-attrs mapper (plan-v0.4 3.1 steps 1 and 3 to 6): one run-log row, with its run's fixed
// columns and its step, becomes the `Telemetry` calls `EXPORT_MAP` names. Only fixed columns,
// codes, counts and opaque IDs are read: never `getText`, never a title, never a login
// (invariants 29 to 31). Which keys may leave is the adapter's guard's job (`ATTRIBUTE_ALLOW_LIST`);
// this mapper never passes a value it did not pick from the rule.
import {
  type EffectiveConfig,
  type ExportDecision,
  type ExportEventRule,
  type ExportRow,
  type ExportRunColumns,
  exportRuleFor,
  forgeIdOfActor,
  fromMicros,
  type MeterMode,
  type ModelCall,
  opaqueIdOfActor,
  PersonIdSchema,
  type RunLogEntry,
} from '@asf/api';
import type { Environment, EventAttrs, GenAttrs, RunAttrs, RunFields, StepAttrs } from '@asf/seams';

/** The provider half of `provider_plan` (`anthropic/<route>`); typed so a second provider does not compile unnoticed. */
const PROVIDER: EffectiveConfig['models']['provider'] = 'anthropic';

/** One seam call, in the order the rows give them. */
export type SeamCall =
  | { kind: 'startRun'; a: RunAttrs }
  | { kind: 'endRun'; a: RunAttrs }
  | { kind: 'step'; a: StepAttrs }
  | { kind: 'generation'; a: GenAttrs }
  | { kind: 'event'; a: EventAttrs };

export interface MapContext {
  environment: Environment;
  /**
   * The owner's opaque `person_ids` ID for a forge ID, or null for anyone else (3.1 step 6:
   * `store.opaqueId`, which creates nothing for a stranger).
   */
  personId(forgeId: number): Promise<string | null>;
  /**
   * The model a run-less step ran with (triage, a session `verify`): the Runner tier's model under
   * the applied config, as the executor picks it. Null: no generation is sent for that step.
   */
  runlessModel(): string | null;
  /**
   * v0.7 (request V7-9 §2): the meter mode of a run-less step (triage, a session review) under the
   * applied config and deployment: `usage` only on a key route whose provider is in usage mode.
   * Absent or null: no per-call generations for run-less steps.
   */
  runlessMeterMode?(): MeterMode | null;
  /**
   * v0.7: the step's `model_calls` rows (`store.modelCallsOf`). Read only for a usage-mode step,
   * whose calls were all stored before its `step.ended` row (`Meter.close` runs first).
   */
  stepCalls?(stepId: string): Promise<readonly ModelCall[]>;
}

/** Why a row the map names produced no call (counted by the tick, never exported). */
export type Unmapped = 'no-run' | 'no-step';

export type MapResult = { calls: SeamCall[] } | { calls: []; unmapped: Unmapped };

const TERMINAL_OUTCOMES = ['done', 'failed', 'cancelled'] as const;
type Outcome = (typeof TERMINAL_OUTCOMES)[number];

function isOutcome(v: unknown): v is Outcome {
  return (TERMINAL_OUTCOMES as readonly unknown[]).includes(v);
}

/** The run's fixed columns as the seam names them. `requesterId` is the opaque ID, or absent. */
export async function runFields(run: ExportRunColumns, ctx: MapContext): Promise<RunFields> {
  const requesterId = await ctx.personId(run.requesterForgeId);
  return {
    runId: run.runId,
    workItemKey: run.workItemKey,
    app: run.app,
    agent: run.agent,
    lane: run.lane,
    trigger: run.trigger,
    harness: run.harnessType,
    providerPlan: `${PROVIDER}/${run.route}`,
    appCommit: run.appCommit,
    factoryCommit: run.factoryCommit,
    // Not the owner: no opaque ID exists, so none is passed (request V4-6; `user.id` is never a
    // forge ID or login, invariant 31).
    ...(requesterId !== null ? { requesterId } : {}),
    environment: ctx.environment,
  };
}

function eventDecision(rule: ExportEventRule, entry: RunLogEntry): ExportDecision | undefined {
  const src = rule.decision;
  if (src === 'column') return entry.decision;
  if ('value' in src) return src.value;
  const data = entry.data as Readonly<Record<string, unknown>>;
  return Object.hasOwn(src.map, String(data[src.data])) ? src.map[String(data[src.data])] : undefined;
}

function isPrimitive(v: unknown): v is string | number | boolean {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

/**
 * The rule's extras. A `data` extra passes only a scalar (the guard checks its class); a person
 * extra passes only the owner's opaque ID and is omitted for anyone else (3.1 step 6).
 */
async function eventExtras(
  rule: ExportEventRule,
  entry: RunLogEntry,
  ctx: MapContext,
): Promise<Record<string, string | number | boolean>> {
  const data = entry.data as Readonly<Record<string, unknown>>;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, src] of Object.entries(rule.extras)) {
    if (src === undefined) continue;
    if ('value' in src) {
      out[key] = src.value;
    } else if ('data' in src) {
      const v = data[src.data];
      if (isPrimitive(v)) out[key] = v;
    } else {
      const raw =
        src.person === 'actor' ? (opaqueIdOfActor(entry.actor) ?? forgeIdOfActor(entry.actor)) : data[src.person];
      // v0.8 (request V8-1 §1): a row the launch migration rewrote (or wrote since) already holds
      // the opaque ID, which is the exported `user.id` as it is.
      if (typeof raw === 'string' && PersonIdSchema.safeParse(raw).success) {
        out[key] = raw;
        continue;
      }
      const forgeId = typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? raw : null;
      const id = forgeId === null ? null : await ctx.personId(forgeId);
      if (id !== null) out[key] = id;
    }
  }
  return out;
}

/**
 * One stored model call as a proxy generation (request V7-9 §2): its `(stepId, seq)` identity, model,
 * the four counts and the ledger's dollars; never provider, status, price reference or any body.
 */
function callGeneration(c: ModelCall, where: Pick<GenAttrs, 'runId' | 'run' | 'workItemKey'>): SeamCall {
  return {
    kind: 'generation',
    a: {
      ...where,
      stepId: c.stepId,
      seq: c.seq,
      ...(c.model !== null ? { model: c.model } : {}),
      turns: 1,
      source: 'proxy',
      priced: c.priced,
      ...(c.input !== null ? { inputTokens: c.input } : {}),
      ...(c.output !== null ? { outputTokens: c.output } : {}),
      ...(c.cacheRead !== null ? { cacheReadTokens: c.cacheRead } : {}),
      ...(c.cacheWrite !== null ? { cacheWriteTokens: c.cacheWrite } : {}),
      costUsd: fromMicros(c.micros),
      at: c.at,
    },
  };
}

/** The seam calls for one exported row, in order; none when its rule is `null` or does not match. */
export async function mapRow(row: ExportRow, ctx: MapContext): Promise<MapResult> {
  const { entry } = row;
  const rule = exportRuleFor(entry.event, entry.data as Readonly<Record<string, unknown>>);
  if (rule === null) return { calls: [] };
  const run = row.run === null ? undefined : await runFields(row.run, ctx);
  const at = entry.at;
  const logId = entry.id;

  switch (rule.span) {
    case 'root':
      if (run === undefined) return { calls: [], unmapped: 'no-run' };
      return { calls: [{ kind: 'startRun', a: { ...run, at, logId } }] };

    case 'run.end': {
      const to = (entry.data as Readonly<Record<string, unknown>>).to;
      if (run === undefined || !isOutcome(to)) return { calls: [], unmapped: 'no-run' };
      return {
        calls: [
          {
            kind: 'endRun',
            a: { ...run, outcome: to, ...(entry.reason !== null ? { reason: entry.reason } : {}), at, logId },
          },
        ],
      };
    }

    case 'step': {
      if (entry.event !== 'step.ended') return { calls: [], unmapped: 'no-step' };
      const d = entry.data;
      const stepId = row.step?.stepId ?? entry.stepId;
      if (stepId === null) return { calls: [], unmapped: 'no-step' };
      // The step row's own times; without one, the log row's time and the harness's wall time.
      const startedAt = row.step?.startedAt ?? new Date(at.getTime() - d.wallMs);
      const endedAt = row.step?.endedAt ?? at;
      const committed =
        (d.kind === 'build' || d.kind === 'fix' || d.kind === 'undo') && (row.step?.commitSha ?? null) !== null;
      const where =
        run !== undefined
          ? { runId: run.runId, run }
          : row.workItemKey !== null
            ? { workItemKey: row.workItemKey }
            : {};
      const calls: SeamCall[] = [
        {
          kind: 'step',
          a: {
            ...where,
            stepId,
            kind: d.kind,
            startedAt,
            endedAt,
            exitCode: d.exitCode,
            timedOut: d.timedOut,
            commitsExported: committed ? 1 : 0,
            logId,
          },
        },
      ];
      // v0.7 (request V7-9 §2): in usage mode the proxy's records are the truth: one generation per
      // stored call, its dollars the ledger's. The harness result then goes without dollars, so a
      // backend that sums cost over generations counts each call once (no double count).
      const mode = row.run !== null ? (row.run.meterMode ?? null) : (ctx.runlessMeterMode?.() ?? null);
      const usage = mode === 'usage' && ctx.stepCalls !== undefined;
      // One generation per step from the harness result, as the executor sent it: only when the
      // harness reported turns (a step that never ran its harness has no result).
      const model = row.run?.modelId ?? ctx.runlessModel();
      if (d.turns !== null && model !== null) {
        calls.push({
          kind: 'generation',
          a: {
            // A run-less step's generation carries its item key (`session.id`), like its step (request V4-2).
            ...where,
            stepId,
            model,
            turns: d.turns,
            ...(d.reportedCostUsd !== null && !usage ? { reportedCostUsd: d.reportedCostUsd } : {}),
            source: 'harness-result',
            at,
            logId,
          },
        });
      }
      if (usage) for (const c of (await ctx.stepCalls?.(stepId)) ?? []) calls.push(callGeneration(c, where));
      return { calls };
    }

    case 'event': {
      const decision = eventDecision(rule, entry);
      const a: EventAttrs = {
        event: rule.event,
        ...(entry.runId !== null ? { runId: entry.runId } : {}),
        ...(entry.stepId !== null ? { stepId: entry.stepId } : {}),
        ...(decision !== undefined ? { decision } : {}),
        ...(entry.reason !== null ? { reason: entry.reason } : {}),
        extras: await eventExtras(rule, entry, ctx),
        at,
        logId,
        ...(run !== undefined ? { run } : row.workItemKey !== null ? { workItemKey: row.workItemKey } : {}),
      };
      return { calls: [{ kind: 'event', a }] };
    }
  }
}
