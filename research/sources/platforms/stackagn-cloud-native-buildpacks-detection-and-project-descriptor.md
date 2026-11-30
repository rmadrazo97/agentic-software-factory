# Cloud Native Buildpacks: Buildpack Interface Specification (Buildpack API 0.12: detection, order resolution, build plan, execution environments) + Project Descriptor (`project.toml`, schema 0.2)

> **Source record**
> - **ID:** S-240
> - **Author / org:** Cloud Native Buildpacks project (CNCF), buildpacks/spec
> - **Type:** platform/repository: open specification (folder: `platforms/`)
> - **Date:** living specification, undated; current as retrieved (Buildpack API `0.12`, Project Descriptor schema `0.2`)
> - **URL:** https://github.com/buildpacks/spec/blob/main/buildpack.md ; https://github.com/buildpacks/spec/blob/main/extensions/project-descriptor.md (also consulted: `platform.md` file table for `order.toml`, `group.toml`, `plan.toml`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: read the terminology, Buildpack Interface (detection inputs and outputs), Execution Environments, Phase 1 Detection with Order Resolution, and the Project Descriptor in full; skimmed only the build, export and launch phases and the platform spec
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (Apache License 2.0)

## Summary
Cloud Native Buildpacks (CNB) standardise **automatic stack detection** as a contract, not as a monolithic tool. Each buildpack is a directory with `buildpack.toml` and two executables: `/bin/detect` reads the app directory and exits pass (0), fail (100) or error, optionally writing what it **requires** and **provides** to a build plan; `/bin/build` then contributes layers. A platform tries an ordered list of **groups** of buildpacks (e.g. "node + npm") against the source; the first group whose detectors pass and whose requires/provides form a valid plan is chosen. Composite buildpacks and optional entries let many language ecosystems be combined. A `CNB_EXEC_ENV` value (`production`, `test`, `development`) lets the same detection serve test or dev builds. Apps can steer the process declaratively with a repository-level `project.toml` (pinned buildpack group, inline buildpacks, include/exclude, build env). It is the most formal published model of "detect the stack, then build it" behind platforms such as Heroku-style PaaS.

## Detailed notes

### Terminology (buildpack.md)
- **Buildpack:** a directory with `buildpack.toml` that analyses source and decides how to build it.
- **Group:** buildpacks designed to work together (e.g. one providing `node`, another `npm`). **Order:** a list of groups to test against the source.
- **Component buildpack:** has `/bin/detect` and `/bin/build`. **Composite buildpack:** only an order definition that resolves into component buildpacks.
- **Image extension:** generates Dockerfiles to define the runtime base image before buildpacks run.
- **Build plan:** during detection each buildpack may state dependencies it requires and provides; a group passes only if a valid plan exists where every requirement is provided by itself or an earlier element.
- **Lifecycle:** software that orchestrates the build in phases; **platform:** the system that invokes the lifecycle phases.
- **Launcher / process definitions:** buildpacks declare processes to start at runtime; multiple process types per image.

### Detection contract
- `/bin/detect` runs with the app directory as working dir and gets `CNB_BUILD_PLAN_PATH`, `CNB_BUILDPACK_DIR`, `CNB_EXEC_ENV`, `CNB_PLATFORM_DIR` (with user-provided build env under `env/`).
- Outputs: exit status (0 pass, 100 fail, other = error), logs on stdout/stderr, and TOML plan contributions (`requires`/`provides`, optionally several alternatives inside an `or` array).
- It MAY only read the app directory and write the plan; detectors of a group MAY run in parallel in a common build environment.

