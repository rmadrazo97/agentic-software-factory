# AU review fixes, agent P: guide 08 and the setup path

Goal: an owner following guide 08 on an existing PoC install gets a low-risk issue built,
agent-reviewed, auto-merged and "Merged" with no terminal step after setup.

## P-H1: autopilot did not reach a merge on an existing install

What was missing, read in the code (not only the finding): the PoC policy has `approveMerge` only
(no `autoMerge` tier), no `apps.<app>.reviews: optional`, an old locked core pack without
`core:review`, no `code-health` / `diff-coverage` jobs (`code-health-not-green`, `coverage-unknown`)
and a setup ruleset with no required status check (`branch-rules` once reviews are relaxed).

Changes:
- `api/src/autopilot.ts`: with an approve-merge tier and no auto-merge tier, the preset adds
  `autoMerge: { paths: ["**"], maxLines: min(100, approveMerge.maxLines), mode: agent-reviewed }`
  (`AUTOPILOT_AUTO_MERGE_PATHS`, `AUTOPILOT_AUTO_MERGE_MAX_LINES`), listed in `expanded`, so explain
  shows it with the autopilot line as origin. No approve-merge tier: nothing added, `missing` as before.
  Call: `**` rather than a guessed path list. Safety lines hold because the tier only narrows: it is
  read only for approve-merge PRs (protected/always-human paths, dependency manifests, `areas` caps,
  onboarding, program are full review first), agent-reviewed still needs the review agent's approval
  of the head, no check-weakening flag and an owner/rule accept, `autoMergeMaxRisk: low` holds the rest
  for `/approve`, and only a human-merged local policy can set `autopilot` (a pack cannot). A guessed
  list (`src/**`, …) would silently block most repos with `path-outside`.
- `reviews: optional` stays an explicit per-app choice: not implied, and setup never writes it.
- Status: `status` (factory) gains optional `reviewAgent: { kit: ok | missing }` (api schema,
  `REVIEW_KIT_STATES`), present only while the applied policy turns the review agent on and the
  locked pack loads (`review/kit-notice.ts` `reviewKitState`). CLI top-down: verdict `attention` and one
  line `Review agent can't run: update the core pack (new packs.core.ref …, then factory install
  --update, merge; guide 08 §2)`; `-v` prints `review agent ok|can't run: …`.
- The log notice's fix text said "run `factory install --update`", which rewrites nothing while the
  ref is unchanged; now `REVIEW_KIT_FIX` says to move `packs.core.ref` first.
- `factory install --update|--frozen` prints a note when the fetched core pack lacks
  `skills/review/SKILL.md` (never a refusal). There is no `factory doctor` command (only an external
  skill), and validate does not fetch the pack, so status and install are the two surfaces.
- `scripts/poc-setup.sh --init-repo`: asks "Turn on autopilot?" (default no) on a fresh control repo;
  `--autopilot` / `ASF_AUTOPILOT=1` say yes; `--yes` never does. It writes `autopilot: true` only and a
  to-do for the CI jobs and `reviews: optional`; no review is relaxed and no ruleset changes.

## P-L: guide 08 commands and diagram

Rewritten top-down: the diagram uses `/accept` (start, high risk) and exact `/approve` (merge, medium
and high), describes R's shape (medium starts on its own; follow-ups only from comments starting
with `/factory`, own PR stacked on the parent's branch, outside the parent's slot). `apps.<n>.repo`
fixed to `.` or an https URL (the guide had `owner/name`, which the schema refuses). Comment texts are
the ones `items/updates.ts` and the tracker post. §2 is the exact sequence for an existing install
(pull/build, ref, policy, factory.yaml, install/validate/explain, PR, CI jobs, ruleset, service.yaml,
restart, refresh), ordered so the CI credential check stays green. New "Check it works" section
with the comment order, status lines and a stall table keyed by `merge.auto` refusal codes.

## P-L: the visual pack needed its own published repo

`factory install` refused every pack but `core`, although the spec, the lock schema and the service
load add-on packs (with `path`). Now it locks every declared pack (`core` plus `ADD_ON_PACKS`), each
with its own git, ref and folder; `--frozen` checks each (declared but unlocked, locked but undeclared,
moved ref, tree hash). An unknown alias is still refused before any fetch. So `packs.visual` can be
`{ git: <factory repo>, ref: <same as core>, path: packs/visual }`, already in `packs.allow`.
The spec resolve layer now also compares the visual pin's `path` between lock and `factory.yaml`
(as core and new-product already did). Guide 07 VIS updated to this.

## Tests changed

- `spec/src/autopilot.test.ts`: the v0.1 fixture has an approve-merge tier, so `expanded` now holds
  `mergeTiers.autoMerge` and `missing` no longer does (deliberate change, P-H1).
- `cli/src/install.test.ts`: the "only the core pack is supported" refusal now reads "the service loads
  the core pack and the add-on packs …; found extra" (deliberate, P-L). The CLI's test spec-lock double
  now accepts add-on entries.
- New: api autopilot tier test, kit state tests, status line tests, install add-on and review-kit
  note tests, visual folder-pin test, setup autopilot tests.
