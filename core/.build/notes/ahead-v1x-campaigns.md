# ahead-v1x-campaigns: `@asf/campaigns` (v1.x CMP, built ahead): notes

Sources: plan v1.x §4 CMP card, §8 call 10; code health §3 (campaigns) and §5 (licences); onboarding §8;
decisions 4, 34 and L2; S-560 (OpenRewrite module licence table, `rewrite-bom` 8.120.0 / `rewrite-recipe-bom` 3.68.0).

## What it is
Pure planning logic for cleanup and `migrate` campaigns, with no I/O except the recipe-run port. Nothing imports
it yet (off by default, inv-X-1/X-2). Files under `src/`:
- `definition.ts`: zod schema. One app, one finding type (`tool:rule`), `cleanup | migrate`, source `finder`
  (command) or `openrewrite` (pinned recipes), `limits {maxLinesPerItem, maxFilesPerItem, maxItems}`, `skip` globs.
- `switch.ts`: `campaignSwitch` is `off` with neither the `migrate` skill nor a scan schedule; a scan without the
  skill, or bad numbers, is `misconfigured` with `module: 'campaigns'` (X-4). `prepareCampaign` derives the size
  cap: `min(limits.maxLinesPerItem, approveMerge.maxLines)`; a definition can lower it, never raise it. No
  approve-merge tier and no explicit cap fails closed. Recipe licences are checked here first.
- `split.ts`: targets (untrusted, zod-parsed one by one) become work items. One file never spans two items; each
  item is one CODEOWNERS area (owner set of the last matching rule) and under the cap; a single file over the cap
  is its own item with `expectedTier: full-review` (CMP-3: the existing tier rule, no new refusal). Excluded with a
  reason: invalid, duplicate, other finding, unsafe path, `.github/code-health/**` (CMP-2), always-human,
  forbidden (incl. `deny`), never-auto-merge, skip-listed, ignore entry, text-match veto, and an unchecked deletion
  (fail closed). Deterministic in input order. `autoMerge: false` on every item (CMP-1).
- `codeowners.ts`: GitHub semantics: last match wins, `!` and `[...]` lines ignored, `dir/*` direct children only.
- `progress.ts`: state + events + `nextAction` + `planRun` + `summarize`. Only a person accepts, pauses, closes
  or merges (an agent or auto-merge `pr-merged` is refused: CMP-1). Slots: `min(lane.maxOpenPRs,
  ceilings.maxOpenPRs) - openInLane`, `openInLane` counted from the forge and including the campaign's own open
  pull requests; a count below our own is `inconsistent-count` (fail closed). Conflicted pull requests are
  regenerated before any new one opens, without a new slot. "Done" is a person's `closed`; settled items only
  make the campaign `closable`.
- `licence.ts`: decision L2 as an allowlist of the 24 Apache-2.0 recipe-carrying modules in S-560. Refusal
  reasons: `moderne-source-available` (the 29 MSAL modules), `moderne-proprietary` (`io.moderne*`),
  `pulls-moderne-modules` (`rewrite-all`, Apache itself but depends on MSAL modules), `not-allowlisted`
  (anything else, so new modules fail closed), `version-not-pinned` (ranges, `+`, `latest.*`, snapshots),
  `licence-not-apache` (a loaded module whose declared licence is not Apache-2.0).
- `rewrite.ts`: `guardRecipeRunner(runner)` checks recipe licences before the engine is called; always adds
  `.github/code-health/**` and the always-human paths to `exclude`; requires item paths for `apply`; after the
  run, refuses the whole result if any loaded OpenRewrite module (transitive included) is refused, a requested
  module is not reported, or a change is unsafe, excluded or outside `include`. `targetsFromRecipeRun` feeds a
  dry run into `splitCampaign`.
- `proposed-contract.ts`: the `RecipeRunner` seam and `CampaignSwitchInput`, `SweepMode`; diff in
  `core/.build/requests/ahead-v1x-campaigns.md`.
- `testing/`: `FakeRecipeRunner` (no fs, no network; models module resolution and transitive pulls, can be told
  to misbehave), `recipeRunnerContract` (run against the fake alone and behind the guard), fixtures (`dead-code/`:
  CODEOWNERS as `codeowners.txt` so this repo's own CODEOWNERS rules never match it, campaign, normalised knip
  findings).

## Choices *(ours)*
- Owner call 10 is not decided here: `planRun` takes `SweepMode` (`several-prs-per-run` = the plan's one service
  rule; `one-pr-per-run` = decision 34 untouched). Both are tested.
- Never-auto-merge paths are excluded rather than swept into a full-review item: sweeps "touch only code".
- The text-match veto needs the sweep's search result per deletion; a deletion with no search is vetoed.
- Work-item IDs are `<campaign>-NNN` in plan order; a plan is fixed at accept time, and a rescan raises a new item.
- `rewrite-java-{8,11,17,21,25}` parser modules are not in S-560's table, so they are not allowlisted. A real
  adapter must report them as resolved modules; the owner adds them after checking their `LICENSE`.
- Not built: the `migrate` skill and `raise` references (pack text), `service/src/gates/sweep.ts`, the scan
  schedule (TRG), the CI-side Apache-only check in `kit/ci/` (manual item; `licence.ts` is reusable for it).

## Checks
- `npx tsc -b packages/campaigns`: ok. Not in the root `tsconfig.json` references (request 1).
- `pnpm --filter @asf/campaigns test`: 8 files, 117 tests pass. E-CMP-a at the planning layer:
  `src/e-cmp-a.test.ts` (scan, raise, accept, three pull requests, lane slots 2, CMP-1 refusal, close).
- `biome check packages/campaigns`: ok. `pnpm run depcruise`: no violations (429 modules). No new third-party
  dependency, so the licence gate is unchanged.
