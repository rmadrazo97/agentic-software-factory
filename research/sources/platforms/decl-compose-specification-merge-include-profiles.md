# The Compose Specification: application model, versionless schema, extensions (`x-`), fragments, interpolation, merge/override files, `extends`, `include`, and profiles

> **Source record**
> - **ID:** S-206
> - **Author / org:** Compose Specification project (compose-spec; originally Docker), with Docker Compose as reference implementation
> - **Type:** platform/repository (specification repository)
> - **Date:** living specification; repository HEAD read was commit `6b3a2a9` of 2026-11-17. `include` since Compose v2.20.0; `!override` since v2.24.4
> - **URL:** https://github.com/compose-spec/compose-spec (files `VISION.md`, `01-status.md`, `02-model.md`, `03-compose-file.md`, `04-version-and-name.md`, `05-services.md` §extends, `10-fragments.md`, `11-extension.md`, `12-interpolation.md`, `13-merge.md`, `14-include.md`, `15-profiles.md`, `schema/compose-spec.json`); rendered at https://compose-spec.io/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the listed files read in full except `VISION.md` (read to the reference-implementation paragraph), `05-services.md` (only the `extends` section) and the JSON Schema (header only). Docker's own docs on multiple Compose files were not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes and snippets. The compose-spec repository is Apache-2.0 licensed.

