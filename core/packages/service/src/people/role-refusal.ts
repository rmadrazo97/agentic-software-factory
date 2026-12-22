// Spec SA/RV SA-7 (§5.1 gaps 2 and 3, owner decision D3): a refusal is a run-log row that names the
// person when the factory already knows them.
//
// - Gap 2: the role gate (`role-gate.ts`, `http.ts`) refused run control, `request`, `retry`, `close`
//   and `onboard` with a service-log line only. With `access.fromGitHub` on, a refusal there of an
//   action in `DECISION_REFUSAL_ACTIONS` (`ROLE_REFUSAL_LOGGED`) is now also `decision.refused
//   { action, check, access }`, so the Security & access screen can list it. A refused read writes
//   nothing (reads are polled), and neither does a call the gate did not judge (switch off, a door
//   token, the owner's stop that went ahead on the door token).
// - Gap 3: a refused person's row actor (`refusalActor`, used by the decision handlers' `refusedActor`
//   too): the configured owner keeps `owner:<id>@<door>`; a person who already has an opaque ID is
//   `person:<opaque>@<door>`; anyone else stays `service` (with `door`). The opaque ID is only read
//   (`store.knownPersonId`), never created, so a stranger still gets none (inv-78).
// - The check is one of the people rules the decision log already holds: no role is `not-a-member`,
//   a role below the need `level-too-low`, GitHub unreadable `level-unreadable`. A call that named no
//   app (`role-no-app`) or that a partial view cannot answer (`role-some-apps`, reads only) is about
//   its input, not the person: no row, as before. Nor does a call that named an item that does not
//   exist or an app outside the configuration: no role was read for it, and a row with no app would
//   show as factory-wide on the screen.
// - Gap 3 changes nothing while the switch is off (`refusedActor` asks `rolesOn` first).
// - Writing the row never changes the answer: a failed write is a service-log error and the caller
//   still gets the same refusal.
import {
  type AccessData,
  type Actor,
  type DecisionRefusalCheck,
  type DoorKind,
  ownerActor,
  personActor,
  type RoleAction,
  roleNeedFor,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { isRoleRefusalLogged, type RoleGateJudged, type RoleGateRefusal } from './role-gate.js';

/** The stored check of each gate rule; null: no row (the call's input, not the person). */
export const ROLE_GATE_CHECKS = {
  'role-none': 'not-a-member',
  'role-too-low': 'level-too-low',
  'role-unreadable': 'level-unreadable',
  'role-no-app': null,
  'role-some-apps': null,
} as const satisfies Record<RoleGateRefusal['rule'], DecisionRefusalCheck | null>;

/**
 * A refused person's row actor: the configured owner's own; a person who already has an opaque ID
 * (`store.knownPersonId`: read, never created); otherwise `service`. A failed read is `service`.
 */
export async function refusalActor(
  ctx: Pick<ServiceContext, 'config' | 'store'>,
  forgeId: number | null,
  door: DoorKind,
): Promise<Actor> {
  if (forgeId === null || !Number.isSafeInteger(forgeId) || forgeId <= 0) return 'service';
  if (forgeId === ctx.config.owner.id) return ownerActor(forgeId, door);
  let known: string | null = null;
  try {
    known = await ctx.store.knownPersonId(forgeId);
  } catch {
    // Unreadable: the row names nobody rather than failing the refusal.
  }
  return known === null ? 'service' : personActor(known, door);
}

export interface RoleGateRefused {
  forgeId: number;
  action: RoleAction;
  input: unknown;
  door: DoorKind;
  refusal: RoleGateRefusal;
  judged?: RoleGateJudged | undefined;
}

/**
 * Writes `decision.refused` for a role-gate refusal of a logged action (`ROLE_REFUSAL_LOGGED`);
 * anything else writes nothing. Never throws.
 */
export async function recordRoleRefusal(
  ctx: Pick<ServiceContext, 'config' | 'store' | 'log'>,
  r: RoleGateRefused,
): Promise<void> {
  const action = r.action;
  if (!isRoleRefusalLogged(action)) return;
  const check = ROLE_GATE_CHECKS[r.refusal.rule];
  if (check === null) return;
  try {
    const judged: RoleGateJudged = r.judged ?? {
      scope: roleNeedFor(action, r.input).scope === 'factory' ? 'control' : 'app',
      role: null,
    };
    const access: AccessData = {
      scope: judged.scope,
      ...(judged.app !== undefined ? { app: judged.app } : {}),
      role: judged.role,
      level: null,
      source: 'repo-role',
    };
    const named = (typeof r.input === 'object' && r.input !== null ? r.input : {}) as {
      key?: unknown;
      app?: unknown;
    };
    if (typeof named.app === 'string' && judged.app !== named.app) return;
    const item = typeof named.key === 'string' ? await ctx.store.getWorkItemByKey(named.key) : null;
    if (typeof named.key === 'string' && item === null) return;
    const actor = await refusalActor(ctx, r.forgeId, r.door);
    await ctx.store.appendLog({
      event: 'decision.refused',
      data: {
        action,
        check,
        ...(actor === 'service' ? { door: r.door } : {}),
        access,
      },
      workItemId: item?.id ?? null,
      runId: null,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor,
    });
  } catch (e) {
    ctx.log.error('people.role_refusal_log_failed', {
      action: r.action,
      rule: r.refusal.rule,
      error: e instanceof Error ? e.name : 'unknown',
    });
  }
}
