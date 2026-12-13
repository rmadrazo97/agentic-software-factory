// The one table (V1 plan, item 8): every wait, refusal, failure and hand-over as a plain sentence and
// who acts next, for someone who does not code. Fixed words only: no command, file name, code or text
// an agent or a request wrote. Each list is a `Record` over its type, so a new code fails the build
// until it has a row. A text of one sentence has no ending stop.
import type { LogEventData, PublishCheck, RunFailCheck, RunReason, StartCheck, WaitKind } from '@asf/api';

/** Who acts next: the factory itself, the person who asked, the owner, or nobody (it ended). */
export type Who = 'factory' | 'requester' | 'owner' | 'nobody';

/** A table row; `you` is the text for a reader who is the `who`. */
export interface Row {
  text: string;
  who: Who;
  you?: string;
}

const factory = (text: string): Row => ({ text, who: 'factory' });
const owner = (text: string, you?: string): Row => ({ text, who: 'owner', ...(you ? { you } : {}) });
const nobody = (text: string): Row => ({ text, who: 'nobody' });
const failed = (why: string): Row => owner(`This didn't work: ${why}`);
const decision = (why: string): Row => owner(`Needs the owner's decision: ${why}`, `Needs your decision: ${why}`);

/** What a parked run waits for. `review` is what it reads until the change is handed over. */
export const WAITS: Readonly<Record<WaitKind, Row>> = {
  ci: factory('Testing the change'),
  review: factory('Checking that the change does what was asked'),
  answer: {
    text: 'Waiting for the person who asked to answer its questions',
    who: 'requester',
    you: 'Waiting for your answer to its questions',
  },
  accept: owner('The plan changed. Waiting for the owner to accept it.', 'The plan changed. Accept it to go on.'),
  level: owner('Waiting: the person responsible for this is no longer allowed to have it built'),
  blocked: owner('Stuck: the agent met a problem it may not or cannot solve'),
};

/**
 * Why a queued run was not started (`run.start_refused`). The two limits get their number in
 * `refusalRow`. `lane-full` is about one app only once the limit is counted per app (V1 plan, Q1).
 */
export const REFUSALS: Readonly<Record<StartCheck, Row>> = {
  'config-invalid': owner("Waiting: the factory's settings do not allow this yet, or need a fix"),
  paused: owner('Waiting: the factory is paused'),
  'owner-mismatch': owner('Waiting: this person or app is not linked to the factory'),
  'extra-usage-unconfirmed': owner('Waiting: the owner must first confirm that paid extra usage is off'),
  'harness-version': owner('Waiting: the work machine needs an update'),
  'ci-check': owner("Waiting: the safety check of this app's test setup has not passed"),
  preflight: owner('Waiting: the work machine or the AI account is not ready'),
  'daily-cap': factory("Waiting: today's limit for new work is reached"),
  'lane-full': factory('Waiting: this app already has as many changes in progress as it may have'),
  'model-not-allowed': owner('Waiting: the AI model for this is not allowed or has no price yet'),
  'limits-over-ceiling': owner("Waiting: the factory's limits are missing or too high"),
  'sandbox-refused': owner('Waiting: no safe place to work could be set up'),
  lock: owner("Waiting: the factory's instructions for its agents could not be loaded"),
  'agents-md': owner('Waiting: the setup of this app is not finished or could not be read'),
  'egress-open-private': owner('Waiting: work on this app may not have open internet access'),
  'isolation-floor': owner('Waiting: the work machine cannot keep this work separate enough'),
  'proxy-refused': owner('Waiting: the internet rules for this work could not be applied'),
  'install-incomplete': owner("Waiting: the factory's backup has not been tested yet"),
  'app-busy': factory('Waiting: this app already has as many changes in progress as it may have'),
  'reader-unavailable': owner('Waiting: another app this work reads could not be opened'),
  'environment-missing': owner('Waiting: the place to work that this app asks for is missing or not allowed'),
  'cross-app-plan': owner('Waiting: the plan across several apps no longer fits the settings'),
};

/** The refusal's row, with the app's limit when it is known. */
export function refusalRow(check: StartCheck, limit?: number): Row {
  if (limit === undefined || (check !== 'app-busy' && check !== 'lane-full')) return REFUSALS[check];
  return factory(`Waiting: this app already has ${limit} ${limit === 1 ? 'change' : 'changes'} in progress`);
}

/**
 * Why a request ended without its change (`failed` or `cancelled`). The service writes `checks`,
 * `harness`, `hidden-text` and `sandbox` for more than one cause: each row is true for all of them,
 * and `FAILURES` says the one cause when it is known.
 */
export const REASONS: Readonly<Record<RunReason, Row>> = {
  limit: failed('it reached a limit on time, steps or cost'),
  preflight: failed('a check before the start did not pass'),
  checks: decision('a check did not pass, or it needed more fixes than the factory may make'),
  harness: failed('the agent did not finish, or its work could not be used'),
  'forbidden-path': failed('the change touched something the factory may not change'),
  'hidden-text': failed('hidden text was found in the request or in the work on it'),
  interrupted: failed('the work was interrupted'),
  'ci-check': failed("the safety check of this app's test setup did not pass"),
  sandbox: failed('the safe place to work failed, or the work could not be sent to GitHub'),
  expired: nobody('Closed: it waited too long'),
  killed: nobody('Stopped by a person'),
  closed: nobody('Closed on GitHub without being merged'),
  'isolation-unavailable': failed('the work machine cannot keep this work separate enough'),
  'proxy-lost': failed('the work lost its internet connection too often'),
  budget: owner('Closed: the AI account stayed at its spending limit for too long'),
  'route-changed': owner('Closed: the factory moved to another AI account, so this must be asked again'),
  review: decision('more changes were asked for than the factory may make'),
  'no-change': failed('the agent changed nothing, so there is nothing to look at'),
  'blocked-prerequisite': failed('it needs other work that is not merged yet'),
};

