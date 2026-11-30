# GitHub Actions: reusable workflows vs composite actions, pinning to a full commit SHA, and workflow dependency lockfiles (`actions.lock`)

> **Source record**
> - **ID:** S-209
> - **Author / org:** GitHub (Microsoft), GitHub Docs
> - **Type:** platform/repository (official documentation, read as Markdown through the docs.github.com article API)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://docs.github.com/en/actions/concepts/workflows-and-actions/reusing-workflow-configurations (+ https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows, https://docs.github.com/en/actions/reference/security/secure-use, https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the concepts page on reusing workflow configurations and the workflow dependency lockfiles page were read in full; the reuse-workflows how-to was read through creating, inputs/secrets and calling a reusable workflow (matrix, nesting, outputs and cache sections not read); the secure-use reference was read for the third-party actions and reusing-workflows sections and the list of GitHub security features. Not read: the lockfile how-to, the "require lockfile" policy page, the composite action how-to (URL not found), and the workflow syntax reference.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes and snippets. GitHub Docs content is licensed CC BY 4.0 (github/docs repository).

## Summary
GitHub Actions offers two reuse units with different contracts. A **reusable workflow** (`on: workflow_call`) is a whole workflow with jobs, typed `inputs` and declared `secrets`, called from a job with `uses: owner/repo/.github/workflows/file.yml@ref`; a **composite action** (`action.yml`) bundles steps that run as one step and can be published to the Marketplace. Because tags and branches can be repointed, GitHub long advised pinning third-party actions to a **full-length commit SHA**. The docs now recommend a stronger mechanism: a machine-generated **workflow dependency lockfile** (`.github/workflows/actions.lock`, produced by `gh actions-lock`) that records the exact commit and the numeric owner/repo identity for every action, including transitive ones, verified at run time. Reusable workflow calls are not covered by the lockfile and must still be pinned by SHA. The docs also position reusable workflows as the deterministic building blocks that GitHub's new agentic workflows should call.

## Detailed notes

