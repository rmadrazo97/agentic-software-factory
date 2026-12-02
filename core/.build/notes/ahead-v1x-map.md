# Build-ahead v1x-map: `@asf/multi-app` (plan-v1.x §4 MAP, with §3 rules and inv-X-1 to X-4)

State: `tsc -b packages/multi-app` passes; 168 tests green (6 files); Biome clean; dependency-cruiser clean. Imports `@asf/api` and zod only; no new third-party dependency (lockfile gains the importer only). Contract changes: `core/.build/requests/ahead-v1x-map.md`. Root `tsconfig.json` reference not added (coordinator's file; request §0).

## What is in the package
- `proposed-contract.ts`: `MapConfig` (EffectiveConfig with `apps.<n>.{path, environment}` and `policy.apps.<n>.readers`), step folder `readers/`, reader caps, start/publish checks, phases, leg states, flags, `CrossAppPlanSchema`, `CrossAppLeg`, three log events, `ItemFactsV1x.crossApp`, `ReleaseMarkAction`, the tier function's shape.
- `apps.ts`: app roots, `ownership` (deepest root wins; shared root files are nobody's; two apps on one root are ambiguous → nobody's), root and environment shape checks, duplicate-root layout check.
- `readers.ts`: `readableApps` (MAP-1), `intersectReaders` / `combineReadersFloor` (`"*"`-aware floor), `readersWidening` (MAP-2 check of record).
- `mounts.ts`: `planMounts`, `ownCheckoutIncludes`, `readerEntryPath`.
- `scope.ts`: `outsideAppHits` (publish check `outside-app`), `filesOfApp`.
- `tier.ts`: `chooseAppTier` over the service's own `chooseTier` (injected), `stricter`, `autoMergeCoversApps`.
- `cross-app.ts`: `checkCrossAppPlan`, `legStillValid`, `legsToStart`, `crossAppStatus`, `nextItemState`, `trackerActions`, `releaseMarkAction`, `crossAppComment`.
- `subset.ts`: the three subset rows and their narrowings in spec's shape; `appRootKey`.
- `check.ts`: `multiAppOn`, `checkMultiApp`, `formatMapProblem` (inv-X-4).
- `testing/fixtures.ts`: the multi-app example as a `MapConfig`, a recording stand-in for `chooseTier`, leg builder.

## Choices (ours, one line each)
- Own checkout = the run's repo less other apps' subtrees that do not grant the read; files under no app root (root manifest, lockfile) are readable by every app of the repo but writable by none (`outside-app`). To change them, the client declares the repo root as an app and names it in the item.
- A same-repo reader stays in place in the checkout (read, never written: `outside-app`); a reader in another repo is `readers/<app>/` beside `worktree/`, at its protected head, read-only.
- A reader mount drops `dataBoundaries.deny` (repo paths), harness configs, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.override.md`, nested `.git`, and deeper apps' subtrees; keeps `AGENTS.md` and `context/`.
- Reader cap 8 mounts per run, 400 MiB in total; over it fails start (`reader-unavailable`) and start-up (`readers-over-cap`).
- A multi-app leg reads the union of what its apps may read: all its apps share the one repo the pull request lands in.
- Tier: the service's `chooseTier` once per run app with app-relative files, most reviewed wins; repo-path never-auto-merge/always-human hits and any file outside the run apps add full review. One root app per repo → input passed through untouched.
- `autoMerge.apps` stays report-only; a leg is covered only if every one of its apps is listed.
- A cross-app plan lives in the brief (`crossApp`), so the accepted brief hash covers which apps are written. One leg = one repo × one phase; contract needs expand on the same repo; ≥ 2 legs, ≤ 6; every app must allow the item's trigger; the item's own app must be in a leg.
- Phase gate: a later phase's legs start only when every earlier leg is merged. Merge order is still not enforced (onboarding §9); this only keeps a contract pull request from existing before its consumers moved.
- Stalled: a closed or refused leg starts nothing more; merged legs stay (DB trigger proposed); the item is flagged, never failed or cancelled by the service.
- Item state from legs: all planned → `queued`; any running → `running`; all merged → `merged` (+ `complete-me`); else `in_review`. A move the store would refuse is skipped.
- Tracker: `setCrossApp` at plan, `setMerged` at the last merge, no `complete` member at all. Release step: cross-app key → comment while open or merged, never complete.
- The linking comment is a fixed ASCII template from validated service values (key, repo, app names, numbers, fixed words); it never puts a closing keyword before a reference.
- `runs_one_live_per_item` becomes per leg (`runs.cross_app_leg`), so legs run side by side; an ordinary item keeps the old index (coalesce 0).
- Existing guardrails already refuse unknown app names in `areas[].apps` and `autoMerge.apps` and duplicate repo+path; MAP adds the readers names and a trailing-slash-proof root key.

## Not done / open
- No service code, spec edits, migration or pack text: all in the request (§1–§10), per the brief's rule 1.
- `core:plan` skill does not exist in `packs/core` yet; the request carries the `references/cross-app.md` text. Who writes `crossApp` (triage, or a `spec` step's changed version) is the MAP agent's call at wave 2; both reach `accept`.
- `environment` booting is the sandbox adapter's: the request adds `SandboxSpec.environment` and an `environment-unsupported` refusal; no adapter boots a devcontainer today, so on any current adapter a set `environment` fails closed.
- Comment dedupe across leg-state changes at the same head needs a stamp extension or whole-body dedupe (request §9).
- A private reader mounted into a public app's run can end up quoted in a public pull request; the design leaves this to the human who merges `readers`. Worth one line on the onboarding sheet.
- No live proof needed beyond ring 0: everything is pure; E-MAP-a in `e2e/` needs the wave-2 service wiring and two `FakeForge` repos.
