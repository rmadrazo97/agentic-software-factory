# GitHub Agentic Workflows: frontmatter reference, Imports (`imports:`, `import-schema`), and the `aw.yml` package manifest

> **Source record**
> - **ID:** S-191
> - **Author / org:** GitHub (GitHub Next), repository `github/gh-aw`
> - **Type:** platform/repository (docs in the repository)
> - **Date:** repository at commit `74a6d28` (2026-11-29); docs undated
> - **URL:** https://github.com/github/gh-aw (docs source `docs/src/content/docs/reference/imports.md`, `aw-yml-package-manifest.md`, `frontmatter.md`; published at https://github.github.com/gh-aw/reference/imports/ and …/aw-yml-package-manifest/); example workflow `.github/workflows/ab-testing-advisor.md`; JSON Schemas in `pkg/parser/schemas/`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: `imports.md` (first ~400 of 603 lines), `aw-yml-package-manifest.md` (full), and the `skills:`, `plugins:`, `strict:`, `source:`/`redirect:` sections of `frontmatter.md` read; one example workflow read. Not read: the normative package-management spec page, `compilation-process.md` beyond a grep, the JSON Schema files' contents.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** repository is MIT-licensed (Copyright GitHub, Inc.); notes plus short snippets.

## Summary
GitHub Agentic Workflows (`gh aw`, see S-041) define an agent job as a **Markdown file with YAML frontmatter** that is **compiled** into a GitHub Actions `.lock.yml`. Beyond what S-041 recorded, gh-aw has a mature **composition system**: frontmatter `imports:` of shared components (files without an `on:` trigger), **typed parameters** via `import-schema` + `uses`/`with`, cross-repo imports pinned with `@ref` and cached by SHA, field-by-field **merge semantics**, and an **`aw.yml` package manifest** that makes a folder of workflows, agents and skills installable with `gh aw add` and updatable with three-way merges via `source:`/`source-sha`. Skills and Agent Plugins referenced in frontmatter are **SHA-pinned at compile time**. This is the most complete "compile declarative agent config into an existing runtime" design found so far.

## Detailed notes

### Workflow file shape
- One `.md` per workflow under `.github/workflows/`; frontmatter keys include `on`, `permissions`, `engine` (`copilot`, `claude`, `codex`, …), `model` (can be a router such as `router/balanced`), `network.allowed`, `imports`, `tools`, `mcp-servers`, `safe-outputs`, `skills`, `plugins`, `max-daily-ai-credits`, `strict`, `source`, `redirect`, `metadata`, and more. The body is the natural-language prompt.
- `gh aw compile` validates, runs built-in AST lint rules (error findings fail compilation), and writes the `.lock.yml`. Imported files are tracked in lock-file headers; changes to nested imports invalidate the importing workflow's lock (hash check at activation).
- `strict: true` is the default; workflows compiled with `strict: false` refuse to run on public repositories; a repo-level `.github/workflows/aw.json` with `"strict": true` forbids opting out.

### Imports and shared components
- Files with no `on:` are **shared components**: validated, importable, never compiled standalone. They may set only an allowlisted set of fields (`tools`, `mcp-servers`, `network`, `permissions`, `safe-outputs`, `runtimes`, `runs-on`, `plugins`, `env`, `steps`, `jobs`, `checkout`, …). Other fields produce warnings and are ignored.
- **Path resolution:** relative to the importing workflow's directory; `.github/…` or `/…` from repo root (absolute must stay inside `.github/` or `.agents/`); `owner/repo/path@ref` fetched at compile time (tag, branch or SHA), cached by commit SHA in `.github/aw/imports/`.
- Extras: `#Section` imports one Markdown section; trailing `?` makes an import optional; `{{#runtime-import path}}` injects a local file into the body at runtime (local only, never network); a workflow may import **one** agent file from `.github/agents/`; built-in connector declarations via `connector:linear`.
- **Single-import rule:** a file appears at most once in the import graph; identical `with` values dedupe, different ones are a compile error.
- **Typed parameters:** a shared file declares `import-schema` (types `string`, `number`, `integer`, `boolean`, `choice`, `array`, `object`, with `required`, `default`, bounds); callers pass `with`; values are substituted as `${{ github.aw.import-inputs.<key> }}` in frontmatter and body; unknown keys are compile errors. Conditional imports are not supported.

