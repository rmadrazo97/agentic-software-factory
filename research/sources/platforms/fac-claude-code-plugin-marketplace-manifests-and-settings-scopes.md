# Claude Code: plugin manifest reference (`plugin.json`), marketplace reference (`marketplace.json`), plugin dependencies, subagent frontmatter and settings precedence

> **Source record**
> - **ID:** S-192
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform/repository (product docs)
> - **Date:** undated docs, current as retrieved
> - **URL:** https://code.claude.com/docs/en/plugins-reference (plugin manifest reference) + https://code.claude.com/docs/en/plugins/marketplace-reference + https://code.claude.com/docs/en/plugins/dependencies + https://code.claude.com/docs/en/sub-agents + https://code.claude.com/docs/en/settings (all fetched as Markdown via the `.md` suffix)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: plugin manifest reference read through "Dependencies" (fields table, validation, name rules, version); marketplace reference read through plugin sources (top-level fields, entries, strict mode, source types, pinning); dependencies page read through cross-marketplace rules; subagent frontmatter table and scope table read; settings precedence and list-merge sections read. Not read: path rules, `userConfig`, channels, loading/update reference, hooks reference, skills frontmatter page in depth, managed-settings page.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (copyrighted product docs); a few lines of example JSON paraphrased or quoted.

## Summary
Claude Code's packaging layer (S-095 lists it; this record goes into the schemas) has three declarative files. A **plugin** is a directory with an optional `.claude-plugin/plugin.json` (only `name` is required; components are found by **convention** in `skills/`, `agents/`, `commands/`, `hooks/hooks.json`, `.mcp.json`, and paths can be overridden). A **marketplace** is a `.claude-plugin/marketplace.json` catalog (`name`, `owner`, `plugins[]`) whose entries say where to fetch each plugin (relative path, `github`, `url`, `git-subdir`, `npm`, `archive`, `command`) and can pin `ref` + `sha`. Plugins declare **dependencies with semver ranges** that resolve against git tags, and a plugin consisting only of `dependencies` is a **bundle**. Subagents are Markdown files with a strict, documented frontmatter table, and settings come from five scopes with a fixed precedence where **lists merge** rather than override. Validation is a CLI (`claude plugin validate`, `--strict` for CI).

## Detailed notes

