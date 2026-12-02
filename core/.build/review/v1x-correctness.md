# v1.x correctness review (6371363 on main a2f8e9e)

Scope: `git diff a2f8e9e 6371363 -- core/ packs/` against plan-v1.x §3 to §6, the V1x notes and decisions 64, 65, 70 to 73. Tests run: the nine v1.x packages (1014 passed), the store migration suites (111 passed), plus probes of the served schemas and the DeployConfig parse.

**Summary.** The libraries are sound and green on fakes. No module is wired, and none can be switched on: the service's strict `DeploySchema` (`service/src/config.ts:253`) has no `accept`, `schedules`, `ask`, `chat` or `redactor` key, so setting any of them stops start with `unrecognized_keys`. Safe, but §6.3 cannot be met. Two places are not inert: MAP's spec half and the `chatUser` schema field.

## Findings

1. **High: MAP fields validate, but the service ignores them.** Where: `spec/src/subset-table.ts:593,610` (`MAP_SUBSET_ROWS` now enforced) and `spec/src/guardrails.ts:228`. Nothing in `service/` reads `path`, `environment` or `readers`. The checks `outside-app`, `reader-unavailable`, `environment-missing` and `cross-app-plan` (`api/src/events.ts:149-171`) have no producer. Failure: `web: {repo: acme/platform, path: apps/web}` beside `api: {repo: acme/platform, path: apps/api}` now passes `validate`; before this change `path` was refused and the repo counted as a duplicate. A `web` run then checks out and edits the whole monorepo, `apps/api` included, under web's tier, credentials and reviews setting (MAP-1 broken). `appOfRepo` returns null, so the reviewer reports "not reviewed". V1x-23 §4 flagged this; it was not landed. Fix: keep the three rows `refused` until mounts and the `outside-app` publish check are wired.

2. **Medium: the default install's served MCP and HTTP schemas changed, and X-1 cannot see it.** Where: `api/src/actions.ts:879,888,936`. `request`, `status` and `needsYou` now carry `chatUser`, and the owner's MCP tools advertise it (probe: `request` → `[app, text, chatUser]`). Every use is refused `forbidden/door`; X-1 snapshots names and paths, not schemas. Fix: snapshot each tool's input schema in X-1; move `chatUser` to team-only actions, or record the change.

3. **Medium: ACC is owner-only, which blocks CHT and v0.8 levels.** Where: `accept-screen/src/routes.ts:234` and `config.ts:50` ("the one level in v0.x"). v0.8's inv-78 lets any Build holder accept. CHT-2 binds a link only in "ACC's forge session", which a non-owner can never get. E-CHT-a passes only on `StubTeamService`. Fix: authorize by levels, as `intake/accept.ts` does.

4. **Medium: migration dates set a floor of 2026-12-20.** `store/src/migrate.ts:24` uses `checkOrder: true`, and the v1.x files run on every install. A main migration dated before then fails start on every database that ran v1.x. `v1x-migration.test.ts:69` (`slice(-4,-2)`) also breaks on any later file. Fix: rename to `20261208000000004..7`, and assert "after main's last" in the test, not a position.

5. **Medium: the `new-product` pin validates and then does nothing.** `ADD_ON_PACKS` admits it in the lock and in `packs`, but `resolve/packs.ts:116-126` checks git, ref and `packs.allow` for `security` only, and `effective.ts` projects only `security`. A disallowed URL or a lock mismatch for `new-product` passes `validate` silently. Fix: check every add-on alias, or refuse the pin until NPR loads.

6. **Low: `schedule` and scan lanes validate but never run.** `apps.*.triggers: [schedule]` and `factory.yaml` lanes `[schedule]` or `[alert]` now validate. The run-time gate keeps `schedule` in `REFUSED_APP_TRIGGERS` (`api/src/states.ts:174`), there is no clock, `TriggerStore.scheduleFired?` is optional (`api/src/store.ts:136`) with no Postgres implementation, and `EffectiveConfig` drops scan lanes. A merged policy turns on nothing, silently (against X-4). Fix: keep them refused until the TRG clock lands.

7. **Low: X-2 is not met as the plan states it.** `spec` statically imports `@asf/multi-app` (`.dependency-cruiser.cjs:61`), so every start loads an optional package. Design C6 accepted it; the plan was not amended, and the start-up test does not exist.

8. **Low: X-1 snapshot honesty.** The header says "recorded once at the v0.8 tag", but main's 47e1286 changed the snapshot afterwards, so §6.2 is not literally true. v1.x itself left it unchanged. The image-deps case (`x1-default-install.test.ts:69`) skips `packs/security` and `packs/new-product`, which the image copies.

9. **Low: the executor guard has no test.** `run/executor.ts:300` refuses `ask` and `context-review` with `no-kit-text`, and no test covers it.

10. **Low: deliverables missing against the cards.** No `packs/core/skills/{migrate,context-review,shadow,new-product}` (CMP's "skill half" is a TypeScript planner only). No `scripts/{prep,staleness}.sh`, no `kit/sheet/shadowing.md`, no `deploy/compose.presidio.yaml` (PRS-3 is untested), no ORT onboarding check or sheet row. `answer` lives in `packages/ask/pack`, not the core pack. With decision 72 (ingress serves `/v1/hooks/*` only), nothing says how a remote founder reaches ACC's loopback page.

**Decided contracts, implemented as decided.** D1 `Redactor` (PRS's shape, never throws; SHD stops on `redactor-unavailable:<reason>`). D2 registry kinds (union, run-only injection, `credentials.not-for-runs`). D3 step kinds (appended; `RAISE_STEP_KINDS` = build, fix, ask, scan; empty write scopes). D5 `ADD_ON_PACKS` (with finding 5). Decisions 64, 65 and 73 are in `chat-team` and api; 71 is the kit manifests. Migrations are forward-only like main's, sort after `…08000000003`; `LATER_MIGRATIONS` is consistent, and the `schedules` and `runs_form` restore is clean over main's `trg`.

**Weak tests.** E-CMP-a, E-MAP-a (`stubChooseTier`), E-CHT-a and E-ACC-a run on in-package stubs; none reaches the service. `chat-team/off-by-default.test.ts` checks a hand-written file list.

## Per module

| Module | Wired? (doors, wiring.ts, digest, onboarding) | Scenario |
|---|---|---|
| ACC | No: no listener, the handover never sets `url`, `Caller.via` is unread, `accept` is refused by DeploySchema | E-ACC-a page half green on a stub; no Slack, no merge |
| TRG schedule | No: no clock, no PG `scheduleFired`, `schedule` refused at run time | E-TRG-a missing |
| CMP | No: no `gates/sweep.ts`, no skill, no `RecipeRunner` adapter | E-CMP-a green (planner only) |
| ASK | No: no door lists `ask`, no `AnswerRunner`, no PG store wired, no core pack agent | E-ASK-a/b green on fakes |
| CHT | No: no `slack/team-*.ts`, `chatUserDoor` unset, no PG `LinkStore` | E-CHT-a green on stubs |
| CUR | No: no `service/context/**`, no skill, no kit text (executor refuses) | E-CUR-a green (plan layer) |
| MAP | Spec half live, service half absent (finding 1) | E-MAP-a green (pure, tier stubbed) |
| NPR | No: the pin is ignored | E-NPR-a missing; NPR-1 lint green |
| SHD | No: `cli` has no command | E-SHD-a green (text path) |
| PRS | No: no dynamic import, no `check()` at start, no overlay | Contract and adversarial suites green |
| ORT | Nothing built | — |
