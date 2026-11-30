# The human side of a change's cost: "Modern Code Review: A Case Study at Google" (ICSE-SEIP 2018) + Faros AI "The AI Productivity Paradox Report 2025" + "Automating Low-Risk Code Review at Meta: RADAR, Risk Calibration, and Review Efficiency" (arXiv 2026)

> **Source record**
> - **ID:** S-414
> - **Author / org:** Caitlin Sadowski, Emma Söderberg, Luke Church, Michal Sipko (Google) and Alberto Bacchelli; Faros Research (Faros AI); Chris Adams, Arjun Singh Banga, Parveen Bansal and 28 co-authors, including Audris Mockus, Peter Rigby and Nachiappan Nagappan (Meta)
> - **Type:** paper (two papers + one industry research report)
> - **Date:** Google: ICSE-SEIP 2018 (May 27–June 3, 2018), DOI 10.1145/3183519.3183525; Faros: 2025-07-23 (data as of June 2025); RADAR: arXiv v1 2026-05-28, v2 2026-06-12
> - **URL:** https://research.google/pubs/modern-code-review-a-case-study-at-google/ (PDF: https://storage.googleapis.com/gweb-research2023-media/pubtools/4476.pdf) · https://www.faros.ai/blog/ai-productivity-paradox-report-2025 · https://arxiv.org/abs/2605.30208 (HTML: https://arxiv.org/html/2605.30208)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. Google paper: full PDF text read. Faros: the public blog summary read (the full gated report was not). RADAR: abstract plus a fetch-tool pass over the HTML, with key numbers and quotes checked against the downloaded text; some fractions are garbled in the HTML rendering, and the paper reports no review minutes.
> - **Cited in:** —
> - **Agenda:** Q4
> - **Content policy:** notes only (copyrighted)

## Summary
These three studies give the human-review side of "what does a change cost", which token-only figures (S-413) leave out. **Google** (9M reviewed changes) is the pre-AI baseline. The median developer reviews **4 changes a week** and spends a median **2.6 hours a week** (mean 3.2) reviewing, so **roughly 40 minutes of reviewer time per reviewed change** (derived). The median change is **24 lines**, there is usually one reviewer, and median end-to-end review latency is **under 4 hours**. Size drives latency and comment usefulness. **Faros** (10,000+ developers, 1,255 teams) shows what AI did to that baseline: high-adoption teams merge **98% more PRs**, but **PR review time rises 91%**, average PR size rises **154%**, and company-level delivery shows no significant improvement, a review bottleneck explained with Amdahl's law. **Meta's RADAR** is the response at scale. Lines per human-landed diff are up 105.9% and per-developer diff volume up 51%, with agentic AI over 80% of the growth, so Meta auto-reviews low-risk diffs through layered gates: eligibility rules, an ML Diff Risk Score threshold, LLM review at ≥8/10 confidence, deterministic validation, and a delayed land with human veto. It has reviewed 535K+ diffs and landed 331K+. Reverts are about a third of non-RADAR diffs, production incidents about one-fiftieth, and median review wall time is 35% lower.

## Detailed notes

### Google, "Modern Code Review: A Case Study at Google"
- **Method.** 12 semi-structured interviews, a survey with 44 responses, and logs of 9 million reviewed changes over two years.
- **Frequency.**
  - The median developer authors about 3 changes a week (80% fewer than 7).
  - The median developer reviews 4 changes a week (80% fewer than 10).
- **Latency.**
  - Initial feedback takes a median of under an hour for small changes and about 5 hours for very large ones.
  - Overall median latency for the whole review is under 4 hours.
  - Comparison values from Rigby and Bird: median time to approval of 17.5 h at AMD, 15.7 h at Chrome OS, and 14.7–19.8 h at Microsoft projects. Another study found 24 h at Microsoft.
- **Size.**
  - Over 35% of changes touch a single file and about 90% touch fewer than 10 files.
  - Over 10% change one line; the median is 24 lines changed. Comparisons: AMD 44, Lucent 263; open source 11–32.
- **Reviewers.**
  - The median is 1 reviewer; fewer than 25% of changes have more than one.
  - Comments per change rise with size, peaking at 12.5 comments around 1,250 lines.
- **Reviewer time.**
  - Measured from tool interactions grouped into review sessions (gaps of at most 10 minutes), over five weeks from October 2016.
  - Mean 3.2 h and median 2.6 h a week, against 6.4 h a week self-reported in open source.
  - Derived: 2.6 h ÷ 4 reviews ≈ 39 minutes per reviewed change at the median. This is my arithmetic, not a figure from the paper.
- **Discussion.** Speed is attributed to culture (strict standards, quick-turnaround expectations), a single reviewer and small changes. Developers are strongly encouraged to make small incremental changes. Earlier studies found that useful comments fall and latency rises with change size.

### Faros AI, "The AI Productivity Paradox Report 2025"
- **Data.** Telemetry from 10,000+ developers on 1,255 teams across multiple companies, up to two years of history aggregated by quarter, as of June 2025. Sources: task management, IDE, static analysis, CI/CD, VCS, incident management and HR metadata. AI means coding assistants (Copilot, Cursor, Claude Code, Windsurf).
- **Method.** Metrics standardised within each company; Spearman rank correlation with AI usage; only metrics with data from ≥6 companies and p < 0.05 are reported; each team's two lowest-adoption quarters are compared with its two highest.
- **Team level.**
  - +21% tasks completed and +98% PRs merged.
  - **+91% PR review time.**
  - +9% tasks and +47% PRs touched per developer per day.