### `plugin.json`
- Location `.claude-plugin/plugin.json`; every other file sits at the plugin root. Manifest is optional; without it the components in the standard layout load and the name comes from the marketplace entry or directory.
- Fields: `$schema` (editor only), `name` (required, kebab-case; namespaces every component, e.g. `deploy-tools:reviewer`), `displayName`, `version`, `description`, `author`, `homepage`, `repository`, `license` (SPDX), `keywords`, `metadata` (free-form, unread), directory-listing fields, `defaultEnabled`, `engines` (`{"claude-code": ">=2.1.400"}` semver range), `dependencies`, `network.hosts` (informational, doesn't allow/block), `userConfig` (prompted values, `sensitive` flag), `channels`, component keys `skills`, `commands`, `agents`, `hooks`, `mcpServers`, `lspServers`, `outputStyles`, `workflows`, and `experimental` (`themes`, `monitors`, `evals`).
- Components can be **inline** (e.g. a command with `content`, an MCP server object) or **paths** relative to the plugin root; some keys add to the default scan (`skills`), others replace it (`commands`, `agents`, `outputStyles`). `${CLAUDE_PLUGIN_ROOT}` and `${user_config.KEY}` are substitution variables.
- `version` is not checked against semver; setting it **pins users to that version until it changes**.
- Unknown top-level keys are stripped with a warning; unknown keys inside strict objects (`userConfig` options, `channels`, `lspServers`, `monitors`) are errors. `claude plugin validate` is "the authoritative check"; `--strict` turns warnings into failures. It also checks MCP entries (undeclared `${user_config.*}` references, invalid URLs; warns on plain-HTTP non-loopback hosts and literal-looking credentials in headers). Names that impersonate Anthropic's own plugins are errors.

### `marketplace.json`
- Location `.claude-plugin/marketplace.json`; required `name`, `owner`, `plugins`. Optional `description`, `version`, `metadata.pluginRoot` (base dir for bare plugin names), `forceRemoveDeletedPlugins`, `allowCrossMarketplaceDependenciesOn`, `renames` (old→new plugin name, or `null` for removed).
- Unknown keys are ignored at load ("a typo loads silently") but flagged by `claude plugin validate`. Each entry is validated on its own; one bad entry doesn't fail the catalog. Long list of reserved/impersonation-proof marketplace names.
- Entry fields: `name`, `source` (required), plus any `plugin.json` field, `category`, `tags`, `strict`, `relevance`, `dependencies`, `engines`, `defaultEnabled`, `displayName`, `headers`/`headersHelper` for archive downloads.
- **Entry vs. `plugin.json`:** without `plugin.json` the entry *is* the manifest. With it, `strict: true` (default) makes `plugin.json` authoritative and appends the entry's component fields (hooks replace per event); `strict: false` makes any component field in the entry a load-time conflict. Display fields set on the entry win in listings.
- **Plugin source types:** relative path (`./plugins/x`, no `..`), `github` (`repo`, `ref`, `sha`), `url` (any git URL), `git-subdir` (sparse partial clone of one directory of a monorepo), `npm` (`package`, `version`, `registry`; install scripts not run), `archive` (`url`, `sha256`), `command` (a command prints a directory). `sha` is a full 40-char commit; with `ref` + `sha`, the SHA is checked out.

### Dependencies and bundles
- `dependencies` entries: `"name"`, `"name@marketplace"` or `{name, version, marketplace}`; `version` is a semver range (`~2.1.0`, `^2.0`) resolved to the **highest git tag** that satisfies it, so maintainers must tag releases. Without a constraint a dependency follows whatever its marketplace publishes.
- A plugin with only `name` + `dependencies` is a valid **bundle** ("backend-standard"); admins can push it org-wide through `enabledPlugins` in managed settings.
- Cross-marketplace dependencies are refused unless the root marketplace allowlists the target marketplace.

### Subagent files (`.claude/agents/*.md`)
- Markdown + YAML frontmatter; scope order: managed, `--agents` CLI JSON, project `.claude/agents/`, user `~/.claude/agents/`, plugin `agents/` (lowest). Identity comes from the `name` field, not the path; the closest nested project definition wins.
- Fields: `name`, `description` (required), `tools`, `disallowedTools`, `model`, `permissionMode`, `maxTurns`, `autoCompactWindow`, `skills` (preloaded by name), `mcpServers` (name reference or inline), `hooks`, `memory`, `background`, `omitClaudeMd`, `effort`, `isolation: worktree`, `color`, `initialPrompt`, `experimental`. Unknown fields are ignored silently (visible only in debug logs).
- For security, plugin-shipped subagents ignore `hooks`, `mcpServers` and `permissionMode`.

### Settings scopes
- Precedence, highest first: managed (file, MDM or server-managed), command line, project local, shared project, user. Managed keys can't be overridden.
- **Lists merge** across files (e.g. `permissions.allow`), with documented exceptions for model lists. Project `permissions.allow`, `extraKnownMarketplaces` and most `env` apply only after the folder is trusted; `deny`/`ask` apply immediately.

## Key quotes
1. "`claude plugin validate` is the authoritative check for a manifest." (Plugin manifest reference, Validate the manifest)
2. "Setting it keeps users on that version until you change it" (Fields table, `version`)
3. "Claude Code ignores an unknown top-level key or plugin-entry key rather than rejecting it, so a typo loads silently." (Marketplace reference)
4. "Settings precedence, highest first: managed settings, command line, project local, shared project, user." (Settings precedence)
5. "This default prevents one marketplace from silently installing plugins from a source the user hasn't reviewed." (Plugin dependencies, cross-marketplace)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-095: plugins + marketplaces are the packaging layer (skills, hooks, subagents, MCP; namespaced `/plugin:skill`) | Confirmed; namespacing is `plugin-name:component` | ✅ confirmed |
| S-095: ship the factory as a Claude Code plugin via a private marketplace | Feasible: marketplace sources can be private git/npm/archive; bundles via `dependencies`; org deployment via managed `enabledPlugins` | ✅ supported |

## Relevance to our framework
Claude Code is one of our main "doors" (ADR-0003), so our manifests must compile into these files. Patterns to adopt:
- **Convention over configuration with optional manifest:** a package is a folder; the manifest only adds metadata or overrides default locations. Our role/skill packs can follow the same convention and stay valid Claude Code plugins.
- **Catalog separate from package:** a `marketplace.json`-like index lists packages and **where to fetch them** (git + `ref` + `sha`, npm, archive+`sha256`). Our "out-of-the-box packages" should be published through such a catalog, not copied.
- **Semver ranges resolved against git tags** + **bundles = packages with only dependencies** is a clean model for our "starter factory" profiles (e.g. `factory-smb-standard`).
- **Two validation strictness levels** (warn on unknown top-level keys, error inside strict objects; `--strict` in CI). We should be strict by default since our users are agents that typo.
- **Scope precedence with list merging and a non-overridable managed tier** is the model for client/org/team/repo layering of policies; managed = what the consultancy or client admin enforces.
- Security lesson: package-shipped agent definitions can't widen permissions or add hooks/MCP servers. Our manifest packages should be subject to the same rule.
