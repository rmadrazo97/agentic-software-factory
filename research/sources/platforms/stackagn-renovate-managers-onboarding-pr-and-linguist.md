# Renovate docs: "Managers" (file matching) and "Installing and onboarding Renovate into repositories" (the "Configure Renovate" PR) + GitHub Linguist: "How Linguist works" and "Overrides"

> **Source record**
> - **ID:** S-242
> - **Author / org:** Renovate (renovatebot, Mend.io); GitHub (github-linguist/linguist)
> - **Type:** platform/repository: open-source tool documentation (folder: `platforms/`)
> - **Date:** living documentation, undated; current as retrieved
> - **URL:** https://docs.renovatebot.com/modules/manager/ ; https://docs.renovatebot.com/getting-started/installing-onboarding/ (source read from renovatebot/renovate `docs/usage/modules/manager/index.md` and `docs/usage/getting-started/installing-onboarding.md`); https://github.com/github-linguist/linguist/blob/main/docs/how-linguist-works.md ; https://github.com/github-linguist/linguist/blob/main/docs/overrides.md
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the two Renovate pages and two Linguist pages were read in full from source; the auto-generated list of Renovate managers was seen only through a summarising fetch of the rendered page (it reported about 120 managers in 28 categories; not verified one by one); the onboarding PR screenshot was not inspected; Linguist's `languages.yml`, `vendor.yml` and `generated.rb` were not read
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (Renovate docs are in an AGPL-3.0 repository, treated as notes only; Linguist is MIT)

## Summary
Two of the most widely deployed "what is in this repo?" detectors work from **file patterns over the repository file list**, with configuration that only adds or removes patterns. Renovate is built around **managers** (npm, Bundler, Composer, Dockerfile, CircleCI, Kubernetes, …), each with default `managerFilePatterns`; patterns are additive, some managers are off until you give a pattern, and `enabledManagers`/`ignorePaths` narrow the scope. Its **onboarding** is a pull request: on a newly enabled repo it opens a "Configure Renovate" PR with a suggested `renovate.json`, adjusts defaults to what it detects (e.g. semantic commits, app vs. library), and does nothing else until a human merges it. Repos without known package files are skipped. GitHub Linguist determines each file's language through an ordered cascade (modeline, filename, shebang, extension, XML header, man section, heuristics, Bayesian classifier) after excluding binary, vendored, generated and documentation files, and lets repos correct it via `.gitattributes` (`linguist-language`, `-vendored`, `-generated`, `-documentation`, `-detectable`).

## Detailed notes

### Renovate managers (Managers page)
- Renovate's goal is to detect and maintain all third-party dependencies through managers, which range from package managers to CI config files.
- **File matching:** most managers have a default `managerFilePatterns` (regex or glob) matched against the repository file list. Managers with no filename convention (e.g. `kubernetes`) have no default and are disabled until you set one.
- Patterns you add **extend** the defaults ("additive"); unwanted matches are removed with `ignorePaths`. The `config:recommended` preset ignores common test and example directory names.
- Managers can be enabled (experimental ones are opt-in), disabled individually, or limited with `enabledManagers: ["npm", "dockerfile"]`, which disables all others.
- The rendered page groups managers into categories such as js, python, java, golang, docker, ci, cd, iac, kubernetes, helm, terraform, plus "custom managers" (from the summarising fetch).

### Renovate onboarding (Installing and onboarding)
- Administrators either **autodiscover** every repository the bot can access or configure a fixed list.
- Renovate ignores repositories without known package files, and forks, so enabling it broadly is safe.
- **Onboarding PR:** a newly enabled repo gets a "Configure Renovate" pull request. "No risk onboarding": Renovate makes no other changes or PRs until that PR is merged; closing it is reversible (rename the closed PR or commit a config to re-trigger).
- Warnings and errors shown in the PR should be fixed on the base branch so the PR is recreated on the next cycle.
- The PR adds `renovate.json` (alternative locations listed, incl. `.github/renovate.json`, `.renovaterc*`; `package.json` deprecated).
- **Customised defaults:** Renovate adds overrides it detects are needed, e.g. Angular-style semantic commits if the repo uses them, and range pinning depending on whether the project looks like an app or a library. The PR description is updated each time it finds changes.
- **Reconfiguration:** a `renovate/reconfigure` branch PR gets a bot comment describing the expected effect of the new config; config is read from that branch but dependencies are still extracted from the default branch. Or "nuke and re-onboard" to get a fresh onboarding PR.

