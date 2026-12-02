// Campaign progress as pure logic: a state, the events that move it, and the next action under the
// lane's review slots (code health §3: "Budget. Review slots, not agent time"). No I/O: the caller
// records events from the forge and counts the lane's open pull requests there.
//
// Rules:
// - Nothing sweeps before a person accepts, after a person closes, or while paused.
// - One work item holds one pull request slot. A new pull request opens only while the lane's open
//   count is under `min(lane.maxOpenPRs, ceilings.maxOpenPRs)`; slots are handed out one at a time.
// - CMP-1: a sweep pull request is merged by a person only; an agent or auto-merge is refused.
// - A conflicted pull request is regenerated before any new one opens (code health §3).
// - "Done" is a person closing the campaign; settled items only make it closable.

import type { SplitPlan, WorkItem } from './split.js';
import type { SweepMode } from './types.js';

export type Actor = { kind: 'person'; login: string } | { kind: 'agent'; name: string } | { kind: 'auto-merge' };

export type ItemStatus = 'pending' | 'open' | 'conflicted' | 'merged' | 'refused';
const SETTLED: ReadonlySet<ItemStatus> = new Set(['merged', 'refused']);
const HOLDS_SLOT: ReadonlySet<ItemStatus> = new Set(['open', 'conflicted']);

export interface ItemProgress {
  item: WorkItem;
  status: ItemStatus;
  pr: number | null;
}

export interface CampaignProgress {
  campaignId: string;
  accepted: { by: string; lane: string } | null;
  paused: boolean;
  closed: { by: string } | null;
  /** In plan order. */
  items: ItemProgress[];
}

export type CampaignEvent =
  | { type: 'accepted'; by: Actor; lane: string }
  | { type: 'paused'; by: Actor }
  | { type: 'resumed'; by: Actor }
  | { type: 'closed'; by: Actor }
  | { type: 'pr-opened'; itemId: string; pr: number }
  | { type: 'pr-conflicted'; itemId: string }
  | { type: 'pr-regenerated'; itemId: string }
  | { type: 'pr-merged'; itemId: string; by: Actor }
  /** The reviewer closed it unmerged; the target becomes an ignore entry with a reason. */
  | { type: 'pr-closed'; itemId: string; by: Actor };

export type ApplyResult = { ok: true; state: CampaignProgress } | { ok: false; error: string };

export function startProgress(plan: SplitPlan): CampaignProgress {
  return {
    campaignId: plan.campaignId,
    accepted: null,
    paused: false,
    closed: null,
    items: plan.items.map((item) => ({ item, status: 'pending', pr: null })),
  };
}

function personLogin(actor: Actor): string | null {
  return actor.kind === 'person' && actor.login.length > 0 ? actor.login : null;
}

function withItem(
  state: CampaignProgress,
  itemId: string,
  from: readonly ItemStatus[],
  to: ItemStatus,
  pr?: number,
): ApplyResult {
  const idx = state.items.findIndex((p) => p.item.id === itemId);
  if (idx < 0) return { ok: false, error: `unknown work item ${itemId}` };
  const cur = state.items[idx] as ItemProgress;
  if (!from.includes(cur.status))
    return { ok: false, error: `work item ${itemId} is ${cur.status}, not ${from.join(' or ')}` };
  const items = [...state.items];
  items[idx] = { ...cur, status: to, pr: pr ?? cur.pr };
  return { ok: true, state: { ...state, items } };
}

/** Applies one event; an event the rules refuse leaves the state unchanged and says why. */
export function applyEvent(state: CampaignProgress, event: CampaignEvent): ApplyResult {
  if (state.closed && event.type !== 'pr-merged' && event.type !== 'pr-closed')
    return { ok: false, error: 'the campaign is closed' };
  switch (event.type) {
    case 'accepted': {
      const by = personLogin(event.by);
      if (!by) return { ok: false, error: 'only a person accepts a campaign' };
      if (state.accepted) return { ok: false, error: 'the campaign is already accepted' };
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(event.lane)) return { ok: false, error: 'invalid lane name' };
      return { ok: true, state: { ...state, accepted: { by, lane: event.lane } } };
    }
    case 'paused':
    case 'resumed': {
      if (!personLogin(event.by))
        return { ok: false, error: `only a person may ${event.type.replace(/d$/, '')} a campaign` };
      return { ok: true, state: { ...state, paused: event.type === 'paused' } };
    }
    case 'closed': {
      const by = personLogin(event.by);
      if (!by) return { ok: false, error: 'only a person closes a campaign' };
      return { ok: true, state: { ...state, closed: { by } } };
    }
    case 'pr-opened': {
      if (!state.accepted) return { ok: false, error: 'the campaign is not accepted' };
      if (state.paused) return { ok: false, error: 'the campaign is paused' };
      if (!(Number.isInteger(event.pr) && event.pr > 0)) return { ok: false, error: 'invalid pull request number' };
      if (state.items.some((p) => p.pr === event.pr))
        return { ok: false, error: `pull request ${event.pr} is already recorded` };
      return withItem(state, event.itemId, ['pending'], 'open', event.pr);
    }
    case 'pr-conflicted':
      return withItem(state, event.itemId, ['open'], 'conflicted');
    case 'pr-regenerated':
      return withItem(state, event.itemId, ['conflicted'], 'open');
    case 'pr-merged': {
      // CMP-1: campaign items are agent-raised, so no sweep pull request auto-merges.
      if (!personLogin(event.by)) return { ok: false, error: 'CMP-1: a sweep pull request is merged by a person only' };
      return withItem(state, event.itemId, ['open'], 'merged');
    }
    case 'pr-closed':
      return withItem(state, event.itemId, ['open', 'conflicted'], 'refused');
  }
}

