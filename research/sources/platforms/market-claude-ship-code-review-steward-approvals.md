# Claude Ship: Code Review, PR Steward and Claude Approvals (`.claude/approvals.yml`) + Code Review costs

> **Source record**
> - **ID:** S-530
> - **Author / org:** Anthropic (Claude Code docs)
> - **Type:** platform/repository (product docs)
> - **Date:** unknown (living docs, undated; current as retrieved). Code Review is GA; PR Steward and Claude Approvals are in public beta.
> - **URL:** https://code.claude.com/docs/en/claude-ship.md · https://code.claude.com/docs/en/approvals.md · https://code.claude.com/docs/en/approvals-policy.md · https://code.claude.com/docs/en/approvals-github-rules.md · https://code.claude.com/docs/en/pr-steward-security.md · https://code.claude.com/docs/en/code-review-costs.md (+ docs index https://code.claude.com/docs/llms.txt; plan prices from https://claude.com/pricing)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for claude-ship, approvals, code-review-costs; approvals-policy and pr-steward-security read by section (headings, keys and limits); approvals-github-rules downloaded, skimmed. Setup pages, classifier reference and troubleshooting pages known from the index only. Pricing page read through a fetch summary. The Claude Code changelog has no dated entry naming Claude Ship, so its launch date is unknown.
> - **Cited in:** —
> - **Agenda:** Q11, Q12
> - **Content policy:** notes only (copyrighted product docs)

## Summary
Anthropic now ships, as a hosted product for Claude Team and Enterprise organizations, almost exactly the PR half of our factory: **Code Review** (finds bugs, inline comments by severity), **PR Steward** (pushes fixes for failing checks, merge conflicts and review comments, and is designed never to approve or merge) and **Claude Approvals** (a GitHub check driven by a policy file, `.claude/approvals.yml`, read from the default branch, that sets how many people must approve a change to a path and where Claude itself may approve). Rules combine by taking the strictest verdict, can depend on facts about the PR (lines changed, authors, target branch) and on model "classifiers" (e.g. `claude/code_review = pass`, `repo/change_risk <= medium`), and start in a billed **observe mode**. All three are billed by tokens from usage credits, with per-service monthly spend limits. The docs are candid about the failure modes: a non-required check, `seats: 1` (the author can fill it) or GitHub counting Claude's approval can let a change merge with nobody but its author looking.

## Detailed notes

### Claude Ship overview
- Three agents for GitHub PRs: Code Review (logic errors, security vulnerabilities, edge cases), PR Steward (works on feedback and failing checks, pushes commits), Claude Approvals (checks PRs against a policy you write). Together they take a PR "through review, fixes, and an approval decision"; settings plus GitHub branch rules decide what merges.
- Setup order recommended: Code Review → PR Steward (start in **Manual (`@claude steward`)** mode; "PR Steward has no spend limit of its own until you set one") → Approvals (start in observe mode, which is billed).
- Adding `.claude/approvals.yml` changes which PRs Code Review reviews automatically: where every changed file is covered by a policy, automatic reviews stop unless a rule names `claude/code_review` (e.g. under `advisory`).
- Availability: Team and Enterprise plans only. Not available with Zero Data Retention, the HIPAA configuration or customer-managed keys; Approvals also cannot start under FERPA or Access Transparency settings. Approvals works on github.com (incl. GitHub Enterprise Cloud).
- Billing: each agent billed on token usage via usage credits, separately from plan usage. Turning off usage credits does not stop a running agent; you must turn the agents off (Approvals first, because a policy can start billed reviews even where Code Review is off).

### Claude Approvals (concept + policy reference)
- A check named **Claude Approvals** reports what is still needed (e.g. "Waiting on human review from any person (1/2)"); Claude posts a comment with reasons and, where policy allows, an approving review (from `claude[bot]`, or `claude-approvals[bot]` on PRs Claude itself opened).
- Policy keys: `version`, `mode` (`observe` or enforced), `rules`, each with `purpose`, `paths`, and at least one of `verdict`, `advisory`, `findings`, `reuse`; optional `if` conditions and `override`s.
- `verdict`: `claude: approves | comments | blocks` and `seats` (0–16 people, or up to eight sets with `count` and `from`, e.g. a team). People lists: `humans` (authors included; a machine user counts as a person; Claude's own user account does not), `bots`, `everyone`, `bot:<name>`, `pr/authors`, `"!pr/authors"`.
- Facts available to `if`: e.g. `pr/files_changed`, `pr/authors`, `pr/opened_by`, `pr/approved_by`, target branch. Classifiers: Anthropic-provided (`claude/code_review`, `claude/diff`) and custom `repo/` classifiers answering a question you define; each classifier run is billed.
- Example starter policy: two people for every change, or one person plus Claude's approval "when Claude's review passes" via an `override` on `claude/code_review = pass`; `.claude/**` itself has no override, so policy changes always need two people.
- Combination: Approvals takes **the strictest** of the verdicts that apply; Claude approves only if every applicable rule says `approves` and every changed file is covered.
- Policy is read **from the default branch**; a policy change in an open PR is linted but its rules do not apply to that PR.
- `reuse` decides which approvals survive a new push (e.g. keep seats when `claude/diff <= same_intent` and the review passes); `findings` decides who may close a classifier's finding (e.g. leads, excluding the PR's authors).
- Conditions **cannot read CI results**; CI stays a separate required GitHub check.
- Who controls it: anyone who can merge a policy file into the default branch can turn Approvals on; an Organization Owner can turn it off org-wide.

