# Learnings (CodeRabbit documentation)

> **Source record**
> - **ID:** S-133
> - **Author / org:** CodeRabbit (product documentation)
> - **Type:** platform/repository (vendor documentation)
> - **Date:** unknown (living documentation page, read as published on the retrieval date)
> - **URL:** https://docs.coderabbit.ai/knowledge-base/learnings (Markdown version used: https://docs.coderabbit.ai/knowledge-base/learnings.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (embedded screenshots and the YouTube video not inspected)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
CodeRabbit's AI reviewer turns reviewers' natural-language replies into stored **"learnings"**: short self-instructions (e.g. "in auth middleware, prefer early returns over nested try-catch") tied to the organization, repository, file pattern and the person who said it. Each time it prepares a review comment it retrieves the learnings in scope and uses them as extra instructions. The page is the most concrete public description of **how a review tool turns human corrections into durable review criteria**, and of the governance around that: scope (repo vs. org), an optional admin approval delay, quarantine of learnings from unmerged PRs, a usage dashboard to find stale rules, and export as a docs PR. It does not describe any automatic merge or approval decision; learnings only shape comments.

## Detailed notes
**What a learning is.** A natural-language statement of a review preference, stored in an internal database associated with the Git organization. Purpose can be file-specific, repo-wide or org-wide. Metadata: PR number, filename, creating user, repository, usage count, last-used date. Learnings are meant for "incremental preferences that emerge during code reviews"; formal standards belong in review instructions or coding guidelines (which take precedence: "Path instructions precede learnings").

**How learnings are created.**
- *From chat:* a reviewer replies to a CodeRabbit comment with `@coderabbitai` and explains the team's preference. CodeRabbit decides whether to make a learning; when it does, it says so in a collapsible "Learnings added" section of its reply (explicit, visible change of future behavior).
- *From files:* `@coderabbitai add a learning using docs/coding-standards.md` imports a doc (or a CSV export) as learnings. Agent config files (`CLAUDE.md`, `.cursorrules`, Copilot instructions) are detected automatically as "code guidelines" instead.
- *Inferred by the pipeline:* the docs also mention "CodeRabbit-inferred Learnings created automatically by the review pipeline", which apply immediately to their source PR.

**How learnings are applied.** Before adding a comment, CodeRabbit loads the learnings for the configured scope and uses them as context or instructions. A learning tied to a filename pattern becomes eligible when that pattern matches a changed file, and is applied only if relevant to the change; path matches get priority.

**Governance controls (the part most relevant to us).**
- **Scope** (`knowledge_base.learnings.scope`): `local` (this repo only), `global` (all org learnings everywhere), `auto` (default: local for public repos, global for private). The docs warn that `global` can cross-contaminate stacks (Python rules leaking into React reviews).
- **Approval delay** (`approval_delay`, 0–30 days, default 0): when >0, new chat-sourced learnings become *pending requests*; admins approve or reject (singly or in bulk) on a Pending approvals tab, and requests **auto-approve after the delay** unless rejected. Pipeline-inferred learnings still apply immediately to their source PR.
- **Quarantine until merge** (SaaS): a learning created on an open PR applies only to that PR; it becomes repo-wide only after the PR merges into any branch. If the PR is closed unmerged, the learning stays scoped to it.
- **Credential redaction** at write time before storage and embedding.
- **Editing/deleting:** admins via dashboard; any user via a natural-language request in a PR comment; Enterprise via API.

**Observability of learned criteria.** A Learnings dashboard with KPI cards: total, **Active** (used in the last 30 days), **Never Used**, created this week; a table sortable by usage and last-used date; vector-similarity search by topic; filters by repo, path and user. A Knowledge Base page tracks how often learnings, path instructions and MCP integrations are applied to PRs.

**Export / promotion.** CSV export (all matching learnings or up to 100 selected), API export as JSON/CSV, and **"Create docs PR"**: CodeRabbit opens a PR adding selected learnings as a Markdown file (default `docs/coderabbit-learnings.md`) to a private repo, reviewed and merged like any other change.

**Maintenance advice.** Not every correction should become a learning (one-off migration exceptions should just be resolved). Explain the "why" so the rule generalizes; reply on the specific line so the learning is tied to the file pattern. Review learnings quarterly; delete contradictory ones; "update rather than accumulate", because conflicting learnings on one topic cause inconsistent behavior. If learnings seem ignored, add a reinforcement rule telling the model to re-check learnings.

## Key quotes
1. "it learns your team's code-review preferences based on chat interactions, and adds these preferences to an internal database" (About)
2. "pending requests auto-approve after the configured delay unless an admin rejects them first." (Adding a learning via comment)
3. "After the source pull request merges into any branch, its Learnings become available repository-wide and enter normal retrieval." (Learnings from an open pull request)
4. "Update rather than accumulate." (Maintaining learnings over time)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001: the learning loop turns human judgment into specs, then eval datasets, then deterministic guardrails | CodeRabbit turns human review replies into stored natural-language rules, with a route to promote them into a docs file via PR. It does not turn them into evals or deterministic checks. | ⚠️ partial: covers the first step (judgment to written rule) only |

## Relevance to our framework
- **(a) Deciding human vs. auto:** not covered directly; learnings shape review comments, not merge decisions. Useful only as input to the reviewer agent whose verdict feeds the gate.
- **(b) Learning criteria:** adopt the **"learned rule" record** almost as-is for the factory's review criteria: natural-language rule + scope (path pattern / repo / client) + provenance (who, which PR) + usage counters. Adopt three governance moves: (1) a rule learned on an unmerged PR stays quarantined to that PR until merge; (2) an optional approval delay where a named owner can veto a rule before it goes global, with auto-approval as default; (3) the "Learnings added" acknowledgement so humans see when their comment changed future behavior.
- **(c) Sustainable review:** the dashboard pattern (Active / Never used / last used) is a cheap way to keep the rule set from rotting, and "create docs PR" gives a promotion path from learned rule to versioned spec in the client's repo, which fits our factory-as-code control plane. Per-client scope (`local` vs `global`) maps onto our core vs. client-overlay split (F-001 D7).
