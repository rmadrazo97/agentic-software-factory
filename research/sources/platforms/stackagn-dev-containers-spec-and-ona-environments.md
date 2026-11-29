# Development Container Specification (`devcontainer.json`, Features, lifecycle scripts, lockfile, supporting tools) + Ona docs: "Set up your first environment", "Startup tasks & services" and the `.ona/config.yaml` schema

> **Source record**
> - **ID:** S-238
> - **Author / org:** Dev Container spec maintainers (devcontainers org, originated at Microsoft); Ona (formerly Gitpod)
> - **Type:** platform/repository: open specification + product documentation (folder: `platforms/`)
> - **Date:** living documents, undated; current as retrieved
> - **URL:** https://containers.dev/implementors/spec/ (source read from https://github.com/devcontainers/spec: `docs/specs/devcontainer-reference.md`, `devcontainerjson-reference.md`, `devcontainer-features.md`, `devcontainer-lockfile.md`, `supporting-tools.md`); https://containers.dev/supporting ; https://ona.com/docs/ona/configuration/devcontainer/getting-started ; https://ona.com/docs/ona/configuration/tasks-and-services/overview ; https://ona.com/docs/ona/reference/automations-yaml-schema ; https://ona.com/docs/ona/best-practices
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the spec files listed were read from the repository; the containers.dev "supporting" page was read via a summarising fetch; the four Ona pages were read in full as Markdown. Not read: the full Features distribution spec, the Templates spec, Ona's "Dev Container reference" and "Dynamic configuration" pages
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (the spec repository's docs are CC BY 4.0; Ona docs are copyrighted)

## Summary
The Development Container Specification defines a vendor-neutral way to describe "a container in which a user can develop an application": a `devcontainer.json` (JSON with comments) that names an image, Dockerfile or Docker Compose set-up, reusable **Features** (versioned install units distributed as OCI artifacts), and ordered **lifecycle scripts** that tools run at create, update and start time. A lockfile pins Features to digests. The same file is consumed by editors (VS Code, IntelliJ, Visual Studio), CLIs (the reference Dev Container CLI, DevPod) and hosted services (GitHub Codespaces, CodeSandbox, Ona). Ona is the one listed service that frames this explicitly as the environment for **agents**: it asks teams to add a Dev Container so "every environment, whether started by a teammate or an agent" starts with the right runtimes, and adds a separate `.ona/config.yaml` for tasks (one-off: install, test, seed) and services (long-running: database, servers, with a readiness command). Together they show a two-layer, stack-agnostic contract: *what the machine has* (devcontainer.json) and *what you can run on it* (tasks and services).

## Detailed notes

### The spec's model (devcontainer-reference.md)
- A **development container** is a container for developing an app; an **environment** is one or more dev containers plus side-car containers, managed as one unit from one set of metadata. Several environments can be created from the same configuration.
- Development containers deliberately differ from deployment containers: they may carry tools and secrets you would not ship.
- **File locations, in order of precedence:** `.devcontainer/devcontainer.json`, `.devcontainer.json`, and `.devcontainer/<folder>/devcontainer.json` (one level deep). Several may coexist, so tools should let the user choose. This sub-folder convention is how one repository can carry several environment definitions (for example one per app in a monorepo).
- **Image metadata:** devcontainer properties can be baked into a prebuilt image as a `devcontainer.metadata` label (an array, one entry per Feature plus the devcontainer.json). At create time the tool merges the label with the local file using per-property rules: booleans like `privileged` are OR-ed, `capAdd`/`securityOpt` are unioned, lifecycle commands are *collected* (all run), `remoteEnv`/`containerEnv` merge per variable with last-wins, `customizations` merging is left to each tool.

### devcontainer.json properties relevant to agents (devcontainerjson-reference.md)
- Source of the container: `image`, a Dockerfile build, or `dockerComposeFile` (one path or an ordered list, later files override) with `service` and `runServices` (which Compose services to start; default all). This is how multi-service apps (client, API, database) are described in one environment.
- `forwardPorts` (e.g. `[3000, "db:5432"]`) for ports, including ports of non-primary Compose services.
- **Lifecycle scripts**, run from `workspaceFolder`, in this order: `initializeCommand` (on the host), `onCreateCommand`, `updateContentCommand`, `postCreateCommand`, `postStartCommand`, `postAttachCommand`. Each is a string, an array, or an object of named commands (named commands run in parallel).
  - `onCreateCommand` and `updateContentCommand` are designed for **prebuilds and caching**: they run without user-scoped secrets; cloud services may re-run `updateContentCommand` periodically to refresh prebuilt containers.
  - `postCreateCommand` runs once the container is assigned to a user and may use user secrets.
  - `waitFor` names the command tools must wait for before connecting (default `updateContentCommand`).
  - If one lifecycle script fails, the later ones are skipped.
- `${devcontainerId}` gives a stable per-container identifier usable in names, mounts and commands.

### Features (devcontainer-features.md)
- A Feature is a folder with `devcontainer-feature.json` and an `install.sh` entrypoint. Required metadata: `id` (must equal the folder name), `version` (semver), `name`. Options become environment variables for the install script. Features may also contribute `containerEnv`, mounts, capabilities and their own lifecycle commands, which merge as above.
- Features may restrict the base images they support (e.g. Debian-based with `apt`).
- Core Features (e.g. `ghcr.io/devcontainers/features/node:1`) are published to OCI registries.

### Lockfile (devcontainer-lockfile.md, implemented)
- `devcontainer-lock.json` sits next to `devcontainer.json` and records, for each Feature, the full `version`, the `resolved` OCI digest or tarball URL, an `integrity` SHA-256 and `dependsOn`. Goals: reproducible and cacheable builds, and "trust on first use" detection if a released artifact changes. Modelled on npm's `package-lock.json`.

### Supporting tools and services (supporting-tools.md, containers.dev/supporting)
- Editors: VS Code (`customizations.vscode.extensions/settings`), Visual Studio (C++/CMake), IntelliJ IDEA, Emacs.
- Tools: the reference **Dev Container CLI**, the VS Code CLI, **Cachix devenv** (generates a `.devcontainer.json` from a Nix environment) and **Jetify Devbox** (Nix-based, with a VS Code extension that generates dev container files).
- Services: **GitHub Codespaces** (tool-specific `customizations.codespaces`: extra repository permissions, files to open; automatic default set-up when no `postCreateCommand` is given, which `disableAutomaticConfiguration` turns off; it reads these from devcontainer.json, not image metadata), **CodeSandbox** (microVMs, rootless Podman), **DevPod** (client-only, any backend), **Ona** ("fully adheres to the Dev Container Specification"; described as a platform for environments and software-engineering agents).
- The supporting page names no other coding-agent product. (Copilot cloud agent's own environment is a GitHub Actions workflow, S-163; Cursor's is described in S-155.)

### Ona: Dev Container as the agent's environment
- The getting-started page argues three benefits: agents get a reproducible environment to execute commands, run tests and iterate; new team members start immediately; everyone shares one setup.
- Example: a Node 20 base image, the docker-in-docker Feature, editor extensions and `postCreateCommand: npm install`.
- A **"Verify it works"** step: once the environment starts, run the runtime version, the test script and the dev server; if they work, "Agents will be able to run the same commands reliably".
- Best practices: devcontainer.json "describes the tools needed to work on a codebase. Developers and agents share this setup"; use Microsoft Dev Container images and **align tool versions with the CI pipeline**. `.ona/config.yaml` extends it with tasks and services, which "agents can use … and add their own, such as serving previews". AGENTS.md should hold build, test and lint commands; "not telling the agent how to verify its work" is listed as a common mistake.

### Ona: tasks and services (`.ona/config.yaml`)
- **Services** are long-running processes (databases, backend and frontend servers, caches) with `commands.start` (must block), optional `commands.ready` (polled until exit 0; the service stays "Starting" until then) and `stop`, plus `readinessTimeout`.
- **Tasks** are one-off actions (install, run tests, seed, authenticate) with `command`, `dependsOn` (acyclic; only the last task in a chain should carry an automatic trigger) and `runsOn`.
- **Triggers:** `manual`, `postDevcontainerStart`, `postEnvironmentStart`, `prebuild` (no user secrets), and API-only `postMachineStart` and `beforeSnapshot`. Prebuild tasks can be required to succeed (`prebuildRequiresSuccess`); a prebuild waits for services with a `ready` command before snapshotting.
- "For agents, tasks and services are essential": when the platform can run `npm test` or `docker compose up` reliably, the agent can iterate autonomously.
- Config is pinned per environment: editing the file does not change a running environment until a user applies the update; if the file becomes invalid, the last applied configuration keeps running.
- Cross-repository work (migrations, bulk updates) is a separate "Automations" feature, not part of per-environment tasks.

## Key quotes
1. "A **development container** is a container in which a user can develop an application." (Dev Container Specification, intro)
2. "Cloud services can use this command when caching or prebuilding a container. This means that it will not typically have access to user-scoped assets or secrets." (devcontainer.json reference, `onCreateCommand`)
3. "Ona fully adheres to the Dev Container Specification" (containers.dev, Supporting tools)
4. "For agents, tasks and services are essential." (Ona, Startup tasks & services)
5. "Developers and agents share this setup." (Ona, Best practices)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Copilot cloud agent pre-installs dependencies deterministically rather than letting the LLM discover them (S-163) | Same reasoning here: environment set-up is declared once (devcontainer.json + tasks), runs before the agent, and Ona adds a manual "verify it works" step | ✅ consistent |
| Cursor: the dev environment is "a product … whose users are agents" (S-155) | Ona states the same audience explicitly (environments for teammates and agents alike) and adds readiness checks and prebuilds | ✅ consistent |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** Treat "does a dev container exist, build, and pass the Ona-style verify step (runtime version, test command, dev server)?" as the first onboarding gate. If none exists, the onboarding skill drafts `.devcontainer/devcontainer.json` (base image + Features + `postCreateCommand`) as a PR, aligned with the CI versions, and records the result. A repo that already has one needs no factory-specific setup.
- **(b) Declaring stacks and apps as code.** Do not invent our own environment schema: reference the client's devcontainer.json from the factory. A Runner's `sandbox` could gain `devcontainer: .devcontainer/<app>/devcontainer.json` (the spec's one-level sub-folder convention gives one config per app), and the Features lockfile (`devcontainer-lock.json`) fits our "manifest plus lockfile" rule. Ona's split is a good model for what we still need: devcontainer.json says what is installed; a small, separate list says what can be *run* (tasks with `dependsOn`, services with a `ready` probe).
- **(c) Sharing context across apps.** `dockerComposeFile` + `runServices` lets one environment start several cooperating apps (clients, servers, database) so an agent can test the integration, not just one service; this is the environment-side counterpart of a shared factory context.
- **(d) Staying stack-agnostic.** The spec is the widest-adopted neutral contract (editors, Codespaces, DevPod, CodeSandbox, Ona; devenv and Devbox can emit it), so the factory stays agnostic by consuming it rather than knowing languages. The prebuild split (`onCreateCommand`/`updateContentCommand` without user secrets vs. `postCreateCommand` with them) maps onto our sandbox egress and secrets rules.
- **Fit with `.factory/`:** keep the environment in the client repo's standard file; the factory manifest only points at it and sets guardrails (egress, limits). Our `sandbox.type: container` default can be implemented by the Dev Container CLI.
