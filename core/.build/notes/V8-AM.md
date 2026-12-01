# V8-AM Auto-merge switch (decision 68, wave C): notes

Decision 68 (and 44); plan-v0.5 3.6 (report, `AUTO_MERGE_MODE`), plan-v0.8 call 9, inv-43, inv-71, inv-75.

## Built
- **api** (contract, for this field only): `AUTO_MERGE_MODES = ['report-only','low-risk']`,
  `AUTO_MERGE_MODE` stays `'report-only'` (the default); `AUTO_MERGE_REFUSALS` (11 codes);
  `EffectiveAutoMerge.mode?`, `PolicySpec.mergeTiers.autoMerge.mode?`; event `merge.auto
  {mode:'low-risk', merged, headSha, refusals[], blockers[], mergeSha}` (merged ⇔ no refusal ⇔
  mergeSha; `report-blocked` ⇔ blockers; ordered, codes only), `EXPORT_MAP['merge.auto'] = null`.
  `TIERS` and `AUTO_MERGE_BLOCKERS` unchanged (no store migration).
- **spec**: schema `mergeTiers.autoMerge.mode` (enum), regenerated `generated/policy.ts`; combine
  table `mode` min in order (report-only < low-risk), and under the floor a pack's `mode` is dropped
  unless the base sets one (a pack can turn it off, never on); `effective.ts` carries `mode` when
  set; subset row `policy:spec.mergeTiers.autoMerge.mode` enforced (block stays `report-only`); a
  pack repo's policy with `low-risk` is refused (`checkSubset`, `unsupported-in-v0.1`).
- **gates/auto-merge.ts** (pure): `autoMergeSwitch` (on only if every judging Policy, applied and
  merge base, says `low-risk`; unreadable = off), `isLowestTier` (approve-merge and "would" at the
  tier), `AUTO_MERGE_PROTECTED_PATHS` (`ALWAYS_HUMAN_PATHS` + `docs/CODEOWNERS`, plus every
  `takeoverClass` hit, case-folded), `reviewsMet` (GitHub's reading of the branch rules on the head),
  `autoMergeRefusals`.
- **review/auto-merge.ts**: `tryAutoMerge`, called by the poller's review phase when the owner has
  not approved the head. Off → returns at once, logs nothing (report-only exactly as v0.5). On →
  re-reads checks, diff, report (`judgeHead` with the stored tier as floor: `no-owner`,
  `non-member`, `below-ship`, ...), branch rules + reviews, pause/app kill, then the PR head and
  mergeable last; any failure refuses. Refusals logged once per run/head/reason set.
- **review/merge.ts**: `tryMerge(…, basis)`; basis `auto` asks `stillClear` (pause/app kill) again
  under the run lock right before `forge.merge`, writes `merge.decision` (actor `service`, never the
  owner's act, so it never counts as owner activity) and `merge.auto merged` in the same tx; its
  refusals are `merge.auto` rows, not `merge.decision`. `forge.merge(` is still one call site.

## Choices (ours)
1. Field name `mergeTiers.autoMerge.mode: low-risk` (the brief's example shape inside the existing block).
2. Candidate = stored tier `approve-merge` and stored report "would"; then a full fresh re-judge.
3. `code-health` must be `success` on the head for a real merge (built in, listed in `require` or not).
4. Code-owner review counts only the configured owner's approval (§11: CODEOWNERS names only them).
5. Rules unreadable, `appCanBypass !== false`, or reviews unreadable: refuse.
6. `mergeable: null` refuses `not-mergeable` (retried next tick).
7. A missing `appKilled` reader on the control reads as killed (fail closed).

## Owner call (important)
§11 rule 2 (CI credential check) requires the default branch's ruleset to need ≥1 approval and a
code-owner review, with CODEOWNERS naming only the owner, and the App unable to bypass. Under those
rules GitHub itself refuses any merge without the owner's approval, so on a repo that passes the
check the switch always refuses `reviews-required` (seen in (cd)). For decision 68 to merge with no
click, the owner must decide how app repos' rulesets may differ (e.g. approvals 0 for the App's
`factory/**` PRs) without failing §11. Not changed here (security invariant, not my path).

## Tests (Node 24)
api 478 (new `auto-merge-switch.test.ts`); spec 580 (new `auto-merge-switch.test.ts`); service
`gates/auto-merge.test.ts` (every refusal), `review/auto-merge.test.ts` on Postgres (off ×2, merge,
reviews-required, branch-rules, no-owner, non-member, below-ship, code-health, CI red, head moved
after checks, pause/app kill/unreadable, pause under the lock, higher tiers, `.factory/**`, switch
turned off, owner path); `merge-site.test.ts` updated (inv-43: two modes, one merge site, the mode
read only in `gates/auto-merge.ts`). Whole service suite on Postgres: 2084 passed, 1 flaky timeout in
`replay/replay.test.ts` (passes alone; not mine). e2e: new `cd-auto-merge-switch.test.ts` on both
routes (4/4); az-ba-bb, by, a, bs, ay green. `tsc -b` whole tree, Biome (my files), depcruise clean.

## Outside my paths (kept minimal)
`api/src/{states,events,config,policy,export}.ts` (the switch's contract), `e2e/src/support/repo.ts`
(`autoMerge.mode` option). No Forge method or store column needed: no request file.
Docs (plan-v0.5 3.6/inv-43 wording, plan-v0.8 call 9) still say report-only; they need decision 68's
update by the docs owner.
