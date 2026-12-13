# AGENTS.md: agentic-software-factory

Onboarding left this repo at level 1. Detect found no commands at the repository root, so the baseline ran nothing.

Written from source commit `09c7e585d5068f830425ed6d5f016855ad40a000`.

## What this is

A design record and proof of concept for an agentic software factory. The repo holds the
research evidence, the design documents and ADRs, and the Factory Core PoC: a TypeScript service,
a CLI, an MCP door, a launcher and adapters, plus the packs it ships with.

- `core/`: the Factory Core pnpm workspace (`core/packages/*`, `core/e2e`), with scripts in
  `core/scripts`, VM files in `core/vm`, the Dockerfile and compose files, and deploy files.
  `core/README.md` is the runbook.
- `packs/`: the core, kit, security, new-product and visual packs. `core`, `security` and
  `new-product` are members of the `core/` pnpm workspace.
- `docs/`: vision, operating model, architecture, ADRs, the PoC plans and `docs/poc/progress.json`.
- `context/`: what agents must know and the code does not say. Read `context/security.md` before
  touching publish, merge, accept, MCP, blueprints or anything that handles request text.
  `context/product.md`, `context/terms.md` and `context/decisions/` say who it is for, what the words
  mean and what is already decided.
- `research/`: sources, ideas and findings, with the generated Research Desk `research/desk.html`.

## Commands

The `detect` script found **no** install, build, test, lint or format command at the repository
root, because the workspace manifest is `core/package.json` and not a root one. So the baseline ran
nothing: it reported the build as passed and 0 failing and 0 flaky tests only because there was
nothing to run. Nothing in this repo has been built or tested by onboarding.

These are the commands CI (`.github/workflows/core.yml`) runs, all from `core/`. They come from
reading the files, and onboarding did not run them:

```sh
cd core
pnpm install --frozen-lockfile
pnpm run build          # tsc -b
pnpm run lint           # biome check over core and packs, then scripts/lint-sh.sh (shellcheck)
pnpm run depcruise      # dependency-cruiser
pnpm run licence-gate
pnpm run validate:examples
pnpm test               # vitest run --config vitest.workspace.ts
node --test '../packs/kit/test/*.test.mjs'   # kit tests (node:test, not in the workspace)
pnpm run check          # build + lint + depcruise + licence-gate
```

Test needs: the CI test job runs a Postgres 16 service and sets `DATABASE_URL`. Some suites need
root, sshd, Envoy, nftables or unprivileged user namespaces (the root steps of the `checks` CI
job), and skip or need setup when those are missing.

## Conventions

- Node `>=24.11` and pnpm `>=10.28` (`packageManager: pnpm@10.28.0`). CI uses Node 24.
- TypeScript project references (`tsconfig.base.json`, `tsc -b`). Biome for format and lint
  (`core/biome.json`). Shell scripts are checked with shellcheck.
- Tests are vitest files next to the source (`*.test.ts`), plus e2e tests in `core/e2e`.
- Dependency versions are pinned once in the `catalog:` of `core/pnpm-workspace.yaml`, and
  packages refer to them with `catalog:`.
- `core/OWNERS` assigns each path an owner and a review level (`full` or `standard`). Manifests,
  the lockfile, `packages/api`, `packages/seams`, schemas, migrations and
  `packages/service/src/context.ts` are `full` review. Each such change should be its own pull
  request.
- Generated, do not edit by hand:
  - `core/packages/spec/src/generated/*.ts`: regenerate with `pnpm --filter @asf/spec generate`
    from `core/packages/spec/schemas`.
  - `research/desk.html`: built by `research/tools/build_desk.py`.
  - Build output in `dist/`, `*.tsbuildinfo` and `coverage/` (ignored).
- `core/packages/curator/fixtures/**/AGENTS.md` are test fixtures, not instructions for this repo.

## Risks and gaps

- Onboarding ran no install, build or test, because detect found no root commands. A level-2
  baseline needs the factory to run the commands from `core/`.
- CI runs on a self-hosted runner label (`asf-ci`) and needs Postgres, root and network downloads,
  so a plain local `pnpm test` may skip or fail some suites.
- Hotspots (most-changed files in the last 24 months): `docs/poc/progress.json`,
  `research/desk.html` (about 4.9 MB, generated), `research/STATUS.md`, `research/SCOPE.md`,
  `research/tools/build_desk.py`, and in the service `core/packages/service/src/main.ts`,
  `run/executor.ts`, `wiring.ts`, `context.ts` and `run/worker.ts`. Each of these service files is
  50 to 83 KB, so change them in small steps.
- Files that change together: `research/SCOPE.md`, `research/STATUS.md`,
  `research/findings/README.md`, `research/tools/build_desk.py` and `research/desk.html`. When you
  change research content or the desk builder, rebuild `desk.html` in the same change.
  `docs/poc/progress.json` also often changes with `research/desk.html`.
- Areas: `research/` has a single contributor and full review. No area shows many occasional
  contributors.