### Merge semantics (per field)
- `tools`: deep merge, `allowed` arrays concatenated and deduped; `mcp-servers`: imported servers override same-named main servers, first wins across imports; `network.allowed`: union; **`permissions`: validated, not merged** (main must already declare every imported permission at sufficient level); `safe-outputs`: each type defined once, main overrides; `runtimes`, `runs-on`, `github-app`: main wins; `plugins`: union, compatible semver ranges resolve to highest, incompatible majors fail; `env`: main wins, duplicate keys across imports fail; `steps`/`pre-agent-steps` prepended in dependency order, `post-steps` appended; circular imports fail.

### Pinning skills and plugins
- `skills:` entries `owner/repo/skill/path@<ref>`; non-SHA refs are rewritten to commit SHAs at compile time (warning if unresolvable); an omitted ref warns. Object form adds per-skill `github-token` or `github-app` for private repos.
- `plugins:` (experimental) entries `owner/repo[/path]@ref`, ref required; compilation resolves to SHAs and fails on unresolvable refs. The engine installs them natively (Copilot `copilot plugin install`, Claude Code `--plugin-dir`, Codex local marketplace).

### `aw.yml` package manifest
- Package = folder containing `aw.yml` + required `README.md`. Fields: `manifest-version` (`"1"`), `min-version` (minimum `gh aw`), `name` (required), `emoji`/`icon`, `description`, `private` (refuses install), `experimental` (warns), `includes` (workflow, skill and agent paths, `/*` wildcards, nested `aw.yml` manifests, or `{source, destination, kind}` mappings), `resources` (copied to an allowlist: issue templates, `CODEOWNERS`, `.github/aw/`, helper scripts), and experimental `config` (setup actions such as `repo-label`).
- Nested manifests are combined recursively (cycles and destination clashes rejected); metadata and `config` come only from the top-level manifest. Source→destination mappings keep payload workflows inert in the distribution repo.
- Installed files are tracked in `.github/aw/packages/*.json` with ownership metadata and hashes; when the last workflow of a package is removed, unchanged package-owned files are deleted and locally modified ones kept.
- Workflows record `source: owner/repo/path@ref` (+ `source-sha`), used by `gh aw update` for **three-way merges**; `redirect:` lets an upstream move a workflow and have consumers follow it.

### Short example (MIT, from `imports.md`)
```yaml
imports:
  - uses: shared/deploy.md
    with:
      region: us-east-1
      environment: staging
  - acme-org/shared-workflows/shared/reporting.md@v2.1.0
```

## Key quotes
1. "Files without a trigger event are shared workflow components." (Imports, Shared Workflow Components)
2. "A file can appear at most once in an import graph." (Imports, Single-import constraint)
3. "Compilation resolves branches and tags to commit SHAs and fails on unresolvable refs, so generated workflows never install from a moving ref." (Frontmatter, Agent Plugins)
4. "metadata and `config` continue to come from the top-level manifest." (Package Manifest, Imported manifests)
5. "Recorded hashes detect local modifications; they do not authorize deletion outside the repository." (Package Manifest, Resources)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-041: `gh aw compile` validates Markdown workflows and emits `.lock.yml` | Confirmed, plus lint rules, import hashing in lock headers, strict mode | ✅ confirmed |
| S-041: factory-as-code on GitHub primitives (`.github/agents`, skills, hooks, MCP, gh aw) | Confirmed; workflows can import one `.github/agents/*.md` agent file and pinned skills/plugins | ✅ confirmed |

## Relevance to our framework
Best evidence for **composition and packaging** of agent manifests. Patterns to adopt:
- **Compile, don't interpret:** our manifests can compile down to the native config of each runner (Actions lock file here, `plugin.json`/`.mcp.json` elsewhere), with the lock recording hashes of every input. This fits ADR-0003 (thin layer; existing tools do the work).
- **Shared components = manifests without a trigger**, imported by path or `owner/repo/path@ref`, with **typed parameters** (`import-schema` + `with`). This gives us Helm-style values without a template language.
- **Per-field merge table** published in the spec; **permissions are never merged in, only checked** (an import can't silently widen the importer's permissions). We should apply the same rule to tool grants and approval tiers.
- **Pin at compile time:** rewrite tags/branches to SHAs in the generated output; warn on unpinned refs.
- **Package manifest + ownership ledger:** `aw.yml` (name, min-version, includes, resources) installs into a repo and records what it wrote, enabling safe removal and **three-way-merge updates** via `source`/`source-sha`. That is the right model for shipping our "out-of-the-box factory packages" into client repos while letting clients edit them.
- Repo-level strictness switch (`aw.json` `"strict": true`) is a simple way for a client to forbid weakening validation.
