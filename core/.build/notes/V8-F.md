# V8-F: finishing the ahead-built packages (v0.8 wave B)

## Done
- **V8-3 tracker-github**: `trackerContract` (FakeTracker + GitHubTracker on the fake Issues server) and inv-73
  green with no change needed (70 tests). `MERGED_LABEL` stays the one export (`mapping.ts`, `index.ts`); the kit
  now parity-tests it and the status mapping against the built package (`packs/kit/test/tracker-parity.test.mjs`).
- **forge-github's five v0.8 reads** (were placeholders): `teams` (org members-only token from
  `GET /orgs/{org}/installation`, child teams via GitHub's team listing, unknown slug absent), `codeowners`
  (mirror, GitHub's order, >3 MiB names nobody), `reviewEvents` (reviews, review comments, conversation comments by
  persons; ID/kind/time only), `events` (completed check runs since `since` on the newest 10 default-branch commits,
  pulls updated since `since`, 3 pages; oldest first), `advisories` (Dependabot alerts with a token holding
  `vulnerability_alerts: read` only, new token class `alerts`). Every off-shape answer or failure throws (never partial).
  Emulator gained orgs, review comments, alerts, real `updated_at` times, `completed_at`. 14 new tests.
- **V8-8**: `people/admin.ts` re-exports the built `forgetCommand` (table now runs it).
- **V8-10**: `replayModule = replayModuleWith()` (`replay/module.ts`): action + tick over `createReplay`; runner facts
  from the applied config as a live run fixes them (`replayRunners`).
- **V8-7**: `checkReport` keeps `smoke`; control publisher reads it from the checked report (`withoutSmoke` gone).
  Pack: `detect` prints `smoke <cmd>` (a `smoke` script or Makefile target; not a report command kind), `baseline`
  runs phase `smoke` once and prints `smoke passed|failed|none`, `level` prints `"smoke"`. File modes unchanged.
- **V8-12**: api `DeployConfig.image` (`DeployImageSchema`, the only api change); kit parity test mirror ⇔ schema;
  `packs/kit/checklist.md` (request 5) with tests that it names every workflow variable/secret and the App's three
  v0.8 permissions; onboarding PR body proposes `licence-check` when the repo has none (`licenceCheckFound`).

## Choices (ours)
1. `events` reads check runs of the newest 10 default-branch commits (no repo-wide check-run listing exists); a red
   check further back is not an event. Pulls: 3 pages of `sort=updated`.
2. Review events include conversation comments by persons; bots, Apps and ghosts are no one.
3. The org token asks for `members: read` alone; with none held it still asks (GitHub refuses) rather than widen.
4. `codeowners` accepts a SHA or a branch; a symlinked CODEOWNERS is read as its target text (names nobody).

## Owner call (open)
**Where an app's baseline test command comes from** (`ReplayAppFacts.testCommand`). The plan names none; onboarding
says commands live in `AGENTS.md` and "the service reads only `repo`, `path`, `environment`". Options: (a) a fixed
machine line in the merged `verify-<app>` skill; (b) an App field `apps.<name>.test` (spec change); (c) the grader runs
the locked pack's `detect` + `baseline test-1` (as found, no stored command). Recommendation: (c), it needs no new field
and is what onboarding step 2 ran. Until then: none, so replay refuses `no-items` (fail closed).
