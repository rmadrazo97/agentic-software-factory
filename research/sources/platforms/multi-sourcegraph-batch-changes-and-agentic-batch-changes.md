# Sourcegraph Batch Changes (batch specs, workspaces) and Agentic Batch Changes (plan, canary, staged rollout)

> **Source record**
> - **ID:** S-229
> - **Author / org:** Sourcegraph
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://sourcegraph.com/docs/agentic-batch-changes (+ https://sourcegraph.com/docs/batch-changes, https://sourcegraph.com/docs/batch-changes/batch-spec-yaml-reference; read as Markdown via the `.md` suffix)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the Agentic Batch Changes overview and the Batch Changes overview were read in full; the batch spec YAML reference was read for top-level fields and the `workspaces` section only. The linked pages on writing prompts, configuration (security, sharing, hand-over), collaboration, and Deep Search were not read.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted documentation), short quotes

## Summary
Sourcegraph offers two layers for making one change across many repositories. **Batch Changes** is declarative: a YAML *batch spec* selects repositories (by exact name or by code-search query), optionally splits monorepos into per-project *workspaces*, runs container steps in each, and turns the diffs into *changesets* (PRs/MRs) that are tracked in one place; running never publishes by itself. **Agentic Batch Changes** sits on top: you describe the outcome in plain language, the agent researches the code with Deep Search, proposes a plan (repos in scope, per-repo change, branch/title/commit, and a *canary* repo), tests on the canary, then rolls out in paused stages, watching CI and merge conflicts afterwards. Humans approve the plan, each stage, and each merge. This is the most explicit public example of a code-search-backed agent that coordinates a fleet-wide change with staged, reviewable rollout.

## Detailed notes

### Batch Changes (declarative layer)
- Purpose: update dependencies, replace a deprecated API, apply a shared convention or standardize build/deploy files across many repos, then track review and merge state centrally. Supported on Enterprise plans.
- Concepts: *batch change* (group of related changes with shared title/description), *batch spec* (YAML), *changeset* (a PR/MR on a supported code host).
- Flow: write spec → preview workspaces (check the repo list) → run (executes steps but publishes nothing) → review each diff → save → publish selected changesets (pushes branches, opens PRs, triggers CI/reviewers). Specs can also run from the `src` CLI on a laptop or in CI if no server executors exist.
- Batch spec top-level fields (reference): `version` (2 recommended), `name`, `description`, `on` (`repositoriesMatchingQuery` search query or `repository` with optional `branch`/`branches`), `workspaces`, `steps` (each with `container` image and `run`, plus optional `env`, `files`, `outputs`, `if`, `mount`), `importChangesets` (track existing PRs), `changesetTemplate` (title, body, branch, commit; `published` = `false` / `draft` / `true` or glob rules where the last matching rule wins).
- **Workspaces** discover project roots by a marker file (`rootAtLocationOf: package.json`, `go.mod`, `Cargo.toml`), scoped by a repo-name glob (`in`), optionally fetching only that subtree (`onlyFetchWorkspace`). Steps run once per workspace, so one monorepo can yield one changeset per project. Repos with no matching definition run at their root.

### Agentic Batch Changes (agent layer)
- Turns a description into changesets "across your codebase". Uses: dependency upgrades and CVE remediation (including breaking changes, transitive deps, lockfiles), language/framework migrations, generating or refreshing repo docs and `AGENTS.md` guidance, splitting one monorepo change into one PR per team. The agent reads surrounding code before editing instead of applying one pattern everywhere.
- Terms: one agentic batch change can span several code hosts (GitHub, GitLab, Bitbucket, Azure DevOps); the *plan* = repos in scope, what changes in each, branch/title/commit message.
- Workflow:
  1. **Prompt**: outcome plus where to look (example: replace `ioutil.ReadFile` with `os.ReadFile` across an org, run `gofmt`, skip `vendor/`, publish drafts).
  2. **Plan**: agent researches with Deep Search, returns the plan including a **canary** repo; may ask clarifying questions; plan editable in plain language at any time, even after publication.
  3. **Test run**: runs in the canary only and shows the diff; users can comment on diff lines; the agent revises the plan and later changes.
  4. **Draft**: publish the canary as a draft changeset to get CI, code-owner checks and reviewer comments before going wider.
  5. **Expand**: by default runs the next stage and pauses; at each checkpoint inspect diffs, skip repos, adjust titles; "run everything else" fans out the rest.
  6. **Finish**: if configured, fetches CI logs and fixes failures, summarizes "what happened while I was away"; merge via code host, Sourcegraph, or the agent, which shows an approval card before each merge.
- Collaboration: share, hand over to another user, invite collaborators.
- Requirements: a Batch Changes publishing credential per code host; for CI handling, CI must report checks to the code host and a CI-log token must be stored as a secret.

## Key quotes
1. "Batch Changes coordinates changes across repositories" (Batch Changes overview)
2. "Running the spec executes the script, but does not publish a changeset." (Batch Changes, getting started)
3. "Discover project directories and run steps once per workspace rather than once per repository." (Batch spec reference, `workspaces`)
4. "The agent researches your codebase and comes back with a plan" (Agentic Batch Changes, Review the plan)
5. "The agent shows an approval card before each merge." (Agentic Batch Changes, Let the agent finish)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Review capacity is the binding constraint; approvals should be tiered (F-003) | Agentic Batch Changes gates fleet changes with a plan approval, a single canary, drafts for CI/code-owner feedback, paused stages and a per-merge approval card, so review load grows stepwise rather than all at once | ✅ consistent |
| Factories should fix their own CI failures before a person looks (F-003) | The agent can fetch CI logs, iterate on failures and merge conflicts, and summarize what happened | ✅ consistent |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** use code search (Deep Search here) as the research step that *produces a plan with an explicit repo scope* before any edit. Our onboarding skill could start every multi-repo task with "scope + canary" output that a human approves. Generating or refreshing `AGENTS.md` across repos is itself listed as a batch use case, so the factory's onboarding pass can be run as a fleet change.
- **(b) Declaring stacks and apps as code:** the batch spec's `workspaces.rootAtLocationOf` is a stack-agnostic way to say "a project is wherever a `go.mod`/`package.json` lives". An `apps:` or `workspaces:` block in `factory.yaml` could use the same marker-file rule instead of naming frameworks.
- **(c) Sharing context across apps:** central tracking of all changesets of one change (one record, many PRs) maps to a factory *work item* that owns several PRs across repos.
- **(d) Staying stack-agnostic:** steps are containers plus shell, not language plugins.
- **Fit with `.factory/`:** keep manifests declarative (repo selectors, workspace markers, rollout stage size as a Lane or Policy setting such as `maxOpenPRs`), and put the canary-then-stages procedure in a skill (`fleet-change`), consistent with ADR-0003. The "plan → canary → staged rollout → approval per merge" sequence is a good default for the autonomous lane when a change spans more than one repo.
