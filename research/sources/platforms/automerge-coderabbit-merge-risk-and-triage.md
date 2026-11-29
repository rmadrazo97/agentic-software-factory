# CodeRabbit: Merge Risk, approval risk limits, approval policies, and Triage (ranking and automation rules)

> **Source record**
> - **ID:** S-130
> - **Author / org:** CodeRabbit
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs)
> - **URL:** https://docs.coderabbit.ai/pr-reviews/merge-risk (+ https://docs.coderabbit.ai/pr-reviews/approval-risk-limits, https://docs.coderabbit.ai/pr-reviews/approval-policies, https://docs.coderabbit.ai/pr-reviews/automatic-approvals, https://docs.coderabbit.ai/triage/index, https://docs.coderabbit.ai/triage/prioritization, https://docs.coderabbit.ai/triage/rules, https://docs.coderabbit.ai/triage/slack; read as `.md` sources)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for Merge Risk, risk limits, approval policies, Triage overview, prioritization and rules; automatic-approvals and Triage-in-Slack read for the requirements and digest sections only
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
CodeRabbit is the most complete public example of an AI reviewer wired into approval *and* merge with explicit risk semantics. After each review it rates **Merge Risk** (Minimal → Critical) for the current commit; `max_merge_risk` caps the level at which CodeRabbit may approve, with **path and team overrides** (stricter for `packages/auth/**`, looser for SRE leads, `enabled: false` for `infra/production/**`). A missing or stale rating **never counts as low risk**. The docs separate three questions: does the AI approve (risk limits), how many approvals are needed (the Git host's branch rules), and does a machine merge (Triage rules). **Triage** then manages human attention at volume: one cross-repo queue ranked by *value* (issue severity, linked Jira/Linear priority, PRs blocked behind it), with *next action* kept separate from priority, close candidates for stale work, a twice-daily Slack digest, and rules that merge low-risk changes, auto-fix CI and feedback, and close stale PRs.

## Detailed notes

**Merge Risk**
- Assigned at the end of each review from remaining findings and whole-change context; shown in the summary comment with the commit SHA it covers.
- Counts concrete risk: correctness, data integrity, security, availability, runtime/deploy behavior, permissions, **difficulty of rollback**, plus parts the review couldn't cover. Doesn't count importance of the touched code, generic rollout uncertainty, pre-existing debt or "the mere possibility of undiscovered bugs", unless the team's `merge_risk_instructions` say so (e.g. "Database migrations and billing changes are high risk. Docs-only and test-only changes are low risk.", up to 3,000 characters).
- Levels: Minimal (no risk remains), Low (mergeable, owner should know), Moderate (material issue to resolve unless accepted), High (likely serious failure), Critical (severe impact). Any remaining risk means at least Low.
- Instructions can raise risk and quote the instruction; a statement that discounts risk only re-weights, "never removes a risk the review found". PR descriptions can't change the instructions.
- No rating when the review didn't complete, nothing was reviewable, or the final assessment failed; then the limit treats risk as unknown and approval is withheld.

**Approval risk limits and policies**
- Automatic Approvals (off by default) approves only when: latest commit fully reviewed, required threads resolved, no failing Pre-Merge Check, within risk limits, no disabling override.
- `max_merge_risk` (and `max_security_risk` from a Security Architecture Review). Without a limit, CodeRabbit approves at any level, Critical included.
- Overrides by `teams`, `paths` or both; strictest matching value wins; one matching file applies the override to the whole PR; deleted and renamed paths count; files excluded from review still count. `enabled: false` forces human approval whatever the score; the `approve`/`resolve` chat commands can't bypass it. If team membership or the full changed-file list can't be verified, approval is withheld.
- Withholding is explained in the summary ("Automatic approval withheld", with next step and assessed commit) and CodeRabbit dismisses its own earlier approval. "Risk alone never makes CodeRabbit request changes": a high-risk PR with resolved findings simply waits for people.
- Approval-policy recipes (GitHub): CodeRabbit **or** a person (1 required approval); CodeRabbit **plus** a person (2); **people for higher-risk changes** (2 required + `max_merge_risk: low`: CodeRabbit + one person when risk ≤ Low, two people otherwise); people only. Turn on stale-approval dismissal. With one required approval, an author's `@coderabbitai approve` can satisfy it; `allow_author_approval: false` closes that shortcut.
- Config from a trusted same-repo branch applies to its own review; to prevent a PR from loosening its own limits, set the configuration source to the default branch.

**Triage: prioritization**
- Two separate answers per PR: **priority** (worth acting on vs. everything else) and **next action** (what must happen for it to move). Blockers (failing checks, conflicts, stale approval) shape the next action, not urgency: "A trivial dependency bump with red checks should not outrank a customer-facing fix that is simply waiting for a reviewer."
- Precedence: manual override > CodeRabbit verdict (model-produced, with reason, recomputed only when evidence changes) > administrator Priority Guidance (plain-language policy compiled into P0–P3 rules; unsupported parts are reported, not approximated) > base score (validated issue severity, linked Jira/Linear priority, number of PRs blocked behind it). Automatic P0 needs a validated High/Urgent linked issue.
- Each card has one-line priority reasoning; comparative explanations preferred, mechanical restatements rejected. No numeric score is shown, deliberately.
- **Close candidates**: duplicates/superseded and gone quiet, abandoned and blocked, or base drifted too far. Never auto-nominated if watched, security/incident, release-critical or high risk.
- Slack: a scheduled digest of the top of your queue once or twice a day; approve or close from the message.

**Triage: automation rules**
- Templates: **Merge low-risk changes** (open, non-draft, Triage Risk Low, Review depth Light → squash merge after required checks and reviews pass); **Auto-fix PRs** (fix failed CI, CodeRabbit and human feedback, 3 repair rounds by default, max 10); **Close stale PRs** (30 days no human activity, comment then close); Slack reminders; urgent-fix reminders.
- Conditions include Risk, Review depth (Light/Standard/Thorough/Later, combining effort, risk and need for human judgment), Blast radius, Issue severity, Workflow state, Change type, provider review decision, last human activity. "Missing, incomplete, or stale evidence stays unknown; it cannot authorize an action."
- A merge rule never overrides branch protection; Triage Risk is a different score from Merge Risk, so the approval policy, not the merge rule, keeps risky PRs for humans.
- Safety in rollout: **Review matches** preview with eligibility explanations before enabling; PRs already matching at enablement aren't acted on automatically; selections capped at 50; editing a rule creates a new version and cancels pending actions; conflicting rules block activation; full per-rule execution history; only org admins can enable merge/close/auto-fix actions.

## Key quotes
1. "CodeRabbit never treats a missing assessment as low risk." (Approval risk limits, When CodeRabbit withholds approval)
2. "Risk alone never makes CodeRabbit request changes." (Approval risk limits)
3. "So mechanical state drives the next action, and value drives the priority." (How Triage prioritizes)
4. "Missing, incomplete, or stale evidence stays unknown; it cannot authorize an action." (Triage rules, Triggers)
5. "Risk limits decide whether CodeRabbit approves; Triage conditions decide when automation acts. Neither replaces the other." (Choose an approval policy)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| I-011: AI approves the lowest tier, sensitive paths need a second human | Exactly the "people for higher-risk changes" recipe plus path overrides and `enabled: false` | ✅ confirmed as a shipped configuration |
| I-009: a "Needs you" digest instead of interruptions | Triage digest, once or twice a day, ranked by value with a next action per PR | ✅ consistent |
| F-003: the factory should fix its own conflicts, CI failures and review comments before anything reaches a person (S-076) | Auto-fix rule: CI failures, AI and human feedback, bounded repair rounds | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** adopt the three-way split (AI approval cap / host-enforced approval count / merge automation) and the risk semantics: rate *risk that remains after review* per commit, include rollback difficulty, let teams add plain-language risk instructions that can raise but never erase a found risk, and fail closed on missing or stale ratings. Path/team overrides with `enabled: false` give always-human zones that no score can open.
- **(b) Learning criteria:** Priority Guidance shows a way to let managers express criteria in plain language that is compiled into explicit, inspectable rules (and reports what it could not express). Manual overrides beat model verdicts and are recorded, which is the raw data for learning from managers' decisions.
- **(c) Sustainable review:** separate *priority* from *next action*, rank by value (linked issue priority, work blocked behind it), auto-nominate close candidates with safeguards, and deliver a short digest. Rule rollout hygiene (preview matches, no retroactive action, versioned rules, execution history) is a good template for every automation the factory adds.
