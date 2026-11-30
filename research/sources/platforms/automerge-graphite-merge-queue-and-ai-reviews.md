# Graphite: stack-aware merge queue, merge when ready, automations and Graphite Agent AI reviews

> **Source record**
> - **ID:** S-128
> - **Author / org:** Graphite
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs)
> - **URL:** https://graphite.com/docs/graphite-merge-queue (+ /docs/merge-queue-optimizations, /docs/merge-when-ready, /docs/automations, /docs/ai-reviews, /docs/ai-review-customization, /docs/ai-review-comments; read as Markdown via the docs' `llms.txt` mirror at graphite-58cc94ce.mintlify.dev)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for these seven pages (images not inspected)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Graphite's merge path has three automated layers. **Merge when ready** is per-PR auto-merge once branch protection is met. The **stack-aware merge queue** keeps trunk green at volume with speculative parallel CI, fast-forward merges of whole stacks, and batching that bisects or isolates the failing stack. **Automations** route PRs by author, inbox filters and file globs to reviewers, labels, comments or Slack. **Graphite Agent** (formerly Diamond) is an AI reviewer that comments but, in these docs, does not approve or gate merges. Its customization is the most measurable we have seen: every custom rule and exclusion has issues found, acceptance rate and up/down votes, and the docs tell teams to refine or remove rules with low acceptance. That is a concrete feedback loop for tuning review criteria.

## Detailed notes

**Merge queue**
- Purpose: prevent semantic merge conflicts and keep trunk green when checks are long and merge rate is high.
- Stack-aware: a whole stack enqueued together is validated in parallel and fast-forward merged without re-running CI on the exact same change. Not compatible with GitHub's own merge queue (an external-queue integration exists instead).
- Comments on the PR when added, merged, and failed/removed.
- **Parallel CI** = speculative execution: with concurrency 3 and stacks A–E queued, it tests A, A←B, A←B←C at once; on a failure (say C) it evicts C, cancels the dependent runs and restarts from D. Docs: extra CI only happens when CI fails in the queue, so flaky tests are the main cost; start with low concurrency if tests are flaky. Choice of "CI on each PR in the stack" (strongest) vs. "CI on the topmost PR" (cheaper). Reported customer results: about 1.5× faster merges (p95 −33%, p75 −26%), up to 2.5× for heavy stack users (vendor-reported).
- **Batching** (private beta): test groups of stacks together; on failure, find the culprit by full parallel isolation (default) or bisection, re-queue the passing stacks automatically, drop the failing ones.
- Prerequisite: the `graphite-app` bot must be allowed to bypass merge restrictions. Merged-through-queue PRs show as *closed* on GitHub (but *merged* in Graphite).

**Merge when ready**
- Graphite's equivalent of GitHub auto-merge: the user grants Graphite permission to merge once all branch protection rules are met; for a stack, each downstack PR merges when it individually becomes ready.

**Automations**
- Rule = filter trigger (any PR-inbox filter, plus file-path globs such as `**/myteam/**`) + actions (add reviewers or teams, assignees, labels, comment, Slack notification, GIF).
- Preview past PRs that would have matched before activating a rule. Rules match once per PR (re-evaluated on updates until they match), skip drafts, and leave a comment linking to the rule so the author can see why it fired.

**Graphite Agent AI reviews**
- Comments inline with problem, why it matters and a suggested fix; categories: logic bugs, edge cases, security, performance, accidentally committed code. Not run on PRs over 200,000 characters.
- Customization: **exclusions** (where not to comment; write narrowly scoped) and **custom rules** (prompts in the UI recommended over file-based rules; structure each as rule → bad example → good example → reasoning; avoid vague verbs like "flag").
- Files marked `linguist-generated` in `.gitattributes` are skipped and excluded when judging whether a PR is too large.
- PR-level filtering (author, paths, labels, title/description, parent branch) controls where reviews run, to focus cost on critical PRs.
- **Metrics:** per rule — issues found, PRs reviewed, accepted issues (led to code changes), acceptance rate, up/downvote rates; per exclusion — issues checked and caught. Dashboard overview: acceptance rate over time by category, downvote rate. Guidance: refine or remove low-acceptance rules, reuse high performers as templates.
- The docs say the agent "learns from feedback" but do not describe the mechanism.
- Nothing in these pages lets Graphite Agent approve a PR or act as a merge gate.

## Key quotes
1. "Parallel CI uses speculative execution, similar to branch prediction, to run CI for multiple enqueued stacks at the same time." (Merge Queue Optimizations)
2. "If your CI tests aren't flaky, the cost is low and the benefits are high: parallel execution only runs more CI when CI fails in the merge queue." (Merge Queue Optimizations)
3. "Refine or remove rules with low acceptance rates" (AI review customization, Using metrics to optimize)
4. "Rules match once per PR." (Automations, Manage rules)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: the binding constraint is human review capacity | Graphite's tooling optimizes queue throughput and reviewer routing; it keeps humans as the approvers (the AI only comments) | ✅ consistent |
| S-015 (code-review post): review rules need hygiene (≥2 PRs before a rule, delete stale rules) | Graphite operationalizes the same idea with per-rule acceptance and vote metrics | ✅ consistent (different mechanism) |

## Relevance to our framework
- **(a) Deciding human vs. auto:** Graphite keeps the decision with branch protection and humans; its contribution is making the *machine* side of merging cheap and safe at volume (speculative CI, batch culprit-finding). For our factory: the merge queue is necessary infrastructure once many agent PRs land per day, independent of who approves.
- **(b) Learning criteria:** adopt **per-rule acceptance metrics** for every review rule and risk criterion: how often it fired, how often humans acted on it (code changed), up/down votes. Rules below an acceptance threshold get revised or retired. This is a simple, auditable learning loop that needs no model training.
- **(c) Sustainable review:** automations with "preview past matches before activating", "fire once per PR" and "comment explaining why it fired" are good defaults for any routing rule the factory adds, so humans see why they were pulled in and aren't spammed repeatedly.
