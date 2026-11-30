# Deterministic cleanup engines: OpenRewrite recipes (dry-run patch, CI gate, licensing), Knip (unused files, exports and dependencies; auto-fix; gradual adoption) and Vulture (Python dead code with confidence levels)

> **Source record**
> - **ID:** S-407
> - **Author / org:** OpenRewrite project docs (maintained by Moderne); Knip docs (Lars Kappert); Vulture README (Jendrik Seipp)
> - **Type:** platform/repository (official documentation of three open-source tools)
> - **Date:** unknown (living docs, read 2026-11-30; the OpenRewrite pages reference `rewrite-maven-plugin` 6.78.0)
> - **URL:**
>   - OpenRewrite: https://docs.openrewrite.org/concepts-and-explanations/recipes · https://docs.openrewrite.org/authoring-recipes/types-of-recipes · https://docs.openrewrite.org/reference/rewrite-maven-plugin · https://docs.openrewrite.org/running-recipes/getting-started · https://docs.openrewrite.org/licensing/openrewrite-licensing
>   - Knip: https://knip.dev/explanations/why-use-knip · https://knip.dev/features/auto-fix · https://knip.dev/features/production-mode · https://knip.dev/guides/using-knip-in-ci · https://knip.dev/guides/adopt-gradually
>   - Vulture: https://github.com/jendrikseipp/vulture (README at `main`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the pages listed were read in full as text. Not read: OpenRewrite's declarative YAML guide, preconditions and data-table pages, and the recipe catalog; Knip's configuration, plugin and reporter pages; Vulture's source.
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only. Licences of the tools: OpenRewrite core Apache-2.0 with some modules under the Moderne Source Available License; Knip ISC (per the docs footer); Vulture MIT. Docs text is treated as copyrighted.

## Summary
Three widely used tools that find or fix cleanup targets deterministically, and that a cleanup agent can call instead of reasoning from scratch. **OpenRewrite** applies composable "recipes" to a lossless semantic tree; a recipe can be run in dry-run mode to write a patch file, or used as a CI gate that fails when changes would be made. Its licensing matters for a consulting product: the core is Apache-2.0, but many recipes and the newer language modules are under a source-available licence that forbids charging for running them as a service, and releases now come from an authenticated repository. **Knip** finds unused files, exports and dependencies in JavaScript/TypeScript, fixes most of them with `--fix`, and documents a ratchet for legacy codebases: a baseline, one issue type at a time, warn-then-error rules, and an issue-count budget in CI. **Vulture** finds dead Python code and gives each finding a confidence from 60% to 100%, with whitelists for false positives.

## Detailed notes

### OpenRewrite
- **Recipes** are search or refactoring operations on a Lossless Semantic Tree (LST). Three kinds:
  - **Declarative** (YAML): compose and configure existing recipes with no new logic; the docs' best practice is to make a recipe declarative whenever it can be built from others. Example: a "common static analysis" recipe that bundles many small fixes; a library-upgrade recipe that changes dependencies, class mappings and deprecated methods.
  - **Refaster templates:** replace one expression or statement with another, with type support (e.g. `StringUtils.equals` to `Objects.equals`).
  - **Imperative** (Java visitors) for everything else; **scanning recipes** see all files first (accumulator) before editing or generating files.