- **Quality.** +9% bugs per developer and +154% average PR size; a modest link to fewer code smells and higher test coverage.
- **Company level.** No significant correlation between AI adoption and company-level throughput, DORA metrics or quality KPIs.
- **Explanation.** Review can't keep up with generation; downstream stages absorb the value; uneven adoption across interdependent teams; more context switching. Amdahl's law: "a system moves only as fast as its slowest link".
- **Recommendations.** Run adoption as an organisational programme; modernise review, testing and release; measure at company level.
- **Caveat.** Correlational vendor telemetry.

### Meta, RADAR (Risk Aware Diff Auto Review)
- **Problem.** Lines of code per human-landed diff +105.9% year over year; per-developer diff volume +51%; agentic AI over 80% of that growth; the share of diffs receiving timely review is declining.
- **Pipeline by source.**
  - **Deterministic codemods** can skip per-diff AI review through Blanket AutoAccept.
  - **AI-generated codemods** each get a Diff Risk Score (DRS) and Automated Code Review (ACR).
  - **RACER runbooks** need a 60-day risk-history check, daily landing caps of 10 to 2,000 diffs, and a denylist. Their DRS threshold is P50 if allowlisted, else P20.
  - **Human-authored diffs** go through RADAR Verification (author eligibility, scope, content, DRS at P5 by default, ACR) and then RADAR Approval, which can waive human review.
  - All layers must pass. ACR needs ≥8/10 confidence and no risk signals.
  - Approved bot diffs land after a configurable delay, during which a human can still reject them. Authors can always wait for human review.
- **Results.**
  - 535K+ diffs reviewed and 331K+ landed.
  - Relaxing the DRS threshold from P25 to P50 raised the approve rate to 60.31%; the Verification pass rate is 26.31%.
  - Revert rate is about one-third of non-RADAR diffs and production incidents about one-fiftieth. All incidents were manually reviewed by domain experts; the paper says none "were deemed to have been detected by a human reviewer" (presumably meaning human review would not have caught them).
  - Median diff review wall time −35%. Median time to close is reported as "over 330%" lower; the paper does not define this, and a reduction above 100% suggests a ratio.
  - No reviewer-minutes saved are reported, and the share of all Meta diffs that are eligible is not given.
- **Lessons and limits.**
  - Start with conservative thresholds and relax them as confidence grows.
  - The threshold-safety relation was not linear.
  - Diffs were not randomly assigned, the evidence is observational and difference-in-differences, and it comes from one monorepo.

## Key quotes
1. Google §Review frequency: "The overall (all code sizes) median latency for the entire review process is under 4 hours."
2. Google §Finding 5: developers "spend around 3 hours a week reviewing."
3. Faros: "Developers on teams with high AI adoption complete 21% more tasks and merge 98% more pull requests"
4. Faros: "we observed no significant correlation between AI adoption and improvements at the company level."
5. RADAR §guardrails: "Approved bot diffs land after a configurable delay, during which a human reviewer can still reject the diff."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: review capacity, not agent capacity, is the binding constraint; S-079 PR-to-merge time +56% after agent adoption | Faros: PR review time +91% and PR size +154% on high-adoption teams, with no company-level gain; Meta: the share of diffs getting timely review is falling as AI diff volume grows | ✅ confirmed by two more independent datasets |
| F-003 / I-011: risk-tiered approvals in which CI decides the fast path and AI may approve the lowest tier | Meta's RADAR does exactly this at 535K+ diffs: rules + ML risk score + LLM review + deterministic validation, with a delayed land and human veto; reverts ~1/3 and incidents ~1/50 of non-RADAR diffs | ✅ strongest evidence yet (observational) |
| S-069 (Intercom): AI approves 19% of PRs | Meta's RADAR approve rate reached 60.31% after relaxing the DRS threshold to P50, within eligible sources | ⚠️ different denominators; not comparable as shares |

## Relevance to our framework
- **(a) Pattern:** **reviewer minutes are the dominant variable cost of an agent-written change**. They grow with diff size: a pre-AI baseline of ~40 min per reviewed change at a 24-line median, with review time rising ~90% as AI doubles PR size. The proven way down is **risk-tiered auto-review with deterministic gates, a delayed land and a human veto**, not faster humans.
- **(b) Lightest adoption:**
  1. Add **review minutes per accepted change** to the Q4 cost formula. Estimate it from what the client's git host already logs (review events and approval timestamps, using Google's ≤10-minute-gap session rule) rather than a time tracker.
  2. Make **diff size a gate input**: a Policy `maxLines` already exists, so keep agent changes small by default, which cuts both review minutes and latency.
  3. Implement I-011's lowest tier as RADAR does. CI and path rules decide eligibility, the AI reviewer may only approve or stay silent, and merge waits a configurable delay that a human can veto. Start with a strict threshold and widen it only by a human-merged Policy change after watching reverts.
  4. Price the human side explicitly in sales sizing. At ~40 minutes of a senior engineer per reviewed change, review often costs more than the tokens ($1–90 per merged PR, S-410 and S-413).
- **(c) Values:** serves **8 Protect human attention** (fewer, smaller and better-evidenced reviews), **6 Autonomy inside bounds** (thresholds widen only through a human-merged change) and **5 Safe by structure** (deterministic validation and a veto window, not model judgement alone). A learned risk score like Meta's DRS strains **1 Thin by default** and **4 Borrow proven parts**, so we start with path and size rules plus CI evidence, and add a model-based risk score only when a client has the data.
