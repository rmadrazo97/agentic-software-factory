# au-review: fix budget, review agent, agent-reviewed merge, check-weakening (Agent C, AU-3 to AU-6)

2026-12-05. Worktree branch `worktree-agent-af2c9e9011085e52c`, on `claude/upbeat-clarke-9lexc9`
(f264075, docs/poc/plan-autonomy.md); merged up to 939305e (AU-2, AU-8, AU-11, AU-19). Each switch: absent = today's behaviour; present but invalid =
refused with a named problem. One migration used: `20261209000000004_review.sql` (`…05` unused).

## AU-3: fix budget and hand-over (`policy.spec.fixSteps`, `followUpOnExhausted`)

- **spec.** Schema: `fixSteps` integer 0..5, `followUpOnExhausted` boolean. Combine: local policies
  meet (min budget, AND hand-over, intersect `fixOn`); the floor keeps the base only (a pack's value is
  dropped), and a pack repo policy that sets either is refused (`unsupported-in-v0.1`). Subset rows
  enforced; explain rows `policy.fixSteps`, `policy.followUpOnExhausted`. Effective: set only when a
  policy sets it (`followUpOnExhausted` only when true).
- **service.** `review/rules.ts`: `fixBudget` (shared v0.1 budget of 2 when both are absent, else a
  budget per cause), `fixCountsOf` (per cause from the run log, `fix.lost` uncounts), `fixFits`. No
  column: the split mode reads the log, the shared mode reads `runs.fix_steps` as before.
  `review/fix.ts` `startFix`: over budget, shared or red CI → fail `checks` (as before); split change
  request → fail `review`, or with `followUpOnExhausted` → `handOver`: AU-2's `createFollowUp`
  (`items/follow-up.ts`, `source: 'review'`, `sourceId` = the owner's review ID, text = a fixed line
  naming the PR and its head, then the review body; masked there) files the tracker item and links it
  (`item_follow_ups`); the run logs `followup.created`, is cancelled `review` (item cancelled too), and
  the PR gets "Handed over". No tracker, no review, or `made: false` → fail `review`. The follow-up's
  run starts from the PR head while it is open (AU-2's `follow-up-start.ts`). `FAILED_LINES` (AU-2's
  tracker status text) gains `review`.
- **api.** `RUN_REASONS` gains `review`; events `fix.started.by: 'agent'`, `followup.created`.
  chat-team's external status maps `review` to "needs a person".
- **store.** `20261209000000004_review.sql`: the run and item reason checks gain `review`. The five
  migration tests that count later migrations count `20261209…` files from the folder (the merged
  branch's lines, kept); key-route's and sandbox's reason pins exclude the later `review` (as they did
  for `budget`); launch's list names it.

## AU-4: independent review agent (`policy.spec.reviewAgent: { fixOn? }`)

- **Step.** A verify-kind step with `reviewAgent: true` (`RunStepRequest`), not a new `StepKind`:
  adding a kind changes `getStepInput` and the X-1 snapshot. Read-only tools, verify's input and
  stdin sentence, the locked pack's `autonomy.review.kitText` (run kit + `skill:review`) and
  `reviewAgentOutputJsonSchema()`. A locked pack without the review kit, or another kind: refused
  `preflight: no-kit-text`.
- **App skills (AU-8).** Skills an app attaches for `review` follow the review kit.
- **Pack.** `packs/core/skills/review/SKILL.md` (verdict, summary, findings with severity, file,
  line, title, detail; vendor and forge neutral). `CorePack.autonomy` (optional): spec's loader reads
  it (`autonomyOf`), the lint and `checkSkillAgainstOutput` know it. Pack text in X-1 is unchanged.
- **service.** `review/agent.ts` `reviewAgentPhase`, from the poller's review phase when the owner
  gave no action on the head (approval merges without it; changes requested go to the fix as before).
  Skips onboarding and Program runs, runs once per head (`review.agent` row), waits while paused,
  logs verdict null for no budget, a refused step, a bad or timed-out output. Posts a COMMENT review
  via the new optional `Forge.postReview` (GitHub: `pulls.createReview` event COMMENT; fake:
  `appReviews`), else a plain comment. `request-changes` with a `fixOn` finding within the review
  budget → `startFix` with `agentText` (masked, cut, as review text); past it nothing starts.

## AU-5: `mergeTiers.autoMerge.mode: agent-reviewed`

- **Order.** `AUTO_MERGE_MODES` = report-only, agent-reviewed, low-risk (least permissive first), so
  combine's "min in order" lets a pack narrow low-risk to agent-reviewed, never widen.
- **spec.** Guardrail `guardrail.automerge-agent-reviewed`: the mode with no `reviewAgent` in any
  local policy in force is refused. A pack repo policy that says agent-reviewed is refused.
- **service.** `gates/auto-merge.ts` `autoMergeModeOf` (on when every judging policy is low-risk or
  agent-reviewed; agent-reviewed if any says so) and `AgentReviewedFacts`: every low-risk refusal
  still applies, plus `agent-review-missing` (latest `review.agent` row for the checked head is not
  approve), `check-weakening` (judgeHead's hits, null = unread), `checks-not-green` (factory/verify
  not success), `not-accepted` (brief not accepted by the owner). Unreadable → also
  `data-unavailable`. `merge.auto` rows and merges log the real mode; status/digest show it; the CLI
  renders it.

## AU-6: check-weakening guard (always on, only adds)

