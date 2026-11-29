# GitHub: Copilot code review approvals, rulesets for pull requests, and the merge queue

> **Source record**
> - **ID:** S-129
> - **Author / org:** GitHub
> - **Type:** platform/repository (official documentation and changelog)
> - **Date:** changelog 2026-09-01; docs unknown (living docs)
> - **URL:** https://github.blog/changelog/2026-09-01-copilot-code-review-can-now-approve-pull-requests/ (+ https://docs.github.com/en/copilot/concepts/agents/code-review, https://docs.github.com/en/copilot/how-tos/use-copilot-agents/request-a-code-review/configure-automatic-review, https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets, https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue; docs read as Markdown via GitHub's article API)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the changelog and the sections used (Copilot approvals, review effort, automatic review configuration, ruleset pull-request rules, merge queue settings)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Since September 2026 (public preview), Copilot code review gives every PR an **approval assessment** and, if admins opt in at enterprise, organization and repository level, can submit an approval that **counts toward required approvals** like a teammate's. Repository admins can restrict counting to PRs where *every* changed file matches up to 15 path globs. In the other direction, rulesets now **require one extra human approval for Copilot PRs not attributed to a person**, because "one approval" normally implies two people. Rulesets also supply the deterministic levers around these: required approvals, stale-approval dismissal, last-pusher rule, code-owner review, path-scoped required reviewer teams, required checks, and a merge queue with grouping and concurrency controls. **Adaptive** review effort lets Copilot pick review depth by PR complexity and risk.

## Detailed notes

**Copilot approvals (changelog + concept page)**
- Every Copilot review now includes an approval assessment in its overview comment; the assessment alone doesn't count toward merge requirements.
- Off by default. Enterprise: leave off or let orgs decide. Org: "Count Copilot approvals toward merge requirements" = enabled everywhere / let repositories decide / selected repos / disabled. Repository ("Auto-approval"): allow Copilot to approve; allow its approvals to count; optional **file-path globs** (≤15): approvals count only on PRs where every changed file matches a glob; blank = all files.
- New commits dismiss Copilot's approval like a human's; re-request for a fresh one.
- The docs do not describe the criteria behind the approval assessment.

**Review effort (concept page)**
- Lite (~$0.25 avg), Balanced (~$1.50 avg, default), Max (~$10 avg, several high-reasoning models). **Adaptive** (public preview): Copilot picks Lite/Balanced/Max "based on the complexity and risk of your pull request", capped by the configured maximum. Precedence for which level applies: per-request choice → previous level on this PR → requester's setting → repo → org → enterprise → default.
- Automatic reviews via rulesets ("Automatically request Copilot code review", optionally on every push and on drafts); user settings cannot turn off what a ruleset turned on. Review instructions come from `.github/copilot-instructions.md`, path-scoped `.github/instructions/**/*.instructions.md`, `AGENTS.md`, and skills, read from the PR's head branch.

**Ruleset pull-request rules (available-rules page)**
- Require a PR; required approvals 0–10 from writers or code owners.
- Dismiss stale approvals when the diff changes (also when the merge base brings new changes).
- Require code-owner review (any one owner suffices).
- **Require approval of the most recent push by someone other than the last pusher**: a lighter alternative to dismissing all stale reviews; GitHub notes dismissal is safer against "hijacked" PRs.
- **Additional approval for unattributed Copilot PRs** (public preview, on by default): +1 required approval when Copilot opens a PR under its own identity (e.g. prompted from a Slack/Teams thread); no effect when 0 approvals are required. If cleared and last-pusher approval is required, at least one approval covering the last push must come from someone other than Copilot.
- **Required reviewers by path**: up to 15 teams, each with a required count (0 = visibility only) and `.gitignore`-style file patterns, including negations.
- Require all comments resolved; restrict who can dismiss reviews; required status checks (strict = branch up to date); required code-scanning results by severity.

**Merge queue (managing-a-merge-queue page)**
- Settings: merge method; build concurrency (1–100 concurrent `merge_group` builds); "only merge non-failing PRs" (if off, a failing PR can ride in a group whose last PR passes, which tolerates flaky tests but can let failures through); status-check timeout; min/max PRs per merge (max limits how many changes ship in one deploy); wait time for the minimum group.
- CI must listen to the `merge_group` event (Actions) or `gh-readonly-queue/{base}` branches (other CI). Failing groups are removed and later groups rebuilt; "jump to top" rebuilds everything in progress.

## Key quotes
1. "An approval assessment alone does not count toward merge requirements." (Changelog, Approval assessments)
2. "When enabled, Copilot can submit an approval that counts toward the repository's required-approvals rule." (Changelog, Turning on approvals)
3. "Requiring one approval usually means two people are involved in a change: the person who wrote it and the person who approved it." (Available rules for rulesets, Additional approval for unattributed Copilot pull requests)
4. "If you are concerned about pull requests being \"hijacked\" (where unapproved content is added to approved pull requests), it is safer to dismiss stale reviews." (Available rules for rulesets)
5. "You can select **Adaptive** to let Copilot choose Lite, Balanced, or Max based on the complexity and risk of your pull request." (Copilot code review concept page, Review effort level)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| I-011: "the person who prompted a change can never be its only approver" | GitHub encodes a close variant: an unattributed agent PR needs one *more* human approval; last-pusher rule requires someone other than the last pusher | ✅ supported (as a platform default) |
| I-011: "AI may approve the lowest tier" | Copilot approvals can count, restricted to PRs whose files *all* match admin-set globs | ✅ supported (tier defined by paths) |
| F-003: "sensitive areas automatically require a second human" (Linear, S-090) | Path-scoped required reviewer teams with per-team counts implement this natively | ✅ supported |

## Relevance to our framework
- **(a) Deciding human vs. auto:** the host platform now ships the minimum viable tiering: AI approval counts only inside an allow-list of paths (all files must match), path-scoped human teams elsewhere, and an extra human for agent-originated PRs. A factory on GitHub should configure these natively and treat its own policy engine as a layer on top, not a replacement.
- **(b) Learning criteria:** nothing here learns; but Adaptive effort is a pattern worth copying: the *depth* of automated review scales with assessed risk, within an admin cap, before any human is involved.
- **(c) Sustainable review:** "+1 approval for unattributed agent PRs" exposes the accountability gap in Slack-triggered work (cf. F-003's accountable-human rule): our factory should always attribute agent PRs to a requesting human so they don't silently double the review load. Merge-queue max group size doubles as a blast-radius cap per deploy.