### Phase 1: Detection and order resolution
- For each group in order, the lifecycle runs every detector. A non-optional failure skips to the next group; a group is selected if detectors pass and at least one non-optional buildpack passed; the selected group is filtered to passing members, order preserved.
- Trials: one potential plan is picked per buildpack, left to right, depth first; a trial fails if a required buildpack provides something nobody later requires, or requires something nobody earlier provides. Optional buildpacks and extensions are dropped from the plan instead of failing it.
- Buildpacks must declare compatible **targets** (OS/arch/distro) for the build and run images, or detection fails for the group.
- **Order resolution** expands composite buildpacks depth-first, left to right, into the cartesian product of their groups; an `optional = true` entry makes a copy of the group without it.
- The platform supplies the order via `order.toml`; the result is written to `group.toml` and `plan.toml`.

### Execution environments
- `CNB_EXEC_ENV` standard values: `production` (default), `test`, `development`. Buildpacks SHOULD adapt (different dependencies, build options, processes, layers); processes and layers can be restricted with `exec-env`; buildpacks can declare which execution environments they support. A platform SHOULD NOT reuse layers from a build with a different execution environment.

### Project Descriptor (`project.toml`, schema 0.2)
- An optional file at the repository root with configuration "for apps, services, functions, and buildpacks"; platforms SHOULD read it to enrich the build.
- `[_]` table: `schema-version` (required), `id`, `name`, `version`, `authors`, `documentation-url`, `source-url`, `licenses`, free-form `metadata`.
- Other tables use reverse-domain names and can be versioned separately: `[io.buildpacks]` with `builder`, `include`/`exclude` paths, `group` (an explicit list of buildpacks by id+version, URI, or an **inline buildpack** script defined in the same repo), `pre.group` and `post.group` (inserted at the start or end of every detected group), and `build.env`.

## Key quotes
1. "Buildpacks analyze application source code and determine the best way to build it." (Terminology)
2. "An **order** is a list of one or more groups to be tested against application source code, so that the appropriate group for a build can be determined." (Terminology)
3. "A group will only pass detection if a valid build plan can be produced from the dependencies that all elements in the group require and provide." (Terminology, build plan)
4. "Buildpacks SHOULD adapt their behavior based on the `CNB_EXEC_ENV` environment variable during detection and build phases." (Execution Environments)
5. "A project descriptor is a file that MAY contain configuration for apps, services, functions, and buildpacks." (Project Descriptor)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Processes live in skills, the manifest only declares (ADR-0003, design rule 9) | CNB splits the same way: `project.toml` and `order.toml` only select and parameterise; detection and build logic live in buildpack executables | ✅ consistent (analogous split) |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** Copy the **detect contract** for our onboarding skills: a small, deterministic detector per ecosystem that only reads the repo and reports *pass/fail + what it provides/requires* (e.g. `provides: node-app`, `requires: postgres`), run in a fixed order with a recorded result. The model then works from that structured report instead of guessing. Unknown stacks fail detection explicitly rather than getting a wrong default.
- **(b) Declaring stacks and apps as code.** `project.toml` shows a neutral, optional, repo-level descriptor with a required schema version, reverse-domain tables for each tool, and an explicit group that overrides detection. This is a model for a per-app section in `.factory/` (or a per-app descriptor in the client repo): *detect by default, pin when detection is wrong*; `pre.group`/`post.group` map to our "always add the factory's verify/security step around whatever was detected".
- **(c) Sharing context across apps.** The requires/provides plan is a small dependency vocabulary; the same idea (app A provides an HTTP API, app B requires it) could describe cross-app relationships for a multi-app factory, resolved and checked before work starts.
- **(d) Staying stack-agnostic.** Language knowledge lives in swappable packs (buildpacks), selected by an ordered list; the core never hard-codes a language. That matches our Pack kind: language support for the factory could ship as packs of detectors + skills, chosen per repo. `CNB_EXEC_ENV=test` shows that one detection result can drive production, test and development set-ups.
- **Fit with `.factory/`:** a `Pack` could carry `detectors/<name>` alongside skills; the Factory spec would list an `order` of detector packs, and the service writes the detected group into status (never into the manifest, per our rule 1).
