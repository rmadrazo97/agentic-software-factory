# Devin: environment blueprint tiers for multi-repo setups (enterprise → organization → repository, `post-build` cross-repo checks), repository indexing, DeepWiki steering (`.devin/wiki.json`) and Knowledge onboarding

> **Source record**
> - **ID:** S-233
> - **Author / org:** Cognition (Devin documentation)
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://docs.devin.ai/onboard-devin/environment/blueprints (+ https://docs.devin.ai/onboard-devin/environment/scenarios, https://docs.devin.ai/onboard-devin/environment, https://docs.devin.ai/onboard-devin/index-repo, https://docs.devin.ai/work-with-devin/deepwiki, https://docs.devin.ai/onboard-devin/knowledge-onboarding, https://docs.devin.ai/work-with-devin/ask-devin; all read as Markdown via the `.md` suffix)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: blueprints page read through "builds and sessions"; scenarios page read through Stage 2 (multi-repo) only, Stage 3 (enterprise) not read; DeepWiki, index-repo, knowledge-onboarding and Ask Devin pages read in full; environment overview skimmed. Blueprint reference, workspaces/monorepos page, and enterprise environment pages not read.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted documentation), short quotes and a paraphrased config shape

## Summary
Devin onboards code at two separate layers. **Environment**: YAML *blueprints* at three additive tiers (enterprise, organization, repository) are built into **one snapshot per organization that contains all configured repositories**; sessions boot a fresh copy. Shared cross-repo setup (runtimes, Docker, local hostnames, registry credentials) goes in the organization blueprint, per-repo dependency installs and per-repo `knowledge` (lint/test/startup commands) in repository blueprints, and an org-level `post-build` step validates that the whole multi-repo stack boots together before a snapshot ships. Devin can generate a blueprint from the repo for human approval. **Understanding**: repositories are indexed for code search, DeepWiki auto-generates a wiki per repo (steerable with `.devin/wiki.json`), Ask Devin answers and plans from the index and hands off a context-rich prompt to an agent session; the older Knowledge feature (auto-generated from READMEs and `AGENTS.md`/`CLAUDE.md`/rules files) is deprecated in favour of Skills in Plugins. This extends S-039 with the multi-repo and onboarding mechanics.

## Detailed notes

### Blueprints (environment as YAML)
- Sections: `initialize` (one-time tools/runtimes, build only), `maintenance` (dependency installs and credential configs, run at build and surfaced to the agent at session start, not auto-run), `knowledge` (non-executed reference: lint/test/build commands, loaded into context), `post-build` (org/enterprise only, runs after all repos are cloned and set up; non-zero exit fails the build), `clone` (repo-level clone overrides: ref, path, submodules, LFS, filter). Steps can `run:` shell or `uses:` GitHub Actions (e.g. `setup-ruby`).
- Build order: enterprise blueprint → organization blueprint → clone all repos (up to 10 concurrent) → each repo's blueprint in `~/repos/<repo-name>` → post-build (org then enterprise) → health check → snapshot. Layers are additive; lower tiers can't override higher ones. Builds run on save, periodically (~24 h) and optionally on each default-branch commit.
- Build results: success, **partial** (some repo blueprints failed; snapshot still usable and all code still cloned), failed (org/enterprise failure, clone failure, or health check).
- Monorepos: root blueprint plus per-subdirectory workspace blueprints with their own sections.
- "Knowledge is per-repository": with five repos configured, Devin sees only the `knowledge` of the repo it is working in.
- Getting started: ask Devin to set up its environment; it inspects the repo, proposes a blueprint, human approves.

