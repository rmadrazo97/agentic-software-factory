// The run module's half of the key route (plan-v0.7 3.1 to 3.3, 3.5, 3.6; V7-6): which route a
// start uses, its meter mode and start class, the MCP door the microVM harness may reach, and the
// step's meter as the proxy sees it, watched for the refusals that end the step from outside.
// Pure, except `watchedMeter`'s callbacks. The budget's own rules are V7-5's (`ctx.budget`).
import {
  ApiError,
  type EffectiveConfig,
  MCP_PATH,
  type ModelRefusal,
  type ModelRouteName,
  routeOf,
  type SpendNote,
  type SreWakeup,
  type StartClass,
  toMicros,
  type WorkItem,
} from '@asf/api';
import type { Meter, UsageRecord } from '@asf/seams';
import { endsStep } from '../budget/admit.js';
import { meterModeOf } from '../budget/facts.js';
import { startClassOf } from '../budget/start-class.js';
import type { ServiceContext } from '../context.js';
import type { McpDoorRule } from '../egress/index.js';
import { stepMaxTurns } from './limits.js';

/**
 * The route the applied model map selects (plan 3.1): null for a pair `validate` refuses or a route
 * no longer in `MODEL_ROUTES`. Triage and session reviews run on it; a run on its own row's route.
 */
export function selectedRoute(config: EffectiveConfig): ModelRouteName | null {
  return routeOf(config.models.provider, config.models.plan);
}

/**
 * The route fields of a new run (plan 3.1, 3.6; request V7-6 #4): the route the applied model map
 * selects, fixed on the row (inv-67), and `spendNote` on `seat` only (a key route counts its spend).
 * Refuses (`ApiError`, `refused`) a map that names no route and a route the service has not wired,
 * so no run is made that could never start.
 */
export function newRunRoute(
  ctx: Pick<ServiceContext, 'routes'>,
  config: EffectiveConfig,
): { route: ModelRouteName; spendNote: SpendNote | null } {
  const route = selectedRoute(config);
  if (!route) throw new ApiError('refused', 'the model map names no route', 'route-unknown');
  if (ctx.routes[route]?.name !== route)
    throw new ApiError('refused', 'the model map’s route is not wired in this service', 'route-not-wired');
  return { route, spendNote: route === 'seat' ? 'seat, uncounted' : null };
}

/**
 * Plan 3.6 step 3, `route-changed`: a run whose row names another route than the applied model map
 * selects never starts a step (a queued run is cancelled, any later step refused): no run crosses
 * the switch from `seat` to a key route, or back.
 */
export function routeChanged(run: { route: ModelRouteName }, config: EffectiveConfig): boolean {
  return selectedRoute(config) !== run.route;
}

/**
 * Usage mode only where the deployment turned it on for the provider (after spike T-1); else count.
 * Review fix C8: the budget's own rule, not a copy.
 */
export const meterModeFor = meterModeOf;

/**
 * The run's dollar cap: `limits.maxBudgetUsd`, never above `ceilings.maxBudgetUsd` (combined by
 * min). Null when the Runner sets none.
 */
export function runBudgetUsd(config: EffectiveConfig): number | null {
  const own = config.runner.limits?.maxBudgetUsd;
  if (own === undefined) return null;
  const ceiling = config.policy.ceilings.maxBudgetUsd;
  return ceiling === undefined ? own : Math.min(own, ceiling);
}

/** Count mode's call cap: two calls per `maxTurns` (plan 3.2). */
export function runCallCap(config: EffectiveConfig): number {
  return 2 * stepMaxTurns(config);
}

/**
 * A run's start class (3.3, ours), derived by the service from its accepted brief: a level-holder
 * (the owner, v0.7) accepted it → `person-accepted`; anything else → `background`. A run's row,
 * once fixed (`setRunMeter`, `setBudgetHold`), keeps its class. v0.8 agentic defence: every run is
 * inserted with its class (inv-85), so the stored one is returned; the derivation is for rows from
 * before that only.
 */
export function runStartClass(
  run: { trigger: string; startClass?: StartClass | null },
  brief: { status: string; acceptedBy: number | null } | null,
  ownerId: number,
): StartClass {
  if (run.startClass) return run.startClass;
  const accepted = brief?.status === 'accepted' && brief.acceptedBy === ownerId;
  return startClassOf({ kind: 'run', trigger: run.trigger, acceptedByLevelHolder: accepted });
}

/**
 * v0.8 agentic defence (plan-v0.8-security §4, call 4; inv-85): whether an `sre` wake-up's item takes
 * the fast lane: a `security-update` of severity `critical` or `high`, or a malicious-package (`MAL-`)
 * record. `medium`, `low` and `unknown` queue in normal order. Read from the parsed fixed fields only.
 */
export function fastLaneWakeup(w: Pick<SreWakeup, 'kind'> & { severity?: string; malicious?: boolean }): boolean {
  if (w.kind !== 'security-update') return false;
  return w.malicious === true || w.severity === 'critical' || w.severity === 'high';
}

