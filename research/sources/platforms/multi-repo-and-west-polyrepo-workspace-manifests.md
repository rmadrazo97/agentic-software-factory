# Polyrepo workspace manifests: Google's `repo` manifest format (`default.xml`) and Zephyr's west manifests (`west.yml`, imports, groups, freeze)

> **Source record**
> - **ID:** S-236
> - **Author / org:** Google / Android Open Source Project (git-repo); Zephyr Project (west)
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs, read 2026-11-29; the west page footer says © 2026 The Zephyr Project Contributors)
> - **URL:** https://gerrit.googlesource.com/git-repo/+/HEAD/docs/manifest-format.md (+ https://docs.zephyrproject.org/west/latest/manifest.html)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the repo manifest format was read as raw Markdown for structure, element list, `revision` semantics and local manifests (DTD and per-attribute details skimmed); the west page was read as extracted text for the multiple-repository model and manifest file structure, and through a fetch-tool summary for imports, groups and the `west manifest` command (detailed import examples not read).
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (no license shown on the pages read), short quotes

## Summary
Two mature tools manage a *workspace of many Git repositories* with one versioned manifest. Google's `repo` (Android) keeps an XML manifest in its own Git repository: remotes, defaults, projects with path/revision/groups, includes, local manifests, and `extend-project`/`remove-project` for layering. Zephyr's west uses a YAML `west.yml` with remotes, projects, defaults, `self`, groups, and **imports** (pull in another project's manifest, with allow/blocklists), and its `west manifest --resolve` / `--freeze` commands flatten imports and pin every project to a SHA. West's documentation states the key model clearly: each commit of the manifest repository names exactly one commit per project, so the whole multi-repo workspace is reproducible and bisectable from the manifest history. These are the standard prior art for "declare a set of apps living in separate repos as code".

## Detailed notes

### repo (`default.xml`)
- Manifest = bare Git repo with `default.xml`; version-controlled by construction; clients pick up changes on `repo sync`.
- Elements: `notice`, `remote` (fetch URL prefix, review host, default revision), `default` (default remote/revision/sync options), `manifest-server`, `submanifest`, `project` (name, path, remote, revision, dest-branch, upstream, groups, clone-depth; nested projects = submodules), `annotation` (name/value, exported as env vars in `repo forall`), `copyfile`/`linkfile`, `sparse-path`, `extend-project` and `remove-project` (layer changes on an existing project; `base-rev` fails parsing if the pinned revision drifted), `repo-hooks`, `superproject`, `contactinfo`, `include`.
- Unknown elements are ignored; `x-*` reserved for custom elements.
- Groups: projects belong to `all`, `name:<n>`, `path:<p>` plus declared groups; `notdefault` projects aren't synced unless requested.
- Revision: a branch name; tags and SHAs "should work in theory" but are not extensively tested.
- Local manifests: `.repo/local_manifests/*.xml`, loaded alphabetically, add remotes/projects per developer.

### west (`west.yml`)
- Multiple repository model: a manifest repository whose every commit pins one commit per project; projects can be added/removed between manifest commits and can move forward, skip, or move backward (to revert a regression). Using branch names instead relaxes this at the cost of bisectability.
- File: top-level `manifest:` with `remotes`, `projects` (name, url or remote, `revision`, `path`, `clone-depth`, `west-commands`, `import`, `groups`, `submodules`, `userdata`, `description`), `defaults`, `self` (the manifest repo itself), `version` (schema minimum), `group-filter`.
- Imports: boolean (import the project's `west.yml`), relative path(s), mapping with `file`, `name-allowlist`, `path-allowlist`, blocklists and `path-prefix`, or a sequence. Earlier definitions win; project imports are read from Git at `manifest-rev`, `self` imports from disk. A downstream product imports upstream Zephyr's manifest and adds its own repos.
- Groups: enable/disable sets of projects (`+name` / `-name`) in the manifest or in local config (config wins).
- `userdata`: free-form data per project for tools built on west's API.
- Command: `west manifest --resolve` (one flattened manifest), `--freeze` (every revision a SHA), `--validate`, `--path`.

## Key quotes
1. "Manifests are inherently version controlled, since they are kept within a Git repository." (repo manifest format, intro)
2. "Tags and/or explicit SHA-1s should work in theory, but have not been extensively tested." (repo, `project` `revision`)
3. "The manifest file in each commit specifies the corresponding commits which it expects in each of the project repositories." (west, Multiple Repository Model)
4. "every manifest file refers to exactly one commit in the projects it cares about" (west, Multiple Repository Model)
5. "A “frozen” manifest is a manifest file where every project’s revision is a SHA." (west, Manifest Command, freezing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Manifest plus lockfile; pin to a tag, lock records the exact commit (factory-as-code design rule 6) | west separates a human-edited manifest (branches allowed) from a frozen manifest with SHAs; repo can pin revisions but warns SHAs/tags are less tested | ✅ consistent |
| One reuse mechanism (`extends`), no templating (design rule 3) | Both tools reuse through include/import plus targeted overrides (`extend-project`, allowlists), not templates | ✅ consistent |

## Relevance to our framework
- **(a) Assessing/onboarding an existing codebase:** for a client with many repos, onboarding can first produce a workspace manifest (which repos, which revision, which groups) and freeze it, so assessments are reproducible against a known multi-repo state.
- **(b) Declaring stacks and apps as code:** a `spec.apps` (or a separate `kind: Workspace`) in `.factory/` modelled on west: `name`, `git`, `ref`, `path`, `groups`, and `import` of another manifest; `factory.lock` already exists and can record each app's resolved SHA exactly like `west manifest --freeze`. Groups map to lanes (e.g. a "mobile" group of apps).
- **(c) Sharing context across apps:** a single manifest repository is a natural home for factory-wide context (instructions, ADRs, contracts), with each app repo pinned beside it; one manifest commit = one consistent cross-app state, which helps cross-repo changes and bisecting regressions.
- **(d) Stack-agnostic:** both tools know nothing about languages; they only map repos to paths and revisions.
- **Fit with `.factory/`:** prefer declaring app repos by explicit name (our "no globs" rule) and pinning via the lockfile; allow per-developer local additions like `local_manifests` only outside the protected config (F-006).
