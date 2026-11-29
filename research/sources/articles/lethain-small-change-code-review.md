# Speeding up code review with small-change

> **Source record**
> - **ID:** S-077
> - **Author / org:** Will Larson (CTO, Imprint), blog *Irrational Exuberance* (lethain.com)
> - **Type:** article (first-hand blog post)
> - **Date:** 2026-10-17
> - **URL:** https://lethain.com/small-changes/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Imprint's answer to review overload from agent-driven PR volume: a **"small-change" fast path** whose eligibility is decided by CI (a non-human-modifiable GitHub check), not by the author. A change qualifies if it is under 1,000 lines, has no P1/P2 findings from the AI review bot, its author has 10+ merged PRs in each touched service, it touches few services and no shared libraries, and per-path config does not exclude it (e.g. money movement). Eligible PRs can be approved by a review skill that may only **approve or ignore**, never comment. Larson also names the anti-pattern **"meat proxy review"**: humans running their local agents to review, producing comment floods that other agents then answer. Errors from small-changes are treated as system failures to fix in verification, CI or the harness, not individual blame. It is a concrete, tunable policy for deciding which agent or human changes get light human review.

## Detailed notes

**Context and data (Imprint)**
- Average engineer merges 4x more PRs than two years ago; two teams 10x; one engineer 25x the old average.
- Quality improved: incidents down 42% and critical incidents down 78% half-over-half.
- p50 PR review time went from ~33 to ~77 minutes, tracking merged-PR volume closely.

**Why review PRs (four reasons) and the proposed replacement for each**
1. Knowledge sharing: must move to operating on **clusters of PRs** rather than individual PRs.
2. Preventing errors: CI/CD plus harness verification (poteto's pstack) beat review.
3. Preventing malicious behaviour: fixed rules (certain objects/files always need review), anti-abuse mechanisms, auditing and audit-log inspection.
4. Compliance controls: today require independent human review in a subset of repos. Changes are made cautiously.

**small-change mechanics**
- When a PR is marked ready, CI decides eligibility and publishes it as a passing GitHub check (a label exists for filtering, but the check is authoritative and not human-modifiable).
- Criteria: <1,000 LOC; no P1/P2 findings from the `ai-code-review` bot; author "experience" = 10+ merged PRs in each touched service/app directory; touches fewer than N services (N=1 in the frontend monorepo, 3 in the backend monorepo); shared libraries/utilities ineligible; per-repo `.small_change` file allows per-path tuning (e.g. exclude money movement).
- Slack automation tags every PR mention with state reactions (failing tests, approved-but-running, ready to merge) plus a small-change reaction.
- Two shared skills distributed across harnesses: `review-small-change` reviews all open small-changes in given repos and **approves** if all checks pass and nothing sensitive (payments, security) is touched; it has only two options, approve or ignore, and **never comments**. `review-pr-cluster` reviews batches of PRs to surface common themes and suggest discussions or new verifications.
- Social contract: any error caused by a small-change is a **system failure**, fixed in ai-code-review, verification, CI/CD or harness.
- Took about two days of intermittent attention to build; tuning expected to continue indefinitely.

**"Meat proxy review" anti-pattern**
- Team overwhelmed → members review with their local harness → PRs get many comments of unclear validity and unclear endorsement by the human reviewer → authors must disprove them → authors use harnesses to answer harness comments → review becomes an illusion with no learning. Better: invest in centralised review, the harness's loop for addressing that review, and then simply stamp approval.

**fleet: risk-based reviewer count**
- The central cloud harness (similar to Stripe's Minions, but not one-shot) implements and verifies changes, with independent evaluation deciding **how many independent reviewers** a change needs; as low as one (fleet writes, one human reviews) for changes judged safe.

**Results**
- Early: ~10% of changes qualify; they get very fast approval unless they touch security or money. Success depends on expanding verification, which is harder for high-domain-complexity software than for high-scale products where incremental rollouts cover a lot.
- Reception: not uniformly welcomed; it is uncomfortable to ask whether a best practice has become dogma.

## Key quotes
1. "it is the check itself, managed by the build and not human modifiable, that determines eligibility." (small-change mechanics)
2. "this skill has only two options: approve or ignore. It never comments on the PR to avoid the proliferation of 'meat proxy review'" (small-change mechanics)
3. "We set the social expectation that any error caused by a small-change is a failure in our system, and has to be solved at the system level" (small-change mechanics)
4. "making the entire review process an illusion that doesn't facilitate learning" (Meat proxy review)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 3: model review stays advisory, "never a hard merge gate" | AI review findings (P1/P2) are used as an exclusion criterion for the fast path; they can only make review stricter, never approve on their own. A review skill does approve qualifying small-changes | ⚠️ differs in part: an agent approves within a CI-defined, human-designed eligibility envelope |
| F-001 principle 11: small PRs | Fast-path threshold is <1,000 LOC, plus author experience and blast-radius limits | ✅ consistent (threshold is larger than "small" usually implies) |
| F-001 principle 7: author identity separate from reviewer identity | Eligibility is decided by the build, not the author; sensitive paths always need human review | ✅ consistent |

## Relevance to our framework
- **Autonomous dev and AMS:** gives a ready-made **risk-tiered review policy** for factory PRs: machine-decided eligibility, per-path exclusions, author-experience rules, AI findings as a disqualifier, and a reviewer count chosen per change.
- **Human hours:** protects reviewers' attention and names the failure mode (meat proxy review) that appears when every human brings their own agent to review. Suggests replacing per-PR knowledge sharing with **cluster reviews** (weekly themes across many agent PRs).
- Adoptable: a `.small_change`-style policy file per client repo; "approve or ignore, never comment" for agent approvers; "errors are system failures" as the blameless norm for the factory.
