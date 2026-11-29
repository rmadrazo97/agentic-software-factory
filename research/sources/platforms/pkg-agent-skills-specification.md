# Agent Skills specification (agentskills.io) and the client implementation guide

> **Source record**
> - **ID:** S-210
> - **Author / org:** Agent Skills open-format project (repository `agentskills/agentskills`; spec originally from Anthropic)
> - **Type:** platform/repository (specification docs + reference library)
> - **Date:** unknown (spec page undated; repository HEAD commit 2026-11-04)
> - **URL:** https://agentskills.io/specification (source: https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx; also docs/client-implementation/adding-skills-support.mdx and skills-ref/README.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (spec and reference-library README read in full from a shallow clone; client implementation guide read for the discovery, precedence and trust sections)
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only. Repository code is Apache-2.0 and documentation is CC-BY-4.0; short field names and a few lines of example frontmatter are reproduced with attribution.

## Summary
The Agent Skills spec defines a skill as a directory with a required `SKILL.md` (YAML frontmatter + Markdown body) and optional `scripts/`, `references/` and `assets/` folders. Only `name` and `description` are required; `license`, `compatibility`, `metadata` and an experimental `allowed-tools` are optional. The spec deliberately has **no version field and no packaging or registry format**: versioning is left to `metadata` (e.g. `version: "1.0"`) and to whatever installer or marketplace distributes the folder. A reference library (`skills-ref`) validates frontmatter and naming. A separate client guide sets discovery conventions (`.agents/skills/` at project and user scope), precedence (project overrides user) and trust gating for project-level skills.

## Detailed notes

### Directory structure
- `skill-name/SKILL.md` required; `scripts/` (executable code), `references/` (docs loaded on demand), `assets/` (templates, images, data files such as schemas) optional; any other files allowed.
- File references from `SKILL.md` use relative paths from the skill root and should stay **one level deep** (avoid nested reference chains).

### Frontmatter fields
| Field | Required | Constraint (paraphrased) |
|---|---|---|
| `name` | yes | 1-64 chars, lowercase `a-z0-9` and hyphens, no leading/trailing or doubled hyphen, **must match the parent directory name** |
| `description` | yes | 1-1024 chars; what the skill does **and when to use it**, with trigger keywords |
| `license` | no | licence name or a bundled licence file reference |
| `compatibility` | no | 1-500 chars; environment requirements (product, system packages, network) |
| `metadata` | no | string-to-string map for client-specific properties; keep keys reasonably unique |
| `allowed-tools` | no | space-separated pre-approved tools, e.g. `Bash(git:*) Read`; experimental, support varies |

Example given in the spec (CC-BY-4.0):
```yaml
name: pdf-processing
description: Extract PDF text, fill forms, merge files. Use when handling PDFs.
license: Apache-2.0
metadata:
  author: example-org
  version: "1.0"
```

### Progressive disclosure (why the format is shaped this way)
1. Metadata (~100 tokens): `name` + `description` loaded at startup for all skills.
2. Instructions (< 5000 tokens recommended): full body loaded on activation; keep `SKILL.md` under 500 lines.
3. Resources: files in `scripts/`, `references/`, `assets/` loaded only when needed.

### Validation
- `skills-ref validate ./my-skill` checks frontmatter validity and naming conventions; `skills-ref read-properties` emits JSON; `skills-ref to-prompt` generates the `<available_skills>` XML block. The library is labelled "demonstration purposes only", not production.

### Client implementation guide (discovery, precedence, trust)
- The spec defines what is inside a skill directory, **not where skill directories live**. Clients typically scan project-level and user-level scopes, both in a client-specific directory and in the cross-client convention `.agents/skills/` (`<project>/.agents/skills/`, `~/.agents/skills/`). Some also scan `.claude/skills/`, ancestor directories up to the git root, XDG config dirs and user-configured paths.
- Scanning bounds suggested (max depth 4-6, max ~2000 directories; optionally respect `.gitignore`).
- **Name collisions:** deterministic precedence; the universal convention is **project-level overrides user-level**; within a scope pick first- or last-found consistently and log a warning when a skill is shadowed.
- **Trust:** project-level skills come from a possibly untrusted repository; consider loading them only when the folder is marked trusted, to stop a repo silently injecting instructions.
- **Cloud/sandboxed agents:** project skills travel with the repo; user- and organisation-level skills must be provisioned from outside (clone a config repo, accept skill URLs or packages via settings, or uploads).

## Key quotes
- "A skill is a directory containing, at minimum, a `SKILL.md` file" (Directory structure)
- "Must match the parent directory name" (`name` field)
- "Keep file references one level deep from `SKILL.md`." (File references)
- "The universal convention across existing implementations: **project-level skills override user-level skills.**" (client guide, name collisions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003: we ship skill packs for the major tools | The spec gives a portable folder format and the `.agents/skills/` convention lets one install serve several clients | ✅ confirmed (format exists; distribution is out of scope of the spec) |
| Skills carry versions | No `version` field in the spec; only `metadata.version` by convention | ⚠️ differs: version must come from our package/lock layer |

## Relevance to our framework
- **Adopt `SKILL.md` unchanged as the leaf format for skills.** Our manifests should *reference* skill directories, never re-describe them. A factory `Skill` reference only needs a source + pin; name/description stay in the `SKILL.md`.
- **Version lives outside the skill.** Since the spec has no version field, our package wrapper (or lockfile) must carry version and integrity, e.g.:
  ```yaml
  skills:
    - name: code-review            # must equal folder name (spec rule)
      source: git+https://github.com/acme/factory-skills//skills/code-review
      ref: v1.4.0
  ```
- **Layout:** install resolved skills into `.agents/skills/<name>/` so every client (Claude Code, Codex, Cursor, Copilot) sees them; keep factory-only extras in a namespaced `metadata` key (e.g. `metadata: {factory.acme/tier: "2"}`) rather than inventing top-level frontmatter fields.
- **Overlays/precedence:** reuse the "project overrides user" rule as our base-vs-overlay rule (org pack < team pack < repo), with a logged warning on shadowing.
- **Validation:** run `skills-ref validate` (or an equivalent JSON Schema of the frontmatter) in CI and pre-commit; add our own checks for `metadata` keys. Gate project-level skills on trust for unattended runners (Q17 prompt-injection surface).
