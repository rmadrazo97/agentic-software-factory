# V8-F requests (finish the ahead-built packages: tracker-github, forge-github, release, operator-access, people/replay/onboard, packs/core, packs/kit)

## 1. V8-14 (wiring): people
`main.ts`/`wiring.ts` still pass `notWiredLaunchParts().people`. Replace with
`createPeople({ forge: c.forge, store: c.store, org: <DeployConfig.organisation ?? controlRepo.owner>, levels: () => c.factory.current()?.policy.levels ?? null, warn })`
(request ahead-v08-people §7). Until then every person reads `level-unreadable` (fail closed), so `replay` answers `forbidden`/`level`.

## 2. Coordinator / V8-14: `service/src/launch-context.test.ts`
`forget` is built (`people/admin.ts` re-exports `forget.ts`'s command). Drop the `['forget', '<uuid>']` row from
"the wave-A scaffold of %s refuses: not built" (with `store: {}` it now exits 1, `failed`). The new
`people/admin.test.ts` covers the command through `runAdmin`.

## 3. V8-14: replay and e2e
- `replayModule` is now `createReplay` over the context (`replay/module.ts`); main/wiring need no change.
  e2e (al)'s comment "refused `replay-not-built` until V8-10" now reads `forbidden` (`level`) until people is wired.
- Scenario (bx) needs a baseline test command: wire `replayModuleWith({ testCommand })` once the owner call
  in notes/V8-F.md is made (default: none, every item `no-test-command`, set refused `no-items`).

## 4. seams (`forgeContract`): the five v0.8 reads
forge-github builds them (`src/v08.ts`, tests `src/v08.test.ts`). Add contract cases run on `FakeForge` and
`GitHubForge` alike: `teams` on an unknown org throws `not-found`, an unknown slug is absent, a slug asked
twice comes once; `codeowners` returns null when no file exists and `.github/CODEOWNERS` wins over the root;
`reviewEvents` carries `{userId, kind, at}` only; every read throws (never empty) on failure. Needs an
`arrangeOrg`/`arrangeAlert` hook in `ForgeContractEnv`.

## 5. V8-2 (spec render) and api: two onboarding/replay inputs
- `renderOnboarding`: add `licence-check` to `mergeTiers.*.require` when the control publisher's
  `RepoFacts.licenceCheck === false` (request ahead-v08-kit 5). Today the PR body proposes it in words only.
- `EffectiveConfig` has no `runners.next`: `replayRunners` builds only `default`, so `replay --runner next`
  is refused `unknown-runner`. Needs an api field (e.g. `runners?: { next?: EffectiveRunner }`) and V8-2's subset move.

## 6. V8-11 (ops, deploy): kit request 4
- `DeployConfig.image {repository, digest}` is in api (`DeployImageSchema`). `install.sh`: refuse a `deploy.yaml`
  `image:` whose digest differs from `service.yaml`'s `image.digest` (or from `--release factory-release.yaml`),
  never a tag. `health.ts`: the image digest field reads `DeployConfig.image.digest`.
- `factory-admin ring0-counts --from <ISO>` printing `{from, to, errorPages, failedRuns, totalRuns}` for
  `promote.sh --signals` (ERROR pages from `page.sent`, runs from the run table).
