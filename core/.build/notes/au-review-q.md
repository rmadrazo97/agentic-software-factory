# Whole-release review fixes, agent Q (status comments; the review agent's stuck path)

Scope: `service/src/items/updates.ts`, `service/src/review/{agent,auto-merge,merge-path,agent-tries,tracker-merged}.ts`, the review brief's risk line, the Merged comment.

## Q-M1: `/approve` offered only where it can ship the change

- New `review/merge-path.ts` `reviewMergePath`. It decides who ships a change waiting for review:
  - `auto`: the lowest tier, the auto-merge switch on, a review-optional repo, no person-only start (S-M1), and the risk within `autoMergeMaxRisk`.
  - `approve`: the same, but the risk is above the limit or unclassified.
  - `person`, with a fixed reason: `manual`, `never-auto`, `not-lowest-tier`, `reviews-required`, `builds-on-other-work`, `protected-path`, `check-weakening`, `not-accepted`, `agent-changes`, `blocked`.
- The issue comment for a review wait:
  - `approve` keeps the `/approve` hint.
  - `person` says: "This is ready and needs a person to approve and merge it: <title>." The next line is "Why: <reason>. Approve and merge the pull request on GitHub: <link>". The details stay folded.
- The PR's review brief shows the "/approve" risk hint only for an auto-merge candidate (`verify.ts` `autoMergeCandidate`, `autopilot/risk.ts`).
- `tryAutoMerge` replies to an `/approve` that cannot act. It does this only while `autoMergeMaxRisk` is set (the `/approve` switch). It covers every early exit: off, never-auto, not the lowest tier, reviews required, builds on other work, the agent asked for changes. It also covers an `/approve` that lifted the risk hold while a person-only refusal remains.
  - The reply comes from the risk gate's own reading (`approvalOfHead`, now exported). It is fixed text plus the link, posted where the `/approve` was written.
  - It is posted once per head. The claim is in `tracker_updates` (kind `needs-you`, ref `reply-approve:<head12>`), or once per process when there is no port. A failed post gives the claim back.
  - Comments are looked for at most every 5 minutes per run and head.

## Q-M2: "needs you" only when a person is really needed

- A review wait whose path is `auto` posts nothing at the wait. This includes `agent-reviewed` before the agent has decided.
- The sweep now also reads `merge.auto` refusals. A refusal only a person clears posts "needs you" under the same ref as the wait (`review:<run>`), so a run gets at most one such comment.
  - Person-only refusals: protected path, check weakening, reviews or branch rules, not the lowest tier, not accepted, report-blocked, and agent-review-missing when the agent's latest row for the head asked for changes.
  - `risk` alone posts the `/approve` hint.
  - Transient refusals post nothing: CI, a moved head, unreadable, not-mergeable (the conflict comment covers it), killed.
- Stale rows post nothing: a run that merged, went back to CI, or has a new head.

## Q-M6: the review agent's stuck path

- `REVIEW_AGENT_TRIES = 2` (`review/agent-tries.ts`). A try with no verdict logs a null row, and the next poll tries once more. The triggers are a timeout, unreadable output, a refused start, no budget left, or no brief.
  - After the second try it gives up and logs `review.agent_gave_up`.
  - `reviewedByAgent` means "done": a verdict, or every try used.
  - No schema change: the tries are counted from the existing `review.agent` rows.
- The sweep reads `review.agent` rows and posts "This is stuck and needs you: <title>." Then "Why: <one line>. <one thing to do>: <link>". The claim is `needs-you`, ref `stuck:<run>:<head12>`.
  - `agent-failed`: it gave up while the merge waits on its approval (`agent-reviewed` only; under `low-risk` a missing verdict holds nothing).
  - `fix-budget`: it asked for changes in `fixOn` and no fix started. This makes the spent budget visible.
  - Neither is posted when the path is `person` (that run already got its "needs you"), or once the run has moved on.

## Q-L: first switch-on backlog

Call: a start mark, not "open items only". The sweep reads from max(now − 24 h, mark).
- The mark is the earliest status claim ever made (`TrackerUpdateStore.firstUpdateAt`, optional; Pg: `min(posted_at)`, excluding `answer` claims and `reply-…` refs). When there is none, it is this process's first sweep. Either way, less `START_GRACE_MS` (15 min).
- A restart loses nothing (the persisted mark is older).
- Switching updates on posts at most the last 15 minutes.
- Edge: switching updates off and on again later reuses the old mark, so it can post up to 24 h. That is accepted.

## Q-L: Mermaid

`mermaidBlockFor` is safe: fixed labels only, and a reason code checked against `^[a-z0-9-]{1,40}$`. No brief or agent text goes in. In `detailed` only, it goes inside the folded details of:
- "pull request opened" (`In review` highlighted);
- the Merged comment (`Shipped`). `Tracker.setMerged` gains `opts.diagram`, and the GitHub adapter appends the block (`mergedComment(url, true)`). The service never passes any text. `mermaidBlockFor` is re-exported through `@asf/seams`.

`brief` and off are unchanged.

## Test expectations changed

- `review/autonomy.test.ts` "a bad output is logged with verdict null": it now expects one retry, then a give-up: 3 step calls and 2 null rows (was 2 and 1). This is the deliberate Q-M6 change.
- A new timeout-then-approve test was added beside it.

## New tests

- `items/updates-review.test.ts` (20).
- `review/risk-gate.test.ts` (2): the reply once per head; no reply when off or when it ships.
- `store/tracker-updates.test.ts` `firstUpdateAt`.
- `tracker-merged.test.ts` diagram.
- tracker-github `mapping.test.ts` diagram.
