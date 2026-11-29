# Railpack (railwayapp/railpack, successor to Nixpacks): architecture overview, design goals, language providers and detection, `railpack.json`, CLI `plan`/`info`, and the bundled `SKILL.md`

> **Source record**
> - **ID:** S-241
> - **Author / org:** Railway Corp. (railwayapp/railpack)
> - **Type:** platform/repository: open-source tool repository and documentation (folder: `platforms/`)
> - **Date:** living documentation, undated; current as retrieved (read from the `main` branch)
> - **URL:** https://github.com/railwayapp/railpack (README, `SKILL.md`, `core/providers/provider.go`); docs at https://railpack.com (source read from `docs/src/content/docs/`: `architecture/overview.md`, `architecture/design-goals.md`, `languages/node.md`, `languages/python.md`, `config/file.mdx`, `reference/cli.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ for the files listed; other language pages, secrets, caching and the BuildKit frontend pages were not read
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (MIT license)

## Summary
Railpack builds container images from source "with minimal configuration"; it is Railway's successor to Nixpacks and incorporates lessons from running Nixpacks in production. Its core works like a **compiler**: language **providers** each implement *Detect* (e.g. Node matches if `package.json` exists) and *Build* (add steps, caches, packages, start command), are tried in a fixed order where the first match wins, and produce a backend-independent JSON **build plan** (steps with explicit inputs, caches, secrets, deploy/start command) that BuildKit executes. Versions are resolved from the files a project already has (`engines`, `.nvmrc`, `mise.toml`, lockfiles) via mise. Users override with `RAILPACK_*` env vars or a schema-validated `railpack.json` overlay (with a `"..."` token to extend generated arrays). `railpack info` and `railpack plan` print what was detected, and the repo ships a `SKILL.md` telling agents to inspect manifests, generate a baseline plan, make the smallest override and diff the plan again.

## Detailed notes

### Architecture (architecture/overview.md)
- Three components: **Core** (analyses the app and generates the build plan), **BuildKit** (turns the plan into BuildKit LLB and runs it), **CLI**.
- The core is "a _compiler_": the plan is independent of Docker or BuildKit; BuildKit is the current primary backend, others are possible.
- **Build plan** contents: steps, caches, secrets, and deploy config (inputs, start command, variables, PATH additions).
- **Steps** declare inputs explicitly (another step, an image, or local files); BuildKit runs independent steps in parallel. Commands are exec, copy, path or file commands.
- **Determinism:** map-based sources are sorted before iteration so the same input always produces the same plan; inputs are layered in authoring order and "last wins".
- **Providers** are usually per language and implement *Detect* and *Build*.
- Builder and runtime images are pinned to the mise version compiled into each binary, so there is no `latest` ambiguity.
- Config (env vars or file) is applied after providers have run.

### Provider order (core/providers/provider.go)
- The code comments that order matters and "the first provider that returns true from Detect() will be used". Order as read: PHP, Go, Java, Rust, Ruby, Elixir, Python, Deno, .NET, Node, Gleam, C++, Zig, Staticfile, Shell. A Procfile provider is not in this list; `core/core.go` runs it after the chosen language provider so a `Procfile` start command is still applied.

