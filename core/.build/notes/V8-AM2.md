# V8-AM2 Review-optional repos (decision 75, wave C): notes

Decisions 49, 68, 75; plan-v0.8 3.4 and call 9; §11 (CI credential check). Builds on V8-AM (the
switch), which always refused `reviews-required` on a repo with the standard protection.

## Built
- **api**: `APP_REVIEWS = ['required','optional']`, `APP_REVIEWS_DEFAULT = 'required'`;
  `PolicySpec.apps.*.reviews?`, `EffectivePolicy.apps.*.reviews?` (set only when `optional`);
  `OnboardingRender.reviews?`; `AutoMergeSwitchViewSchema {mode, apps[{app, reviews}]}`,
  `MergeAutoRowSchema {key, app, at, merged, refusals}`, `DIGEST_MERGE_AUTO_MAX = 200`;
  `DigestView.mergeAuto? {switch, rows, more}`; factory `status` gains `autoMerge?` (the switch view).
  `AUTO_MERGE_REFUSALS` unchanged (docs of `reviews-required`/`branch-rules` widened). No migration.
- **seams**: `BranchRules.blocksForcePush?`, `blocksDeletion?` (absent/null = not blocked, fail
  closed); `FAKE_DEFAULT_RULES` sets both `true` (ruleset 1 has both rules).
- **spec**: schema `appGate.reviews` enum, regenerated `generated/policy.ts`; combine table: `reviews`
  min in `APP_REVIEWS` order, and under the floor a pack's `reviews` is dropped unless the base sets
  one (a pack can put reviews back, never take them off); `effective.ts` carries `optional` only;
  subset row `policy:spec.apps.*.reviews` enforced; a pack repo policy with `optional` refused
  (`checkSubset`, `unsupported-in-v0.1`); explain row; `renderOnboarding` writes
  `reviews: optional` into the new app's policy entry plus one fixed report line when told so, and
  checks the result (`onboard.not-one-app` otherwise; a bad value is `onboard.input-invalid`).
- **service**
  - `gates/ci-check.ts` (§11 rule 2 per mark): unmarked/required: one approval + code-owner review
    (unchanged). Marked optional: a branch whose rules still require both passes as before; one with
    relaxed reviews must have a PR, ≥1 required status check, `blocksForcePush`, `blocksDeletion`
    (new failures `branch-required-checks`, `branch-force-push`, `branch-deletion`); App bypass and
    CODEOWNERS rules apply to all. `reviewsRequiredBy`, `relaxedRulesHold` exported.
  - `gates/gates.ts`: `reviewsOf(config, app)`; the mark is in the cache key (`required` key = v0.7's),
    so a mark change is checked at once.
  - `gates/auto-merge.ts`: `reviewsOptional(configs, app)` (every judging Policy marks it),
    `AutoMergeFacts.reviewsOptional`; unmarked → `reviews-required`; marked with relaxed reviews and
    a missing guard → `branch-rules`. `autoMergeSwitchView(config)` for status/digest.
  - `review/auto-merge.ts`: after the switch and tier checks, an unmarked repo logs one
    `merge.auto {refusals:['reviews-required']}` per head and returns `refused` without reading facts.
  - `onboard/repo-facts.ts` `readReviewsMark` (optional when rules read and approvals < 1 or no
    code-owner review; unreadable → required); `onboard/control.ts` passes it to the render, to the
    level's §11 check, and to the PR body (one line), and refuses a render whose entry does not carry
    exactly that mark (`reviewsKept`).
  - `observe/digest-merge-auto.ts` (via `digest-launch.ts` `part`): switch view + every `merge.auto`
    row of the week, oldest first, capped at 200 (+`more`). `run/status.ts`: factory `autoMerge`.
- **cli**: `render-auto-merge.ts` (status line `auto-merge   …`, digest block); digest's "Would
  auto-merge" heading says the switch merges on review-optional repos when on. **slack**: same block
  in the digest and a line in factory status.

## Choices (ours)
1. Mark lives in the Policy app gate: `apps.<name>.reviews: required|optional` (the brief's example).
2. The relaxed guards are asked only when a marked repo's reviews are actually relaxed (a marked
   repo with full reviews is checked as before).
3. "Status checks required" = at least one required status check, readable.
4. Onboarding writes the mark it observed; the person merging the control PR confirms (as triggers).
5. Unmarked repo: short-circuit before reading facts (cheaper; reason is exactly `reviews-required`).

## Tests (Node 24)
api 481 (new `review-optional.test.ts`); seams 239; spec 590 (new `review-optional.test.ts`, render
cases); cli 240+4 (`auto-merge.test.ts`); slack 257 (`auto-merge.test.ts`); service on Postgres
2113 passed (gates/auto-merge, ci-check incl. cache-key case, review/auto-merge incl. unmarked
describe, onboard/control, observe/digest-merge-auto, run status). e2e on both routes: new
`ce-review-optional.test.ts` (unmarked: report-only under any rules, owner merges; marked: missing
force-push block refuses `branch-rules`, then merges; status + digest), `cd` updated (repo marked),
plus af-ag, aq, az-ba-bb, by, bs, h, bu, a, bn-bq, bo-bp, bk-bl, cc, ca, o-r, aj-al, bv, ay green.
`tsc -b` whole tree, Biome (touched files), depcruise clean.

## Outside my paths / open
- Request `core/.build/requests/V8-AM2.md`: forge-github must map `non_fast_forward`/`deletion` into
  the two new fields; until then a relaxed review-optional repo fails §11 on real GitHub (fail closed).
- `e2e/src/support/repo.ts`: `reviews` option. Docs: `docs/poc/plan-v0.8.md` (§2 row, 3.4, §4 spec
  row, scenarios (cd)/(ce), call 9) and `core/README.md` (§7.5, v0.8 bullet, troubleshooting rows).
