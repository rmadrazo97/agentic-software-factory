# v1x-map-npr: MAP and NPR wiring, SEC's scheduled scan (Agent B, v1.x waves 2 and 3)

2026-12-02. Worktree branch `worktree-agent-a03cdc70c3814284a`, based on main 748f3c4. Pattern as
`v1x-wave1.md`: off means absent, a present but wrong switch fails closed naming the module (X-4), the
default install is unchanged (X-1 snapshot green, untouched). No migration used: `…07_map` is
unchanged (its `cross_app_legs` table stays empty, see "Open"), `…10` and `…11` are unused.

## MAP (multi-app): wired, switch = the fields themselves

`apps.<n>.path` and `Policy.apps.<n>.readers`, human-merged under `.factory/**`. Security review 1 /
correctness review 1 are now closed by enforcement rather than refusal:

- **spec.** `factory:spec.apps.*.path` and `policy:spec.apps.*.readers` are MAP's own rows
  (`MAP_SUBSET_ROWS`: enforced, with their narrowings). `apps.*.environment` **stays refused** (no
  sandbox adapter boots a devcontainer). Duplicate roots are keyed by repo and path again
  (`appRootKey(repo, path)`): two apps of one monorepo, each its own root, validate; the same repo
  and root twice is still `guardrail.app-repo-duplicate`.
- **`service/src/mounts.ts`** is the service's one door to `@asf/multi-app` (depcruise C6 already
  names it). Every function is a pass-through when no MAP field is set.
- **Checkout (MAP-1).** `Publisher.checkout` takes the run's `apps`; `classifyParent` gets the app
  view (`appExclusion`) as a second "kept" predicate (`KeptReason 'other-app'`), used identically at
  checkout and export (invariant 10: a path held out is never read as deleted; the view used at
  checkout is remembered like the deny list). A run sees its own root, files under no root, and roots
  whose `readers` grant it; nothing else. The executor passes the same view to the preflight copy.
- **Reader mounts (MAP-1, other repos).** Each app in another repo that grants the read is put at
  `readers/<app>/` beside the worktree (never exported), from that repo's protected head, less
  `dataBoundaries.deny`, harness configs, `CLAUDE.md`/`AGENTS.override.md`, nested `.git`, deeper
  apps and every link; files are mode 0444. An unreadable head or the caps (8 mounts, 400 MB) is
  start check `reader-unavailable` (added to `StartRefused`). Not for scan, ask or replay runs.
- **Write scope.** Publish check `outside-app`: a change outside the run's app roots (another root,
  or no root) publishes nothing; a write into a held-out path is reported as `outside-app` too (run
  reason `forbidden-path`). An onboarding run (app not listed yet) may write unowned paths only.
