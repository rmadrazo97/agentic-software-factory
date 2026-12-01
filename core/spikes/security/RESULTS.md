# v0.8 security spikes: DW-1, FL-1

Run 2026-12-01 (plan §8) in a scratch folder with isolated `HOME`/`XDG_CONFIG_HOME` and `--ignore-scripts`. Tools: pnpm 10.28.0 (repo pin), npm 11.19.1 (Node 24.22.3), uv 0.11.32. Age rule: 7 days. Test packages: npm `electron-to-chromium` (1.5.493 is the newest version older than 7 days; 1.5.494–1.5.496 are newer), PyPI `narwhals` (2.29.0 is older than 7 days; 2.30.0 is 1 day old).

## FL-1: release-age exceptions and precedence

**Settings that exist.**
- pnpm 10.28: `minimum-release-age` (minutes), `minimum-release-age-exclude[]` (name, glob, or `name@x.y.z || a.b.c`). The default is 0 in 10.28.
- npm 11.19: `min-release-age` (days), `before` (date), `min-release-age-exclude[]` (name or glob only).
- uv: `exclude-newer` (date or duration such as `"7 days"`, or `false`) and `exclude-newer-package = {pkg = date|duration|false}`.

**Results (exit code / version installed).**

| Case | pnpm | npm | uv |
|---|---|---|---|
| User-level age, range dependency | 1.5.493 | 1.5.493 | 2.29.0 |
| User-level age, newest version pinned | fails (`NO_MATURE_MATCHING_VERSION`) | fails (`ETARGET`) | fails |
| User-level exclusion for exactly that version | **works** (`pkg@1.5.495`); other versions still refused; a range picks it | no: `pkg@ver` does not match | no; a per-package cutoff just after its upload admits it and all older |
| User-level exclusion for the package | works | works (name or glob) | works (`pkg = false`) |
| Project file sets age to 0 | overrides (`pnpm-workspace.yaml` and project `.npmrc`) | overrides (project `.npmrc`, `before=`) | overrides (`[tool.uv] exclude-newer`) |
| Project file adds an exclusion | overrides | overrides | overrides |
| CLI flag | overrides (`--config.minimum-release-age=0`) | overrides (`--min-release-age=0`, `--before`) | overrides (`--exclude-newer false`, `--no-config`) |
| Environment variable | `npm_config_minimum_release_age=0` overrides. `pnpm_config_*` is ignored in 10.28 | `npm_config_min_release_age=0` overrides | `UV_EXCLUDE_NEWER=false` overrides |
| Too-new version already in the lockfile | installs (frozen and plain) | installs (`ci`, `install`) | `sync --frozen` installs. Plain `sync` re-resolves and fails |
| Deny one version | project `overrides` only (`"pkg@1.5.496": "1.5.495"` worked) | project `overrides` only (transitive remap worked) | project `constraint-dependencies = ["pkg!=v"]` works; in user `uv.toml` **silently ignored** |

**Findings.**
1. Only pnpm exempts exactly one version from a user file; npm and uv exempt only a package (uv also "up to a timestamp").
2. In all three, a sandboxed agent overrides user files via project file, CLI flag, env var or lockfile. User files are defaults, not enforcement.
3. None can deny one version at user level.

**Verdict: partial.** pnpm passes the exact-version exception, npm and uv do not, and the override question fails in all three.

**Fallback for the plan.**
- Keep the user-level files written by `putFiles` as defaults:
  - pnpm: `minimum-release-age-exclude[]=<pkg>@<fixed>`
  - npm: `min-release-age-exclude[]=<pkg>`, a whole-package exemption whose version must be pinned by the check
  - uv: `exclude-newer-package` set to the fixed version's upload time
- The **post-install check is the control**: read the lockfile, not config; every version must be ≥7 days old or exactly `cooldown_version`, else fail. This also catches the lockfile bypass.
- npm and uv cannot express "exactly that version"; rely on the check or §8's rule (wait 7 days, or a person installs).
- Scenario (cf) should assert "the check rejects overridden config", not precedence.
- Re-run FL-1 on pnpm 11 (settings move out of `.npmrc`; new `minimumReleaseAgeIgnoreMissingTime`, default true).

## DW-1: dependency-graph SBOM and OSV

**Method.** Read-only `gh api` GETs, plus the GitHub docs.

**Findings.**
- Repo is `private: true`.
- `GET /repos/{o}/{r}/dependency-graph/sbom` returns **404**. The new async `GET .../sbom/generate-report` (API version 2026-03-10) also returns **404**.
- Related endpoints: `dependabot/alerts` returns 403 "Dependabot alerts are disabled", `dependency-graph/compare` returns 403, and `vulnerability-alerts` returns 403.
- Likely cause: dependency graph not enabled (a token-permission gap is not ruled out). Other repos are blocked by session policy, so format was not checked elsewhere.
- Docs say the synchronous SBOM endpoint "will not be accessible after November 13, 2026". It is replaced by `generate-report` (201, `sbom_url`) then `fetch-report/{uuid}` (202 while processing, 302 to a temporary URL; report kept ≤1 week).
- Docs say pnpm `pnpm-lock.yaml` is supported with static transitive dependencies. Our lockfile is v9, single YAML document. The graph does **not** detect two-document `pnpm-lock.yaml`, which is the pnpm 12 default when a version is pinned.
- pip/Poetry lack static transitive deps; `uv.lock` is not listed. Freshness: "updated with every push".
- Not verified here: purl and registry fields, actual freshness.
- Docs give no private-repo default; admins enable it under Settings → Advanced Security.
- OSV `POST https://api.osv.dev/v1/querybatch` returns **HTTP 200** from here. `lodash@4.17.20` and `pkg:pypi/jinja2@2.4.1` return GHSA ids with `modified` timestamps only, so details need `/v1/vulns/{id}`.

**Verdict: fail for the SBOM here** (not readable; cannot confirm coverage or purl). **Pass for OSV reachability.**

**Fallback for the plan.**
1. `forge.dependencies()` must use the async generate-report/fetch-report flow; the plan's "dependency-graph SBOM" endpoint no longer exists.
2. Treat 403 and 404 as "not watched" for the lockfile.
3. Use the §8 fallback now for ring 0: OSV-Scanner, pinned, run on the lockfiles in a sandbox with egress only to `api.osv.dev`, JSON parsed as data. This also covers `uv.lock` and two-document pnpm lockfiles.
4. Re-run DW-1 once an admin enables the dependency graph, then check purl, registry and transitive rows against `core/pnpm-lock.yaml`.

## Sources
- https://pnpm.io/settings/dependency-resolution , https://pnpm.io/settings
- npm 11.19.1 bundled `@npmcli/config` definitions; https://docs.npmjs.com/cli/v11/using-npm/config
- https://docs.astral.sh/uv/concepts/configuration-files/ , https://docs.astral.sh/uv/reference/settings/#exclude-newer-package
- https://docs.github.com/en/rest/dependency-graph/sboms
- https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/dependency-graph-supported-package-ecosystems
- https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/configuring-the-dependency-graph
- https://google.github.io/osv.dev/post-v1-querybatch/
