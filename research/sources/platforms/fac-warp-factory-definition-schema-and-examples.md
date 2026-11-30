# Factory definition as code (Warp Factories reference) + warp-factory-examples (schema v1alpha1)

> **Source record**
> - **ID:** S-190
> - **Author / org:** Warp (Denver Technologies, Inc.)
> - **Type:** platform/repository (product docs reference + MIT example repository)
> - **Date:** docs undated (current as retrieved); examples repo at commit `76f0f06` (2026-11-16)
> - **URL:** https://docs.warp.dev/factories/factory-as-code/ (read as Markdown via the `.md` suffix) + https://github.com/warpdotdev/warp-factory-examples + schema registry https://app.warp.dev/api/v1/factory-files/schemas
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read: the whole factory-as-code reference page; the examples repo (all `factory.yaml` files, several `agent.md`, runner, scorer and automation files, `scripts/validate_factory_files.py`, `.github/workflows/validate.yml`); the schema-registry index (JSON). The individual JSON Schema documents were not downloaded.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only for the Warp docs (copyrighted). The examples repository is MIT-licensed (Copyright 2026 Denver Technologies, Inc.); short snippets below come from it or are a few lines from the docs.

## Summary
This is the deep, field-level view of Warp's factory definition that S-044 only summarised. A factory is a directory tree whose **paths identify resources** (`agents/<name>/agent.md`, `automations/<name>/automation.md`, `runners/<name>.yaml`, `scorers/<name>/scorer.md`, `routers/`, `benchmarks/`, `webhooks/`, `skills/`) rooted at `factory.yaml`, which carries `schemaVersion: v1alpha1`. Agents and automations are **Markdown with YAML frontmatter** (frontmatter = config, body = prompt); compute, routers and webhooks are plain YAML. Inheritance is a simple two-level cascade (`agentDefaults` in `factory.yaml` → per-agent frontmatter → per-automation overrides) with field-specific merge rules. External skills are pulled in by small **reference files** that name a repo, an optional ref (tag, branch or 40-char SHA) and include/exclude globs. Validation is **server-owned**: unauthenticated JSON Schemas for editors, a validation endpoint, a `warp/factory-config` PR check, and an MIT script that deliberately has no local fallback.

## Detailed notes

