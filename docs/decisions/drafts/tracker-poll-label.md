# Draft: the last-push approval counts as one, and the factory makes the poll label (issue #35)

> 2026-12-09 · **Draft for the owner's approval. Not decided.** No number is taken; number it at merge. The code is in the same pull request.

## Proposed decision rows

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| ? | Branch rules: approval of the most recent push | **`require_last_push_approval: true` on a `pull_request` ruleset rule counts as at least one required approval** (`BranchRules.approvals`), whatever `required_approving_review_count` says. No new field and no new refusal code: the auto-merge gate refuses `reviews-required` until someone other than the pull request's author approved the head, as for a count of 1. `require_extra_approval_for_unattributed_changes` is not read | GitHub's REST reference: "Whether the most recent reviewable push must be approved by someone other than the person who pushed it", and the rulesets page: "require an approval from someone other than the last person to push". Neither page says outright that this holds at a count of 0: the reading rests on that wording and on what the owner saw on getrusty, and the emulator now follows it. If GitHub ignored the flag at 0, the fold only fails closed (the factory waits for an approval GitHub would not ask for). Read only by count, a ruleset at 0 with this flag on was reported review-optional and auto-mergeable while GitHub refused the merge (getrusty). The extra-approval flag applies only to a pull request Copilot opens without a person, and "has no effect if the ruleset requires zero approvals": the factory's pull requests are its App's | `forge-github` (`mapping.ts`, the emulator's merge check), `seams` (`BranchRules` doc), tests |
| ? | The app tracker's poll label | **Before polling an app tracker (`apps.<app>.tracker: issues`), the service makes sure the deployment's poll label exists on the app's repo, creating it through the App when it is missing** (fixed name, colour and description). Until it exists, each poll re-reads the App's installation permissions and the label (no create is sent without Issues write); once it exists, nothing more. If the App may not create it, `factory status` says so with the fix (give the App Issues write on the repo, or `gh label create`), the next poll after the permission is granted creates it with no restart, and the poll itself always goes on. The tracker adapter's writes gain this one; it touches no issue and never edits or deletes a label | A person can put only an existing label on an issue, and GitHub's mobile app cannot make one, so a phone user could not file work for getrusty until someone made the label by hand. Nothing created it: setup has no label step, and at most the App's own first labelled issue there (a factory-filed request) would have made it | `api` (`EnsureLabelResult`, the `status` output's `appTrackers`), `seams` (`Tracker.ensureLabel?`, the fake), `tracker-github` (`ensureLabel`, the fake server's label routes), `service` (`routedTracker`, `status`, wiring), `cli` (status lines), tests |

## What does not change

- With no app tracker configured nothing is checked and `status` has no `appTrackers` field (X-1).
- The control tracker (`deploy.tracker`) is not checked: its label comes with the first item the factory files there.
- `reviews-required` keeps its words ("this repository requires a person's review"), which fit a ruleset that still wants one approval.

## Open questions for the owner

1. Should the same step also make `factory:accept` (AU-1's accept label) on an app tracker, so the owner can accept from a phone by label? Not in this change: `/accept` as a comment already works there.
2. Should the control tracker's label be checked the same way?