### Design goals (architecture/design-goals.md)
1. Zero config for all popular languages and frameworks; building should need no Railpack-specific customisation.
2. Unopinionated runtime defaults (no timezone/locale by default).
3. Make failures obvious when custom config will likely break the build.
4. Allow overrides of any default.
5. **Integration tests for everything:** "hundreds of example apps built and run in CI", preferring larger-scope integration tests (the repo's `examples/` folder holds 136 entries as cloned).

### Detection and versions (languages/node.md, languages/python.md)
- **Node:** detected when `package.json` exists at the root. Node version priority: `RAILPACK_NODE_VERSION` → `devEngines.runtime` → `engines.node` → `.nvmrc` → `.node-version` → `mise.toml`/`.tool-versions` → `lts`. Package manager version from `devEngines.packageManager`/`packageManager`, the manager's `engines` field, the lockfile, or a default. **Monorepos:** npm/bun/yarn `workspaces` and `pnpm-workspace.yaml` are detected automatically and all workspace dependencies installed (examples include Nx + Next).
- **Python:** detected if a root `main.py`/`app.py`/`start.py`/`bot.py`/`hello.py`/`server.py`, a `requirements.txt` or a `pyproject.toml` exists. Start command: a framework-specific one (e.g. Django: env var, else a scan for `WSGI_APPLICATION`, then `python manage.py migrate && gunicorn …`), else the main file.

### Configuration (config/file.mdx, SKILL.md)
- `railpack.json` at the root (or `RAILPACK_CONFIG_FILE`), with a JSON `$schema`; defines steps (commands, inputs/layers), deploy (`startCommand`, base image, inputs with include/exclude). `"..."` inside an array means "keep the generated items here", so users extend rather than replace.
- `RAILPACK_INSTALL_CMD` / `RAILPACK_BUILD_CMD` / `RAILPACK_START_CMD` and package variables are simple overrides; install/build commands *replace* generated lists.

### CLI (reference/cli.md)
- `railpack info DIR` reports detected configuration, dependencies and build requirements (`--format json`); `railpack plan DIR` outputs the plan (for local debugging); `railpack prepare` is the platform/CI entry point with structured metadata and proper exit codes; `railpack schema` prints the JSON Schema for editors.

### The bundled agent skill (SKILL.md)
- Frontmatter `name: railpack` with a trigger-rich description. Tells the agent not to propose a Dockerfile as the fix; to fetch `railpack.com/llms.txt` as the docs index; and a workflow: inspect manifests, lockfiles, version files, start scripts and existing config (without exposing secrets) → generate a baseline with `railpack info .` and `railpack plan .` → apply the smallest documented override (env var for simple cases, `railpack.json` for structured ones) → regenerate and compare the plan → run a real build only if asked. Do not set one option through several mechanisms.

## Key quotes
1. "It is the successor to [Nixpacks] and incorporates many of the learnings from running Nixpacks in production" (README)
2. "The core can be thought of as a _compiler_." (Architecture overview)
3. "The same input always produces the same plan." (Architecture overview, Input Ordering and Layering)
4. "Zero config for all popular languages and frameworks." (Design goals)
5. "Prefer the smallest targeted override." (SKILL.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Agents should get a verification recipe per project, built once and persisted (S-149 `/verify`) | Railpack's skill applies the same loop to builds: baseline plan → smallest override → diff the plan, using a deterministic tool rather than model judgement | ✅ consistent |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** Railpack's `info --format json` is a ready, deterministic "what is this repo" report (language, package manager, versions, framework, start command) that an onboarding skill can call and attach to its assessment, instead of having the model infer it. Its version-resolution order (explicit override → project manifests → version files → default) is a sensible rule for our own stack detection.
- **(b) Declaring stacks and apps as code.** The pattern *detected plan + small overlay* (`railpack.json` with `"..."` to extend generated lists, and a published JSON Schema) is how an app entry in `.factory/` could look: the factory detects build/test/start commands and the client writes only the deltas. It also fits our strict-schema rule (S-218).
- **(c) Sharing context across apps.** Workspace detection (npm/pnpm/yarn/bun) shows how a single repo with several apps is recognised from existing manifests, not from new factory config.
- **(d) Staying stack-agnostic.** An ordered list of providers with *Detect* and *Build*, a backend-independent plan, and hundreds of example apps tested in CI is a direct template for language packs: each pack ships a detector, skills and a fixture corpus of example repos that must pass. The bundled `SKILL.md` shows a tool vendor already packaging its operating procedure as an Agent Skill, which our packs can depend on rather than re-describe.
- **Fit with `.factory/`:** detection output belongs in service status, the overlay in the repo; our Pack kind could require a `fixtures/` corpus for any language pack, mirroring Railpack's "integration tests for everything".
