# Park a run when a build or fix step reports a blocker

## Goal
When a build or fix agent hits something it cannot clear (a rule conflict, missing access), it should say so in a structured field of its step report. The factory then parks the run, waiting on the owner and showing the reason, instead of publishing work it knows is incomplete and spending fix steps on a blocker no fix can clear. Runs whose steps report no blocker behave exactly as today. Implement as specified in specs/GH-121/3-park-on-step-blocker.md (read it first). Order: independent of specs 1 and 2.

## Today
- Build and fix steps return `StepReportSchema` (`summary`, `testsRun`; strict) from `core/packages/api/src/steps.ts`.
- Build: `buildStep` in `core/packages/service/src/run/worker.ts` parses the report, publishes the worktree, then moves the run to waiting on CI.
- Fix: the PR poller (`core/packages/service/src/review/poller.ts`) starts `startFix` in `core/packages/service/src/review/fix.ts` on red checks or a change request; it parses the report, publishes, comments on the pull request and moves the run back to waiting on CI. The poller only lists runs waiting on `ci` or `review`.
- Runs already park in two ways: `answer` (spec questions; `core/packages/service/src/run/parked.ts`, stored as a masked `question` text row, expiring after `ANSWER_WAIT_EXPIRY_DAYS`, swept by `expireParked`) and `level` (`core/packages/service/src/run/level.ts`).
- Wait kinds are `WAIT_KINDS` in `core/packages/api/src/states.ts`, mirrored by the `runs_wait_kind_check` constraint (last set in `core/packages/store/migrations/20261207000000000_launch.sql`). Text kinds are `RUN_TEXT_KINDS`, mirrored by `run_text_kind_check`.
- Build and fix instructions: `packs/core/kit/change.md` and `packs/core/kit/fix.md`.

## Change
- `StepReportSchema` gains an optional `blocker`: `{ kind: 'rule-conflict' | 'missing-access' | 'other', reason: text(300) }`. A report without it parses as before.
- The kit (`change.md`) tells build and fix agents: when a rule or missing access stops you meeting the brief and you cannot work around it within the rules, fill `blocker` with the kind and a plain reason; do not leave the work out silently.
- New wait kind `blocked` (api list plus a migration widening the constraint) and new text kind `blocker` (api list plus the same migration), plus a log event `run.blocked` with the step kind and blocker kind (fixed fields only).
- Build step with a blocker (worker): nothing is published, no pull request is opened or updated; the masked reason is stored as one `blocker` text row; the run moves `running` to `waiting (blocked)` with a 14-day expiry (the same span as `answer`); the item stays `running`.
- Fix step with a blocker (`fix.ts`): nothing is published; the same text row, log row and move to `waiting (blocked)`. One fixed-text comment on the pull request says the run is blocked and gives the masked reason. The fix still counts toward the budget. The reason is agent free text that fetched or injected content could steer, so it is masked and capped at 300 characters before it is stored or commented, and never written to a log row.
- The poller does not list `blocked` runs, so no fix or verify starts. `expireParked` (or the same sweep) also cancels `blocked` runs past their deadline with reason `expired`.
- `status` (`core/packages/service/src/run/status.ts`) shows a blocked run as waiting on the owner with the blocker kind and reason, as it shows open questions today.
- The owner's ways out are the existing ones: kill the run, or let it expire, then change the brief or retry once the blocker is cleared. No new action.
- Timeouts, unparseable reports and reports without `blocker` follow today's paths unchanged.

## Decisions
- One new wait kind rather than reusing `answer`: `answer` resumes a spec step with answers, and a second round fails the run; a blocker has no answer to feed back. (Our choice.)
- Nothing is published on a blocker, even partial work, because the brief says not to publish work known to be failing.
- The reason is stored masked in a text row, as parked questions are, so free text never goes into a log row.
- No resume action in this change. Assumption: kill then retry, or a new brief, is enough for the owner; a resume action can follow if needed.
- The brief's criterion says "the poller parks"; the build step runs in the worker, not the poller, so this spec's criterion says "the run parks" for both. The program's own criteria are kept as the brief wrote them.

## Out of scope
- Kit wording about network reads (spec 1) and triage network sources (spec 2).
- Blockers on verify, spec, onboard or scan steps.
- A resume or unblock action.

## Acceptance criteria
- A step report with a filled blocker field parses into a blocker with its reason. A report without the field parses as before.
- When a build or fix step reports a blocker, the run parks as waiting on the owner with the reported reason, and no publish or further fix step starts.
- A run whose steps report no blocker moves through publish and fix steps as it does today.
- New or changed tests cover blocker parsing and the poller's parking. Only the touched test files are run.
- A blocked run publishes nothing, opens or updates no pull request (except the one fixed-text blocked comment on a fix), and starts no fix or verify; only kill, or expiry after 14 days, ends it.
- The blocker reason is masked, capped at 300 characters and stored in a run text row, never a log row; the pull request comment carries only that masked, capped reason.
- The migration widens runs_wait_kind_check and run_text_kind_check and keeps every existing value.

## Tests
- Criterion 1: a new api test next to the schema (for example `core/packages/api/src/step-report.test.ts`) parses a report with a blocker, one without, and rejects an unknown kind or an empty reason.
- Criterion 2: in `core/packages/service/src/review/poller.test.ts`, a red-check fix whose report has a blocker leaves the run `waiting (blocked)` with the reason in status, with no publish and no second fix on the next tick; in `core/packages/service/src/run/full-line.test.ts`, a build with a blocker publishes nothing and parks.
- Criterion 3: the existing build and fix tests in those files still pass unchanged.
- Criterion 4: run only the three touched test files.

## Risks
- The migration widens two check constraints; a reviewer should check it keeps every existing value.
- Other code that switches on wait kinds (status, doors, needs-you lists, expiry sweeps, events in `core/packages/api/src/events.ts` and `actions.ts`) may need the new kind; a missed switch could hide a blocked run or fail a parse.
- An agent could use `blocker` to dodge hard work. The run then waits on the owner rather than shipping, which fails safe.