- **api.** `paths.ts` `CHECK_CONFIG_PATHS` / `isCheckConfigPath` (toolchain pins, CI, lint, format,
  type-check and test-runner config, `scripts/ci*|check*|lint*|test*`, Makefile); not part of
  `NEVER_AUTO_MERGE_PATHS` (takeover unaffected). `review-agent.ts` `SUPPRESSION_PATTERNS`,
  `suppressionIn`, `isTestPath`, `CheckWeakeningHit`. `TIER_REASONS` gains `check-weakening`.
- **service.** `gates/check-weakening.ts` scans the mirror diff (check-config files, also by
  app-relative path; files outside the app root; deleted test files; suppressions on `+` lines; cap
  200). `judgeHead` adds tier reason `check-weakening` (full review) or `data-unavailable` when the
  diff cannot be read; the review brief lists the flags.
- **Kit.** `packs/core/kit/checks.md` "Never weaken a check" is appended by the executor to every
  build and fix step's kit text (`withChecksRule`), so the pack's own kit text (X-1) is unchanged.

## Tests (new)

`service/src/review/autonomy.test.ts` (30: budget absent/split/0/hand-over/no tracker/red CI, agent
on/off, approve, request-changes→fix, low only, fixOn low, past budget, bad output, paused, owner
approval first, comment fallback, check-weakening tier and brief, output parsing and rendering);
`service/src/review/agent-reviewed.test.ts` (15: merge on approval, each §4 exclusion: agent not
approving, unreadable output, no agent configured, older head, not accepted, verify not passed,
always-human path, never-auto-merge path, check-weakening x2, over maxLines, program, onboard,
reviews required); `service/src/gates/autonomy.test.ts` (56 pure: switch, refusals, budget, scan);
`service/src/run/autonomy-kit.test.ts` (6: checks rule in build kit, review kit/stdin/schema,
refusals); `spec/src/autonomy.test.ts` (29: schema, absent unchanged, guardrail, combine, pack
refusals, floor, subset, explain); `store/src/review-migration.test.ts` (5). Updated:
`merge-site.test.ts` (mode type and list, exact), `packs/core/src/lint.test.ts` and
`packs/core/src/pack.test.ts` (skill list gains `review`).

## Gate

On the merge with 939305e (2026-12-05, machine load ~16, other agents' e2e sharing ports):

- `pnpm run check`: passes (build, lint, depcruise, licence gate).
- Full vitest suite under dev-pg (`--testTimeout=60000 --maxWorkers=4`): 10614 passed, 41 skipped,
  21 failed. `@asf/pack-core` `pack.test.ts` was mine (its skill list now names `review`; fixed, 14
  files / 327 tests pass with `@asf/ask`, whose cap test passed on rerun). The 18 e2e files, rerun
  serially: 17 pass; X-1 fails (open item 1).
- Seat e2e (`ASF_E2E_ROUTE=seat`): 196 passed, 2 skipped, 10 failed, all `EADDRINUSE` except X-1.
  Serial reruns: all pass except X-1; `dm-map-roots` failed a different case each run, always on
  `EADDRINUSE` (ports 2050x held by another worktree's run), and each of its 5 cases passed in at
  least one run.
- Kit tests (`node --test '../packs/kit/test/*.test.mjs'`): 118 pass, 2 skipped.

## Open (owner or lead calls, safe default built)

1. **X-1 snapshot.** The served `status`, `digest` and `needsYou` output schemas change (enum growth:
   run reason `review`, tier reason `check-weakening`, mode `agent-reviewed`, three refusals, two log
   events). The plan requires reason `review`, so this cannot be avoided. Re-recording the snapshot
   was refused by the session's permission check, so the X-1 test
   `each served action's input and output schema` is left failing (3 hashes). The other X-1 cases
   (kit text, stdin, goldens, tools) pass unchanged. The lead decides: re-record after all agents
   merge (A and B grow the same enums), or keep the snapshot and gate the values.
2. **Hand-over uses AU-2's `createFollowUp`** (merged at 44b2683); my own `review/follow-up.ts` is
   removed. Its idempotency is per review ID: a second hand-over for the same review answers
   `claimed` and the run fails `review`. The run log keeps its own `followup.created` row (run → new
   key); AU-2 itself logs no new event.
3. **Rule acceptance (AU-1 not merged here).** `acceptedByOwnerOrRule` checks `brief.status ===
   'accepted' && brief.acceptedBy === owner`. AU-1's rule accept acts for the owner, so it should pass;
   an `/accept` by a Build/Ship member is refused `not-accepted` (safe default). Check after AU-1
   merges.
4. **Hand-over leaves the old PR open** (the follow-up may build on it); the run is cancelled `review`.
5. **Review agent stdin** reuses verify's sentence (its first message calls the result a review brief;
   the skill text says to return the verdict instead). A sentence of its own changes X-1's stdin.
6. **AU-8 merged in** (claude/upbeat-clarke-9lexc9 at 3e3acf2): the review agent's launch calls
   `skillsFor(config, app, 'review', lockedPack)` / `withAppSkills`, so skills attached for `review`
   follow the review kit (`core:review` itself adds nothing: the kit carries it). `core:review` is now
   in `CorePack.skills` (compose and loader), so an app may attach it; D2's fail-closed test strips it
   from the locked pack instead of relying on its absence.
7. **The App's own COMMENT review** is seen by the poller as a `commented` review and logged
   `review.received` (no action), with a person ID for the App's bot user.
8. **A review.agent row with `fix: true`** is logged before `startFix`; if a later gate (level, app
   kill) stops the fix, the head is not reviewed again and the owner decides.
9. **Program runs get no agent review** (they are only merged by a person; their fix is spec-only).
