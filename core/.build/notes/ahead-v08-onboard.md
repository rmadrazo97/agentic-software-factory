# Build-ahead v08-onboard: V8-7 onboarding (plan v0.8 3.5, `sre` card)

State: `tsc -b packages/service ../packs/core` passes; service, pack-core and spec suites green (1,779 tests; DB suites skipped here); 64 new onboard tests (109 in the module) and 5 pack tests; Biome and dependency-cruiser clean; `lint:pack` ok. Contract changes and wiring: `core/.build/requests/ahead-v08-onboard.md`.

## What is in `service/src/onboard`
- `proposed-contract.ts`: levels 1 to 4, `EVENT_KINDS`, `LEVEL_TRIGGERS`, `REFUSED_APP_TRIGGERS`, `LEVEL_CHECKS`, `DataBoundaries`/`HistoryMode`, `HistoryAggregatesSchema`, `OnboardInputV08`, `OnboardReportV08` (`smoke`), history-scan bounds, draft paths.
- `levels.ts`: `assessLevel` (fixed checks; never above the sandbox's level-2 part; unknown facts fail), `proposedTriggers`, `triggerAllowed` (inv-77: merged triggers only, `session` always, refused kinds never), `triggersKept` (render guard: exactly the level's triggers, other apps untouched).
- `repo-facts.ts`: CI on every PR (workflow YAML), `CODEOWNERS` coverage, identity's CI credential check (reuses `gates/ci-check.ts`), a required contract/e2e check (level 4).
- `history.ts`: step 3 with git only: mailmap, bots out, people counted never named, deny and unsafe paths out, 24 months / 20,000 commits.
- `history-secrets.ts`: every blob history added, scanned once with `secrets.ts`'s rules; findings by rule/commit/path; bounds give `truncated`; fingerprint, ack line, `ackState`.
- `gate.ts`: the pre-step gate and aggregates for the run module.
- `drafts.ts`: `HANDOVER.md` (four exit checks), `conventions` and `verify-<app>` skills; existing files untouched.
- `action.ts`/`estimate.ts`: the estimate lists history findings and carries the ack line (live now).
- `control.ts`: always checks `triggersKept`; with `v08` deps adds the history gate, the assessed level, drafts, a 400-line cap; refusals `history-unacknowledged`, `no-level`.

## `packs/core`
`agents/sre.md` (35 lines, five sections, no tool); `layout`/`sources`/`compose` read and lint it; `CorePack.agents.sre` at runtime. Onboard skill: `history` input and levels 3 and 4 are the factory's. No script changes, so no hash or bundle to refresh (`compare.mjs` untouched).

## Choices (ours)
- Acknowledgement = accepting the estimate whose fixed line holds the fingerprint (request §6).
- A tree secret stays a hard refusal; only history needs the ack.
- Level 3 needs `smoke: passed`; until `OnboardReport.smoke` lands, level is at most 2.
- Contract-check names: `contract(s)`, `e2e`, `end-to-end`, `pact`, `openapi-diff`.
- Full-review suggestion: ≥5 minor contributors, or a top-3 hotspot ≥50 KB. Coupling: ≥3 times, commits of ≤20 files.
- Aggregates are passed to the step and summarised in drafts, never committed whole (onboarding §7).
- Out of scope: system map, glossary (agent prose for the control repo).

## Open
- Wiring (`wiring.ts`, `run/worker.ts`) and the e2e (af) file list: request §5.
- Pack smoke phase after §1 (request §7).