/**
 * The class an event run is inserted with (`acceptEventBrief`; nobody accepts it): `security` for a
 * fast-lane wake-up, else `background`. The store also raises a `private` item's run (a `MAL-`
 * finding) to `security` whatever is passed, so a missed call here cannot demote it.
 */
export function eventRunStartClass(
  w: Pick<SreWakeup, 'kind'> & { severity?: string; malicious?: boolean },
): StartClass {
  return startClassOf({ kind: 'run', trigger: w.kind, acceptedByLevelHolder: false, securityItem: fastLaneWakeup(w) });
}

/**
 * The class a person-accepted run (accept, retry) is inserted with: `security` for an accepted
 * `private` item, else `person-accepted`. The store applies the same floor at insert (inv-85).
 */
export function acceptedRunStartClass(trigger: 'request' | 'retry', item: { private?: boolean }): StartClass {
  return startClassOf({ kind: 'run', trigger, acceptedByLevelHolder: true, securityItem: item.private === true });
}

/**
 * Triage's class (call 5): the triage of a level-holder's own request is `person-accepted`, of an
 * agent-raised item (or an unknown item) `background`. A session review (a run-less `verify`) is the
 * owner's own request: `person-accepted` (ours). v0.8 (3.2; request V8-4 §3): a tracker item a member
 * created (opaque `requester` set, not `gated`) is a level-holder's; a gated (non-member) item stays
 * `background`, so a flood of issues stops at 80% of the month.
 */
export function stepStartClass(
  kind: 'triage' | 'session-review',
  item: Pick<WorkItem, 'origin' | 'requesterId' | 'requester' | 'gated'> | null,
  ownerId: number,
): StartClass {
  if (kind === 'session-review') return 'person-accepted';
  if (!item) return 'background';
  const member = item.requesterId === ownerId || (item.requester != null && item.gated !== true);
  const raisedBy = item.origin === 'agent' ? 'agent' : member ? ('level-holder' as const) : ('person' as const);
  return startClassOf({ kind: 'triage', trigger: 'request', raisedBy });
}

/**
 * The MCP door as the microVM may reach it (3.5, inv-69): the door's bound port and `MCP_PATH`.
 * Null when the URL is not an `http` URL on that path: no rule, so no step with a token starts.
 */
export function mcpDoorOf(mcpUrl: string): McpDoorRule | null {
  let u: URL;
  try {
    u = new URL(mcpUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' || u.pathname !== MCP_PATH || u.search !== '' || u.username || u.password) return null;
  const port = u.port === '' ? 80 : Number(u.port);
  return Number.isSafeInteger(port) && port > 0 ? { port, path: MCP_PATH } : null;
}

/** A refusal or a record that ends the step from outside (3.2): the caps and drift; not `open-calls`. Review fix C8: the budget's rule. */
export const endsStepOn = endsStep;

/** Answer classes that stop the step and queue its run (plan 3.1; review fix C2). */
export type StopAnswer = 'budget' | 'auth' | 'queue';

export function isStopAnswer(c: string): c is StopAnswer {
  return c === 'budget' || c === 'auth' || c === 'queue';
}

/**
 * The step's meter as handed to the proxy (`ModelBinding.meter`): the budget's own, watched. A cap
 * refusal at `admit` or a drift record calls `onEnd` (once per reason seen; the caller ends the step
 * by the kill path, 3.2). `admit` throws through (the proxy refuses the call); `record` never throws.
 */
export function watchedMeter(
  inner: Meter,
  stepId: string,
  onEnd: (reason: ModelRefusal) => void,
  log: ServiceContext['log'],
  onAnswer?: (cls: StopAnswer) => void,
): Meter {
  return {
    async admit(s) {
      const r = await inner.admit(s);
      if (!r.ok && s === stepId && endsStepOn(r.reason)) onEnd(r.reason);
      return r;
    },
    async record(r: UsageRecord) {
      try {
        await inner.record(r);
      } catch {
        log.error('run.meter_record_failed', { stepId: r.stepId, seq: r.seq });
      }
      if (r.drift === true && r.stepId === stepId) onEnd('drift');
      // Review fix C2 (plan 3.1): a spend-limit or billing answer, a refused key or no upstream
      // stops the step; its run waits, and is never retried elsewhere.
      if (r.stepId === stepId && r.answer !== undefined && isStopAnswer(r.answer)) onAnswer?.(r.answer);
    },
    close: (s) => inner.close(s),
  };
}

/**
 * Count mode's harness-reported dollars as micro-dollars for `runs.reported_usd` (evidence only;
 * never part of `spend_usd`, inv-58). Null for anything that is not a finite, positive amount.
 */
export function reportedMicros(usd: number | undefined | null): bigint | null {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0 || usd > 1e6) return null;
  try {
    return toMicros(usd);
  } catch {
    return null;
  }
}
