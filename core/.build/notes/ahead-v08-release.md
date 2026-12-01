# ahead-v08-release: `packages/release` (`@asf/release`)

Built ahead for v0.8 in an isolated worktree. Plan: `docs/poc/plan-v0.8.md` (v1, reviewed) 3.3, 3.6, §7
inv-80 and inv-81; operator model "Releases: two rings"; agents "Scoring: replay"; cost (80% rule,
replay columns); security "Supply chain" (7 days, security one day; `patch.stale` at 14 days); delivery
"Release data"; operating model stage 8 and lane B; decision 50.

## What it is

Pure functions, no store, clock, file, process or network (a structural test enforces it). Imports
`@asf/api`, `zod` and `node:crypto` only. Consumers: `scripts/promote.sh` and `packs/kit/ci/release-mark.mjs`
(V8-12), `service/src/events/**` (V8-4), `service/src/replay/**` (V8-10).

| Module | Exports | Plan |
|---|---|---|
| `record.ts` | `ReleaseRecordSchema`, `StableChannelSchema`, `SOAK_DAYS`, `failedRunsRose` | 3.6 release notes; operator model |
| `rings.ts` | `enterRing0`, `evaluateRing0`, `promoteToStable`, `haltRelease`, `patchStatus`, `ring0Notes` | 3.6 rings, `patch.stale` |
| `release-mark.ts` | `planReleaseMark`, `refsKeys`, `isRevertCommit` | 3.3 the release step |
| `replay.ts` | `planReplay`, `checkReplayRun`, `replayMayStart`, `scoreReplay`, `ReplayRunSchema` | 3.6 replay; inv-80 |
| `sre.ts` | `evaluateSreEvents`, `renderEventBrief`, `SreWakeupSchema` | 3.6 `sre`; inv-81; decision 50 |
| `proposed-contract.ts` | `EVENT_KINDS`, `LEVELS`, `TrackerKeySchema`, `PersonIdSchema`, Forge event shapes, `PatchStaleDataSchema` | §5 (request filed) |

## Safety rules → tests (207 tests, 5 files)

| Rule | Tests |
|---|---|
| Two rings; never skip one (published → ring 0 → stable; no third ring) | `rings.test.ts :: never skip a ring > *` |
| Soak 7 days; security one day only with `--security` on a security record; the flag on a regular release is refused | `rings.test.ts :: soak times > *` (incl. "refuses a 3-day-old release (V8-12 acceptance)") |
| Halt on signal: an ERROR page halts at once; a failed-run rate rise halts at soak end; halt is terminal | `rings.test.ts :: halt on signal > *` |
| Missing, stale, future or unattributable data neither promotes nor halts | `rings.test.ts :: missing or doubtful data … > *` (11 cases + unattributed page) |
| Human gate: a person of ours; a second person where one exists; bots never | `rings.test.ts :: the human gate > *` |
| The channel only moves forward; a digest is offered once | `rings.test.ts :: the channel only moves forward > *` |
| A hand-edited record cannot claim a promotion that broke a rule | `rings.test.ts :: tampered records > *` |
| Fuzz: every successful promotion satisfies every rule | `rings.test.ts :: fuzz … > 500 random promotions …` |
| `patch.stale` from the day offered; current and previous supported | `rings.test.ts :: patch.stale … > *` |
| Release step: `Refs: <key>` trailers only (no `#n`, no closing keyword); complete only "Merged"; reopen only "completed"; fixed comments | `release-mark.test.ts :: *` |
| Replay set rule: 30 days, accepted brief, merged tests, private/cancelled out, ≤200 runs, refused not trimmed | `replay.test.ts :: the set is fixed first`, `items left out`, `requests refused` |
| Replay deterministic | `… > is deterministic: candidate order does not change the plan or its set ID` |
| Replay read-only (inv-80): no work item, publish, raise, branch; grader no model, `egress: none` | `replay.test.ts :: read-only by construction (inv-80) > *` |
| Expired or changed inputs refused at planning and again at run start | `items left out > a brief that expires now / stored body is gone / changed since accept`; `read-only … > a run whose inputs expired after the set was fixed …` |
| Replays wait behind live work; 80% budget queues; unknown spend queues | `replay.test.ts :: replays wait behind live work > *` |
| Graded only by the service; infra failures apart; promote rule; under five keep | `replay.test.ts :: the table > *` |
| `sre`: three kinds only, only on merged triggers, known unambiguous repo | `sre.test.ts :: only the triggers a person merged, only known apps > *` |
| inv-81: fixed fields only; malformed fields drop the event; fuzz of hostile text in every free-text field | `sre.test.ts :: inv-81 … > *` and each kind's `describe` |
| Dedup and a per-app cap per poll | `sre.test.ts :: dedup and the per-poll cap > *` |
| Purity | `purity.test.ts` |

