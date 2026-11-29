# APM (Agent Package Manager): `apm.yml` manifest schema, `apm.lock.yaml` lockfile spec and `apm-policy.yml` policy schema

> **Source record**
> - **ID:** S-198
> - **Author / org:** Microsoft (repository `microsoft/apm`, "open-source, community-driven")
> - **Type:** platform/repository (CLI + specifications in the repository)
> - **Date:** repository at commit `bc0380d` (2026-11-26); spec pages marked "Working Draft"
> - **URL:** https://github.com/microsoft/apm (README; `docs/src/content/docs/reference/manifest-schema.md`, `lockfile-spec.md`, `policy-schema.md`); published at https://microsoft.github.io/apm/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README (intro and "three promises"), manifest schema §1–§2 and §4.1 (dependency string/object forms), lockfile spec intro/purpose/location, policy schema inheritance, merge rules and complete example read. Not read: the OpenAPM v0.1 normative spec, manifest §3/§4.2–§7 in detail, lockfile field tables, the CLI reference.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** repository is Apache-2.0; notes plus short snippets.

## Summary
APM is a **dependency manager for agent primitives** (skills, instructions, prompts, agents, hooks, plugins, MCP and LSP servers) across harnesses (GitHub Copilot, Claude Code, Cursor, OpenCode, Codex, Gemini CLI, Windsurf, Kiro, Grok Build). It works like `package.json` + `package-lock.json`: `apm.yml` declares intent (`name`, `version`, `targets`, `dependencies.apm`, `dependencies.mcp`, …), `apm install` writes each primitive **in every target harness's native format** and records the exact commit plus a SHA-256 per package and per deployed file in `apm.lock.yaml`; `apm install --frozen` replays the lock, and `apm audit --ci` detects drift. An organisation-level **`apm-policy.yml`** (allow/deny sources, MCP servers, executables; warn or block) inherits via `extends:` with a "tighten, never loosen" merge rule. Packages come from git (any host) with no registry required; marketplaces (including Claude Code's) are supported.

## Detailed notes

### `apm.yml` (manifest schema, Working Draft)
- RFC 2119 conformance language; a conforming manifest is a YAML 1.2 mapping. Required at parse time: `name`, `version`. Optional: `$schema` (contract selector; omission = current working draft; unknown schema identities **fail closed**), `description`, `author`, `license`, `targets` (harness enum), `type`, `scripts`, `includes`, `registries`, `default_host`, `dependencies` / `devDependencies` (`apm`, `mcp`, `lsp` lists), `compilation`, `policy`, `marketplace` (authoring block for `apm pack`), `marketplaces`, `replace` (candidate), `executables` (allow/deny maps keyed by package with `sha256:` fingerprints for hooks, MCP servers and plugin roots; written by `apm approve`), `lifecycle`, and vendor extensions `x-*`.
- Strictness: duplicate top-level keys and **YAML anchors/aliases are refused**; unknown top-level keys are preserved by writers; `x-` keys kept, others warned.
- Dependency string grammar: `[host[:port]/]owner/repo[/virtual_path][#ref]`, full git URLs (HTTPS/SSH), or local paths (`./`, `../`; development only). `ref` = branch, tag or SHA; the lockfile pins the commit regardless. **Virtual packages** select a subdirectory or a single file inside a repo (e.g. one skill or one `.prompt.md`). Object form: `git`, `path`, `ref`, plus selectors (e.g. `skills: [deploy-to-vercel]`).
- MCP dependencies by registry name (e.g. `io.github.github/github-mcp-server`) or self-defined (command/URL), with `${VAR}` references for secrets; a server arriving transitively with its own command is held back until declared or approved.

### `apm.lock.yaml`
- Pins the full graph (including transitive manifests) to commits; records SHA-256 per package and per deployed file; commit it. Lockfile `version` values `"1"`–`"4"` depending on features. `apm_modules/` holds installed content and is gitignored by default.
- Uses: reproducibility (`--frozen`), integrity (`apm audit` detects tampering), cleanup (`apm prune` removes orphans), inspection (`apm deps why`). Export as CycloneDX/SPDX inventory.

### `apm-policy.yml`
- Top-level: `name`, `version`, `extends` (`org`, `<owner>/<repo>`, or URL; max depth 5; cycles rejected; must stay on the leaf policy's host; an unreachable parent **fails closed**), `enforcement` (`off`/`warn`/`block`), `fetch_failure`, `cache`, `dependencies` (`allow`, `deny`, `require`, `require_resolution`, `max_depth`, `require_pinned_constraint`), `mcp` (`allow`, transport allowlist, `self_defined`, `trust_transitive`), `compilation` (allowed targets), `manifest` (`required_fields`, `scripts`, allowed `content_types`, `require_explicit_includes`), `unmanaged_files`, `security`, `executables`, `registry_source`, `marketplace`, `bin_deploy`.
- Merge rules: stricter enforcement wins; `allow` lists intersect; `deny`/`require` lists union and a child can't drop parent entries; boolean hardening flags are logical OR; numeric limits take the minimum. Enforced in CI via a required `apm audit --ci` check; policy starts in warn mode.

### Example (Apache-2.0, README)
```yaml
name: your-project
version: 1.0.0
targets: [copilot, claude]
dependencies:
  apm:
    - git: vercel-labs/agent-skills
      skills:
        - deploy-to-vercel
  mcp:
    - name: io.github.github/github-mcp-server
      transport: http
```

## Key quotes
1. "Portable by manifest. Verified by lockfile. Governed by policy." (README)
2. "A lockfile records what arrived, not that it can be trusted" (README, Verified by lockfile)
3. "A child can add restrictions but never remove a parent's." (Policy schema, Merge rules)
4. "APM governs what gets installed; your harness governs what runs. Policy is not a sandbox." (README, Governed by policy)
5. "If any parent is unreachable, the chain is incomplete and enforcement fails closed." (Policy schema, Inheritance)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003: "we ship skill packs and AGENTS.md for the major tools" | APM already installs one declared set of skills/plugins/MCP servers into each harness's native format, with a lockfile | ✅ consistent; a candidate tool to reuse rather than build |

## Relevance to our framework
APM is the closest existing answer to "out-of-the-box packages that can be installed and pinned" across the tools our clients already use, and it fits the thin-layer goal (ADR-0003): we could **declare** packages and let APM (or the same design) do installation. Patterns to adopt:
- **Manifest + lockfile split:** intent in the manifest (refs, ranges), resolved commits and per-file hashes in a committed lock; `--frozen` in CI; drift audit as a required PR check.
- **Compile to native harness formats** from one declaration (`targets: [copilot, claude, codex, …]`), which is exactly how our doors stay tool-agnostic.
- **Virtual packages** (a subdirectory or single file of a repo) avoid forcing authors to restructure repos into packages.
- **Executables need explicit approval with content fingerprints** (hooks, MCP commands); transitive executables are held back. Apply this to anything in our packages that runs code.
- **Policy inheritance that can only tighten** (allow = intersection, deny = union, fail closed on missing parent, host-pinned `extends`) is the right merge model for consultancy baseline → client → team policies, and differs deliberately from normal config overlays (which can loosen).
- **Spec hygiene:** RFC 2119 wording, `$schema` as contract selector that fails closed for unknown versions, no YAML anchors, `x-` extension keys. Copy these into our manifest spec.
