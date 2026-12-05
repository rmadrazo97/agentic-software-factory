# Autonomy, second review of PR #30: agent T

Base `19d25d1`. Served action schemas unchanged (no spec or API schema touched).

## M-a. One review comment per run and head
`items/updates.ts`: the review wait's comment and the `merge.auto` "needs you" are claimed under
`reviewRef(run, head)` = `review:<run>:<head12>` (as `stuck:` is). The review wait reads the head
the run waits on now (the row has none); `merge.auto` reads its row's head. One head still posts at
most once (the wait and a later refusal of the same head share the ref). Test: a stale `/approve`
(hint on head A, fix pushes B, risk holds B: a second hint), and a person-only refusal on a later head.

## M-b. Guide 08, follow-ups
§3 now says what guide 07 says: while the parent's PR is open, no rule accepts a follow-up and it
never merges by itself (`/accept`); once the parent is merged it starts from the default branch and
rules may take it. The §1 diagram has the open-parent path through `You: /accept`, and the merged
parent's path ("from main", a rule may take it).

## M-c. Guide 08 step 3, a Rust app
The factory reads only the `code-health` check and the `diff-coverage` status on the head
(`code-health/src/automerge.ts`: missing `diff-coverage` is `coverage-unknown`); the coverage file
(lcov or Cobertura, the path in `.github/diff-coverage/config.json`) is read by the template's rule
via diff-cover. Added a folded Rust variant: a `code-health` job (`cargo fmt --check`, `cargo
clippy -- -D warnings`) at `.github/workflows/code-health.yml`, and the two app steps of the
diff-coverage `tests` job with `cargo llvm-cov --lcov --output-path coverage/lcov.info` (the
config's default path; `.rs` is already in its `code`). Call: pinned `cargo-llvm-cov 0.6.15` and
the guide's Rust 1.91.1; the owner may pin others. Stall table: a `coverage-unknown` row.

## Low
1. `merge.auto` held by the agent's change request past the fix budget (`fixBudgetUsed`, shared
   with `stuckWhy`) posts nothing: the head's "stuck" comment covers it. Test with both rows.
2. Call: the sweep waits instead of a transaction (`setAutoMergeReport` failing must not undo the
   move, an existing test). A review wait (and the stuck check) whose latest `tier.chosen` has no
   `automerge.report` at `tier` after it is read on a later sweep; past `TIER_REPORT_GRACE_MS`
   (10 min) it is read as is, so a failed write never silences a run.
3. Conflict fixes off: `not-mergeable` is a person's ("the change conflicts with the main
   branch", new `PersonWhy` `conflict`) when the forge says the open PR is `mergeable: false`
   (null, "still computing", and no forge: nothing; read again next sweep). Same in the `/approve`
   reply (`facts.prNow.mergeable`).
4. "Picked up": `/approve` only where it can merge (auto-merge on, review-optional repo, not
   onboarding or program; else "waits for a person to approve and merge the pull request");
   `/accept` only with `acceptFromTracker` (else `factory accept <key>`), also in the follow-up wait
   line. Absent flags render as before.
5. `not-accepted` beside `data-unavailable` (an unreadable acceptor) is transient: no post.
6. Guide 08 stall table: rows for the `/approve` hint at pick-up, "needs a person to approve and
   merge", and "stuck, needs you".
7. Removed `acceptedByOwnerOrRule` (unused; its test in `gates/autonomy.test.ts` removed:
   `acceptedForAutoMerge` has its own tests). `approveLooks` is bounded (500 per store, oldest
   first); forgetting one only means a later look, the reply is claimed in `tracker_updates`.

Changed test expectations: `updates-review.test.ts` refs now carry the head.