### Layout and identity
- Root `factory.yaml` (required). Resource kinds by path: `agents/<name>/agent.md` (or the newer `workers/<name>/worker.md`; the two roots can't be mixed), `automations/<name>/automation.md`, `runners/<name>.yaml`, `routers/<name>.yaml`, `benchmarks/<suite>/suite.yaml` + `tasks/<task>.yaml`, `scorers/<name>/scorer.md`, `skills/` (skill folders with `SKILL.md`, or YAML reference files), `webhooks/<name>.yaml`. The **directory or file name is the resource name**; keys are case-sensitive.
- Renaming in progress: worker-named fields (`workerDefaults`, `workerRole`, `worker`, `workers`) accepted alongside legacy agent-named aliases (`agentDefaults`, `agentType`, `agent`, `agents`); setting both of a pair is an error. Schema version `v1alpha2` exists as a "compatible alias" of `v1alpha1`.
- The definition stores configuration only; execution host and run-data storage are configured separately; work items and runs live in the web app.

### `factory.yaml` top-level fields (as documented)
- Required: `schemaVersion`, `name`, and one of `agentDefaults`/`workerDefaults` (which must set exactly one of `model` or `harness`).
- Optional: `description`, `alias` (foreman @-handle), `credentialStrategy` (`EXECUTOR`/`CREATOR`), `restrictFollowupsToStarter`, `allowServiceAccountFollowups`, `automations` (factory-wide automation settings), `github` (incl. `factoryConfigChecks`, `mcpEnabled`), `codeForges`, `repositories` (list of `owner`/`name`), `benchmarkRepoSubstitutions`, `secrets`, `networkPolicy`, `mcpServers`, `cloudProviders`, `integrations` (e.g. `type: slack`), `scorerDefaults`, `selfImprovement`, and `blueprint`.
- `blueprint`: `worker` (the foreman), `start.to`, `stages.<name>` with `worker`, prose `inputs`/`outputs` ("not typed schemas"), `prompt` (inline **or** `{file: <path relative to definition root>}`), nested `start`/`stages` for groups, `gates.<name>` with `prompt`, `outputs`, optional prose `when`, and `to` (scalar or ordered list of `{stage, when}`).

### Inheritance and overrides
- `agentDefaults` fields: `model` **or** `harness` (`type: oz|claude|claude-code|codex|pi`, `model`, optional `reasoningLevel`, optional `auth: {source: managedSecret, secretName}` or `workerEnvironment`), `runner`, `environmentId`, `secrets`, `mcpServers`, `workerHost`, `computerUseModel`.
- Agent frontmatter (all optional): `description`, `agentType`/`workerRole` (`CUSTOM`, `FOREMAN`, `TRIAGE`, `SPEC`, `IMPLEMENT`, `REVIEW`, `VERIFY`), `credentialStrategy`, `spawnableBy`, `networkPolicy`, `model`/`harness`, `runner`, `environmentId`, `secrets`, `mcpServers`, `workerHost`, `computerUseModel`, `idleTimeoutMinutes`.
- Merge rules are field-specific: an agent's `harness` is a **sparse override** of the default (set `auth: null` to clear); agent `secrets` and `mcpServers` **replace** the default list/map while factory-wide `secrets`/`mcpServers` still apply; `networkPolicy` **combines** across factory and agent scope with **deny winning** at either scope.
- Automations (`automation.md`): `enabled`, `agent`/`worker` (default foreman) **or** `stage` (enter a Blueprint stage), required `triggers[]` (`provider`, `event`, optional `filter`, `schedule.cron` for `schedule/cron_fired`), and the same execution overrides as agents plus `displayName`. Body = starting prompt.

### Versioned built-ins and pinning
- `networkPolicy.extends` takes built-in policies as `<name>@<version-selector>`: exact (`warp/package-registries@1.0.0`), semver range (`warp/claude-code@^1`) or `@latest`; a list combines several. Hosts only (no URLs, ports, CIDRs, wildcards).
- **Skill reference files** (`skills/<label>.yaml` for all agents, or `agents/<name>/skills/<label>.yaml` for one): `source` (`[host:]owner/repo[@ref]` or a mapping with `owner`, `repo`, `codeForge`, `ref`), required `include` (names, paths or globs), optional `exclude`. Without a ref each run loads the latest default-branch commit; pin with a full 40-character lowercase SHA. Private source repos must also be listed in `repositories`.
- Example 09 in the repo shows the intended workflow for skill versioning: keep a baseline skill in Git history and review the update in a separate PR that touches only `skills/`.

### Runners, routers, scorers (files)
- Runner YAML (example, MIT): `description`, `instanceShape: {vcpus, memoryGb}`, `platform: {os, arch, linux: {dockerImage}}`.
- Router YAML: `type: complexity|prompt`, `default` model, `routing` (easy/medium/hard map, or ordered `{description, model}` list). The router's file name can be used anywhere a model is accepted.
- Scorer Markdown (example, MIT): frontmatter `description`, `agents`, `labels[]` (`value`, `description`, `score`), `passingScore`, `samplingRate`, `model`; body = judge instructions.

### Validation
- Unauthenticated JSON Schemas per document type (`factory.schema.json`, `agent.schema.json`, `automation.schema.json`, `scorer.schema.json`, `runner.schema.json`, `router.schema.json`, `webhook.schema.json`, `benchmark_suite*.schema.json`, `skill_reference.schema.json`, `common.schema.json`) that "reject unknown keys"; editors use `# yaml-language-server: $schema=...` (doesn't cover Markdown frontmatter). The registry index returned `current_version: v1alpha1` and lists `v1alpha1` and `v1alpha2`.
- Apply semantics: validated on save (Warp-managed) or in PRs to the production branch (GitHub-hosted, check `warp/factory-config`); the definition is **applied as one unit**, and the last valid definition stays if validation fails.
- `validate_factory_files.py` (MIT) classifies files by path, posts their bytes to `/api/v1/factory-files/validate`, refuses symlinks or files outside the root, caps the tree (256 files, 256 KiB/file, 2 MiB total), and exits 0/1/2 (valid / diagnostics / not validated). It does not check server state (model IDs, secret names, runner references), which is checked at apply time. Its docstring argues against a bundled local copy of the format because a stale copy produces "confident, wrong diagnostics".
- The examples repo CI pins `PINNED_SCHEMA_VERSION: v1alpha1`, runs a weekly drift check against the registry's `current_version`, and fails with "need a bump PR" when it moves.

### Example: the whole SDLC factory root (MIT)
```yaml
schemaVersion: v1alpha1
name: sdlc-issue-to-pr
alias: Acme
credentialStrategy: EXECUTOR
repositories:
  - owner: acme
    name: api-service
integrations:
  - type: slack
  - type: linear
agentDefaults:
  model: auto
  runner: linux-standard
```
A per-agent harness override (MIT, `03-multi-harness/agents/reviewer/agent.md` frontmatter):
```yaml
agentType: REVIEW
harness:
  type: codex
  model: gpt-5.3-codex
  reasoningLevel: high
  auth: {source: managedSecret, secretName: OPENAI_API_KEY}
```

## Key quotes
1. "Paths identify resources: `workers/reviewer/worker.md` defines a worker named `reviewer`." (Directory structure)
2. "Warp applies the definition as one unit and keeps the last valid definition if validation fails." (Validate a definition)
3. "Factory and agent allowances combine; the agent policy doesn't replace the factory policy." (networkPolicy, Factory and agent scope)
4. "Without a ref, each run loads the latest commit on the source repository's default branch." (Skills, Pin skills to a commit)
5. "Reporting that a tree could not be checked is strictly safer than reporting the wrong answer" (`validate_factory_files.py` docstring, MIT)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-044: `factory.yaml` fields include blueprint, credentialStrategy, automations, codeForges, repositories, secrets, networkPolicy, mcpServers, cloudProviders, integrations, scorerDefaults, selfImprovement, agentDefaults | All present; additionally `alias`, `restrictFollowupsToStarter`, `allowServiceAccountFollowups`, `github`, `benchmarkRepoSubstitutions`, and `workerDefaults` as the new name | ✅ confirmed (list was incomplete) |
| S-044: schema versions published as JSON Schema (`v1alpha1`) | Registry lists `v1alpha1` (current) and `v1alpha2` (compatible alias) | ✅ confirmed |
| S-044: validation via PR checks, local/CI validator, Warp Agent skill, Factory MCP | Confirmed; the local validator calls Warp's server and has no offline mode | ✅ confirmed (nuance: not offline) |

## Relevance to our framework
Direct template for **Q24** (control plane as code). Patterns to adopt:
- **File layout = resource identity.** One root manifest (`factory.yaml`) plus one file per resource in kind-named folders (`agents/<name>/agent.md`, `automations/…`, `runners/…`). Prompts live in the Markdown body of the same file, so a role is one reviewable diff. We should copy this for roles, workflows (lanes), runners and scorers.
- **`schemaVersion` on the root only**, a published JSON Schema per document type that rejects unknown keys, and a CI job that pins the schema version and fails on drift (their weekly check). We should publish our schemas and ship a validator usable offline (unlike Warp's server-only validator, since our layer is thin and client-run).
- **Defaults cascade with explicit per-field merge rules** (sparse override for harness, replace for lists, combine-with-deny-wins for network). Write the merge rule next to every field in our spec.
- **Skill references, not copies:** a tiny YAML file `{source: owner/repo@<sha>, include: [...], exclude: [...]}`; warn when unpinned. This is the right shape for referencing client or vendor skill packs.
- **Versioned built-in policy packs** referenced as `name@semver-range` (`extends: warp/package-registries@1.0.0`) is a neat model for our own out-of-the-box policies (approval tiers, egress lists).
- **Apply atomically, keep last-good.** A factory definition change is all-or-nothing, and the running factory never adopts a half-valid tree.
- Gap to fill ourselves: Warp has no templating/overlay mechanism across factories (no Kustomize-like per-client overlays), and prose `inputs`/`outputs` are untyped.
