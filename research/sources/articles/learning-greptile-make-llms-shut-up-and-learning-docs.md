# How to Make LLMs Shut Up (+ Greptile docs: "Memory and Learning", "Training the Learning System")

> **Source record**
> - **ID:** S-134
> - **Author / org:** Daksh Gupta (co-founder, Greptile), blog post; Greptile product documentation
> - **Type:** article (company blog post, adapted from a talk) + vendor documentation
> - **Date:** blog 2024-12-18 (talk given 2024-12-16 at a Sourcegraph Dev Tools meetup); docs undated (living pages)
> - **URL:** https://greptile.com/blog/make-llms-shut-up (+ https://www.greptile.com/docs/how-greptile-works/memory-and-learning, https://www.greptile.com/docs/code-review/training-the-learning-system)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (blog images, e.g. the example nit comment, not inspected)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Greptile's AI reviewer left too many comments, so authors ignored all of them. The team measured comment quality by the **address rate** (share of bot comments the author actually fixes before merge, detected by diffing later commits) and found ~19% good, 2% wrong and 79% nits. Prompting, few-shot examples and an LLM-as-judge severity filter all failed (the judge was "nearly random"). What worked was **per-team learning from feedback**: embed each past comment, label it by whether developers addressed/upvoted or downvoted it, and block a new comment if it is similar to at least three downvoted ones. Address rate went from 19% to 55+% within two weeks. The current docs describe the productized version: thumbs up/down reactions, explanatory replies and addressed-between-first-and-last-commit as training signals, with security and logic issues never suppressed.

## Detailed notes
**Blog: the problem.** On a 20-change PR the bot might leave 10 comments, at which point the author ignores them all. They needed to reduce comment count, which required deciding which to drop, which required a quality measure per comment. Two candidate signals: GitHub 👍/👎 reactions, and whether the author addressed the comment in subsequent commits. They chose the latter, which also became the headline metric (address rate).

**Attempt 1, prompting:** could not reduce nits without also losing critical comments. Few-shot good/bad examples made it worse; the model picked up superficial features instead of the pattern.

**Attempt 2, LLM-as-a-judge:** rate severity 1–10 for each comment+diff pair and drop anything below 7. Failed: self-judgment was nearly random, and the extra inference call made the bot slow.

**Lessons:** prompting doesn't fix it; LLMs are bad severity evaluators; **nits are subjective and vary by team**, which pointed toward learning a per-team bar. Fine-tuning was rejected for cost, speed and loss of model-agnosticism.

**Attempt 3, clustering (worked):** store per-team embeddings of past comments labeled addressed/upvoted or downvoted. For a new comment: if cosine similarity exceeds a threshold with **at least 3 unique downvoted** comments, block it; if similar to 3 upvoted ones, pass; if neither or both, pass. Most nits fall into a small number of clusters, so once enough of one type are downvoted, new ones are filtered. Result: address rate from 19% to 55+% within two weeks of rollout for existing users. Author calls it the most impactful noise-reduction technique so far, "far from perfect".

**Docs: training signals (current product).**
- Reactions: 👍 = make more like this; 👎 = stop making these; no reaction = neutral, lower priority over time. Other emojis are neutral. For 👎, add a short reply saying why (e.g. "We don't enforce this in test files").
- Replies to Greptile (positive, context-setting, dismissive) and patterns in human reviewers' own comments ("Team consistently comments 'Add error handling'") are mined into preferences and auto-generated rules.
- Commit-based learning: compare first and last commit to see which comments were addressed; style comments that are consistently not addressed are reduced; a 👎 suppresses the comment type.
- **Never-suppressed categories:** the docs' example lists security issues as "always flagged" and logic errors as "never suppressed", while missing semicolons are "suppressed after 3 ignores".
- Expected timeline: noticeable improvement in the first few weeks; docs sketch week 1–2 high noise, week 3–4 filtering begins, week 9+ highly personalized.
- Progress metrics on an analytics dashboard: addressed rate, upvote/downvote ratio, bugs caught.
- Learning can be accelerated with uploaded style guides, explicit rules (`.greptile/` config, `greptile.json`) and cross-repo context.
- The docs' "measurable impact" claims (80% fewer ignored comments, 3x adoption) are stated without method or source.

## Key quotes
1. "the biggest complaint by far was that the bot left too many comments" (blog, intro)
2. "The LLMs judgment of its own output was nearly random." (blog, Attempt 2)
3. "Nits are subjective - definitions and standards vary from team to team" (blog, Out of Ideas)
4. "If the comment had a cosine similarity exceeding some threshold with at least 3 unique downvoted comments, it would get blocked." (blog, Final Attempt)
5. "address rate ... go from 19% to 55+%" (blog, Results)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: Greptile finds fully agent-written PRs at 27.6% of merges (S-081) | Not covered here; this source is about Greptile's reviewer, not merge statistics | ❌ not in source (different Greptile source) |

## Relevance to our framework
- **(a) Deciding human vs. auto:** a warning for our design: an LLM's *self-rated* severity was unusable as a gate. Confidence used for routing must be **calibrated against observed human behavior**, not taken from the model's own score.
- **(b) Learning criteria:** adopt **behavioral labels over surveys**: "was this comment addressed before merge?" is a free, automatic label on every PR, and 👍/👎 plus a one-line "why" is the cheap explicit label. Adopt the **nearest-neighbor veto with a count threshold** (block only after ≥3 similar negative examples, and only per client/team) as a simple, model-agnostic way to learn what a team does not want to see. Keep a **non-suppressible floor** (security, logic errors) that learning can never turn off.
- **(c) Sustainable review:** the headline metric "address rate" is a good factory KPI for every reviewer agent: if humans address fewer than ~half of agent comments, the agent is creating review load, not removing it. The 19% vs. 55% figures give a rough benchmark.
