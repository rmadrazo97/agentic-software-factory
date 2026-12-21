// The three levels a person acts at while `access.fromGitHub` is off (plan-v0.8 3.5; F-005; inv-78;
// decision 60). Sign-in plan item 9 (decision github-signin §5.5): GitHub's repo roles replace the
// levels, so the levels read from host teams (`policy.levels`: `'*'`, `@org/team`, `writers`) are
// gone. What is left is decision 60's built-in rule (`people.ts`): the configured owner Ship, the
// control repository's writers Build, its readers Propose. With the switch on the role gates decide.
import type { ActionName, PersonLevel } from '@asf/api';

/** Actions a person invokes: the catalogue, v0.8's `replay` included. */
export type PersonAction = ActionName;

/** Rank: higher reaches further. */
const RANK: Readonly<Record<PersonLevel, number>> = { propose: 1, build: 2, ship: 3 };

export function atLeast(held: PersonLevel, required: PersonLevel): boolean {
  return RANK[held] >= RANK[required];
}

/**
 * The level each person action needs *(ours; F-005, plan 3.5, 3.6, (bv))*. Reads and asking are
 * Propose. Deciding what runs (accept, answer, retry, close, onboard) and stopping or restarting
 * runs is Build: stopping must never wait for a Ship holder, and resuming starts nothing that a
 * Build holder did not accept. `replay` is Ship (3.6). `raise` is not here: it is the agent's
 * MCP tool on its run token, never a person's action. A new catalogue action fails `tsc` here
 * until it has a row.
 */
export const ACTION_LEVELS = {
  request: 'propose',
  needsYou: 'propose',
  status: 'propose',
  config: 'propose',
  digest: 'propose',
  getStepInput: 'propose',
  accept: 'build',
  // GH-115 part 3: owner only in their handlers too (`not-owner`).
  adjust: 'build',
  cancel: 'build',
  answer: 'build',
  retry: 'build',
  close: 'build',
  onboard: 'build',
  takeover: 'build',
  kill: 'build',
  pause: 'build',
  resume: 'build',
  replay: 'ship',
  // Inbox reads.
  whoami: 'propose',
  history: 'propose',
} as const satisfies Record<PersonAction, PersonLevel>;

export function requiredLevel(action: PersonAction): PersonLevel {
  return ACTION_LEVELS[action];
}

/** The level an accountable person must still hold for the run's next step (identity 8). */
export const ACCOUNTABLE_LEVEL: PersonLevel = 'build';

/** How far a run's change may go for its accountable person's level (F-005). */
export function mergeReach(level: PersonLevel | null): 'merge-tiers' | 'pull-request' | 'none' {
  if (level === 'ship') return 'merge-tiers';
  if (level === 'build') return 'pull-request';
  return 'none';
}
