// GH-105: the fixed words a door prints for a build step that made no change: the outcome code,
// the step's (already masked) reason or that it gave none, and the one suggested next action.
import { PERSON_CLOSE_REASONS } from './raise.js';
import type { NoChangeKind, NoChangeNext } from './states.js';

/** What a no-change outcome says when its step gave no reason. */
export const NO_CHANGE_REASON_MISSING = 'reason missing (the build step gave none)';

/** The suggested next action in words, with the command that does it. */
export function noChangeNextLine(next: NoChangeNext, key: string): string {
  switch (next) {
    case 'retry-later':
      return `next: retry later (factory retry ${key})`;
    case 'answer':
      return `next: answer what the step needs, then factory retry ${key}`;
    case 'close':
      return `next: close (factory close ${key} --reason <${PERSON_CLOSE_REASONS.join('|')}>)`;
  }
}

/**
 * One line: `<kind>: <reason>  next: ...`. `reason` is the masked text from the run log (null: the
 * step gave none). The caller makes the line safe for its terminal or chat.
 */
export function noChangeLine(kind: NoChangeKind, reason: string | null, next: NoChangeNext, key: string): string {
  return `${kind}: ${reason ?? NO_CHANGE_REASON_MISSING}  ${noChangeNextLine(next, key)}`;
}
