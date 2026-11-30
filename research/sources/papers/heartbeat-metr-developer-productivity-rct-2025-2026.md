# Measuring the Impact of Early-2025 AI on Experienced Open-Source Developer Productivity (+ METR's February 2026 follow-up, "uplift update")

> **Source record**
> - **ID:** S-429
> - **Author / org:** METR (Model Evaluation & Threat Research): Joel Becker, Nate Rush, Elizabeth (Beth) Barnes, David Rein
> - **Type:** paper (randomized controlled trial; blog write-up + arXiv paper) and a follow-up research post
> - **Date:** 2025-07-10 (blog), arXiv v1 2025-07-12, v2 2025-07-25; follow-up post 2026-02-24
> - **URL:** https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/ ; https://arxiv.org/abs/2507.09089 ; follow-up https://metr.org/blog/2026-02-24-uplift-update/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both METR blog posts read in full as page text; arXiv abstract page read; the full arXiv PDF (with the figure that names which of the 20 candidate factors contribute) was not read
> - **Cited in:** —
> - **Agenda:** Q15, F-005
> - **Content policy:** notes only (copyrighted)

## Summary
METR ran a randomized controlled trial with 16 experienced open-source maintainers on 246 real issues in their own large, mature repositories. Each issue was randomly assigned "AI allowed" or "AI disallowed". With AI allowed (mostly Cursor Pro with Claude 3.5/3.7 Sonnet), tasks took **19% longer**, while the same developers forecast a 24% speedup beforehand and **still believed afterwards that AI had sped them up by 20%**. The February 2026 follow-up (57 developers, 800+ tasks) found speedup estimates (−18% for returning developers, −4% for new ones, wide intervals) that METR itself calls unreliable because developers now refuse to work without AI and agents run concurrently. For our question the lesson is methodological: **self-reported speedup is not evidence**, and task-level time is hard to measure once agents work in parallel, so a client heartbeat must be built from recorded events, not from how productive people feel.

## Detailed notes

### Early-2025 study (blog + paper)
- **Participants and tasks:** 16 developers with years of contribution to large open-source repositories (averaging 22k+ stars and 1M+ lines of code); 246 real issues (bug fixes, features, refactors), about two hours each on average. Paid $150/hour.
- **Design:** developers listed issues; each was randomly assigned AI-allowed or AI-disallowed. With AI allowed they could use any tool; most used Cursor Pro with Claude 3.5/3.7 Sonnet (frontier at the time). They screen-recorded and self-reported implementation time.
- **Result:** AI-allowed tasks took 19% longer (95% CI +2% to +39%, as restated in the follow-up). Forecast before the study: 24% faster. Self-estimate after: 20% faster. Experts in economics and ML had also forecast large speedups (abstract).
- **Explanations:** 20 candidate factors were examined; about 5 likely contribute (the abstract names project size/quality standards and developers' prior AI-tool experience). Ruled-out artifacts: use of frontier models, compliance with the assigned condition, differential dropping of issues, and PR quality (similar in both conditions). The slowdown held across outcome measures, estimators and data subsets.
- **Caveats stated by METR:** small sample; possible selection of less AI-optimistic participants; only experienced developers in familiar codebases; learning effects beyond ~50 hours of Cursor use not ruled out; little sampling of multiple trajectories; high quality bar (style, tests, docs).
- **Benchmarks vs RCT vs anecdotes:** benchmarks score well-scoped, automatically checkable tasks and may overstate usefulness; anecdotes are unreliable; METR offers three hypotheses for reconciling the evidence and argues for using several measurement methods.
- **Status:** METR now marks the early-2025 result as a historical snapshot.

### February 2026 follow-up ("uplift update")
- **Design:** new experiment from August 2025: 57 developers (10 returning, 47 new; median 10 years of experience), 143 repositories, 800+ tasks, task-level randomization as before, pay cut to $50/hour.
- **Estimates (negative = speedup):** returning developers −18% (CI −38% to +9%); newly recruited −4% (CI −15% to +9%).
- **Why METR distrusts its own numbers:** developers declined to join because they would not work without AI; 30–50% of developers said they skipped submitting some tasks they did not want to do without AI; lower pay; and time-on-task is unreliable for developers who run **multiple agents concurrently**. METR therefore treats the estimate as likely a lower bound and a poor proxy.
- **Conclusion:** developers are probably more sped up in early 2026 than in early 2025, but the data is only very weak evidence of how much. METR is redesigning: shorter, better-paid experiments; observational data (commit statistics, transcripts); surveys and time-use studies; fixed-task experiments; capability evaluations; developer-level randomization.

## Key quotes
1. "when developers use AI tools, they take 19% longer than without—AI makes them slower." (2025 blog, opening)
2. "even after experiencing the slowdown, they still believed AI had sped them up by 20%." (2025 blog, results)
3. "anecdotal reports/estimates of speed-up can be very inaccurate." (2025 blog, Discussion)
4. "our measurements of time-spent on each task are unreliable for the fraction of developers who use multiple AI agents concurrently." (2026 follow-up)
5. "we believe it is likely a bad proxy for the real productivity impact of AI tools on these developers." (2026 follow-up)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005 / S-057: a weekly heartbeat of 7–8 numbers replaces status reports | Not addressed directly; shows that what people report about AI speed diverges from what is measured (−19% measured vs +20% believed) | ✅ supports replacing status narrative with measured numbers |
| DORA 2025 (S-432) cites METR: "slowed down by 19% still believed … 20% more efficient" | Matches METR's own wording and numbers | ✅ confirmed |
| Q15: prove the factory beats the client's baseline | METR's own randomized design became unreliable once agents ran concurrently and developers refused the no-AI condition | ⚠️ a with/without-AI experiment is not a practical baseline for a client; use before/after on recorded events instead |

## Relevance to our framework
- **(a) Pattern:** never put self-reported or perceived speedup in the client heartbeat; report only numbers computed from recorded events, and say what each number cannot show.
- **(b) Lightest adoption:** the heartbeat's speed number is **lead time from accepted brief to production release**, computed from data the factory already has: the brief-acceptance time in the run log (`brief.accepted`, signals invariant 1) and the release comment the client-owned deploy step writes ("released in `<app>@<version>`", [signals](../../../docs/signals/README.md)). No time-on-task, no "hours saved" survey. The "before" is the same metric from the onboarding baseline (S-252 notes), not a controlled experiment. A one-line caveat in the heartbeat footer ("measured from events; not a with/without-AI comparison") keeps it honest.
- **(c) Values:** serves *Protect human attention* (no surveys to fill in weekly) and *Safe by structure* in spirit (numbers come from what the service records, not from what an agent or person claims). Strains nothing; it argues against adding a survey component (*Thin by default*).
- **Fit with closed designs:** telemetry's run log already holds run start/end, outcome, cost and turns; the signals design keeps the release step in the client's CI. Concurrency is the reason METR's timing broke, so wall-clock per item (accept → release) is more robust for a factory than per-person time.
- **Caution:** METR studied humans using AI tools, not unattended agent lanes; it says nothing about agent-only throughput.