### Scenario "growing with ACME Corp" (multi-repo stage)
- Five repos: a dev CLI repo (spins up containers, wires services, local hostnames, internal docs search), main app, portal (calls the app), SSO (both depend on it), event consumer. Rule of thumb: repository blueprints install project deps; organization blueprints install anything shared by more than one repo; enterprise blueprints install what every org must have.
- Don't collapse everything into the dev-CLI repo's blueprint: per-repo knowledge would be lost and one failure would leave others "healthy but unusable".
- Org blueprint example installs runtimes, Docker, `/etc/hosts` entries; `maintenance` refreshes registry auth from one org secret; `post-build` runs the CLI to bring the stack up, check status and tear it down.
- Ordering gotcha: org steps run before repos are cloned, so a tool that lives inside a repo must be installed from that repo's blueprint or in `post-build`.
- Portal's `knowledge.startup` tells Devin to start SSO first, then the portal.

### Indexing, DeepWiki, Ask Devin, Knowledge
- Repos in the environment are indexed automatically; others can be added in Settings > DeepWiki. Default branch indexed; more branches can be added. Indexing is separate from environment configuration.
- DeepWiki: auto-generated architecture diagrams, docs and source links per repo. `.devin/wiki.json` with required `repo_notes` (guidance, max 10,000 chars each) and `pages` (title, purpose, optional parent and page notes) replaces automatic planning with exactly the listed pages; limits 30 pages (80 enterprise), 100 notes. Effort levels low (free) to high (~20–40 ACUs per wiki); enterprise orgs fixed at low.
- Ask Devin: cited answers from code search plus wiki; plan mode produces a context-rich prompt to start an agent session.
- Knowledge (deprecated, migrating to Skills in Plugins): auto-generated from READMEs and structure; pulls `.rules`, `.mdc`, `.cursorrules`, `.windsurf`, `CLAUDE.md`, `AGENTS.md`; retrieved by trigger or pinned to repos; sessions show "Accessed Knowledge". Onboarding advice: review auto-generated knowledge for completeness and accuracy, pin org-wide items, create a central instructions file if none exists.

## Key quotes
1. "Blueprints are **additive**: repository blueprints build on top of the organization blueprint." (Blueprints, Blueprint scope)
2. "All configured repositories are cloned and set up in that single image." (Blueprints, The snapshot)
3. "`post-build` is the payoff for multi-repository setups." (Scenarios, Stage 2)
4. "Knowledge is per-repository." (Blueprints, How sessions work)
5. "Think of it as onboarding a new employee with the relevant organizational context." (Knowledge Onboarding, description)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Devin environments are blueprints generated from the repo and built into snapshots (S-039) | Confirmed, plus three additive tiers, one snapshot holding all repos, partial builds, and `post-build` validation | ✅ confirmed, extended |
| Knowledge as a Devin primitive (S-039) | Knowledge is now deprecated and migrating to Skills in Plugins | ⚠️ changed since S-039 |

## Relevance to our framework
- **(a) Assessing/onboarding an existing codebase:** a two-track onboarding: (1) *can it build and test?* the agent proposes an environment definition from the repo, a human approves, a build proves it; (2) *can it be understood?* index, generate a steerable wiki, review auto-derived instructions. Our onboarding skill can produce both as PRs.
- **(b) Declaring stacks and apps as code:** tiering maps cleanly onto `.factory/`: Factory-level runner setup (shared toolchain) + per-app setup and commands (lint/test/startup) + a **factory-level smoke check after all apps are assembled**. The "partial build" status is a useful idea for portfolios where one app is broken.
- **(c) Sharing context across apps:** one workspace containing every app the change might touch, with per-app knowledge loaded only for the app being edited; startup ordering between apps (SSO before portal) recorded as app knowledge.
- **(d) Stack-agnostic:** steps are shell or GitHub Actions `uses:`; no language plugins. Respects existing `AGENTS.md`/`CLAUDE.md`/rules files.
- **Fit with `.factory/`:** today our Runner has `sandbox` but no setup; an optional `setup` reference (to a script or an existing devcontainer/compose file, not inline steps) per app plus a `smoke` command at factory level would cover this without templating. Keep the "knowledge" commands in each app's own instruction file, not in the manifest.
