# ahead-v08-heartbeat: `packages/heartbeat` (V8-5, built ahead)

Plan: `docs/poc/plan-v0.8.md` 3.4, §7 inv-74 to inv-76, V8-5. Design: `docs/delivery/README.md` (the heartbeat,
the no-owner rule), `docs/value/README.md` §1 to §3, `docs/cost/README.md` (the two inputs).
Branch: `worktree-agent-a8fbbb9c3b8893d40`. Contract requests: `.build/requests/ahead-v08-heartbeat.md`.

State: `tsc -b` (package) passes; 296 tests (8 files) pass; Biome and dependency-cruiser pass (whole workspace).
Only the new folder and the lockfile's importer entry changed. Not yet in the root `tsconfig.json` references (request 1).

## What is here
- `src/proposed-contract.ts`: input facts (items, runs, accepts, changes, pulls, review events, health checks, app
  facts) and outputs (rows, blocks, miss lines, owner status, series rows, verdict words). No text field; person
  references are opaque IDs used only to count or match.
- `src/rules.ts`: the eight rules, one function each over one app and one window; `RULE_IDS` per number.
- `src/week.ts`: week mode (cap, three-reviewer rule, Solo, small counts, early weeks, before, speed beside
  stability, miss lines). `src/series.ts`: series mode, `baseline.csv` write/strict parse, "before" pooling,
  recompute diff. `src/render.ts`: the digest block text, masked, reader-filtered. `src/review-minutes.ts`: sessions.
  `src/judge.ts`: value §3's table, baseline minimum, note schedule. `src/no-owner.ts`: CODEOWNERS parse, the
  8-week rule, `applyNoOwner`, the notice transition. `src/reverts.ts`: v0.4's revert-SHA read.
- Tests: `week.test.ts` (the hand-counted fixture week, with the count written out in its header),
  `render.test.ts` (the block text against `test/fixtures/expected-week.txt`), `invariants.test.ts` (inv-74,
  150 seeded random weeks + a coverage check that both sides of each rule are reached; same rule both sides),
  `no-owner.test.ts` (inv-75), `judge.test.ts` (inv-76's table), `series.test.ts`, `rules.test.ts`, `purity.test.ts`.
- Fixtures: `test/fixtures/*.csv` (inputs, `baseline.csv`, `expected-week.csv`) and `expected-week.txt`.

## Choices (ours unless the source is named)
- All weeks are ISO weeks in UTC; windows are half-open.
- Reverts, hotfixes and pending pull requests are read "as of" a passed instant; nothing reads the clock (purity test).
- 1: completed in the window with no reopen after completion. 2: earliest `brief.accepted` at or before completion,
  else the earliest event-trigger run; items with neither are left out of the count.
- 3: all merged changes on the app (factory or not), so the rule is the same before install; reopened items in the
  window are added after install, except an item already counted through its failed change. `no-auto` variant kept
  in the series for value §2.
- 4: over first human reviews in the window; a review before ready is no wait. The three-reviewer rule counts the
  first reviewers behind the figure (an app with one reviewer would otherwise show that person's speed).
- 5: pull requests opened in the window; those still open, unclosed and under 30 days old at "as of" are pending,
  left out of both sides, and noted.
- 6: cost's accepted change exactly (a key with a merged PR in the window, not reverted in it; one per key).
- 7: the denominator is "merged changes not reverted in the window, one per key or per unkeyed PR", because
  7 has a "before" and pre-install history has no keys. Flag for cost spike 2. Sessions: per person per PR, gaps up to
  10 minutes join, a session counts at least 1 minute (a lone approval is not zero).
- 8: failed checks in the window; the count is checks run.
- Small counts apply per number. "Counts only" shows count and totals with no value. 4 and 7 are absent when the
  window used has under three reviewers, and always at Solo. "no release data" and "not measured" carry no notes.
- "Early weeks": week index 0 to 4 (week 0 = week of the first run row; an app with no run is early) on 1, 2, 5, 6, 8.
- "Before": only 3, 4, 7, only from baseline rows with today's `RULE_IDS`; 3 and 7 pool numerators and
  denominators, 4 is the median of weekly medians. A rule change must bump its ID, which voids old baselines.
- Miss: this window and the previous one of the same length (a week; four weeks at Solo), each ≥ 10 events and above
  the before. Lever: 3 → shrink `mergeTiers.autoMerge`; 4 → lower `maxOpenPRs`.
- Series rows for 4 and 7 are omitted in weeks under three reviewers (a committed file is shared too).
- `baseline.csv`: fixed nine-column header, sorted rows, numbers to 4 decimals; the parser refuses any other
  header, cell count, text in a number, bad week, app, number, variant or rule.
- No-owner: owners are the handles that own every `.factory/` path given (default: the three spec files, the value
  files and a new-file probe), so a person named for one file only is not an owner. Teams and e-mails are returned
  for the caller to resolve; only persons' acts count. Exactly 8 weeks old still counts; later acts than "now" are
  ignored. `applyNoOwner` only adds the blocker (property-tested on 500 random reports).
- CODEOWNERS globbing reuses api's `matchGlob` (gitignore-like); it differs from GitHub on `dir/*` (matches nested
  paths too). Negation and `[...]` lines are dropped (GitHub does not support them).
- Render: every line through `maskLine(…, 200)`; a block whose app fails `AppNameSchema` is dropped; footer always.

## Not done (by design)
- `simulate` and the model fit: spike VA-1's package (plan call 6). `judge.ts` takes the interval and d as inputs.
- Lane breakdown (delivery: three people per lane, else roll up): the rules take one app; a lane view is the same
  rules over a lane-filtered input, left for V8-6 with the people count it needs.
- The value note file (`week-NN.md`) and the pull requests: V8-6.
