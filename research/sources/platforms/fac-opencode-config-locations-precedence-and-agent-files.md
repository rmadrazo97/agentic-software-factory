# OpenCode docs: "Config" and "Agents" (V2)

> **Source record**
> - **ID:** S-199
> - **Author / org:** Anomaly (OpenCode)
> - **Type:** platform/repository (product docs)
> - **Date:** undated docs, current as retrieved (V2 docs)
> - **URL:** https://opencode.ai/docs/config/ + https://opencode.ai/docs/agents/ (schema: https://opencode.ai/config.json)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both pages fetched as HTML and converted to text; Config read through format, locations and precedence, schema, permissions, policies, agents, skills, commands, instructions, references and variables; Agents read through locations, formats, modes, built-ins and merging. The `config.json` schema itself and the policies/permissions guides were not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (docs site; license of the docs not checked), a few lines of example JSONC.

## Summary
S-097 covered OpenCode's server, plugins and policies; this record focuses on how its configuration is **declared, located, layered and referenced**. Config is a single JSON/JSONC file (`opencode.json(c)`) validated by a published JSON Schema via `$schema`. Files are discovered from **managed/system, global, every directory from the filesystem root down to the working directory, and `.opencode/` folders**, and merged with a documented precedence; managed settings win and **policies** (not settings) are the way to *restrict*. Agents can be defined inline under `agents` or as **Markdown files with frontmatter** (`.opencode/agents/<name>.md`, body = system prompt), where the subfolder becomes part of the agent ID. External content is referenced with `{file:path}` and `{env:VAR}` substitutions, `instructions` (paths, globs, URLs), `skills` (directories or `.well-known/skills/` URLs) and named `references` (local paths or git repositories).

## Detailed notes

### Locations and precedence
- System/managed directory (`/etc/opencode`, `/Library/Application Support/opencode`, `%ProgramData%\opencode`) holding `opencode.json(c)` plus `agents/`, `commands/`, `skills/`, `plugins/` for every user; on macOS also MDM-managed preferences (`ai.opencode.managed`), which override the system directory.
- Global `~/.config/opencode/opencode.json(c)`; project `opencode.json(c)` or `.opencode/opencode.json(c)`.
- Discovery walks from the current directory to the root; direct `opencode.json(c)` files merge from farthest to closest, then `.opencode/` files in the same order (so any `.opencode` config beats any direct one). Worked example order (lowest→highest): global, repo, package, system. Non-conflicting settings are preserved.
- "Settings alone cannot stop users from adding providers, MCP servers, agents, or plugins": restrictions go in `policies` (ordered `action`/`resource`/`effect` statements, evaluated in reverse order across global and project files; system policies outrank all).

### Schema and fields
- `$schema: https://opencode.ai/config.json` for editor validation; "the schema as the source of truth". Keys shown include `model` (`provider/model`, agents may add `#variant`), `default_agent`, `permissions` (ordered `action`/`resource`/`effect` rules), `policies`, `agents`, `skills`, `commands` (named prompt templates), `instructions`, `references`, `providers`, `mcp`, `plugins`, `snapshots`, `watcher`, `formatter`, `compaction`, `warming`, `experimental`.

### Agents
- File-based: `~/.config/opencode/agents/<name>.md` or `.opencode/agents/<name>.md`; `.opencode/agents/team/reviewer.md` gets the ID `team/reviewer`. Frontmatter takes the same fields as an `agents` config entry; the body is the system prompt. V1 frontmatter fields are deprecated.
- Fields: `description`, `mode` (`primary` default, `subagent`, `all`), `model`, `system`, `permissions`, `steps`, `hidden`, `color`, `disabled`, `request`.
- Built-ins `build`, `plan`, `general`, `explore` can be overridden by defining the same ID.
- **Merging:** agent definitions merge in configuration order; later scalars replace earlier ones, request maps merge by key, **permission rules append**; global permissions apply before agent-specific rules so agent rules can refine them.

### References to external content
- `{env:VARIABLE}` and `{file:path}` substitution inside JSON strings (relative to the config file, absolute, or `~/`); missing values become empty strings.
- `instructions`: files, globs or HTTP(S) URLs loaded alongside discovered `AGENTS.md`.
- `skills`: extra directories or URLs such as `https://example.com/.well-known/skills/`.
- `references`: named supporting context, either `{path, description}` or `{repository, branch}`.

### Example (a few lines from the docs)
```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "agents": {
    "reviewer": {"mode": "subagent",
      "permissions": [{"action": "edit", "resource": "*", "effect": "deny"}]}
  },
  "skills": ["./team-skills", "https://example.com/.well-known/skills/"]
}
```

## Key quotes
1. "Managed settings have the highest precedence, so users and projects cannot override the values they set" (Config, Locations)
2. "Settings alone cannot stop users from adding providers, MCP servers, agents, or plugins; use policies in managed configuration to enforce restrictions." (Config, Locations)
3. "Use the schema as the source of truth for available fields, accepted values, and nested configuration shapes." (Config, Schema)
4. "Agent definitions merge in configuration order." (Agents, Merging)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-097: managed sources outrank user/project config; policies only restrict | Confirmed, with the full directory-walk precedence documented | ✅ confirmed |

## Relevance to our framework
Patterns to adopt for our manifest layering:
- **Separate "settings" (overridable defaults) from "policies" (restrictions)**, with different merge rules: settings layer closest-wins, policies can only be added or tightened by higher scopes. Same conclusion as APM (S-198) and Claude Code managed settings (S-192); we should make this split explicit in our kinds.
- **Directory-walk discovery** (monorepo package config overrides repo config) is useful for monorepo clients; document the order precisely, as OpenCode does; its docs advise using one form (direct file or `.opencode/`) per directory tree because every `.opencode` config beats every direct one.
- **One schema for inline and file-based agents** (frontmatter fields = config entry fields; body = prompt), with path-derived IDs: the same shape as Warp and Claude Code, so it should be ours.
- **Typed references for external content** (`instructions` globs/URLs, `skills` URLs via `.well-known`, named `references` to repos) rather than copying content into the manifest. Note that unpinned URLs and branches are not reproducible; we should require refs to be locked (S-198).
- Silent empty-string substitution for missing `{env:}`/`{file:}` is a bad default for factory manifests; fail validation instead.
