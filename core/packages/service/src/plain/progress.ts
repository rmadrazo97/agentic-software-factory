// How far a request is (V1 plan, item 8): the steps finished out of six, rounded down. No counting
// inside a step: the factory has no such counts. It goes down when a fix takes work back to Build.
import type { Run, RunStep, StartCheck, WaitKind, WorkItem } from '@asf/api';
import { type DecisionWhy, type FailCheck, type Fix, fixWhy } from './table.js';

export const STEPS = ['understand', 'plan', 'build', 'check', 'ready', 'live'] as const;
export type Step = (typeof STEPS)[number];

export interface Progress {
  percent: number;
  step: Step;
  /** Why work went back to an earlier step. */
  back?: string;
}

/** The stored facts a sentence and a percentage are worked out from. No reads here. */
export interface Facts {
  item: Pick<WorkItem, 'state' | 'route' | 'reason'>;
  /** The item's newest run. */
  run: Pick<Run, 'state' | 'waitKind' | 'reason' | 'prNumber' | 'budgetQueuedAt'> | null;
  /** The run's newest step. Required: without it a list and a single request could show two numbers. */
  step: Pick<RunStep, 'kind' | 'state'> | null;
  /** A draft's open questions: they come before the accept. */
  questions?: boolean;
  /** The refusal a queued run is held for, and the app's limit. Absent: it waits for a machine. */
  refusal?: { check: StartCheck; limit?: number } | null;
  /**
   * What exactly failed the run. Absent: the reason's own sentence, true for every cause. A publish
   * refusal counts only when it ended the run: after a refused conflict fix the run goes on.
   */
  check?: FailCheck | null;
  /** The factory is paused: a run that waits for it stands still. */
  paused?: boolean;
  /** The newest `fix.started`: what the fix in progress is for, never why a run failed. */
  fix?: Fix | null;
  /**
   * Set once the factory is done with the change; null while it still checks. Required, as it moves
   * the percentage: a caller that cannot tell yet must not show a run that waits on `review`.
   */
  handOver: 'ready' | DecisionWhy | null;
  /** The owner approved the change and its merge waits: only for a running `check`, or for anything else. */
  approved?: 'check' | 'other' | null;
  /** The request whose merged undo took this merged change out again. */
  takenBackBy?: string | null;
}

export function progressOf(f: Facts): Progress {
  // Merged is the end: nothing deploys yet.
  if (f.item.state === 'merged' || f.run?.state === 'done') return { percent: 100, step: 'live' };
  const step = stepOf(f);
  const percent = Math.floor((STEPS.indexOf(step) * 100) / STEPS.length);
  if (step !== 'build' || f.step?.kind !== 'fix') return { percent, step };
  return { percent, step, back: `Back to Build: ${fixWhy(f.fix)}` };
}

/** What a waiting run waits for. The database keeps no waiting run without a kind. */
export const waitOf = (run: Facts['run']): WaitKind => run?.waitKind ?? 'review';

const WAIT_STEPS: Readonly<Record<WaitKind, Step | null>> = {
  ci: 'check',
  review: 'check',
  answer: 'plan',
  accept: 'plan',
  blocked: 'build',
  // It can come before any step, so the newest step says how far the work is.
  level: null,
};

/** The step a request is in; one that ended keeps the step it ended in. */
export function stepOf({ item, run, step, handOver, approved }: Facts): Step {
  // The draft plan sets the route, so without one the request was never understood.
  if (!run) return item.route === null ? 'understand' : 'plan';
  if (run.state === 'waiting') {
    const kind = waitOf(run);
    // An approval never takes the percentage back.
    if (kind === 'review' && (handOver === 'ready' || approved)) return 'ready';
    const waits = WAIT_STEPS[kind];
    if (waits) return waits;
  }
  const published = step?.state === 'ok' && run.prNumber !== null;
  switch (step?.kind) {
    case undefined:
    case 'triage':
      return item.route === 'spec' || item.route === 'program' ? 'plan' : 'build';
    case 'spec':
      // A program's change is its plan files: nothing is built after them.
      return item.route === 'program' && published ? 'check' : 'plan';
    case 'build':
    case 'onboard':
    case 'undo':
    case 'fix':
      return published ? 'check' : 'build';
    case 'verify':
    // No request has one of these: they run beside requests.
    case 'ask':
    case 'scan':
    case 'context-review':
      return 'check';
  }
}