### Linguist (How Linguist works)
- Known languages come from `languages.yml`. Linguist first excludes binary files, vendored code, generated code, documentation, and `data`/`prose` languages, honouring overrides.
- Explicit `.gitattributes` overrides win. Otherwise strategies run in order, each either deciding or narrowing candidates: Vim/Emacs modeline → common filename → shebang → extension → XML header → man page section → heuristics → naïve Bayesian classification.
- Repository breakdown is by bytes of code per language (the List Languages API). On GitHub.com a low-priority background job analyses the default branch after pushes and caches the result.

### Linguist (Overrides)
- `.gitattributes` attributes: `linguist-language=<name>` (reclassify), `linguist-vendored`, `linguist-generated` (also hidden in diffs), `linguist-documentation` (excluded from stats), `linguist-detectable` (include data/prose languages). Paths are relative to the `.gitattributes` file and take effect only once committed. Modelines can set highlighting per file.

## Key quotes
1. "The goal of Renovate is to detect and maintain all third-party dependencies in your repositories, through the use of managers." (Managers)
2. "If there is no default `filePattern`, the manager is disabled." (Managers, File Matching)
3. "Renovate will not make any changes to your repository or raise any further Pull Requests until after you _merge_ the onboarding Pull Request." (Installing and onboarding, No risk onboarding)
4. "Renovate will ignore any repositories that do not have known package files" (Installing and onboarding)
5. "each step either identifying the precise language or reducing the number of likely languages passed down to the next strategy" (How Linguist works)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Autonomous lanes never approve their own gates; people approve via PRs (F-003) | Renovate's onboarding is exactly a human-approved PR; the bot acts only after the config PR is merged | ✅ consistent |
| Our manifests are reviewed in git like Kubernetes or Compose files (factory-as-code spec) | Renovate's config lives in the repo, is introduced by PR, and has a "reconfigure" PR flow with a bot comment previewing the effect | ✅ consistent |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** Adopt Renovate's **onboarding-PR pattern** wholesale: when the factory is enabled on a repo, its first act is one PR that adds a proposed `.factory/` (or app entry), with detected facts and warnings in the PR description, tuned defaults (e.g. commit style detected from history), and **no other work until a human merges it**. Re-onboarding = close/rename and re-run; reconfiguration = a branch PR where the factory comments with the expected effect. This also enforces F-003: a person accepts the factory's understanding of the codebase before it acts.
- **(b) Declaring stacks and apps as code.** Renovate's scoping vocabulary (default file patterns per manager, additive custom patterns, `ignorePaths`, `enabledManagers`) is a tested way to declare which parts of a repo a component applies to; our Policy `areas[].paths` and any future app definition can reuse the "defaults + additive patterns + ignore list" semantics.
- **(c) Sharing context across apps.** Org-wide autodiscovery that silently skips repos with no known package files is a pattern for one factory instance serving many repos: discover, classify, and only onboard what it understands.
- **(d) Staying stack-agnostic.** Both tools keep language knowledge in data (manager patterns, `languages.yml`, vendor/generated lists) and let the repo correct it (`.gitattributes`, config patterns). The factory should *read* existing signals such as `linguist-generated` and `linguist-vendored` to exclude generated and vendored code from agent context and review, rather than inventing its own markers.
- **Fit with `.factory/`:** onboarding becomes a skill (`core:onboard`) whose output is a PR, consistent with ADR-0003; the Factory spec needs no new kind for this, only the convention that the first lane run on a repo is the onboarding PR.
