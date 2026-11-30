# GitHub stacked pull requests (gh-stack) and "Turn one giant AI-generated pull request to a reviewable stack"

> **Source record**
> - **ID:** S-144
> - **Author / org:** GitHub. Blog post by Julia Muiruri (Developer Experiences at GitHub); `github/gh-stack` repository and its agent skill by GitHub
> - **Type:** platform/repository (engineering blog post + open-source CLI extension with an agent skill)
> - **Date:** blog post 2026-08-04; repository read at commit `80b6d6e` (2026-11-16), skill metadata version 0.2.0
> - **URL:** https://github.blog/engineering/turn-one-giant-ai-generated-pull-request-to-a-reviewable-stack/ + https://github.com/github/gh-stack (files read: `README.md`, `skills/gh-stack/SKILL.md`, `skills/gh-stack/references/stack-design.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (blog post; the repo's skill and stack-design reference). The repo's Go source and full command reference were not reviewed; the blog post does not say whether the GitHub-side stack UI is in preview or generally available
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only for the blog post (copyrighted); the repository is MIT-licensed, but only notes are kept here

## Summary
GitHub's answer to giant agent-written PRs is to make agents **decompose work into a stack**: an ordered chain of small, single-concern PRs, each based on the branch below it, so each reviewer sees only one layer's diff. The blog post walks through a 1,721-line agent-built feature split into four layers (data, API, chat grounding, UI), each with its own reviewer checklist and owner, plus GitHub's "stack map" UI and its rule "read top-down, review bottom-up". The open-source `gh stack` CLI ships an **agent skill** that tells coding agents to plan the layers before writing code, put one concern per layer, stage changes deliberately, and use only non-interactive commands. It turns "small PRs" from a human discipline into something an agent is instructed to produce.

## Detailed notes
**The problem (blog).** Big features end up either as one huge PR that reviewers defer, or as a hand-maintained chain of small PRs that must be synced and rebased. Agents don't remove that choice; they "amplify the need to make it". Example: a prompt to add product search to a shopping assistant produced a single diff of over 1,700 lines, and the reviewer deferred it.

**The stack (blog).**
- Four layers: L1 `feat/catalog-data` (types, seed data, validation, data access; base `main`), L2 `feat/search-api`, L3 `feat/chat-grounding`, L4 `feat/grounded-ui`.
- Different owners review different layers (e.g. a data owner L1, a UI owner L4); each layer has a reviewer checklist (e.g. are types correct, are inputs validated).
- Multi-agent version: a data-modeler agent builds L1, a backend agent L2, a frontend agent L3–L4. Agents create the stack, branch from the right base, validate, and commit each layer only when CI is green. (The post walks through it manually but notes autonomous loops are the usual mode.)
- CI and merge rules are evaluated against each layer's base; checks run for every layer.
- **Stack map** in each PR to navigate layers. Reviewing: read top-down for the end goal, then review bottom-up so each layer builds on an approved one.
- If a lower layer changes, GitHub flags diverged branches and blocks merging ("Unable to merge as a stack"). The web **Rebase stack** button runs server-side, resets the committer to the clicker and produces unsigned commits (which can break signed-commit branch protection); the safer path is `gh stack rebase` / `gh stack sync` locally.
- Install: `gh extension install github/gh-stack`; agent skill: `gh skill install github/gh-stack` or `npx skills add github/gh-stack`.

**The agent skill (repo, `SKILL.md` and `references/stack-design.md`).**
- A stack is an ordered chain rooted on trunk; each branch has one PR on the branch below, "so a reviewer sees only that layer's diff". Foundational work at the bottom.
- **Non-interactive use:** a table of commands agents must always run with flags (`view --json`, `submit --auto`, `merge <target> --yes`, named `init`/`add`) because bare commands open TUIs and block forever under a PTY.
- **Branch placement:** create the stack *before* writing files; never implement everything on trunk and split later; when editing, check out the layer that owns the change, commit there and rebase upstack.
- **Designing a stack:** plan layers first (a stack is a dependency chain; reordering later is costly). Name branches `<topic>/<concern>`. Stage files deliberately per layer rather than `add -A`.
- **When to add a layer:** a new concern that depends on what's built so far, e.g. moving from backend to frontend or to tests/docs, a **different reviewer audience**, or the current diff already being large enough to review on its own. "A layer that cannot be described in one sentence is usually two layers."
- **One stack, one story:** a reviewer walking bottom to top should see the feature being built; unrelated work goes in a separate stack.

## Key quotes
1. "They amplify the need to make it." (blog, intro: agents and the choice of PR structure)
2. "The movement is directional: read top-down, review bottom-up." (blog, Reviewing the stack)
3. "Instead of one huge, un-reviewable pull request, teach coding agents to decompose work into a clean, ordered stack" (blog, subtitle)
4. "A layer that cannot be described in one sentence is usually two layers." (skill, stack-design.md)
5. "The failure mode to avoid is writing everything on one branch and trying to split it afterwards." (skill, stack-design.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-077 (Lethain) / S-069 (Intercom): small changes make review fast and are a precondition for AI approval | GitHub ships tooling and an agent skill to make agents produce small, single-concern PRs by construction | ✅ consistent |
| S-084: large agent PRs conflict more with their base | Stacks keep each layer small and provide cascading rebase/sync | ✅ consistent (mitigation, not measured here) |

## Relevance to our framework
- **(a) Deciding human vs. auto:** route **per layer, not per feature**. In a stack, the data-schema layer may need a full human review while the UI-copy layer qualifies for auto-approval; risk tiering becomes finer-grained and fewer lines reach a human.
- **(b) Learning criteria:** each layer is a labelled unit (concern, owner, checklist, outcome), which gives cleaner training data for "which change classes humans always approve unedited" than mixed mega-PRs.
- **(c) Keeping review sustainable:** make stacking a **factory rule enforced in the agent skill**: plan layers first, one concern and one reviewer audience per layer, a reviewer checklist per layer, read top-down and review bottom-up. Use the CLI's non-interactive flags in unattended lanes. Watch for the signed-commit pitfall of server-side rebases in client repos with branch protection.
