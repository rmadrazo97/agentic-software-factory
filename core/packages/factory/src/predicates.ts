// The closed list of `asf:` keys (plan-ofs §6.4, P4, WP3). Each blueprint `when` (an edge or a
// gate) is one of these keys; each key has a one-line description, which `factory explain
// blueprint` and the console show in place of the key. This file holds data only: no function, no
// import. What binds a key to the engine is the service-side table test
// (`core/packages/service/src/blueprint.test.ts`): it maps every (stage, edge) of the committed
// fragments to an observed engine transition, and fails on a key with no transition and on an
// engine outcome that no edge covers. `@asf/factory` never imports `@asf/service`
// (dependency-cruiser rule `factory-imports-no-service`).
//
// An edge list is read in order and the first key that holds wins, so a description may lean on
// the edges before it ("…and no conflict fix applies"). Event runs are the `sre` agent's runs
// (`core:sre`, plan 3.6): their `asf:event-run-…` edges come first.

/**
 * One rule outside the edge lists (owner question in the WP3 pull request; this is the default): a
 * run that fails, is killed, expires or loses its pull request's branch ends at `end` from any
 * stage (`RUN_TRANSITIONS`, `failRun`, `RunControl.kill`). Those exits are not drawn as edges;
 * every edge list is total over the other outcomes. A stage that waits (CI pending, a gate open, a
 * pause, a deferred start, a question parked) makes no transition.
 */
export const ASF_RUN_ENDED =
  'A run that fails, is killed or expires ends from any stage; that exit is not drawn as an edge.' as const;

export const ASF_PREDICATES = {
  // ---- gates ----
  'asf:no-standing-accept-rule':
    'No standing accept rule (autoAccept, or /accept from the tracker) accepts this draft brief, so a person must answer it.',
  'asf:criteria-changed':
    "The spec step's acceptance criteria differ from the accepted brief's, so the changed version waits for a new accept.",
  'asf:merge-tier-needs-human':
    'The service may not merge this head by itself (tier full-review or approve-merge without auto-merge, or an onboarding or Program route), so a person approves it.',
  // ---- triage and spec ----
  'asf:declined': 'The draft was not accepted: a person cancelled the item, or the draft or its accept wait expired.',
  'asf:change-requested':
    'A person asked for a change to the draft brief (adjust with a note), or answered its questions on the tracker: triage runs again.',
  'asf:route-spec-or-program': "The accepted brief's route is spec or program: the run's first step is a spec step.",
  'asf:route-direct-or-brief':
    "The accepted brief's route is direct or brief and it is not an undo: the run's first step is a build step.",
  'asf:questions-asked':
    'The spec step asked questions (its one round): the run waits for the answers, then the spec step runs again.',
  'asf:route-program':
    'The spec is settled and the route is program: the spec files go to CI with no build step, and the merge makes the child items.',
  'asf:spec-settled':
    "The spec is settled (its criteria equal the accepted brief's, or the changed version was accepted): the build step runs.",
  // ---- the CI wait and the verify step ----
  'asf:event-run-conflict-steps-left':
    'An event run whose pull request a conflict holds (see asf:conflict-steps-left), with a conflict step left.',
  'asf:conflict-steps-left':
    'A conflict holds the pull request (it conflicts with its base and conflict fixes are on: conflictSteps, fixSteps or the autopilot), the run is not an undo and the conflict budget has a step left; else it waits for a person.',
  'asf:event-run-checks-failed-fix-steps-left':
    'An event run with no conflict holding its pull request, whose CI checks all finished with a failure, and its checks fix budget has a step left.',
  'asf:checks-failed-fix-steps-left':
    'No conflict holds the pull request, the CI checks all finished with at least one failure, the run is not an undo, and its checks fix budget has a step left.',
  'asf:checks-failed-no-fix-steps-left':
    'No conflict holds the pull request, the CI checks all finished with a failure, and the checks fix budget is spent or the run is an undo: the run fails (checks).',
  'asf:checks-passed':
    'No conflict holds the pull request, CI is green (or showed no check past the grace time) and the verify step reported or was parked: the run waits for its merge.',
  // ---- the review agent (entered from the review wait) ----
  'asf:event-run-review-asked-fixes-fix-steps-left':
    'An event run whose review agent asked for changes (findings at fixOn severity, or criteria verify left open), in its one round, with the review fix budget left.',
  'asf:review-asked-fixes-fix-steps-left':
    'The review agent asked for changes (findings at fixOn severity, or criteria verify left open), in its one round, the run is not an undo, and the review fix budget has a step left.',
  'asf:review-done':
    "The review agent's try on this head is recorded (a verdict, a request no fix can take, or it gave up): the run waits for its merge.",
  // ---- the merge wait ----
  'asf:pull-request-merged-or-closed':
    'The forge shows the pull request merged (by a person) or closed unmerged: the run ends, before anything else is read.',
  'asf:head-moved': 'Someone else pushed the branch: the new head waits for CI and is verified again.',
  'asf:event-run-change-requested-fix-steps-left':
    'An event run with no conflict holding its pull request, whose owner requested changes, with the review fix budget left.',
  'asf:change-requested-fix-steps-left':
    'No conflict holds the pull request, the owner requested changes on its head, the run is not an undo, and its review fix budget has a step left.',
  'asf:change-requested-no-fix-steps-left':
    'No conflict holds the pull request, the owner requested changes, and the fix budget is spent or the run is an undo: the run fails (checks or review) or hands over to a follow-up item (followUpOnExhausted).',
  'asf:review-agent-on':
    "No conflict holds the pull request, the owner's latest review neither approves its head nor asks for changes, and the review agent is on for this route and has not reviewed this head.",
  'asf:service-merged':
    "The service merged the pull request: the owner approved its head, or auto-merge took it after the review agent's turn.",
} as const satisfies Readonly<Record<`asf:${string}`, string>>;

export type AsfPredicate = keyof typeof ASF_PREDICATES;

/** The keys, in the order above. */
export const ASF_PREDICATE_KEYS = Object.keys(ASF_PREDICATES) as readonly AsfPredicate[];