- **Tier.** `Gates.tier` and verify's `tierBy` go through `appTier` (`chooseAppTier`): each run
  app's files relative to its root through the service's own `chooseTier`, stricter answer wins; a
  file outside the app or on a never-auto-merge path is full review. The review comment's area-cap
  list and the would-auto-merge report read app-relative paths (the report only when every file is
  the app's).
- **Review attribution.** `reviewRunHead` checks the run's own app is in the repo
  (`appIsInRepo`), and a session review takes the item's app, so two apps of one repo are reviewed
  (before: `appOfRepo` gave null, "not reviewed").
- **Apply (X-4).** A version whose applied config fails `checkMultiApp` is refused, one
  `MAP: <code> (app <name>)` line each (rule `MAP.config`); e.g. readers over the mount cap, which
  validate does not check.
- **context-review scope joins app roots.** api `contextReviewScope(appRoots)` /
  `outsideContextReviewScope`, and `mounts.ts` `contextReviewScopeOf(config, repo)`: the static
  scope plus each root's `context/**/*.md`; a `context/` folder elsewhere stays out. CUR's publish
  path (Agent A) should narrow with it.
- **Cross-app briefs refused.** `handleAccept` refuses a brief carrying `crossApp` (check
  `cross-app-plan`, "cross-app items are not enabled"): never silently accepted as a single-app item.

## NPR (`new-product` pack): wired, switch = the pin

`packs.new-product` in `factory.yaml` plus its `factory.lock` entry (both human-merged; X-3).

- **spec.** `LOADED_ADD_ON_PACKS = ['security', 'new-product']` (the lock-pin refusal is lifted).
  The new-product pin is checked like core's (correctness review 5): lock pin without the
  `factory.yaml` entry, the entry without a pin, a git/ref mismatch → `resolve.lock-mismatch`; a
  source outside `packs.allow` → `resolve.pack-not-allowed`; agreement →
  `EffectiveConfig.addOnPacks['new-product']`.
- **service.** `LockedPackSource.loadNewProduct` (allow, commit, tree hash; `loadAddOnPack` for the
  skill, `packs/new-product.ts` `newProductSkillFiles` for the skill's `references/`, `checklists/`,
  `templates/` Markdown: strict UTF-8, no hidden text, capped, nothing else read). Apply loads a
  pinned pack and refuses the version on failure, rule `pack.new-product-<check>` (X-4).
- **Use.** While pinned, a `spec` step's kit text is the core spec kit, then the
  `new-product:new-product` skill, then one fixed line naming `../kit/new-product/`; the skill's files
  are kit files there (0444, beside the worktree, never exported). Triage, build, fix and verify are
  unchanged. A pinned pack that does not load starts no spec step (`preflight: new-product-pack`).

## SEC: scheduled scan as a product

Wave 1's clock already runs `security:scanner`; the sink already forces `private` on a security
agent's scan raise. Added the product scenario (below). No new service code: the card's page is for
an `alert` run's raise (SEC-3) and stays so; a digest line for scheduled scans would change the
served `digest` output schema (X-1), so it is not added (open).

## Scenarios (e2e on fakes; key and seat routes, local where the module applies)

| Scenario | File | Routes |
|---|---|---|
| E-MAP-a (single-app half): checkout view, reader mount, PR under its own app-relative tier (area cap) | `dm-map-roots.test.ts` | key, seat, local |
| MAP outside-app: another root, no root → nothing published | `dm-map-roots.test.ts` | key, seat |
| MAP cross-app brief refused at accept | `dm-map-roots.test.ts` | key, seat |
| MAP off (inv-X-1): whole repo, no reader | `dm-map-roots.test.ts` | key, seat |
| E-NPR-a: pinned spec step carries the skill and its files; the skeleton spec opens a PR | `dn-new-product.test.ts` | key, seat, local |
| NPR off; NPR X-4 (tampered content hash refuses the version naming new-product) | `dn-new-product.test.ts` | key, seat |
| SEC scheduled scan: one forced-private raise, no PR, no page, waits for a person | `do-sec-scheduled.test.ts` | key |

Unit: `service/src/mounts.test.ts` (21: off pass-through, view, outside-app, readers, tier,
context-review scope, X-4 lines), `service/src/packs/new-product.test.ts` (6), `apply.test.ts` (MAP
X-4), spec `layers`/`subset-table`/`v08`/`examples`/`resolve/packs` tests updated to the wired rules
(refusal assertions replaced by enforcement assertions, never dropped).

## Open (owner calls or follow-ups; safe default built)

1. **`apps.*.environment`** stays refused: no sandbox adapter (E2B template, Lima VM) boots an
   app's devcontainer. Needs an adapter capability, then `environment-missing` at start.
2. **Cross-app items** (decision 21, the two-repo half of E-MAP-a: legs, linked PRs, comments,
   tracker label, "Merged" when all legs merge) are not wired: a PG `CrossAppLegStore`, the leg
   scheduler (`runs.cross_app_leg`), per-leg publish and the release-mark rule. Until then accept
   refuses `crossApp` briefs. `…07_map` holds the table and index, empty.
3. **Reader mounts are not announced to the agent**: no kit line mentions `../readers/<app>/` (the
   core pack's goldens are X-1-pinned) and `packs/core/skills/plan/references/cross-app.md` is not
   written. The mounts are safe but unused until a pack text says where they are.
4. **Event triggers in a shared repo**: two apps of one monorepo that both list an event kind
   (`ci-failure`, `dependency-update`) each poll the same repo's events; recommend one app per repo
   lists event triggers until events are attributed by path.
5. **ASK and MAP** (security review 9): the ask mount still takes whole repos' `AGENTS.md` and
   `context/`, not app roots.
6. **NPR placement** (plan call 8): kept as the add-on pack `new-product:new-product` (not
   `core:`); its skill reaches `spec` steps only. Folding it into core is a copy plus dropping the pin.
7. **Security pin strictness**: a `security` pin that disagrees with `factory.yaml` is still
   silently off (v0.8 behaviour, unchanged here); `new-product` is now strict. Recommend the same
   rule for `security`.
8. **SEC digest**: no digest line for scheduled scans (would change the served `digest` schema).

## Gates

Node 24, Postgres 16 (`scripts/dev-pg.sh run --`). `pnpm install --offline` (manifest change: `service`
+ `@asf/multi-app`, a workspace package; lockfile importer line only). Whole-tree `tsc -b` clean; Biome
(core + packs) clean; dependency-cruiser clean (1461 modules); licence gate ok; `lint-sh` ok (23 files).

- Full suite: 549 files, **9958 passed, 41 skipped, 4 failed** under full machine load (load average
  about 8 on 4 CPUs): three 5-second timeouts (`replay.test` "the fix passes 3 of 3", e2e `cn`, e2e `cq`)
  and `main.test` door.auth. Re-run alone: `main.test`, `cn`, `cq` and `replay.test` pass (cq twice, the
  replay file twice); none touches MAP or NPR paths (MAP off is a pass-through there).
- Seat-route e2e (`ASF_E2E_ROUTE=seat`): 72 files, **184 passed, 2 skipped** (was 174: +10, dm 5, dn 4, do 1).
- inv-X-1 snapshot (`x1-default-install`) green, unchanged; X-2 by depcruise (`multi-app` only from spec
  and `service/src/mounts.ts`); X-3: the switches are `factory.yaml`/Policy fields and the lock pin;
  X-4: MAP `MAP.config` at apply, NPR `pack.new-product-<check>` at apply (unit and e2e).
