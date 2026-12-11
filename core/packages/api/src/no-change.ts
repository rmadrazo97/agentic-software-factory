// GH-105: a build step that changed no files. The fixed words `factory status` and `needsYou`
// print for it, from its `run.no_change` row: the outcome, the step's (masked) reason or a note
// that it gave none, and the one next action offered.
import type { NoChangeNext, NoChangeOutcome } from './steps.js';

/** What a `run.no_change` row (or a `failed-run` row's `noChange`) carries. */
export interface NoChangeFacts {
  outcome: NoChangeOutcome;
  /** Masked, one line; null when the step gave no reason. */
  reason: string | null;
  next: NoChangeNext;
}

/** The words for a step that gave no reason: still a no-change, never a silent failure. */
export const NO_CHANGE_REASON_MISSING = 'reason missing (the build step changed no files and gave no reason)';

/**
 * The next action when the step named none: a missing prerequisite is retried once it is on the
 * main branch; a stated no-change (most often a brief already met) is closed; a step that gave no
 * reason is retried later (nothing says the brief is met).
 */
export function noChangeNext(outcome: NoChangeOutcome, hasReason: boolean, given?: NoChangeNext): NoChangeNext {
  if (given !== undefined) return given;
  if (outcome === 'blocked-prerequisite' || !hasReason) return 'retry-later';
  return 'close';
}

/** `no-change: <reason>` or `blocked-prerequisite: <reason>`; the reason-missing words when none. */
export function noChangeLine(f: Pick<NoChangeFacts, 'outcome' | 'reason'>): string {
  return `${f.outcome}: ${f.reason ?? NO_CHANGE_REASON_MISSING}`;
}

/** The one next action, as a command for the item `key`. */
export function noChangeNextLine(next: NoChangeNext, key: string): string {
  switch (next) {
    case 'retry-later':
      return `next: retry later: factory retry ${key}`;
    case 'answer':
      return `next: answer: add what the step needs to the request, then factory retry ${key}`;
    case 'close':
      return `next: close: factory close ${key} --reason <reason>`;
  }
}