### Reusable workflows vs composite actions
- Reusable workflows avoid copy-paste, speed up creation and spread tested best practice; an organization can build a library of them. The caller workflow can be a few lines while the called workflow does a lot. Actions inside a called workflow run as if part of the caller (e.g. `actions/checkout` checks out the caller's repo). Reused workflows appear as dependencies in the repo's dependency graph.
- Comparison table (from the docs):
  - Reusable workflow: a single YAML file in `.github/workflows/` (no subdirectories); called by referencing that file; called directly within a job, not from a step; can contain multiple jobs and choose runners; each job/step logged separately; can use secrets; up to ten levels of nesting; cannot be published to the Marketplace.
  - Composite action: a repo or directory with `action.yml`; run as a single step within a job; no jobs; logged as one step; cannot use secrets; up to 10 composite actions nested in one workflow; can be published to the Marketplace.
- **Workflow templates** (starter workflows) pre-fill new workflows and can reference reusable workflows; referencing by commit SHA ensures everyone uses the same YAML, while tag/branch references require trusting that version.
- YAML anchors and aliases are also supported for repetition inside a workflow.
- The concepts page states reusable workflows complement agentic workflows, which can call approved deterministic reusable workflows, and that organizations can govern approved agentic workflow templates alongside shared actions and reusable workflows.

### Contracts: inputs and secrets
- The called workflow declares `on.workflow_call.inputs` (with `required` and `type`: boolean, number or string) and `on.workflow_call.secrets` (with `required`). Callers pass `with:` and `secrets:`; the input value type must match the declared type.
- `secrets: inherit` passes all caller secrets implicitly within the same org/enterprise.
- Warning in the docs: an environment secret not passed by the caller resolves to an empty string with no error, unless the secret is declared `required: true`.
- References: `{owner}/{repo}/.github/workflows/{filename}@{ref}` (ref can be SHA, release tag or branch; tag wins over a same-named branch; SHA described as the safest option for stability and security) or `./.github/workflows/{filename}` (same commit as the caller).

Snippet (CC BY 4.0, from "Reuse workflows"):
```yaml
on:
  workflow_call:
    inputs:
      config-path:
        required: true
        type: string
    secrets:
      personal_access_token:
        required: true
```

### Pinning third-party actions (secure-use reference)
- A compromised action can reach all repository secrets and may write with `GITHUB_TOKEN`, so third-party actions are a significant risk.
- Best measure: **lock workflow dependencies with a lockfile**, which supersedes SHA pinning for repos that adopt it. Otherwise: pin to a **full-length commit SHA** (verify it comes from the action's repo, not a fork; an attacker would need a SHA-1 collision); pin to a tag only if you trust the creator (tags can be moved or deleted). Always audit the action's source.
- The same applies to third-party reusable workflows.
- Related controls listed: CODEOWNERS on `.github/workflows`, OIDC instead of long-lived cloud secrets, Dependabot version updates for actions and reusable workflows, preventing Actions from creating or approving PRs, code scanning for workflow vulnerabilities, OpenSSF Scorecards.

### Workflow dependency lockfiles
- Problem: tags and branches can move, so the code that runs may differ from the code reviewed; a compromised maintainer could repoint a tag.
- `.github/workflows/actions.lock`, generated by the `gh actions-lock` CLI extension, never edited by hand. Workflows can be onboarded one at a time or all at once. For onboarded workflows: every action dependency must be in the lockfile; the locked commit is what runs and what allowed-actions policies check; the commit must be reachable from the recorded branch/tag in the action's own repo (fork-only or unreachable commits are rejected at run time).
- Covers transitive action dependencies, **but not reusable workflow calls** (`jobs.<job_id>.uses`) or their dependencies; a reusable workflow's dependencies are covered by the lockfile in the repo that defines it. It does not control inputs, secrets or runner images.
- Format: a `version`, a `workflows` section (which dependencies each onboarded workflow uses) and a `dependencies` section with `ref`, `commit`, `owner_id`, `repo_id` for each reference. The structured format lets Dependabot manage updates without relying on YAML comments as version annotations.
- Compared with SHA pinning: supports transitive dependencies, keeps workflow files readable, records source repository identity; it also satisfies the "Require actions to be pinned to a full-length commit SHA" policy for onboarded workflows.

## Key quotes
1. "Tags and branches can move." (Workflow dependency lockfiles)
2. "A lockfile pins every action your workflows depend on to a verified commit, so the code you reviewed is the code that runs." (Workflow dependency lockfiles, intro)
3. "It doesn't pin calls to reusable workflows (`jobs.<job_id>.uses`)." (Workflow dependency lockfiles)
4. "If you use a commit SHA when referencing the reusable workflow, you can ensure that everyone who reuses that workflow will always be using the same YAML code." (Reusing workflow configurations, Workflow templates)
5. "Reusable workflows also complement agentic workflows: an agentic workflow can call approved, deterministic reusable workflows rather than duplicating logic." (Reusing workflow configurations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q24 brief: GitHub Actions reusable workflows/composite actions are "pinned by SHA" | SHA pinning is still documented, but the current top recommendation is the `actions.lock` lockfile; reusable workflow calls still need SHA pinning | ⚠️ updated: lockfile now preferred |
| gh-aw compiles Markdown workflows to a `.lock.yml` [S-041] | Separate mechanism: `actions.lock` locks action dependencies of ordinary workflows; the docs position reusable workflows as deterministic steps agentic workflows can call | ✅ consistent, different artifact |

## Relevance to our framework
**References, packaging and pinning of skills/tools, Q24.** Concrete patterns to adopt:
- **Two reuse units with explicit contracts**, mirroring workflow vs composite action: a *flow* (multi-stage, owns its runners/agents, can receive secrets, logged per stage) and a *step pack* (a bundle of steps/skills running inside one stage, no secrets of its own). Both declare typed inputs with `required` and fail if a required secret or input is missing; never resolve silently to empty.
- **Reference syntax `owner/repo/path@ref`** for skills, prompts and policies from other repos, with local `./path` meaning "same commit as the caller".
- **A machine-generated lockfile is the primary pin**, not SHAs sprinkled in manifests: `factory.lock` with `workflows/manifests → dependencies` and, per dependency, `ref`, resolved `commit` (or digest) and the **source identity** (repo/registry IDs), regenerated only by `factory lock`, never hand-edited, verified at run time (unreachable or fork-only commits rejected). Cover transitive dependencies from day one (GitHub's lockfile gap on reusable workflows shows the cost of not doing so).
- **Policy can require the lock**: a gate that rejects running any lane whose manifests are not fully locked; CODEOWNERS on the factory definition directory; a bot opens update PRs.
- **Agentic and deterministic layers:** GitHub's framing (agents call approved deterministic reusable workflows) matches ADR-0003: our manifests should let an agent stage invoke approved deterministic flows (CI, deploy, release) by reference rather than reimplementing them in prompts.