/** Applies events in order; stops at the first refusal. */
export function replay(state: CampaignProgress, events: readonly CampaignEvent[]): ApplyResult {
  let s = state;
  for (const [i, e] of events.entries()) {
    const r = applyEvent(s, e);
    if (!r.ok) return { ok: false, error: `event ${i} (${e.type}): ${r.error}` };
    s = r.state;
  }
  return { ok: true, state: s };
}

export interface SlotInput {
  /** The accepting lane's `maxOpenPRs`. */
  laneMaxOpenPRs: number;
  ceilingMaxOpenPRs: number;
  /** Open pull requests of the lane right now, counted from the forge; includes this campaign's. */
  openInLane: number;
}

export type WaitReason =
  | 'not-accepted'
  | 'paused'
  | 'no-slot'
  | 'awaiting-review'
  | 'all-settled'
  | 'inconsistent-count'
  | 'invalid-slots';

export type NextAction =
  | { kind: 'open'; item: WorkItem }
  | { kind: 'regenerate'; item: WorkItem; pr: number }
  | { kind: 'wait'; reason: WaitReason }
  | { kind: 'done' };

export function openSlots(state: CampaignProgress, slots: SlotInput): number | WaitReason {
  const { laneMaxOpenPRs, ceilingMaxOpenPRs, openInLane } = slots;
  for (const n of [laneMaxOpenPRs, ceilingMaxOpenPRs, openInLane])
    if (!(Number.isInteger(n) && n >= 0)) return 'invalid-slots';
  const own = state.items.filter((p) => HOLDS_SLOT.has(p.status)).length;
  // The forge count must include our own open pull requests; if it does not, a count is stale.
  if (openInLane < own) return 'inconsistent-count';
  return Math.max(0, Math.min(laneMaxOpenPRs, ceilingMaxOpenPRs) - openInLane);
}

/** The one next thing a sweep may do. */
export function nextAction(state: CampaignProgress, slots: SlotInput): NextAction {
  if (state.closed) return { kind: 'done' };
  if (!state.accepted) return { kind: 'wait', reason: 'not-accepted' };
  if (state.paused) return { kind: 'wait', reason: 'paused' };
  const free = openSlots(state, slots);
  if (typeof free === 'string') return { kind: 'wait', reason: free };
  const conflicted = state.items.find((p) => p.status === 'conflicted');
  if (conflicted) return { kind: 'regenerate', item: conflicted.item, pr: conflicted.pr as number };
  const pending = state.items.find((p) => p.status === 'pending');
  if (!pending) {
    const anyOpen = state.items.some((p) => HOLDS_SLOT.has(p.status));
    return { kind: 'wait', reason: anyOpen ? 'awaiting-review' : 'all-settled' };
  }
  if (free <= 0) return { kind: 'wait', reason: 'no-slot' };
  return { kind: 'open', item: pending.item };
}

export interface RunPlan {
  actions: Exclude<NextAction, { kind: 'wait' } | { kind: 'done' }>[];
  /** Why the run stops after its actions. */
  stop: NextAction;
}

/**
 * The actions one run may take. `one-pr-per-run` (decision 34 untouched) gives at most one;
 * `several-prs-per-run` (the one service rule, owner call 10) takes slots one at a time until none
 * is free. Each opened pull request counts against the lane before the next is planned.
 */
export function planRun(state: CampaignProgress, slots: SlotInput, mode: SweepMode): RunPlan {
  const actions: RunPlan['actions'] = [];
  let s = state;
  let open = slots.openInLane;
  let placeholder = -1;
  for (;;) {
    const next = nextAction(s, { ...slots, openInLane: open });
    if (next.kind === 'wait' || next.kind === 'done') return { actions, stop: next };
    if (mode === 'one-pr-per-run' && actions.length === 1) return { actions, stop: next };
    actions.push(next);
    // Simulate the action so the next one sees it. Placeholder numbers never leave this function.
    if (next.kind === 'regenerate') {
      s = { ...s, items: s.items.map((p) => (p.item.id === next.item.id ? { ...p, status: 'open' } : p)) };
    } else {
      s = {
        ...s,
        items: s.items.map((p) => (p.item.id === next.item.id ? { ...p, status: 'open', pr: placeholder-- } : p)),
      };
      open += 1;
    }
  }
}

export interface ProgressSummary {
  campaignId: string;
  state: 'proposed' | 'active' | 'paused' | 'closable' | 'closed';
  items: Record<ItemStatus, number>;
  total: number;
  linesTotal: number;
  linesMerged: number;
  /** Merged share of the items still in scope (refused ones leave the scope), 0 to 100, floored. */
  percentDone: number;
}

export function summarize(state: CampaignProgress): ProgressSummary {
  const items: Record<ItemStatus, number> = { pending: 0, open: 0, conflicted: 0, merged: 0, refused: 0 };
  let linesTotal = 0;
  let linesMerged = 0;
  for (const p of state.items) {
    items[p.status] += 1;
    linesTotal += p.item.lines;
    if (p.status === 'merged') linesMerged += p.item.lines;
  }
  const total = state.items.length;
  const inScope = total - items.refused;
  const settled = state.items.every((p) => SETTLED.has(p.status));
  const percentDone = inScope === 0 ? (total === 0 ? 0 : 100) : Math.floor((items.merged * 100) / inScope);
  const st: ProgressSummary['state'] = state.closed
    ? 'closed'
    : !state.accepted
      ? 'proposed'
      : state.paused
        ? 'paused'
        : settled
          ? 'closable'
          : 'active';
  return { campaignId: state.campaignId, state: st, items, total, linesTotal, linesMerged, percentDone };
}
