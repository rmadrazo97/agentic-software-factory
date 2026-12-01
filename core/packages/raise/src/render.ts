// What leaves the raise module (plan-v0.5 §5 `needsYou`, `DigestView`, `events.ts`; inv-40, 41).
// Raised text is data: no row, post or log entry built here carries a title, text, dedupe key,
// script or quote. A person reads the item's brief on the accept screen, by choice.
//
// Needs you (agent requests, "Routing" 2): at most 3 rows per digest, checked evidence only, never
// private. `unverified` items are one count with no slot ("counted, never pushed"); private items
// are one count; items still waiting for their check are one count too.

import { isUndecidedItem } from './proposed-contract.js';
import type {
  AdmitRaiseResult,
  PreparedRaise,
  RaiseAnswer,
  RaiseCap,
  RaiseDecision,
  RaisedItemView,
  RaiseRefusal,
} from './proposed-contract.js';
import { type CloseReason, NEEDS_YOU_RAISED_MAX } from './proposed-contract.js';

/** The `needsYou` row kind `raised` (§5 `actions.ts`): codes, names and counts only. */
export interface RaisedNeedsYouRow {
  kind: 'raised';
  /** Stable while the row means the same thing: `raised:<key>`. */
  id: string;
  key: string;
  app: string;
  raisedBy: string;
  evidence: 'checked';
  occurrences: number;
}

export interface RaisedNeedsYou {
  /** At most `NEEDS_YOU_RAISED_MAX`, most occurrences first, then oldest. */
  rows: RaisedNeedsYouRow[];
  /** Checked, undecided, public items: `rows` plus those over the limit. */
  checkedTotal: number;
  /** Undecided public items whose check said `unverified`: shown as a count and a link. */
  unverified: number;
  /** Undecided public items whose check has not run yet. */
  pending: number;
  /** Undecided private items, whatever their evidence: a count only. */
  private: number;
}

export function needsYouRaised(items: readonly RaisedItemView[], max: number = NEEDS_YOU_RAISED_MAX): RaisedNeedsYou {
  const limit = Math.max(0, Math.min(max, NEEDS_YOU_RAISED_MAX));
  // Review F1: an unaccepted item whose triage failed is undecided, so it is counted; it has no
  // brief to accept, so a checked public one is the `failed-triage` row of `needsYou`, not a `raised` row.
  const undecided = items.filter(isUndecidedItem);
  const pub = undecided.filter((i) => !i.private);
  const checked = pub
    .filter((i) => i.evidence === 'checked' && i.state !== 'failed')
    .sort(
      (a, b) =>
        b.occurrences - a.occurrences ||
        a.createdAt.getTime() - b.createdAt.getTime() ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  return {
    rows: checked.slice(0, limit).map((i) => ({
      kind: 'raised',
      id: `raised:${i.key}`,
      key: i.key,
      app: i.app,
      raisedBy: i.raisedBy,
      evidence: 'checked',
      occurrences: i.occurrences,
    })),
    checkedTotal: checked.length,
    unverified: pub.filter((i) => i.evidence === 'unverified').length,
    pending: pub.filter((i) => i.evidence === null).length,
    private: undecided.length - pub.length,
  };
}

/** One digest line per agent (agent requests, "Owner controls"): raised, accepted, closed by reason, expired. */
export interface RaisedAgentDigest {
  raisedBy: string;
  /** Items raised in the window (occurrences are not raises). */
  raised: number;
  /** Of those, private: counted, never listed. */
  private: number;
  accepted: number;
  closed: Record<Exclude<CloseReason, 'expired'>, number>;
  expired: number;
  /** Undecided now, all windows. */
  undecided: number;
}

export function raisedDigest(items: readonly RaisedItemView[], window: { from: Date; to: Date }): RaisedAgentDigest[] {
  const inWindow = (d: Date | null) =>
    d !== null && d.getTime() >= window.from.getTime() && d.getTime() < window.to.getTime();
  const byAgent = new Map<string, RaisedAgentDigest>();
  const row = (agent: string): RaisedAgentDigest => {
    let r = byAgent.get(agent);
    if (!r) {
      r = {
        raisedBy: agent,
        raised: 0,
        private: 0,
        accepted: 0,
        closed: { wrong: 0, 'not-worth-it': 0, duplicate: 0, later: 0 },
        expired: 0,
        undecided: 0,
      };
      byAgent.set(agent, r);
    }
    return r;
  };
  for (const i of items) {
    const r = row(i.raisedBy);
    if (inWindow(i.createdAt)) {
      r.raised += 1;
      if (i.private) r.private += 1;
      if (i.accepted) r.accepted += 1;
    }
    if (isUndecidedItem(i)) r.undecided += 1;
    if (i.closeReason && inWindow(i.closedAt)) {
      if (i.closeReason === 'expired') r.expired += 1;
      else r.closed[i.closeReason] += 1;
    }
  }
  return [...byAgent.values()].sort((a, b) => (a.raisedBy < b.raisedBy ? -1 : a.raisedBy > b.raisedBy ? 1 : 0));
}

// ---- triage input ----

/** The triage kit's separator; a line like it inside raised text is defused (ours, defence in depth). */
const SEPARATOR_LIKE = /^[ \t]*-{3,}.*-{3,}[ \t]*$/;

/**
 * The request text intake stores for an agent item (`run_text` kind `request`, then read only by
 * triage, which has no tools and treats it as data). Built from the masked title and text only.
 * A line that looks like the factory's own separator is quoted, so raised text cannot pose as
 * the factory's framing.
 */
export function raisedRequestText(r: Pick<PreparedRaise, 'title' | 'text'>): string {
  const defuse = (s: string) =>
    s
      .split('\n')
      .map((l) => (SEPARATOR_LIKE.test(l) ? `> ${l}` : l))
      .join('\n');
  return `${defuse(r.title)}\n\n${defuse(r.text)}`;
}

// ---- log rows (§5 `events.ts`): codes and counts only ----

/**
 * `raise.admitted {evidence}`: `pending` (a check is due), `unverified` (nothing to check), or
 * `dropped` (an occurrence: it adds a count and a run link, its payload is not kept).
 */
export type AdmittedEvidence = 'pending' | 'unverified' | 'dropped';

export type RaiseLogRow =
  | { event: 'raise.admitted'; data: { evidence: AdmittedEvidence; private: boolean; occurrence: boolean } }
  | { event: 'raise.refused'; data: { check: RaiseRefusal } }
  | { event: 'raise.cap_hit'; data: { cap: RaiseCap } };

/** The log rows one admission decision writes, in order. Empty for a refusal already logged in this run. */
export function admissionLogRows(
  decision: RaiseDecision,
  raise: Pick<PreparedRaise, 'private' | 'initialEvidence'>,
): RaiseLogRow[] {
  const rows: RaiseLogRow[] = [];
  if (decision.kind === 'refuse') {
    if (!decision.log) return rows;
    rows.push({ event: 'raise.refused', data: { check: decision.code } });
    if (decision.cap) rows.push({ event: 'raise.cap_hit', data: { cap: decision.cap } });
    return rows;
  }
  rows.push({
    event: 'raise.admitted',
    data: {
      evidence: decision.kind === 'new' ? (raise.initialEvidence ?? 'pending') : 'dropped',
      private: raise.private,
      occurrence: decision.kind === 'occurrence',
    },
  });
  return rows;
}

/** What the agent is told (`RaiseSink.raise`): the item key or the refusal code; nothing else. */
export function raiseAnswer(r: AdmitRaiseResult): RaiseAnswer {
  return 'admitted' in r ? { key: r.key } : { refused: r.refused };
}
