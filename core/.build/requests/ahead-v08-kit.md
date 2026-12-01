# Requests from ahead-v08-kit (`packs/kit/**`, `scripts/promote.sh`, built ahead for V8-12)

Status: open. No api or seams change is needed: the kit is files and CI templates, and every
promotion rule is `@asf/release`'s. These are wiring and coordination items.

## 1. CI runs the kit's tests (coordinator; `.github/workflows/core.yml`, `test` job)

After `Build` (which builds `@asf/release` once `core/tsconfig.json` references it, done in the
v0.8 merge prep) and after the step that sets `ACTIONLINT`:

```yaml
      - name: Kit (packs/kit) tests, promote.sh included
        run: node --test '../packs/kit/test/*.test.mjs'
```
With `CI=true` the tests fail (never skip) if `@asf/release` is unbuilt or actionlint is missing.

## 2. Lint covers the kit (`core/package.json`)

```diff
-    "lint": "biome check . ../packs/core && pnpm run lint:sh",
+    "lint": "biome check . ../packs/core ../packs/kit && pnpm run lint:sh",
-    "lint:fix": "biome check --write . ../packs/core",
+    "lint:fix": "biome check --write . ../packs/core ../packs/kit",
```
`scripts/lint-sh.sh` already covers `scripts/promote.sh`. No dependency-cruiser change (no TS).

## 3. `core/OWNERS`

```
packs/kit/**                                    V8-12   full
scripts/promote.sh                              V8-12   full
```
(`.github/**`-bound templates and the promotion script are always full review.)

## 4. V8-11 (operations): the image pin and the ring-0 counts

- Install runs `<FACTORY_MIRROR_IMAGE>@<digest>`, the digest from the client's `factory-release.yaml`
  (`image: <repo>:stable@sha256:<hex>`, packs/kit/update-bot). Proposal: `DeployConfig.image =
  { repository, digest }`, with `install.sh` refusing a digest that differs from the pin file when
  one is given; or `install.sh --release factory-release.yaml`. Either way, never a tag.
- `promote.sh --signals` needs ring 0's counts over the soak window. Proposal: a `factory-admin`
  command `ring0-counts --from <ISO>` that prints `{from, to, errorPages, failedRuns, totalRuns}`
  (ERROR pages from `page.sent`, runs from the run table), so the counts come from the service
  rather than by hand.

## 5. V8-7 (onboarding) and the checklist

- Propose the status name `licence-check` in `mergeTiers.*.require` only where the client has no
  licence check of its own (compliance).
- Checklist lines for the release step: a client-owned `release-mark` App (Issues read/write on the
  tracker repo only), an environment `release-mark` limited to the default branch holding
  `RELEASE_MARK_APP_KEY`, the repository variables listed in `release-mark.yml`, version tags
  `<prefix>X.Y.Z`, and a production deploy job with `environment:`.
- Mirror and update bot: `FACTORY_MIRROR_IMAGE`, `factory-release.yaml`, Renovate with the kit
  config; pack refs written as `ref: <commit>  # stable`.

## 6. Kept in step with other packages (no change asked, recorded here)

- `@asf/release` `planReleaseMark` is the source of the release-step rules; the kit's port is
  parity-tested against the built package. A rule change there fails the kit's test until the port
  follows.
- `tracker-github`'s `MERGED_LABEL = 'factory:merged'` and its status mapping (closed + completed or
  no reason = completed; other reason = cancelled; open + label = merged) are mirrored in
  `release-mark.mjs` (`MERGED_LABEL`, `statusOf`). Suggest `tracker-github` export the label from
  one place the kit's notes point to; a change there needs the kit changed too.
- The kit's workflows pin `actions/checkout` and `actions/setup-node` at core.yml's SHAs; the kit
  test fails when core bumps them until the kit follows, so both move together.
