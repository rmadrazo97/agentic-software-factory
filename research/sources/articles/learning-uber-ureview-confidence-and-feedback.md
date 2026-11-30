# uReview: Scalable, Trustworthy GenAI for Code Review at Uber

> **Source record**
> - **ID:** S-135
> - **Author / org:** Sonal Mahajan, Shauvik Roy Choudhary, Will Bond, Joseph Wang, Akshay Utture (Uber Engineering)
> - **Type:** article (company engineering blog post)
> - **Date:** 2025-08-12
> - **URL:** https://www.uber.com/us/en/blog/ureview/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (figures read only through their captions and surrounding text)
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
uReview is Uber's in-house AI code reviewer, run on over 90% of the ~65,000 weekly diffs across six monorepos. Its central problem is false positives: hallucinated comments and valid-but-unimportant ones, which make engineers tune the tool out. The answer is a prompt-chained pipeline (generate → grade → dedupe → category filter) in which **a second model assigns each comment a confidence score, and pruning thresholds are set per assistant, per language and per comment category from developer feedback**, while whole categories with historically low value are suppressed. Feedback comes from a Useful/Not useful link on every comment and an automatic "was it addressed?" check that re-runs the reviewer five times on the final commit. Rollout was gradual, team by team, with dashboards driving go/hold decisions. It is a reviewer, not an approver: it posts comments and does not gate merges.

## Detailed notes
**Context.** Reviewers are overloaded by volume from AI-assisted development. uReview (the "Commenter"; a sibling "Fixer" proposes code changes for comments) aims to raise signal-to-noise and minimize human effort. Reported: >90% of ~65,000 weekly diffs analyzed; 75% of comments marked useful by engineers who interact with it; over 65% of posted comments addressed. (Note: later in the post the scale is given as "65,000 per month" in the cost section; the post is internally inconsistent on this figure.)

**Pipeline.**
1. *Ingestion:* skip low-signal files (config, generated code, experimental directories); build prompts with surrounding code context.
2. *Generation by specialized assistants:* Standard (bugs, exception handling, logic), Best Practices (Uber conventions from a shared rule registry), AppSec (application-level security). Each assistant is developed and evaluated independently.
3. *Post-processing and quality filtering:* (a) a secondary grading prompt assigns a **confidence score**, with **pruning thresholds set per assistant, per language and per comment category** "based on developer feedback and evaluations"; (b) semantic-similarity dedupe; (c) a **category classifier** (e.g. `correctness:null-check`, `readability:naming`) that **suppresses categories with historically low developer value**.
4. *Delivery and feedback:* inline comments with "Useful / Not Useful" plus optional note. All comments and metadata (assistant, category, confidence, feedback) are streamed via Kafka to Hive for tracking, experiments and dashboards. Files that drew negative comments become benchmark cases that future versions must not reproduce.

**Evaluation and continuous improvement.**
- *Automatic "addressed" label:* re-run uReview **five times** on the final commit; a comment counts as addressed if none of the re-runs reproduce a semantically similar comment (five chosen as the minimum that virtually eliminates missed detections at acceptable cost).
- *Curated benchmark:* commits with known, human-labeled issues; precision, recall, F1; used to iterate locally before deploying.
- Both feed adjustments to confidence thresholds, prompts and filters. Target: keep usefulness above 75% as coverage grows.

**Impact.** Deployed across Go, Java, Android, iOS, TypeScript, Python monorepos; median 4 minutes per commit in CI. Sustained usefulness >75% across generators; 65% of comments addressed vs. an internal audit finding only 51% of human-written comments treated as bugs and addressed in the same changeset. ~10,000 commits/week processed; at an estimated 10 minutes per commit for a second human reviewer, ~1,500 hours saved weekly. Best model pairing at the time: Claude 4 Sonnet as generator with o4-mini-high as grader (highest F1); re-evaluated periodically.

**Why in-house.** Uber uses Phabricator, not GitHub; third-party tools showed many false positives, low-value true positives and no access to internal systems; cost an order of magnitude lower at Uber's scale.

**Lessons learned.**
- Precision beats volume; developers quickly lose confidence in noisy tools.
- Feedback must be built in: rating links on every comment plus automatic addressed-detection, linked to language, category and assistant metadata to find granular patterns.
- Guardrails (multi-stage generate/grade/filter) mattered more than prompts.
- Developers dislike readability nits, minor logging tweaks, low-impact performance tips and style; they value correctness bugs, missing error handling and best-practice violations with links to internal docs.
- Better at bugs visible in source than at system design (no access to past PRs, flags, schemas, docs).
- **Trust grows with gradual rollout:** one team or assistant at a time, with precision-recall dashboards, address-rate logs and user-reported false-positive counts; A/B-tested fixes and tuned thresholds; "objective go/hold decisions for each release".
- Keep AI review at CI time on the review platform, not only in the IDE, because local use can't be enforced.

## Key quotes
1. "confidence thresholds for pruning are set at a fine-grained level (per assistant, per language, and comment category) based on developer feedback and evaluations." (Post-Processing and Quality Filtering)
2. "a category classifier tags each comment ... and suppresses those from categories with historically low developer value." (Post-Processing and Quality Filtering)
3. "A comment is considered addressed if none of the re-runs reproduce a semantically similar comment" (Evaluation and Continuous Improvement)
4. "Early users gave precise feedback that we correlated with the metrics to make objective go/hold decisions for each release." (Trust Grows with Gradual Rollout)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-029 (Uber factory record): uReview's benchmark is built from real PRs with known bugs, scored on precision, recall and F1 | Confirms a curated benchmark of commits with known, human-labeled issues scored on precision, recall and F1 | ✅ confirmed |
| F-003: the binding constraint is human review capacity | Motivation section: reviewers are overloaded by the volume of AI-assisted code | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** uReview does not gate merges, but its structure is the template for a gate: **a separate grader model scores confidence, and the threshold is set per (agent, language, category) cell rather than globally**. A factory gate should likewise hold one threshold per change category and per client, not one number.
- **(b) Learning criteria:** adopt both label sources: an explicit one-click rating on every agent comment, and an **automatic outcome label** (re-run the reviewer on the final commit; whatever disappeared was addressed). Stream every decision with its metadata (agent, category, confidence, outcome) into one table so thresholds can be re-fit from data. Suppress whole categories once their historical value is low.
- **(c) Sustainable review:** usefulness ≥75% and address rate ≥65% are concrete service levels for reviewer agents; a reviewer that drops below them is adding human load. Roll out per team or per agent with dashboards and explicit go/hold decisions, which is a practical trust ramp.
