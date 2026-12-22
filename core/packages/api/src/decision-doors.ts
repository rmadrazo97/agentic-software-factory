// GH-115 part 1 (specs/GH-115/1-decision-doors-setting.md): the owner's decision-doors setting.
// `spec.decisionDoors` in the control repo's local policy (`.factory/policies/local.yaml`, the
// always-human path) names the doors on which the owner may make a decision (accept, adjust,
// cancel). `cli` can never be removed. This step only reads and shows the setting: no door decides
// anything new yet. Later changes call `decisionDoorOn` before they offer or run a decision.
import { z } from 'zod';
import type { DoorKind } from './door.js';

/** The setting's door names, in display order. `chat` is the service's `slack` door kind. */
export const DECISION_DOORS = ['cli', 'console', 'mcp', 'chat'] as const;
export type DecisionDoor = (typeof DECISION_DOORS)[number];

export const DecisionDoorSchema = z.enum(DECISION_DOORS);

/** The effective doors when the local policy does not set `decisionDoors`. */
export const DEFAULT_DECISION_DOORS: readonly DecisionDoor[] = ['cli', 'console'];

/**
 * The part of `EffectiveConfig` the helpers read (structural, so this file does not import
 * `config.ts`, which imports it). `decisionDoors` may be absent only in hand-built test configs.
 */
export type DecisionDoorsConfig = { readonly policy?: { readonly decisionDoors?: readonly DecisionDoor[] } };

/** The rule a refused `decisionDoors` value names (a config problem; the value never applies). */
export const DECISION_DOORS_RULE = 'policy.decision-doors';

export function isDecisionDoor(v: unknown): v is DecisionDoor {
  return typeof v === 'string' && (DECISION_DOORS as readonly string[]).includes(v);
}

/** `doors` in the order of `DECISION_DOORS`, without duplicates. */
export function orderDecisionDoors(doors: readonly DecisionDoor[]): DecisionDoor[] {
  return DECISION_DOORS.filter((d) => doors.includes(d));
}

/**
 * Why a `decisionDoors` value is refused, or null when it is valid: a list of distinct names from
 * `DECISION_DOORS` that includes `cli`. One reason per value (the first found).
 */
export function decisionDoorsProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return 'decisionDoors must be a list of doors';
  if (value.length === 0) return 'decisionDoors must not be empty: it must include cli';
  const seen = new Set<string>();
  for (const door of value) {
    if (!isDecisionDoor(door)) {
      return `decisionDoors: unknown door '${String(door)}'; the doors are ${DECISION_DOORS.join(', ')}`;
    }
    if (seen.has(door)) return `decisionDoors: door '${door}' is listed twice`;
    seen.add(door);
  }
  if (!seen.has('cli')) return 'decisionDoors must include cli';
  return null;
}

/**
 * The setting name for one of the service's door kinds (`slack` is `chat`). GitHub sign-in §5.7
 * (plan item 18): `cli-https` is no decision door and has no name in the setting (null): its
 * decisions are confirmed in the browser, on the console (plan items 23, 24).
 */
export function decisionDoorOf(kind: DoorKind | 'console'): DecisionDoor | null {
  if (kind === 'cli-https') return null;
  return kind === 'slack' ? 'chat' : kind;
}

/**
 * The effective decision doors of `config` (the service's last applied config), in the order of
 * `DECISION_DOORS`. No config: the default. `cli` is in the list in every case.
 */
export function decisionDoorsOf(config: DecisionDoorsConfig | null | undefined): DecisionDoor[] {
  const doors: readonly DecisionDoor[] = config?.policy?.decisionDoors ?? DEFAULT_DECISION_DOORS;
  return orderDecisionDoors(['cli', ...doors]);
}

/**
 * True when the owner turned `door` on in `decisionDoors`. `cli` is always on, whatever the config
 * holds. With no config the default applies. `cli-https` is never on (`decisionDoorOf`).
 */
export function decisionDoorOn(config: DecisionDoorsConfig | null | undefined, door: DoorKind | 'console'): boolean {
  const name = decisionDoorOf(door);
  return name !== null && decisionDoorsOf(config).includes(name);
}

/**
 * `factory config`'s view of the setting: the effective doors (order of `DECISION_DOORS`) and
 * where they come from, `default` (no local policy sets it) or `policy` (the applied local policy).
 */
export const DecisionDoorsViewSchema = z
  .object({
    doors: z.array(DecisionDoorSchema).max(DECISION_DOORS.length),
    origin: z.enum(['default', 'policy']),
  })
  .strict();
export type DecisionDoorsView = z.infer<typeof DecisionDoorsViewSchema>;