## Choices (ours), one line each

- Package name `@asf/release`; one package for the four parts because they share the release vocabulary and all are pure.
- Version form `MAJOR.MINOR.PATCH` only: a pre-release can never be ordered past a release.
- Soak window must start exactly at the ring-0 deploy, and signals must be read within 1 hour of the promotion (`SIGNAL_FRESHNESS_MS`).
- "No rise in failed runs": rate compared by cross-multiplication against the current stable release's ring-0 counts; for the first release ever, any failed run is a rise. A ring 0 with zero runs is `no-ring0-runs` (an idle factory proves nothing).
- A rise mid-soak refuses but does not halt yet (noise on few runs); at or after the soak end it halts. An ERROR page halts at any time, but only when the window is attributable to the release.
- `--security` is a person's claim checked against the record's `kind`; it never shortens a regular release's soak.
- "A second person promotes where one exists" = with two or more operators, the promoter is not `cutBy`. Operators are opaque UUIDs; release notes name nobody.
- A manual halt works on published and ring-0 releases; a stable release is past halting (operator model: revert and kill switch cover a bad promotion).
- `patch.stale` counts from the oldest unapplied offer (OP-2's "from the day offered"); an unknown running digest pages at once.
- Release step: trailers read from the last paragraph only, and never from a one-paragraph message (as git). A change and its revert in one deploy complete nothing. `Object.hasOwn` on statuses.
- Replay runs = items × 3 × 2 runners, so 33 items (198 runs) is the largest set; a larger `setSize` is refused.
- Replay set ID = SHA-256 of the canonical set (runners, time, deny list, runner limits, items). Runs are derived from the set, never trusted from a stored list, so editing a stored run or set is caught (`set-changed` / `not-in-set`).
- A test file under a denied path or a forbidden path class (`.github`, `.claude`, …) leaves the item out: the grader never adds such a file.
- Two run-log rows for one key leave both out (`duplicate-key`).
- sre briefs (service-built, `accept: 'none'`) are not replayable: replay needs an accepted brief.
- Replay table: infra results make the item incomplete for both runners (comparisons stay paired). Bound = 95% (1 − 0.05^(1/n)); n=10 gives "about 1 in 4", matching agents.
- `sre` dedup keys: ci-failure per (app, head SHA); dependency-update per (app, PR number); security-update per (app, GHSA ID). Cap 10 wake-ups per app per poll; the rest `deferred`, not marked seen.
- `sre` manifests: carried as the matched pattern from api's `NEVER_AUTO_MERGE_PATHS['dependency-manifest']`, never the path; any path that is unsafe, hidden-text, forbidden-class or not a manifest means "not manifest-only". A truncated file list wakes nothing.
- Repo match is case-insensitive (GitHub); branch match is exact (no folding: a homoglyph or a trailing space is another branch).

## Not here (owned elsewhere)

Store queries, the poller loop, the cursor, FakeForge hooks (V8-0/V8-4); executor and grader sandbox (V8-10); `promote.sh`, `release-mark.yml`, update-bot config (V8-12); door rendering of the table (V8-13).

## Verification (this worktree)

`tsc -b` in `packages/release`: ok. `biome check packages/release`: ok. dependency-cruiser over the
workspace: no violations (423 modules). `pnpm --filter @asf/release test`: 207 passed. No new npm
dependency (licence gate unaffected). Root `tsc -b` does not build it until `core/tsconfig.json`
references it (request 1).

## Requests

`core/.build/requests/ahead-v08-release.md`: workspace wiring, `EVENT_KINDS`/`LEVELS`/`RUN_TRIGGERS`,
widened key and `PersonIdSchema`, Forge `events`/`advisories` return shapes, `patch.stale` and
`event.item_opened` data, the `replay` action output, the `RunStepRequest` replay form.
