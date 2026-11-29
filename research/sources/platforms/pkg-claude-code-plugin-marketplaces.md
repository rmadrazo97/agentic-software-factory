# Claude Code plugin marketplaces: marketplace.json, plugin sources, versions and pinning

> **Source record**
> - **ID:** S-213
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform/repository (product docs)
> - **Date:** unknown (docs current as retrieved)
> - **URL:** https://code.claude.com/docs/en/plugin-marketplaces (+ https://code.claude.com/docs/en/plugins/marketplace-reference, https://code.claude.com/docs/en/plugins/host-marketplace)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the three pages fetched as Markdown; plugin-sources, strict mode, validation, release/pin and release-channel sections read in full; org-policy, dependencies and loading-reference pages linked from them not read
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (copyrighted product docs)

## Summary
A Claude Code marketplace is a git repo (or URL) with a `marketplace.json` catalog whose entries point to plugins (bundles of skills, commands, agents, hooks, MCP servers) via typed **sources**: relative path, `github`, `url`, `git-subdir`, `npm`, `archive` (with `sha256`) or `command`. Git-based sources accept `ref` and a full 40-char `sha`; archives can be pinned by digest. Updates are driven by a computed **version** (from `plugin.json`, else the entry, else the commit SHA), and admins can register marketplaces, enable plugins, set auto-update and allowlist marketplaces through **managed settings**. `claude plugin validate` lints catalogs and manifests. Kept short because Claude Code is already covered by S-095 and the manifest/marketplace field reference by S-192; this record adds the hosting guide (releases, holding users on a version, release channels, auto-update, org rollout).

## Detailed notes
- **Install id** is `<entry-name>@<marketplace>`; it is the key written under `enabledPlugins` in settings. Entry name and the plugin's manifest name should match. Official marketplace names (e.g. `claude-plugins-official`) are reserved.
- **Plugin source types and pin fields:** `github` (`repo`, `ref`, `sha`), `url` (`url`, `ref`, `sha`), `git-subdir` (`url`, `path`, `ref`, `sha`, sparse checkout), `npm` (`package`, `version` = exact, range or dist-tag; unpacked **without running install scripts**), `archive` (`url`, `sha256`; a mismatching download is refused), `command` (a local command prints a directory; users must accept the exact command, and a changed command must be re-accepted).
- When both `ref` and `sha` are set, the `sha` is checked out, so installs survive a deleted tag as long as the commit is reachable.
- **Pinning the catalog itself:** set the marketplace `ref` to a full commit SHA so refreshes and auto-updates cannot move users off a reviewed commit; entries with their own remote sources must be pinned separately (`sha`).
- **Strict mode:** with `strict: true` (default) the plugin's own `plugin.json` is the authority and the entry's component fields are appended; with `strict: false` any overlap is a load-failing conflict.
- **Versions and updates:** users get a new copy only when the computed version changes. Either bump `version` every release or omit it so the commit SHA is the version; setting it in both `plugin.json` and the entry triggers a validator warning (`plugin.json` wins). `engines: {"claude-code": ">=2.1.400"}` declares host compatibility as a semver range.
- **Release channels:** two catalogs with different `name`s (e.g. `stable-tools`, `latest-tools`) pointing to different refs; admins can assign channels to groups via `extraKnownMarketplaces`.
- **Dependencies:** entries may depend on other plugins with semver ranges resolved against `<plugin>--v<version>` git tags; cross-marketplace dependencies need an explicit allowlist (`allowCrossMarketplaceDependenciesOn`).
- **Org control:** managed settings `extraKnownMarketplaces`, `enabledPlugins`, `autoUpdate`, `strictKnownMarketplaces` (marketplace allowlist), `disableCommandPluginSources`; background auto-update is off by default.
- **Validation:** run `claude plugin validate ./my-marketplace` after every edit; it reports naming errors, duplicate plugin names, invalid `engines` ranges, archive `headersHelper` without `sha256` (warning), version conflicts between entry and manifest. Installation catches problems validation cannot (reserved names, fetch failures).

## Key quotes
- "To keep refreshes and auto-updates from moving a `github` or `git` marketplace off a commit you've reviewed, set `ref` to that commit's full SHA" (marketplace reference)
- "Updates are detected by comparing versions, so a ref that moves without a version change leaves users on the cached copy." (host-marketplace, release channels)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003: we ship skill packs for the major tools | Claude Code plugins/marketplaces are the native channel for skills + agents + hooks + MCP config, with org-managed enablement | ✅ confirmed |

## Relevance to our framework
- **Typed source with optional integrity field** is the right shape for every reference in our manifests: `{source: github, repo, ref, sha}` / `{source: npm, package, version}` / `{source: archive, url, sha256}`. Validation should warn when a remote source has no immutable pin.
- **Two-level pinning:** pin the catalog (registry index) *and* each entry; a pinned index does not pin entries that have their own remote sources.
- **Channels as separate catalogs** (`stable` / `latest`) rather than floating tags inside one catalog.
- **Base vs overlay authority (strict mode):** pick one authority per field when a package manifest and a catalog entry both declare components, and fail loudly on conflicts.
- **Distribution door:** publish our factory skill pack as a Claude Code marketplace in addition to `.agents/skills/` so admins can enable it org-wide via managed settings.