## Summary
Compose split its file format out of Docker into a vendor-neutral **specification** with a JSON Schema and a reference implementation, so that other platforms (ECS, Kompose) can implement it. Unlike Kubernetes it is **versionless**: the old `version` key is obsolete and implementations validate against the newest schema they know, with three strictness modes (default warn, strict reject, loose ignore). It is strict about unknown fields except for an explicit escape hatch: keys prefixed `x-` are ignored and serve as vendor extensions and YAML-anchor holders. Reuse comes in four layers with precise, documented semantics: YAML **fragments** (anchors/aliases), **merge of multiple files** (maps override, sequences append, with per-attribute exceptions and `!reset` / `!override` tags), **`extends`** (one service inherits another's definition, optionally from another file), and **`include`** (pull a whole sub-application with its own directory and env, conflicts warned, never merged). **Profiles** switch optional services on per environment, and **interpolation** (`${VAR:-default}`, `${VAR:?err}`) handles environment-specific values.

## Detailed notes

### Vision and status
- Goal: the simplest cloud- and platform-agnostic way to define container applications; explicitly not competing with Helm or Kubernetes YAML; other tools can build on it. Docker separated the spec from its codebase so vendors could co-own it.
- No implementation must support every attribute; support can be platform dependent. Implementations should warn on unsupported attributes. Recommended modes: **Default** (warn, ignore), **Strict** (warn, reject the file), **Loose** (ignore unsupported and unknown attributes).

### Model and file
- Services (containers), networks, volumes, configs, secrets; a **project** is one deployment of the model, named by top-level `name` and overridable so the same file can be deployed twice; platform resources are prefixed by project name and labelled `com.docker.compose.project`.
- Default file `compose.yaml` (legacy `docker-compose.yaml` accepted).
- **Version is obsolete:** `version` is informative only and triggers a warning; Compose does not select a schema by version, it uses the most recent; unknown fields (e.g. from a newer spec) produce warnings, and loose mode can ignore them. In the JSON Schema, `version` is marked `deprecated: true` with the description "declared for backward compatibility, ignored. Please remove it."

### Extensions and fragments
- Top-level or nested keys starting with `x-` are ignored by Compose; this is the only case where unknown fields are silently accepted. Used for reusable blocks and for vendor/experimental features (e.g. `x-aws-role`), compared to CSS vendor prefixes.
- YAML anchors (`&`), aliases (`*`) and merge keys (`<<:`) reuse blocks; anchors resolve before interpolation, so variables can't name anchors.

### Interpolation
- `$VAR` / `${VAR}`, with defaults `${VAR:-default}` (unset or empty) / `${VAR-default}` (unset), mandatory `${VAR:?err}` / `${VAR?err}`, nesting allowed; other shell features (e.g. `${VAR/foo/bar}`) unsupported. `$$` escapes. Unresolved variables without default produce a warning and become empty strings.
- Applied **before merge, per file**; only to values, not keys (use `KEY=value` list syntax for interpolated keys).

### Merge and override (multiple files)
- Later files override earlier ones: **mappings** merge (add missing, override conflicting), **sequences** append. Relative paths resolve from the first file's directory. Merges apply to the expanded form of short syntax.
- Exceptions: `command`, `entrypoint`, `healthcheck.test` are replaced, not appended; `ports`, `volumes`, `secrets`, `configs` merge by unique key (e.g. volume `target`).
- `!reset` (with `null` or `[]` recommended for readability) removes a value set by an earlier file; `!override` replaces an attribute wholesale, bypassing merge rules.

### `extends`
- A service can extend another service (`service` required, `file` optional for another file). Maps: main overrides referenced; sequences: referenced items first, then main; scalars: main wins.
- Restrictions: dependencies of the referenced service (volumes, networks, configs, secrets, `depends_on`, `service:` references) are **not imported automatically**; the author must declare them. Circular `extends` is an error; missing service or file is an error.

### `include`
- Declares a dependency on another Compose application: reuse, factoring a large app into separately managed sub-domains, or a dependency owned by another team.
- Each included path loads as its own model with its own project directory and `.env`; resources are then copied into the current model. **Name conflicts produce a warning and are not merged.** Included resources can be referenced directly (`depends_on: [serviceB]`). Recursive. Paths can use interpolation; mandatory variables recommended.
- Long syntax: `path` (one or several files, merged), `project_directory`, `env_file`; the local project environment overrides included defaults.

Snippet (Apache-2.0, from `14-include.md`):
```yaml
include:
  - path: ../commons/compose.yaml
    project_directory: ..
    env_file: ../another/.env
```

### Profiles
- `profiles: [test]` on services/jobs; those without profiles are always on; others only when a listed profile is active (or the service is targeted explicitly, which activates its profile). Other top-level elements are always active.
- References (`depends_on`, `extends`, `service:`) do **not** auto-enable a service disabled by profiles; Compose returns an error instead (a worked example shows an invalid model when `debug` is active without `test`).

## Key quotes
1. "Compose ignores any fields that start with `x-`, this is the sole exception where Compose silently ignores unrecognized fields." (11-extension.md)
2. "Compose doesn't use `version` to select an exact schema to validate the Compose file, but prefers the most recent schema when it's implemented." (04-version-and-name.md)
3. "Simple attributes and maps get overridden by the highest order Compose file, lists get merged by appending." (03-compose-file.md)
4. "Compose displays a warning if resource names conflict and doesn't try to merge them." (14-include.md)
5. "Interpolation applies only to YAML values, not to keys." (12-interpolation.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q24 brief: Compose offers `extends`, `include`, multiple override files, profiles, interpolation | All five exist in the spec with defined semantics; `include` since v2.20.0 | ✅ confirmed |
| (implicit) declarative systems all use `apiVersion` | Compose deliberately dropped its `version` field and validates against the newest schema, relying on additive evolution and warnings | ⚠️ counter-example: a versionless strategy also works when changes are additive |

## Relevance to our framework
**Composition, extension points and environments, Q24.** Concrete patterns to adopt:
- **Write merge semantics down, per field.** If our manifests support layering, the spec must say for each field whether it merges, appends, replaces or merges by key (e.g. `skills` merge by `name`, `gates` merge by `id`, `instructions` replace). Compose's exception list is the model.
- **`include` for sub-factories owned by other teams**, loaded in isolation and copied in, with name conflicts reported rather than merged. Good fit for "the platform team owns the security policies; the product team includes them".
- **`x-` extension keys** as the single allowed escape hatch: unknown fields are errors in strict mode, but `x-<vendor>-*` keys are preserved for harness- or client-specific settings (e.g. `x-claude-code`, `x-codex`), keeping the core schema small.
- **Profiles** for lanes or environments: agents, tools and automations tagged `profiles: [ams]` or `[human-hours]` are only active when that lane is enabled; references to a disabled component are errors, not silent activations.
- **Interpolation only for values and only from declared variables, with mandatory `${VAR:?}` for required ones** (e.g. repository URL), never for keys or structure. Prefer this narrow form over templating (S-204, S-205).
- **Strictness modes** `strict | default(warn) | loose` for the validator, matching both Compose and kubectl.
- Where Compose allows removal (`!reset`), do **not** allow it for gates and policies; safety constraints should only be strengthened by overlays.
