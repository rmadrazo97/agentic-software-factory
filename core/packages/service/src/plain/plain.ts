// What a request is doing and who acts next, in one plain sentence (V1 plan, item 8). Every door says
// this text and none writes its own. Pure: the words are in `table.ts`, the facts come from the caller.
import type { RunState } from '@asf/api';
import { type Facts, stepOf, waitOf } from './progress.js';
import {
  DECISIONS,
  FAILURES,
  fixWhy,
  READY,
  REASONS,
  type Row,
  refusalRow,
  STATES,
  takenBackRow,
  WAITS,
  type Who,
} from './table.js';

export interface Plain {
  text: string;
  who: Who;
}

/** What the reader is to this request. Absent: the text for anyone, which says who is waited for. */
export interface Reader {
  owner?: boolean;
  requester?: boolean;
}

export function plainOf(f: Facts, reader: Reader = {}): Plain {
  const { text, who, you } = rowOf(f);
  const mine = (who === 'owner' && reader.owner) || (who === 'requester' && reader.requester);
  return { text: mine && you ? you : text, who };
}

function rowOf(f: Facts): Row {
  switch (f.item.state) {
    case 'created':
      return STATES.created;
    case 'triaged':
      return f.questions ? WAITS.answer : STATES.triaged;
    case 'merged':
      return f.takenBackBy ? takenBackRow(f.takenBackBy) : STATES.merged;
    case 'failed':
    case 'cancelled':
      return endedRow(f, f.item.state);
    case 'queued':
    case 'running':
    case 'in_review':
      return f.run ? RUN_ROWS[f.run.state](f) : STATES.queued;
  }
}

const RUN_ROWS: Readonly<Record<RunState, (f: Facts) => Row>> = {
  queued: (f) => {
    if (f.run?.budgetQueuedAt) return STATES.budget;
    return f.refusal ? refusalRow(f.refusal.check, f.refusal.limit) : STATES.queued;
  },
  running: (f) => {
    const step = stepOf(f);
    if (step === 'plan') return STATES.planning;
    if (step !== 'build') return WAITS.review;
    return f.step?.kind === 'fix' ? { text: `Fixing the change: ${fixWhy(f.fix)}`, who: 'factory' } : STATES.building;
  },
  waiting: (f) => {
    const kind = waitOf(f.run);
    // Whatever it waits for: a conflict no fix solved is handed over while the tests are still to run.
    if (f.handOver) return f.handOver === 'ready' ? readyRow(f) : DECISIONS[f.handOver];
    if (f.approved) return f.approved === 'check' ? STATES['approved-checking'] : STATES.approved;
    // A step that still runs goes on; nothing new starts.
    if (f.paused && (kind === 'ci' || kind === 'review') && f.step?.state !== 'running') return STATES.paused;
    // The run still waits on its tests while the change is checked against the request.
    if (kind === 'ci' && f.step?.kind === 'verify' && f.step.state === 'running') return WAITS.review;
    return WAITS[kind];
  },
  done: () => STATES.merged,
  failed: (f) => endedRow(f, 'failed'),
  cancelled: (f) => endedRow(f, 'cancelled'),
};

function readyRow({ item }: Facts): Row {
  return item.route === 'onboard' || item.route === 'program' ? READY[item.route] : READY.change;
}

/**
 * Why it ended. GitHub still offers Approve on a change it left behind, where it does nothing. A
 * `cancelled` item borrows its run's reason only from a run that was cancelled too: an item the owner
 * cancelled after its run failed (`cancel` of a `failed` item) is closed, not a failure to decide.
 */
function endedRow(f: Facts, state: 'failed' | 'cancelled'): Row {
  const runReason = state === 'cancelled' && f.run?.state !== 'cancelled' ? null : (f.run?.reason ?? null);
  const reason = f.item.reason ?? runReason;
  let row: Row = STATES[state];
  if (state === 'cancelled' && reason === 'review') row = STATES['handed-on'];
  else if (state === 'failed' && reason === 'expired') row = STATES.unread;
  else if (state === 'failed' && f.check) row = FAILURES[f.check];
  else if (reason) row = REASONS[reason];
  if (!f.run || f.run.prNumber === null || reason === 'closed') return row;
  const more = (text: string) => `${text}. Approving its change on GitHub does nothing.`;
  return { text: more(row.text), who: row.who, ...(row.you ? { you: more(row.you) } : {}) };
}