- Large migrations are composed from single-responsibility recipes (e.g. JUnit 4 to 5 = change annotations + change assertions + adjust visibility + change build dependencies).
- **Execution cycles:** recipes may trigger further passes; cycles are capped (default 3), and an extra cycle only runs if a changing recipe declares it causes one.
- **Running without touching the build:** a single `mvn ... rewrite-maven-plugin:run -Drewrite.activeRecipes=...` command; recipes with parameters go in a `rewrite.yml` at the repo root.
- **Dry run as review artefact and gate:** `rewrite:dryRun` changes no source files and writes a patch (default `target/rewrite/rewrite.patch`) that can be inspected or applied with `git apply`; `failOnDryRunResults: true` turns it into a CI check that fails when recipes would change code. Data tables can be exported as CSV.
- **Distribution change:** releases, including the Maven and Gradle plugins, are published to the "Code Genome Project" repository, which requires sign-in and a download token; earlier releases remain on Maven Central.
- **Licensing:**
  - Apache-2.0: core framework, original language bindings (Java, Groovy, Kotlin, XML, Properties, YAML, HCL…), building-block recipes, recipe repos mainly committed to by third parties, and the Maven/Gradle plugins.
  - **Moderne Source Available License:** recipes with significant Moderne contributions and the newer language modules (JavaScript/TypeScript, C#, Python, Go, Ruby, Scala, Android). Companies may run them on their own code, but they may not be commercialised or offered as a managed service, and the docs state you cannot provide paid consulting or professional services in which you run these recipes.
  - Moderne Proprietary License: further languages and frameworks, security remediation, agent context ("Prethink", see S-225) and org-wide analysis, for Moderne customers.

### Knip (JavaScript/TypeScript)
- Finds unused **files, exports and dependencies** together; the synergy (plugins resolve more entry and config files) improves accuracy, especially in monorepos. Positioned like a linter: run in CI to prevent regressions; exits with code 1 when issues exist.
- **Auto-fix:** `--fix` removes unused exports, default exports, enum/namespace members, dependencies and catalog entries; `--allow-remove-files` also deletes files; `--fix-type` limits to chosen types; `--format` reformats touched files with the project's formatter. Advises reviewing with git, then running a linter for unused variables, and repeating, because each deletion can reveal more.
- **Production mode** (`--production`, patterns marked `!`) analyses only shipped code, so code kept alive only by its tests can be found; `--strict` adds workspace isolation checks.
- **Adopt gradually** (legacy codebases):
  - First get an **actionable baseline** by fixing configuration gaps, so the report reflects real findings.
  - Clear **one issue type at a time** (files first, since one unused file hides its exports and dependencies), committing after each.
  - Stage with **rules**: types still being cleaned are `warn` (do not fail), cleaned types become `error`.
  - **Gate CI without blocking the team:** per workspace, production code first, an **issue budget** (`--max-issues 50` fails only above the count) to block regressions while burning down, or report-only with `--no-exit-code`.
  - Suppress only with specific, documented signals (tags such as `@internal`, listed exceptions), not blanket ignores.

### Vulture (Python)
- Static analysis over the `ast` of all given files: records defined and used names and reports defined-but-unused ones, plus unreachable code. Because Python is dynamic it can miss dead code and flag implicitly used code.
- **Confidence values:** 100% for unused function/method/class arguments and unreachable code; 90% for imports; 60% for attributes, classes, functions, methods, properties and variables. `--min-confidence 100` reports only code guaranteed unused within the analysed files.
- **False positives:** preferred fix is a **whitelist module** (generated with `--make-whitelist`) that is checked for syntax and can verify that whitelisted code still exists; alternatives are `--exclude`, `--ignore-names`, `--ignore-decorators` (e.g. framework routes), `_`-prefixed names. Config lives in `pyproject.toml`; a pre-commit hook and a GitHub Action exist.
- Run again after deleting, as more dead code may appear; `--sort-by-size` lists the largest dead chunks first.

## Key quotes
1. "As a best practice, if your recipe can be declarative (meaning it can be built out of other recipes), then you should make it declarative." (OpenRewrite, Types of recipes)
2. "you can't provide consulting/professional services where you charge people and run these recipes." (OpenRewrite, Licensing)
3. "Get a trustworthy signal first, then ratchet the codebase toward clean and keep it there." (Knip, Adopt gradually)
4. "Set a budget, so CI fails only when the count exceeds the number" (Knip, Adopt gradually)
5. "Use `--min-confidence 100` to only report code that is guaranteed to be unused within the analyzed files." (Vulture README)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Agent requests: day one writes existing findings into one baseline report; the skill raises only new or regressed findings [S-278] | Knip's documented adoption path is a baseline, then warn-to-error per issue type, or an issue-count budget that fails CI only on regressions | ✅ consistent; adds the per-type ratchet and count budget |
| Agent requests: evidence must be re-runnable by a fixed check | All three tools are deterministic commands whose findings can be rerun (dry-run patch, exit code, confidence-filtered report) | ✅ consistent |
| Values 4 (borrow proven parts) assumes proven OSS can be used freely in client factories | OpenRewrite core is Apache-2.0, but Moderne Source Available recipes cannot be run as a paid consulting service, and releases need an authenticated repository | ⚠️ differs: licence check needed per recipe module before a pack depends on it |

## Relevance to our framework
- **(a) Pattern:** **tool-first cleanup with a ratchet.** A deterministic tool finds (and where possible fixes) the debt; CI blocks regressions against a baseline or count budget; the remaining backlog is burned down one issue type at a time in small, single-type changes. Confidence levels (Vulture) and dry-run patches (OpenRewrite) let the factory route high-certainty output to lighter review.
- **(b) Lightest adoption:** no adapter. Onboarding records which of these tools the app already has (or proposes adding one as a normal reviewed change to the client's CI); the cleanup skill runs the tool in the sandbox and uses its output as the re-runnable evidence and, for `--fix` / dry-run patches, as the diff itself; one issue type per PR. The ratchet lives in the client's CI config, not in the factory. For OpenRewrite, a `core` pack should reference only Apache-2.0 recipe modules by default, and onboarding flags source-available modules for the client to accept under its own name.
- **(c) Values:** serves *borrow proven parts* (no home-grown analyzer), *the client owns it* (tools and thresholds in the client's repo and CI) and *protect human attention* (single-type, deterministic diffs are fast to review and could qualify for F-006's auto-merge lane as "classes you'd merge anyway" after shadow agreement). Strains *borrow proven parts* on licensing: the OpenRewrite licence explicitly limits paid services that run its source-available recipes, which touches our consulting model and needs a legal read before any pack depends on them.
