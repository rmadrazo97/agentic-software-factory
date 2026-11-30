# gitStream (linear-b/gitstream) policy-as-code PR routing (+ LinearB, "The AI code review bottleneck: why AI code waits 5x longer")

> **Source record**
> - **ID:** S-147
> - **Author / org:** LinearB (engineering-analytics vendor). gitStream automation library (open source); resource page by LinearB (no individual author)
> - **Type:** platform/repository (open-source automation library + vendor resource page)
> - **Date:** repository read at commit `5cd1030` (2026-08-30); resource page "Updated November 2026" (published 2026-11-10 per page metadata reported by the fetch tool)
> - **URL:** https://github.com/linear-b/gitstream (files read: `docs/automations/` READMEs for approve-safe-changes, provide-estimated-time-to-review, additional-review-for-large-pr, the Claude Code and AI-assistance labelling automations; `.cm` files `approve-safe-changes.cm`, `approve_tiny_changes.cm`, `provide_estimated_time_to_review.cm`; `docs/filter-functions.md` entries `estimatedReviewTime` and `isFormattingChange`) + https://linearb.io/resources/ai-code-review-bottleneck
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the listed repo files and the resource page's public text. The underlying LinearB 2026 Software Engineering Benchmarks Report is gated and was not read: its numbers are recorded only as cited by the page
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (the gitStream repository is Apache-2.0; the resource page is copyrighted)

## Summary
gitStream is LinearB's "policy-as-code" PR workflow engine: YAML+Jinja `.cm` files in the repo describe conditions (file types, diff shape, size, estimated review time, authorship) and actions (label, approve, require N reviewers, assign reviewers, comment). Its open automation library includes ready rules to **auto-approve safe changes** (docs, tests, images, formatting-only), **auto-approve one-line changes**, **label every PR with an estimated review time** (an ML estimate, color-coded), **require two reviewers for large PRs**, and **label PRs assisted by Claude Code, Copilot, Cursor or other AI tools**. LinearB's November 2026 resource page supplies the "why": in its 2026 benchmarks, agentic PRs wait 5.3x longer for pickup (17.6 h vs 3.4 h at p75), only 32.7% of AI-generated PRs are merged within 30 days vs 84.4% of human ones, and AI-assisted PRs are 2.6x larger. Its prescription: a named human owner for every agent PR at assignment, automated approval for safe and tiny changes, extra review for sensitive and large changes, and tracking pickup time and acceptance rate per team.

## Detailed notes
**gitStream mechanics (repo).**
- A `.cm` file has `automations:` blocks with `if:` conditions and `run:` actions (`add-label@v1`, `approve@v1`, `add-comment@v1`, `set-required-approvals`, reviewer assignment), plus named expressions.
- **Approve safe changes:** if the PR only touches docs, tests or images, or is a formatting-only change, then label `safe-change`, approve and comment that it was auto-approved as safe. `isFormattingChange` minifies old and new code (Prettier-supported languages) and compares; otherwise falls back to whitespace normalization.
- **Approve tiny changes:** one file and net ≤1 line, then label `single-line` and approve with an explanation.
- **Estimated time to review:** every PR gets a label `"<N> min review"`, green under 5 min, yellow 5–19, red 20+. `estimatedReviewTime` is described as an ML model over PR metadata, mainly additions/deletions per change type (code, data, configuration), with data files, lockfiles and CI files excluded. The label updates on every PR change.
- **Additional review for large PRs:** 10+ changed files, ETR ≥30 min and something under `src/`: require 2 approvals and comment why.
- **AI-authorship labels:** label PRs as Claude Code-assisted if the author name contains "Claude" or a commit has a `Co-Authored-By` Claude line; alternatives use known-user lists, tags, or a checkbox micro-survey asking the author which AI tools they used. Equivalent automations exist for Copilot and Cursor.

**The AI code review bottleneck (resource page).**
- Definition: the queue that forms when AI generates PRs faster than engineers with context can review them; visible in data as rising pickup time and falling acceptance rate weeks before delivery slips.
- Cited LinearB 2026 benchmark numbers: pickup p75 17.6 h (agentic) vs 3.4 h (unassisted), "5.3x"; acceptance (merged within 30 days) 32.7% vs 84.4%; AI-assisted PRs 2.6x larger. Causes LinearB traced: unclear ownership (no one was asked to review), agentic flows pointed at low-priority backlog work, and reviewer hesitation on large, complex AI PRs.
- External figures cited: Stack Overflow 2025 survey (66% cite "almost right" AI output; 45% say debugging AI code takes longer), a Fastly survey via TechCrunch (>95% spend extra time fixing AI code).
- Prescriptions: set the human owner when the agent's task is assigned; automate approval for safe and tiny changes with gitStream; protect hands-on coding time of senior reviewers and run quarterly surveys on review load; track pickup and acceptance for agentic vs manual work per team; list agentic PRs open >30 days and check for owners. Cites Warp CEO Zach Lloyd: routine agent PRs under a single human review, sensitive code needs human ownership and dual review.
- The page frames a "dark factory" (agents write code, policies decide what merges) as the direction, with the human reader as today's constraint.

## Key quotes
1. "Agentic AI pull requests wait 5.3x longer for a reviewer than unassisted ones" (resource page, Summary)
2. "An agent can open a pull request, but it cannot argue for it in review or chase it to merge." (resource page, Give every agent-authored pull request a human owner)
3. "This PR is considered a safe change and has been automatically approved." (`approve-safe-changes.cm`, comment text; Apache-2.0)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-079 (Chen–Stratton): PR-to-merge time rose after agent adoption | LinearB's benchmark reports 5.3x longer pickup for agentic PRs and much lower acceptance | ✅ consistent (vendor data, methodology not public) |
| F-003 / I-008: every work item has an accountable human and an executing agent | LinearB names "no named owner" as the first cause of agent-PR wait time and prescribes owner-at-assignment | ✅ confirmed |
| F-003: "Shopify/Intercom: gate policy is a per-client setting" | gitStream implements routing policy as versioned per-repo config files | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** a ready, open-source **policy-as-code** pattern: per-repo `.cm` files declare which change classes auto-approve (formatting, docs, tests, images, one-liners), which need two reviewers (large, `src/`-heavy), and how AI-authored PRs are labelled. Our factory's lane rules can be expressed the same way and versioned with the client's code.
- **(b) Learning criteria:** LinearB's two metrics, **pickup time** and **30-day acceptance rate** split by agentic vs. manual and by team, are the simplest health signals for whether routing is right. Falling acceptance in a lane means its auto tier is too wide or the work is low-value; long pickup means ownership or queue design is broken.
- **(c) Keeping review sustainable:** (1) an **estimated-review-minutes label** on every PR makes queues sortable and lets reviewers batch short ones; (2) assign a named human owner at task creation so no agent PR is orphaned; (3) don't point autonomous lanes at low-priority backlog that nobody will review; (4) cap open agent PRs per owner. Caveat: auto-approving all "tests-only" changes is risky for agent work (an agent can weaken tests), so for agent lanes tests-only should not be a safe class by default.
