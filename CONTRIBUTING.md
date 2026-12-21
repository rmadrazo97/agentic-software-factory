# Contributing

This page takes you from a fresh clone to a passing check and a pull request that can merge.

## Before you start

- **No licence is chosen yet.** There is no `LICENSE` file, and every package says `UNLICENSED`.
  Ask before you reuse the code elsewhere.
- **The project is a proof of concept.** The [roadmap](ROADMAP.md) says what works today.
- **CI runs on a self-hosted runner** that belongs to the maintainer. Pull requests from forks do
  not run workflows there. Run the checks below on your own machine before you open a pull request.

## Set up

You need Node 24.11 or later, git and [ShellCheck](https://www.shellcheck.net/). On macOS, run
`brew install bash shellcheck`: the system bash 3.2 cannot parse the shell lint script. From the
repository root:

```sh
cd core
corepack enable
pnpm install --frozen-lockfile
pnpm run build
```

Install ends with `Done in … using pnpm v10.28.0`. Build runs `tsc -b` and prints no errors.

## The checks

Run every command from `core/`.

| Command | What it checks | Needs |
|---|---|---|
| `pnpm run build` | TypeScript compiles across all packages | Nothing extra |
| `pnpm run lint` | Biome format and lint over `core/` and `packs/`; ShellCheck over the shell scripts | ShellCheck (skipped locally without it, required in CI); a bash newer than 3.2 |
| `pnpm run depcruise` | The import rules below | Nothing extra |
| `pnpm run licence-gate` | Every production dependency has an allowed licence | Network: it installs a temporary copy |
| `pnpm run validate:examples` | `factory validate` gives the expected verdict on each example control repo | The build (skipped without it) |
| `pnpm test` | Vitest: unit, contract, store and end-to-end tests | Postgres 16 in `DATABASE_URL` for store and service tests; some cases need root |
| `node --test '../packs/kit/test/*.test.mjs'` | The client install kit | The build; actionlint for a few cases |
| `pnpm run check` | build, lint, depcruise and licence-gate in one run | All of the above |

Tests that need Postgres skip when `DATABASE_URL` is unset, and fail when `CI` is set. To run
them, wrap the test command in the throwaway-database script. It needs the PostgreSQL 16 binaries
(set `PG_BIN` if it cannot find them) and deletes the database after:

```sh
scripts/dev-pg.sh run -- pnpm --filter @asf/store test
```

Replace the command after `--` with `pnpm test` to run the whole suite with a database.

Some cases need root, sshd, Envoy, nftables or unprivileged user namespaces. They report
skipped, never passed. Only the CI `checks` job runs them. Do not copy those CI steps to your
machine: they create users and change the firewall.

## How CI runs

```mermaid
flowchart LR
  trigger["push to main or pull request"] --> runner["self-hosted runner: one disposable Lima VM per job"]
  weekly["weekly run, Sunday 23:50 UTC, test job only"] --> t1
  runner --> c1
  runner --> t1
  subgraph checks["checks job"]
    c1["install and build"] --> c2["lint, depcruise, licence gate"]
    c2 --> c3["validate examples, pack lint"]
    c3 --> c4["root steps: Envoy and nftables, firewall script, sshd and runner, seat box, setup"]
  end
  subgraph test["test job"]
    t1["Postgres 16 service, install and build"] --> t2["pnpm test"]
    t2 --> t3["executor tests on the committed pack output"]
    t3 --> t4["kit tests"]
  end
```

## Layout

```text
core/packages/   the service, CLI, MCP server, launcher, store, seams and adapters
core/e2e/        end-to-end tests that run the service against fakes
core/scripts/    setup, CI and development scripts
core/vm/         the Lima VM template, its firewall and runner
packs/           the core, security, new-product and visual packs, and the client install kit
docs/            design records, decisions and guides
context/         what agents must know that the code does not say
research/        sources, ideas and findings
```

A **seam** is an interface the service uses for an outside system, such as GitHub. An **adapter**
implements one seam for one vendor. A **pack** is a folder of agent instructions and skills that a
factory pins by commit.

## Rules the linters enforce

dependency-cruiser fails when:

- any file but `packages/service/src/wiring.ts` imports an adapter;
- an adapter imports a workspace package other than `@asf/seams`;
- anything imports the Claude Agent SDK, because the factory runs the unmodified `claude` CLI;
- shipped code imports a fake, a test file or a dev dependency.

One rule has no linter. Each dependency version lives once in the `catalog:` of
`pnpm-workspace.yaml`, and every `package.json` refers to it as `catalog:`. Reviewers check it.

## Review levels

The root `CODEOWNERS` requires the code owner's review on every path. `core/OWNERS` adds a level.
**Full**: a person reviews every change; nothing merges by itself. **Standard**: the factory's
policy decides how much review it needs. Paths are relative to `core/`.

| Path | Review |
|---|---|
| Every `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, tsconfig files, `biome.json`, `.dependency-cruiser.cjs`, `vitest.workspace.ts`, `OWNERS`, the CI workflow | full |
| `packages/api`, `packages/seams`, `packages/service/src/context.ts` | full |
| Schemas, generated types, store migrations | full |
| Sandbox, harness, proxy and model-route adapters; `vm/` | full |
| Service `run/`, `publish/`, `gates/`, `budget/`, `people/`, `credentials/` | full |
| `packs/kit`, `packs/security`, `packs/new-product`, `deploy/`, Dockerfile and compose files | full |
| `packages/cli`, `launcher`, `mcp`, `forge-github`, `store/src`, `spec/src`; service `main.ts`, `wiring.ts`, `http.ts`, `intake/`, `review/`; `packs/core`; `e2e/` | standard |

A change to a `package.json`, the lockfile, `packages/api`, `packages/seams`, a schema or
`context.ts` goes in a pull request of its own.

## Generated files

Never edit these by hand.

| File | Regenerate with |
|---|---|
| `core/packages/spec/src/generated/*.ts` | `pnpm --filter @asf/spec generate`, from `core/` |
| `research/desk.html` | `python3 research/tools/build_desk.py .`, from the repository root |
| `dist/`, `*.tsbuildinfo`, `coverage/` | The build and test runs; git ignores them |

## Tests

Vitest files sit next to the source as `*.test.ts`. Each seam has a contract suite in
`packages/seams/src/contract` and a reference fake in `packages/seams/src/fakes`. An adapter's
tests run its seam's contract suite. End-to-end tests in `core/e2e` run the real service against
the fakes.

## Pull requests

- Keep each pull request small, with one job.
- Read [context/security.md](context/security.md) before you touch publish, merge, accept, MCP,
  blueprints or anything that handles request text.
- Say in the description which checks you ran and which skipped.

## Docs

The [docs index](docs/README.md) lists every page. Draw diagrams in Mermaid, which GitHub renders.
Add a hand-made SVG to `docs/assets/` only when Mermaid cannot draw it. Take screenshots only from
fixture data. Check each claim against the code. Mark anything not plainly working as *built, not
proven*, *off by default* or *planned*.

## Read next

- [Architecture](docs/architecture.md): the packages and how they connect
- [Security model](docs/security-model.md): what the sandbox and the publisher guarantee
- [Operator runbook](core/README.md): install and operate a factory
