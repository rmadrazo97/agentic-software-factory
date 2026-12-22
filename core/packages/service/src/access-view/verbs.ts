// The Security & access screen's decisions list (spec SA/RV §5.1 `accessDecisions`): which run-log
// rows it reads and what each says happened. One table, type-checked against the log's event names
// and each event's data, so a renamed event or field fails `tsc` here.
//
// - Rows a person makes: accept, adjust, cancel, answer, a request (`item.created`), a retry (the
//   `run.created` of trigger `retry`), a close (`raise.closed`, not the daily expiry), a stop
//   (`kill_switch`), pause and resume, and a merge on a person's approval (`merge.decision`, merged,
//   whose actor is the approving person: item 10's `approval` basis, or the owner's).
// - Refusals: `decision.refused`, `request.refused` and `brief.refused` (what was refused and the
//   stored check).
// - A review made from the console (`review.submitted`, RV-7): approved or changes requested, by
//   the person at the console door.
// - Not listed: a review made on github.com (`review.received` and `fix.started` name no person:
//   spec gap 1).
import {
  ACCESS_REFUSED_ACTIONS,
  ACCESS_REFUSED_RULES,
  type AccessDecisionDoor,
  type AccessDecisionVerb,
  type AccessRefusedAction,
  type AccessRefusedRule,
  type LogEventData,
  type LogEventName,
  type RunLogEntry,
} from '@asf/api';

/** What one row says: its verb, and for a refusal what was refused and why. */
export interface RowMeaning {
  verb: AccessDecisionVerb;
  refused?: { action: AccessRefusedAction; rule: AccessRefusedRule };
  /** An app the row's data names (a kill or resume of one app, a request). */
  app?: string;
}

type Reader<E extends LogEventName> = (d: LogEventData<E>) => RowMeaning | null;

const ACTIONS: ReadonlySet<string> = new Set(ACCESS_REFUSED_ACTIONS);
const RULES: ReadonlySet<string> = new Set(ACCESS_REFUSED_RULES);

/** A refusal's meaning, or null when its action or check is not one the screen names. */
function refusal(action: string, rule: string): RowMeaning | null {
  if (!ACTIONS.has(action) || !RULES.has(rule)) return null;
  return {
    verb: 'refused',
    refused: { action: action as AccessRefusedAction, rule: rule as AccessRefusedRule },
  };
}

/** The data's `access.app`, when the row carries one (PRD §4.5). */
function accessApp(d: { access?: { app?: string | undefined } | undefined }): { app?: string } {
  return d.access?.app !== undefined ? { app: d.access.app } : {};
}

/** Each event the list reads, and what one of its rows means (null: this row is not listed). */
export const DECISION_READERS = {
  'brief.accepted': (d) => ({ verb: 'accepted', ...accessApp(d) }),
  'brief.adjusted': (d) => ({ verb: 'adjusted', ...accessApp(d) }),
  'item.cancelled': (d) => ({ verb: 'cancelled', ...accessApp(d) }),
  'run.answered': (d) => ({ verb: 'answered', ...accessApp(d) }),
  'item.created': (d) => ({ verb: 'asked', app: d.app }),
  'run.created': (d) => (d.trigger === 'retry' ? { verb: 'retried' } : null),
  // The daily tick's expiry is nobody's act (actor `service`).
  'raise.closed': (d) => (d.reason === 'expired' ? null : { verb: 'closed' }),
  kill_switch: (d) => ({ verb: 'stopped', ...(d.app !== undefined ? { app: d.app } : {}) }),
  'factory.paused': () => ({ verb: 'paused' }),
  'factory.resumed': (d) => ({ verb: 'resumed', ...(d.app !== undefined ? { app: d.app } : {}) }),
  // RV-7: a review the person made from the console (or one of theirs it adopted).
  'review.submitted': (d) => ({ verb: d.state === 'approved' ? 'approved' : 'changes-requested', ...accessApp(d) }),
  // A merge counted a person's approval (the actor is that person); an auto merge is the service's.
  'merge.decision': (d) => (d.merged && d.basis !== 'auto' ? { verb: 'merged-on-approval' } : null),
  'decision.refused': (d) => {
    const r = refusal(d.action, d.check);
    return r && { ...r, ...accessApp(d) };
  },
  'request.refused': (d) => {
    const r = refusal('request', d.check);
    return r && { ...r, ...accessApp(d) };
  },
  'brief.refused': (d) => {
    const r = refusal('accept', d.check);
    return r && { ...r, ...accessApp(d) };
  },
} as const satisfies { readonly [E in LogEventName]?: Reader<E> };

export type DecisionEvent = keyof typeof DECISION_READERS;
export const DECISION_EVENTS = Object.keys(DECISION_READERS) as DecisionEvent[];

/** What `row` means on the screen; null when it is not a listed decision or refusal. */
export function meaningOf(row: RunLogEntry): RowMeaning | null {
  if (!Object.hasOwn(DECISION_READERS, row.event)) return null;
  const read = DECISION_READERS[row.event as DecisionEvent] as (d: unknown) => RowMeaning | null;
  try {
    return read(row.data);
  } catch {
    // A stored row off its shape (an older writer) is skipped, never a failed read.
    return null;
  }
}

/** A stored actor's door, as the screen names it; null for `service`. Doorless person rows are GitHub's. */
export function doorOfActor(actor: string): AccessDecisionDoor | null {
  if (actor === 'service') return null;
  const m = /@(cli|slack|mcp|console)$/.exec(actor);
  if (m === null) return 'github';
  const d = m[1];
  return d === 'slack' ? 'chat' : (d as AccessDecisionDoor);
}
