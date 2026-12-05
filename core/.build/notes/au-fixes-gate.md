# Autonomy review fixes: agent X (gate items)

Branch `worktree-agent-a903de48c6d4b11ac`, on top of `claude/upbeat-clarke-9lexc9` (098cbb1).
Agent Y's items (S-M2, S-L1..L5, S-L7, C-M3, C-L2) are not touched here.

## Items

| Item | What it became | Regression test |
|---|---|---|
| Missing test: tracker wrappers pass `acceptSignals` | Tests only. `privateTracker` and `routedTracker` already passed it through; now pinned, including an owner `/accept` end to end through `routedTracker(privateTracker(...))` | `items/privacy.test.ts`, `items/app-trackers.test.ts`, `intake/auto-accept.test.ts` (AU-1 accept through the wrappers) |
| Missing test: lost conflict fix in split mode | Test only. A lost `conflict` fix gives back no review or checks step | `review/rules.test.ts` (split mode: a lost conflict fix...) |
| S-M1 | New `review/needs-person.ts`. A follow-up made from a change request, or a run that starts from the session head, never merges automatically (either mode) and is never accepted by a rule: auto-merge refuses `reviews-required` and warns `automerge.needs_person {why}`; the rule accept path skips `needs-person`. The owner's approval still merges | `review/agent-reviewed.test.ts` (S-M1 x3), `intake/auto-accept.test.ts` (S-M1 x2) |
| C-M2 | When the review agent asks for changes (a fixOn severity) and no fix can start (budget, level, app killed), the run holds: auto-merge refuses `agent-review-missing` (`automerge.agent_changes_requested`), and `review.agent_needs_owner` warns. `FixRequest.onNotStarted` reports why a fix did not start | `review/agent-reviewed.test.ts` (C-M2 x2), `review/autonomy.test.ts` (onNotStarted) |
| S-L6 | The GitHub adapter counts `factory/*` statuses only from the App's bot (`<slug>[bot]` from `GET /app`, cached, fail closed to `unavailable`) and `factory/*` check runs only from the App's id | `forge-github/src/forge.test.ts` (2 tests); emulator and TinyGitHub serve `GET /app` and creators |
| C-L1 | A fix hand-over whose follow-up was already made (claim lost) finds that follow-up by its review source and hands over to it, instead of leaving the run with no follow-up | `review/autonomy.test.ts` (pre-made review follow-up) |
| C-L4 | `countsAsParallel`: a run waiting on an answer no longer counts against `maxParallelRuns` (only running, or waiting on ci/review) | `run/app-busy.test.ts` |
| C-L5 | New `review/kit-notice.ts`. A `reviewAgent` policy with a locked pack without the review agent kit is named: `config.notice` (`review-agent-kit-missing`) at apply, and on a refused review / an `agent-reviewed` refusal | `review/kit-notice.test.ts`, `apply.test.ts` |
| C-L3 | New `publish/git-version.ts`: start-up warns `startup.git_too_old` (rule `git-merge-tree`) below git 2.38; `poc.sh status` prints the git line; setup warns; doctor and troubleshooting docs name it | `publish/git-version.test.ts`, `setup-script.test.ts` |

## Open calls (for the owner)

- S-M1 reuses the refusal code `reviews-required` and the rule skip `needs-person`, so the X-1 served schemas do not change. It applies to any session-head start, not only a review follow-up's.
- C-M2 reuses `agent-review-missing` and tells the owner through log warnings, not new needs-you rows (keeps X-1 schemas).
- S-L6 lives in the GitHub adapter (`GET /app` slug); the FakeForge is unchanged.
- C-L5 is a start-up/apply log notice, not a `validate` error: the spec check cannot see the locked pack.
- The X-1 snapshot test was already red before this branch (owner call); not changed here.

## Gate

- `pnpm run check`: build, Biome, lint-sh (26 files), depcruise (no violations), licence gate: ok.
- Service tests under dev-pg (review/, items/, intake auto-accept, run app-busy, apply, main): 28 files, 415 passed.
- Service setup-script, publish, rules, kit-notice: 298 passed.
- `@asf/forge-*`: 121 passed, 4 skipped. campaigns codeowners: 18 passed.
