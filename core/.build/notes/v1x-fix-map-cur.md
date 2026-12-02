# v1.x fix round: MAP and CUR (`fix-map-cur`)

Base: main 61cbcd6. Inputs: `core/.build/review/v1x-w23-security.md` and `v1x-w23-correctness.md`
(main checkout). Scope: the MAP and CUR findings below; CHT, accept and SHD findings are other agents'.
The default install (X-1 snapshot) is unchanged: every change is a no-op with no MAP field and no
curator lane.

## Fixed, each with a regression test

| Finding | Fix | Test |
|---|---|---|
| Sec 1 (Med): `dataBoundaries.deny` matched repo-relative while docs and the MAP row say app-relative | One rule, fail closed: each deny entry is matched **as written and under every app root of the repo** (`<root>/<entry>`; api `rootedDeny`, service `mounts.denyFor`, multi-app `denyInRepo`). The publisher roots the list in `checkout` (so every checkout: the executor's step, protected and reader checkouts, review fix, replay, raise evidence) and in `publishStep` (export and the saved deny memory); the reader-mount filter (`readerEntryPath`, `ownCheckoutIncludes`), session hand-over scan, raise quote guard, onboarding history, the curator and `ask` read it the same way. Adding `path` never un-denies a path. Area and auto-merge paths stay app-relative (as the docs say); validate now refuses one that starts with its app's root (`guardrail.policy-path-app-root`, with the fix), so adding `path` cannot silently change what an area cap matches. Docs (`docs/factory-as-code/README.md`) say both. | `service/src/mounts.test.ts` (deny block), `service/src/publish/map-deny.test.ts` (checkout, kept at export, refused as a change), `spec/src/layers.test.ts` (validate refusal), e2e `dm` (`apps/web/secrets/key.pem` not in the build tree, kept at the head) |
| Sec 4 (Low): curator reused an existing `factory/context-review/<id>` branch | Never reused: the service always pushes its own new commit with `expectHead: null` (the branch must not exist); a branch that exists is a declined proposal (below) and is not selected; a race ends `held branch-exists`. | `service/src/context/curator.test.ts` (an attacker's branch at the predicted name: no PR) |
| Sec 6 Info: inv-X-2 for `@asf/multi-app` | `spec` no longer imports it: the pure rules it used (subset rows, `appRootKey`, `appRootProblem`, `environmentProblem`, `intersectReaders`, `combineReadersFloor`, `readersWidening`, `READER_WILDCARD`) moved unchanged to `api/src/map-rules.ts`; `@asf/multi-app` re-exports them (same surface). `service/src/mounts.ts` imports types only and loads the package by `await import()` in `loadMap`, which apply awaits for a version that sets a MAP field (a failed load refuses the version, `MAP: module-unavailable`). With no MAP field every door function returns before it needs the module; MAP on and not loaded throws `MapNotLoaded` (fail closed). Depcruise: only `service/src/mounts.ts` may import it, and rule `multi-app-dynamic-only` refuses a static value import there. | `service/src/mounts-x2.test.ts` (default config: all door functions answer, `mapLoaded()` false; MAP on unloaded throws), `service/src/apply.test.ts` (default version leaves it unloaded; a MAP version loads it), depcruise |
| Sec 6 Info: pathspec magic in staleness | `context/stale.ts` runs `git --literal-pathspecs log …`; `packs/core/scripts/staleness.sh` too. | `service/src/context/stale.test.ts` (a folder named `:(glob)**` counts 1, not 0, in service and script) |
| Corr 1 (Med): curator PR took a development lane slot | `run/checks.ts` `openLanePrs` skips `factory/context-review/` heads (`context/branch.ts`, a tiny module so checks does not load `@asf/curator`). Other factory branches still count. | `service/src/run/run.test.ts` "an open curator pull request does not fill the development lane" (fails without the fix) |
| Corr 2 (Med): a closed proposal came back on the next tick | Proposal IDs are keyed by content (repo, path, kinds, the file's text hash, the change), not the commit, so an unchanged file plans the same ID after the branch moves. A curator branch with no open PR is a proposal a person closed: `planCuration({declined})` never selects it again and moves to the next proposal (or `idle declined`). A change to the file makes a new ID (back-off ends when the file changes). | `curator/src/plan.test.ts` (content key, declined, next), `service/src/context/curator.test.ts`, e2e `cz` (close, fire again: no PR, no new branch) |
| Corr 3 (Med): MAP roots never reached the curator or `ask` | Curator: `appRoots` from the repo's app roots, the snapshot's files filtered by the run's app view and deny, proposals limited to `writable` (inside `contextReviewScopeOf`, inside the run's own app (`outsideAppPaths`), not denied), checked again at publish; proposals keyed by repo, not app. An app root's `AGENTS.md`, `context/system-map.md` and `context/glossary.md` are fixed files like the repo root's (`isFixedContextFile`), so an app root's main instruction file is never proposed for removal. `ask`: wiring passes `contextScope: contextReviewScopeOf(c, repo)` and `deny: denyForAllRepos(c)`; `mountRefusal` admits a path one of those globs names whole (an app root's `context/**/*.md`), every other refusal unchanged. | `service/src/context/curator.test.ts` (MAP: web proposes only its own files, api its own; an app root's `context/` file is curated), `ask/src/paths.test.ts`, `curator/src/targets.test.ts` |
| Corr 6 (Low): a reader-mount checkout overwrote the publisher's saved view and deny list | `Publisher.checkout` takes `remember: false` for a read no publish follows: the executor's reader mounts, the worker's write-scope parent read, review fix's scope read and raise evidence. Only the worktree checkout is remembered. | `service/src/publish/map-deny.test.ts` (deny and view variants; both fail without the fix) |

## Notes and open items
- Deny is the union of both readings (fail closed). A deny entry with no `/` already matches a segment at
  any depth and gets no rooted copy. A pack policy's areas are not checked by the new guardrail (packs do
  not know app roots); local policies are.
- Declined memory is the curator branch: if a person deletes the branch after closing the PR, the
  proposal can come back once (open owner call: also read closed PRs, which needs a forge read the seam
  does not have, or a store row, which needs a migration number). A crash between the push and the PR
  opening leaves a branch with no PR, read as declined (fails quiet, never loud).
- `@asf/spec` still lists `@asf/multi-app` in `package.json` (no import; left to avoid lockfile churn).
- Worker `scopeChecked` reads the parent without the run's app view; under MAP a step with a write
  scope (onboard, spec) would see other apps' roots as deleted. Not in this round's findings; noted.

## Gate
Node 24, Postgres 16 (`scripts/dev-pg.sh run`). `pnpm install --offline --frozen-lockfile` (no download,
no manifest change).
- `tsc -b` clean; Biome (core and packs) clean; lint-sh ok (25 files); depcruise clean (1492 modules,
  new rule `multi-app-dynamic-only`); licence gate ok.
- Full Vitest suite: 565 files, **10031 passed, 41 skipped, 7 failed**: all seven are e2e files that failed
  with `EADDRINUSE` on 127.0.0.1:20500/20501/21500 or a 5 s timeout while other agents' suites ran on the
  same host. Re-run alone: the seven files, **16 passed**.
- Seat-route e2e (`ASF_E2E_ROUTE=seat`, `@asf/e2e`): 76 files, **204 passed, 2 skipped**. The inv-X-1
  snapshot test is green on both routes, with no snapshot changed.