### "Merges without human review" (explicit warnings in the docs)
- The check blocks only if made a **required** check in GitHub (normally not in observe mode).
- `seats: 1` can be filled by the author; `seats: 0` lets a bot-written PR merge with no person looking.
- Where GitHub requires one approval, Claude's approving review can be that approval.
- A rule with `claude: approves` starts no Code Review by itself, so Claude can approve unreviewed code unless the rule waits for `claude/code_review = pass`.
- With GitHub auto-merge or a merge queue and a policy that doesn't require a person, a change can merge "without anyone acting".

### PR Steward security
- Acts through its GitHub App with read/write on contents, PRs and issues (and optionally Actions/workflows). Sessions run in auto mode; permission requests are denied.
- Designed not to approve or merge; commands that merge, enable auto-merge or force-push are denied by permission rules and screened by auto mode's check; the docs tell you to require reviews via branch rules and keep the Claude app off ruleset bypass lists.

### Code Review costs
- No flat per-review price: billed on tokens through usage credits, to the organization; cost scales with review level, change size, surrounding-code complexity and the number of candidate issues to verify. Frequency settings: once after PR creation, after every push (default when a repo is added from the admin page), or manual (`@claude review`).
- Recommended pilot: set a monthly Code Review spend limit, run on a few repos, read the per-repo average cost per review, multiply by monthly PR volume (and pushes per PR).
- Reviews are skipped (with a PR comment) when the Code Review limit, org spend limit or credit balance runs out. Analytics page: PRs reviewed, monthly cost, auto-resolved comments, findings by severity, per-repo breakdown at list price.

### Plan prices (claude.com/pricing, fetch summary)
- Pro $20/month ($17 annual); Max $100; Ultra $200; Team standard seat $20/seat/month annual ($25 monthly), premium seat $100 ($125); Enterprise $20/seat/month annual, 20-seat minimum, usage billed at API rates. Claude Ship usage is billed on top via usage credits.

## Key quotes
1. "Your settings and GitHub branch rules determine what merges." (Claude Ship overview)
2. "Steward is designed not to approve or merge pull requests." (Claude Ship overview)
3. "Approvals reads policy files from the default branch, so the file's rules apply once it's merged." (policy reference)
4. "A condition can't read CI results, so keep CI as its own required check in GitHub." (Approvals)
5. "A pull request can merge when nobody but its author has looked at it." (Approvals, "Merges without human review")

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §6: SaaS agent platforms leave the client to "build the governance and method" | Anthropic ships the governance mechanism for PRs (path-scoped seats, AI approval only where policy allows, strictest-wins, policy read from default branch, observe mode, spend caps). The method (which tiers, which paths, review budget, lanes) is still the client's to write | ⚠️ differs: the mechanism is now native; only the method and the cross-vendor layer remain ours |
| F-003 / I-011: risk-tiered approvals, AI may approve the lowest tier, sensitive paths need a second human, the prompter can never be the only approver | All expressible in `.claude/approvals.yml` (`seats` by path, `claude: approves` only on low-risk paths, `"!pr/authors"` people lists). But the default `humans` list counts the author, so "never the only approver" is not the default; it must be written | ✅ confirmed as a pattern; ⚠️ the safe default differs |
| Values 6 ("We don't let an agent approve, merge or widen its own rights") | PR Steward is denied merge/auto-merge/force-push; Approvals policy is read from the default branch so a PR cannot relax its own rules; but Claude *can* post an approving review that GitHub counts | ⚠️ partly: Claude may approve if a human-merged policy allows it, which matches our "set by a human-merged Policy" stance |
| ADR-0003 / Values 5: gates enforced server-side, not by prompt | Seats, strictest-wins and default-branch policy are fixed checks; classifiers (`claude/code_review`, `repo/change_risk`) are model judgement and can relax a rule via `override` | ⚠️ mixed: fixed structure, model-judged overrides |

## Relevance to our framework
- **Q11 answer for Anthropic: already shipped, not "within 12 months".** Merge tiers as a policy file, an AI reviewer, a fix-it agent that cannot merge, observe mode, spend caps and an analytics page are native for Team/Enterprise on github.com. What it does not do: other forges (GitHub only), other agents' PRs as first-class (it reviews any PR, but the stack is Claude-only), lanes/queues/review-budget WIP limits, client-owned run logs outside Anthropic, ZDR/HIPAA/CMEK clients (excluded).
- **(a) Pattern:** path-scoped approval policy in the repo, read from the default branch, strictest rule wins, start in observe mode, AI approval allowed only where a human-merged policy says so, and the fix agent never merges.
- **(b) Lightest adoption:** do not build our own merge-tier engine for GitHub clients on Claude. Make `mergeTiers` in `.factory/` *compile to* the native policy (`.claude/approvals.yml`, Cursor `APPROVAL_POLICY.md`, GitHub rulesets with path-scoped required reviewers, S-129) and keep only a thin, vendor-neutral fallback check for clients without one. Copy two details now: **observe mode** for any new gate, and **policy read from the base branch** so a PR cannot relax its own tier. Ship a default that excludes the author (`"!pr/authors"`) because the vendor default does not.
- **(c) Values:** serves *borrow proven parts* and *thin by default* (stop building what the vendor ships); serves *the client owns it* (policy lives in the client's repo). Strains *seams, not vendors* (Claude-only, GitHub-only, Team/Enterprise-only) and *safe by structure* where classifiers relax a rule. Positioning consequence for Q12: our differentiator cannot be "we have merge tiers"; it has to be the cross-vendor method, the review budget sized to the client's people, and running it for clients who lack the staff to configure and watch it.
