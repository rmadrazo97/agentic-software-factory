// Admission (plan-v0.5 §3.1 step 3, §3.3; inv-39): the checks in their fixed order, dedupe and
// both caps, as one pure decision over facts the service knows and a snapshot the store reads
// under `RAISE_LOCK`. The service adds no judgement of quality: caps and keys only.
import type { AlertRaiseInput, StepKind } from '@asf/api';
import { scanRaiseText } from './input.js';
import {
  KEY_BLOCK_DAYS,
  type KeyMatch,
  NOT_OPEN_ITEM_STATES,
  RAISE_DEFAULTS,
  RAISE_STEP_KINDS,
  RAISE_TOOL,
  type RaiseCap,
  type RaiseCaps,
  type RaiseDecision,
  type RaiseFacts,
  type RaiseInput,
  type RaiseRefusal,
  type RaiseSnapshot,
} from './proposed-contract.js';

export const DAY_MS = 24 * 60 * 60 * 1000;

function capValue(v: unknown, fallback: number): number {
  if (v === undefined || v === null) return fallback;
  // A value that is not a non-negative integer fails closed: 0 pauses (ours).
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0;
}

/**
 * The effective caps from the effective `ceilings`. Absent fields take the built-in (Solo)
 * defaults; the spec layer has already applied "packs can only tighten" (V5-2).
 */
export function raiseCaps(ceilings: { maxRaisedPerDay?: unknown; maxOpenRaised?: unknown }): RaiseCaps {
  return {
    perDay: capValue(ceilings.maxRaisedPerDay, RAISE_DEFAULTS.perDay),
    open: capValue(ceilings.maxOpenRaised, RAISE_DEFAULTS.open),
  };
}

/**
 * 3.1 step 1 and the first check of step 3: a `build` or `fix` step, and `raise` in both the
 * effective agent's `tools` and `ceilings.tools`. An absent `ceilings.tools` allows nothing
 * (§13 call 8); so does an absent agent list.
 */
export function raiseToolAllowed(i: {
  stepKind: StepKind | string;
  agentTools: readonly string[] | null | undefined;
  ceilingsTools: readonly string[] | null | undefined;
}): boolean {
  if (!(RAISE_STEP_KINDS as readonly string[]).includes(i.stepKind)) return false;
  if (!Array.isArray(i.agentTools) || !Array.isArray(i.ceilingsTools)) return false;
  return i.agentTools.includes(RAISE_TOOL) && i.ceilingsTools.includes(RAISE_TOOL);
}

/**
 * The app is known and its `Policy.apps` entry allows the `request` trigger. Own properties only:
 * an app named `constructor` or `__proto__` must not find `Object.prototype`.
 */
export function appAllowsRaise(
  config: { apps: Record<string, unknown>; policy: { apps: Record<string, { triggers: readonly string[] }> } },
  app: string,
): boolean {
  if (!Object.hasOwn(config.apps, app) || !Object.hasOwn(config.policy.apps, app)) return false;
  const entry = config.policy.apps[app];
  return Array.isArray(entry?.triggers) && entry.triggers.includes('request');
}

/** The start of `now`'s UTC day: `maxRaisedPerDay` counts admitted raises from here (3.3). */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Until when a closed item blocks its key; null when it blocks nothing (no reason, `expired`, not closed). */
export function keyBlockedUntil(m: Pick<KeyMatch, 'state' | 'closeReason' | 'closedAt'>): Date | null {
  if (m.state !== 'cancelled' || m.closeReason === null || m.closedAt === null) return null;
  const days = KEY_BLOCK_DAYS[m.closeReason];
  if (!days) return null;
  return new Date(m.closedAt.getTime() + days * DAY_MS);
}

export type KeyClass =
  | { kind: 'open'; match: KeyMatch }
  | { kind: 'blocked'; until: Date }
  | { kind: 'regression'; match: KeyMatch }
  | { kind: 'none' };

/**
 * Dedupe (3.3): an open item takes an occurrence; else a closed item inside its block refuses;
 * else a merged item makes the new item its regression (the latest merged one); else nothing.
 */
export function classifyKey(matches: readonly KeyMatch[], now: Date): KeyClass {
  const open = matches.filter((m) => !(NOT_OPEN_ITEM_STATES as readonly string[]).includes(m.state));
  // The partial unique index allows one; should a store ever return two, take the oldest.
  const firstOpen = [...open].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
  if (firstOpen) return { kind: 'open', match: firstOpen };
  let until: Date | null = null;
  for (const m of matches) {
    const u = keyBlockedUntil(m);
    if (u && u.getTime() > now.getTime() && (!until || u > until)) until = u;
  }
  if (until) return { kind: 'blocked', until };
  const merged = matches
    .filter((m) => m.state === 'merged')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (merged) return { kind: 'regression', match: merged };
  return { kind: 'none' };
}

function refuse(code: RaiseRefusal, s: RaiseSnapshot, cap: RaiseCap | null = null): RaiseDecision {
  return { kind: 'refuse', code, cap, log: !s.refusalsLogged.includes(code) };
}

/**
 * The admission decision, checks in the plan's order: tool allowed; `maxRaisedPerDay: 0`; one
 * admitted call per run (an occurrence counts); app and `request` trigger; hidden text; dedupe;
 * the per-agent day cap; the open cap. An occurrence uses no cap. A refusal is logged once per
 * run and code (`log`), so a looping agent cannot fill the log.
 */
export function decideRaise(facts: RaiseFacts, s: RaiseSnapshot, now: Date): RaiseDecision {
  if (!facts.toolAllowed) return refuse('not-allowed', s);
  if (facts.caps.perDay <= 0) return refuse('raise-paused', s);
  if (s.runAdmitted) return refuse('one-per-run', s);
  if (!facts.appAllowed) return refuse('bad-app', s);
  if (facts.hiddenText) return refuse('hidden-text', s);
  const key = classifyKey(s.matches, now);
  if (key.kind === 'open') return { kind: 'occurrence', itemId: key.match.itemId, key: key.match.key };
  if (key.kind === 'blocked') return refuse('key-blocked', s);
  if (s.admittedToday >= facts.caps.perDay) return refuse('cap-per-day', s, 'per-day');
  if (s.undecided >= facts.caps.open) return refuse('cap-open', s, 'open');
  return { kind: 'new', regressionOf: key.kind === 'regression' ? key.match.itemId : null };
}

/**
 * Everything the service knows before the transaction, from the run token's step, the effective
 * config and the parsed input. `ceilings.tools` and the agent's `tools` come from V5-2's effective
 * fields (`EffectivePolicy.ceilings.tools`, `EffectiveLane.agentTools`).
 */
export function raiseFacts(i: {
  input: RaiseInput | AlertRaiseInput;
  stepKind: StepKind | string;
  agentTools: readonly string[] | null | undefined;
  ceilings: { tools?: readonly string[] | null; maxRaisedPerDay?: unknown; maxOpenRaised?: unknown };
  config: Parameters<typeof appAllowsRaise>[0];
}): RaiseFacts {
  return {
    toolAllowed: raiseToolAllowed({ stepKind: i.stepKind, agentTools: i.agentTools, ceilingsTools: i.ceilings.tools }),
    appAllowed: appAllowsRaise(i.config, i.input.app),
    hiddenText: scanRaiseText(i.input),
    caps: raiseCaps(i.ceilings),
  };
}