/**
 * What exactly failed a run: the check its move to `failed` names, the refusal of its last publish,
 * or, for a run that had no fix left, what it was for: red `tests`, or `changes` the owner asked for.
 */
export type FailCheck = RunFailCheck | PublishCheck | 'tests' | 'changes';

/** Said instead of the reason, when it is known. */
export const FAILURES: Readonly<Record<FailCheck, Row>> = {
  tests: decision('the tests still fail after the last fix'),
  changes: REASONS.review,
  'forbidden-path': REASONS['forbidden-path'],
  'outside-app': failed('the change touched something outside this app'),
  'hidden-text': failed('the change held hidden text'),
  'bad-tar': failed("the agent's work could not be read"),
  'too-large': failed('the change is too large'),
  'head-moved': failed('the change was updated while the agent worked on it'),
  'secret-finding': failed('a secret was found in the change, so it was not sent to GitHub'),
  'lockfile-check': failed('the outside code it would use did not pass the safety check'),
  'conflict-unresolved': failed('the change still clashes with newer work'),
  history: failed("the search for secrets in the app's history was not clean"),
  'secret-findings': failed('secrets were found in the app'),
  'control-publish': failed("the change to the factory's settings could not be opened"),
  'no-report': failed('the agent ended without saying what it did'),
  'report-parse': failed("the agent's report could not be read"),
  'no-worktree': failed("the agent's work did not come back"),
  'no-change': REASONS['no-change'],
  'answers-missing': failed('the answers to its questions are gone or do not match'),
  'more-questions': failed('the agent asked questions again after they were answered'),
  'spec-paths': failed('the plan was written in the wrong place'),
  'specs-unrecorded': failed('the plan could not be saved'),
  'report-unrecorded': failed("the agent's report could not be saved"),
  'park-failed': failed('the point where the work stopped could not be saved'),
  'brief-missing': failed('the accepted request could not be read'),
  'undo-moved': failed('the app or the settings changed since this undo was worked out. Ask for it again.'),
};

/** Why a finished change needs a decision and not only an approval (V1 plan, item 4). */
export type DecisionWhy =
  | 'open-promise'
  | 'risk'
  | 'review-changes'
  | 'review-failed'
  | 'check-unfinished'
  | 'merge-refused'
  | 'conflict';

export const DECISIONS: Readonly<Record<DecisionWhy, Row>> = {
  'open-promise': decision('part of what was asked is not shown to work'),
  risk: decision('the check found a risk'),
  'review-changes': decision('the review still asks for changes'),
  'review-failed': decision('the review could not be finished'),
  'check-unfinished': decision('the check could not be finished'),
  'merge-refused': decision('GitHub did not allow the merge. Open the change there to see why, or merge it yourself'),
  conflict: decision('the change clashes with newer work and could not be fixed'),
};

/** Only the approval is left. An onboarding is merged by hand; a program's change is its plan files. */
export const READY = {
  change: owner('Ready. Waiting for the owner to approve.', 'Ready for you: approve it on GitHub'),
  onboard: owner('Ready. Waiting for the owner to merge the setup.', 'Ready for you: merge the setup on GitHub'),
  program: owner('The plan files are ready. Waiting for the owner to approve.', 'The plan files are ready to read'),
} as const satisfies Record<string, Row>;

/** The states with no code of their own. */
export const STATES = {
  created: factory('Reading the request'),
  triaged: owner('Waiting for the owner to accept the plan', 'Accept the plan to start'),
  queued: factory('Waiting for a free machine'),
  // The factory's own turn, not the owner's: a door asks the owner to review a change that names them.
  paused: factory('Paused: this goes on when the factory is started again'),
  // The owner approved it, and the factory merges it (also while it is paused).
  'approved-checking': factory('Approved. It merges when the last check is green.'),
  approved: factory('Approved. Waiting for the merge.'),
  budget: owner('Waiting: the AI account is at its spending limit'),
  planning: factory('Writing the plan'),
  building: factory('Building the change'),
  merged: nobody('Merged'),
  cancelled: nobody('Closed'),
  failed: owner("This didn't work"),
  // Only triage fails a request `expired`: its text was gone or expired.
  unread: failed('the request could not be read'),
  // A run cancelled `review`: a follow-up request took the open changes over.
  'handed-on': nobody('Closed: a new request carries on with the changes that were asked for'),
} as const satisfies Record<string, Row>;

/** A merged change that a merged undo took out again: `by` is that undo's request. */
export const takenBackRow = (by: string): Row => nobody(`Taken back by ${by}`);

/** What started the fix in progress. */
export type Fix = Pick<LogEventData<'fix.started'>, 'cause' | 'by'>;
const FIX_WHY: Readonly<Record<Fix['cause'], string>> = {
  checks: 'the tests failed',
  review: 'changes were asked for',
  conflict: 'it clashes with newer work',
};

/** Why work went back to Build. */
export function fixWhy(fix: Fix | null | undefined): string {
  if (!fix) return 'something must be fixed';
  return fix.by === 'agent' ? 'the review asked for changes' : FIX_WHY[fix.cause];
}
