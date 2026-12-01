# ahead-v08-value: `packages/value` (`@asf/value`)

Built ahead for v0.8 (plan-v0.8 §3.4, V8-5's `judge`/`simulate`, V8-6's value pull requests;
inv-76, scenario (ca)) from docs/value and decision P8. Pure functions: no store, no model, no
network, no workspace import, no runtime dependency. One line per choice; "(ours)" marks a choice
with no source in the design.

## Files
- `src/types.ts`: `WeekRow`, the three words, the fixed constants of docs/value §3, the reason texts.
- `src/weeks.ts`: ISO weeks in UTC; week 0 is the ISO week of the app's first run row.
- `src/series.ts`: `computeSeries` (forge facts → weekly rows, one rule on both sides), `baseline.csv`
  render/parse (strict), `seriesDrift` (weeks a fresh recompute differs; the note prints the count).
- `src/criteria.ts`: `criteria.md` loader and validator, `pinFile` (the version merged before the
  first run row is pinned; later merges are edits with date and author), `criteriaVoided`.
- `src/model.ts`: the judging model (below). `src/simulate.ts`: d. `src/judge.ts`: the rule, forced
  "cannot tell", standing, the guard, number 3's worse reading, `judge`, `noteTerms`.
- `src/facts.ts`: plain facts and the P8 terms. `src/render.ts`: the d line, the criteria template,
  one verdict line per number. `src/proposed-contract.ts`: `VERDICTS` and event shapes for V8-0.
- `src/testing/synthetic.ts`: seeded synthetic series with a known change, criteria files.

## The statistics choice
- **Method:** interrupted time series, two-step. A least-squares line (the pre-trend) is fitted to
  the baseline weeks and projected; the level change is the mean gap of the judged weeks from it.
  Number 3 is the weekly proportion, number 4 ln(median wait hours), floored at one minute (ours).
- **Interval:** 95% percentile interval from a **circular block bootstrap** of the residuals
  (Politis and Romano 1992; Künsch 1989 for the moving-block form), 2,000 resamples (ours), block
  length round(n^(1/3)) (Hall, Horowitz and Jing 1995). Each resample refits the line, so the
  trend's uncertainty is in the interval; blocks keep neighbouring weeks together, which is the
  "robust to autocorrelation" docs/value §3 asks for. A permutation test was rejected: it destroys
  both trend and autocorrelation.
- **Why in-package and not a library:** docs/value asks for "a proven statistics package" and plan
  call 6 recommends `statsmodels` (Python). No permissive JS library offers interrupted time series
  with autocorrelation-robust errors; `simple-statistics` (ISC) has only the primitives (mean, a
  one-x regression, quantiles), which are 5 lines each here. So the package has no dependency, and
  every primitive is tested against NumPy reference values (type-7 quantile, `polyfit`, sample SD),
  plus a hand-check fixture a spreadsheet reproduces (LINEST, projection, AVERAGE). Call 6 stays open
  (request 6).
- **Unweighted weeks (ours):** every qualifying week counts once (≥ 10 events, on both sides); a
  weighted fit would need a weighted bootstrap and is not checkable in a spreadsheet.
- **Seeded:** mulberry32, one stream per (seed, computation label), `DEFAULT_SEED = 20261130`. The
  seed is part of the method: d with another seed prints another d line, which voids the criteria.

## d, the smallest detectable change
- Simulated per docs/value §3: 1,000 no-change series from the baseline's own trend and residuals
  by the same block bootstrap, with the horizon's judged weeks (5..12 or 5..24, all present: the
  weeks the client will exclude cannot be known at install). Under the model a true change g shifts
  every estimate by g, so "better in 80% of 1,000 series" is exactly g > −q2.5(noise) −
  noise₍₂₀₁₎; that bound is d_sim (≈ 2.8 standard errors with normal noise; tested against the
  analytic SE). The interval's half-width is taken from the same simulated noise rather than a
  nested bootstrap per series (ours, for cost).
- Fake install dates: every fake week 0 inside the baseline leaving **half the baseline, at least
  12 weeks**, before it (ours) and 6 judged weeks after its weeks 1–4. With 12 pre-weeks only, the
  placebo measured trend extrapolation, not noise (a flat 52-week baseline gave d = 10 points
  against d_sim = 2). d = max(d_sim, largest |change| found).
- d is a function of the baseline file, the judged directions, the excluded weeks and the seed
  only, so the service prints it at install (`computeDLine`) and the judge recomputes it; a
  different line forces "cannot tell: criteria changed" ("computed, never typed"). The line shows
  d for both numbers at weeks 12 and 24. `checkDLine` is the pre-merge check for the criteria PR.
- "d exceeds the whole baseline level": number 3 compares d with the mean baseline rate; for number 4
  the check is made in hours, where a fall can never exceed the level, so it never forces.

## The rule and the words
- `wordFor` is docs/value §3's table in its order; "better" needs the whole interval above zero
  (touching zero is not enough) and the guard inside its margin.
- Week 12 can only count against us: a week-12 "better" is printed with standing `provisional`
  ("better" stands from week 24); "no better" and "cannot tell" are binding at week 12. This keeps
  scenario (ca)'s "a week-12 note reads 'better'" and the white paper's "stands only from week 24".
- Guard: number 3's interval, in **both** readings, must lie below the margin (points); a forced
  number 3 blocks "better". Number 3's word is its worse reading (worse word, then smaller gain).
- Forced "cannot tell" (the fixed reasons in `REASONS`): no baseline agreed before install (criteria
  or baseline not merged before the first run row, or not readable); criteria changed (an edit to
  Outcome, Judged numbers or the d line after install, for good, even if put back; or a typed d);
  short baseline (< 12 weeks with ≥ 10 events); d exceeds the level; an other change dated in weeks
  5..N; fewer than 6 qualifying judged weeks (ours); number 4 with under three reviewers or an
  unknown count (fail closed). Forced numbers still carry their estimate and counts as evidence.
- Pinned vs current: the first three lines, the excluded weeks ("named in advance") and the
  baseline come from the pinned versions; terms, plain facts and constants from the latest merge up
  to the note date (`asOf`). Other changes are the union of every merged version: never removed,
  and a removal is printed.
- Weeks 1–4, weeks after N, baseline rows on or after week 0 and excluded weeks are never read
  (each tested by planting an outlier there).

## Terms (P8) (ours where docs/value is open; owner to confirm)
- Governing word: primary 3 → number 3's word. Primary 4 → "better" if 4 is better; else number 4
  never triggers a term alone, so "no better" only if the guard reads "no better: worse", else
  "cannot tell". Guard only → "no better" only on "worse", else "cannot tell". Nothing → "cannot tell".
- "no better" → last month credited, exit free; "cannot tell" → a credit only if an agreed plain
  fact fails; a blank term → "no term agreed".
- Plain-fact grammar: `reverts at most <n>`, `monthly spend at most <p>% of reference`,
  `exit checks done`. A fact we cannot measure counts as failed (ours: what we cannot show we
  cannot claim). The reference comes from the constant "reference monthly spend".

## Verification (in the worktree)
- `npx tsc -b packages/value`: ok. Tests: 139 passed, 9 files, ~2 s (`pnpm --filter @asf/value test`).
- `biome check packages/value`: clean. `pnpm run depcruise`: no violations (432 modules).
- Licence gate: no runtime dependency added.
- Not done here (outside the package): the solution `tsconfig.json` reference (request 1).
