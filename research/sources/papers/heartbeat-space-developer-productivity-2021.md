# The SPACE of Developer Productivity: There's more to it than you think

> **Source record**
> - **ID:** S-433
> - **Author / org:** Nicole Forsgren, Margaret-Anne Storey, Chandra Maddila, Thomas Zimmermann, Brian Houck, Jenna Butler
> - **Type:** paper (practitioner article, ACM Queue 2021; reprinted in Communications of the ACM vol. 64 no. 6, June 2021, from p. 46)
> - **Date:** 2021 (ACM Queue; Microsoft Research lists it from 2021-03); 2021-06 (CACM)
> - **URL:** https://queue.acm.org/detail.cfm?id=3454124 (DOI 10.1145/3453928 for the CACM reprint). Read from the CACM reprint PDF hosted on a university course page, https://people.uncw.edu/vetterr/classes/csc550-spring2023/The%20SPACE%20of%20Developer%20Productivity.pdf, because ACM Queue, CACM and the ACM DL returned HTTP 403 to our fetcher
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (CACM reprint text: myths, five dimensions, framework in action, how to use, cautions); the Figure 1 table was read only as extracted text, so its layout is approximate
> - **Cited in:** —
> - **Agenda:** Q15, F-005
> - **Content policy:** notes only (copyrighted)

## Summary
SPACE argues that developer productivity cannot be reduced to one dimension or metric. It names five dimensions: **S**atisfaction and well-being, **P**erformance (outcomes, not output), **A**ctivity (counts), **C**ommunication and collaboration, and **E**fficiency and flow. Its practical rules are to capture metrics from **at least three dimensions**, to include **at least one perceptual (survey) measure**, to choose metrics deliberately "in tension" so no single one can be gamed, to never use activity counts alone to reward or penalize people, and to report anonymized aggregates. DORA's lead time and deployment frequency appear inside it as efficiency-and-flow metrics. It predates AI agents, but it is the standard argument for why a heartbeat of "PRs merged" alone would mislead.

## Detailed notes

### Myths (pp. 47–48)
- **Productivity is all about activity:** high activity can mean brute-forcing bad systems or better tooling; counts of PRs, commits or reviews have gaps and errors, miss pairing and brainstorming, and should never be used alone to reward or penalize.
- **Only individual performance matters:** team work (reviews, on-call, engineering systems) keeps quality up; optimizing your own numbers can hurt the team.
- **One metric tells everything:** no "one metric that matters" to score or compare teams; context dominates.
- **Measures are only for managers:** developers benefit from tracking their own productivity; satisfaction and productivity correlate.
- **Only tools matter:** culture and "invisible work" (mentoring, morale, knowledge sharing) matter and are usually unmeasured.

### The five dimensions (pp. 48–50)
- **Satisfaction and well-being:** employee satisfaction, developer efficacy (have the tools they need), burnout; best captured with surveys; satisfaction may be a leading indicator of productivity (pandemic example: commits and merge speed rose while well-being fell).
- **Performance:** outcomes rather than output, because individual contributions are hard to tie to business results: quality (reliability, absence of bugs, service health) and impact (customer satisfaction, adoption, retention, feature usage, cost reduction).
- **Activity:** counts across design/coding (docs, work items, PRs, commits, reviews), CI/CD (builds, tests, deployments), and operations (incidents by severity, on-call); useful waypoints, never alone.
- **Communication and collaboration:** discoverability of documentation and expertise, how quickly work is integrated, review quality, network metrics, onboarding time.
- **Efficiency and flow:** handoffs, perceived flow, interruptions, time measures through a system (total, value-added, wait). At team and system level this is value-stream mapping; DORA's deployment frequency and lead time are cited here. Waste: duplicated work, rework, rote work.

### How to use it (pp. 50–52)
- Code review can be measured on every dimension depending on the proxy (satisfaction with reviews assigned, review quality score, number of reviews, who reviews whom, review timing).
- Capture **at least three dimensions**; adding more activity metrics to an activity metric does not round out the picture.
- Include **at least one perceptual measure**; perceptual data can be more accurate than instrumentation alone.
- Metrics **in tension** are deliberate: e.g. story points alone push people to optimize their own points and skip invisible work.
- What you measure signals what you value; adding or removing a metric nudges behavior ("lines of code AND review quality AND customer satisfaction" is a different team from "lines of code").
- Respect privacy: report anonymized aggregates; beware bias in which work gets measured.

## Key quotes
1. "productivity cannot be reduced to a single dimension (or metric!)." (Introduction)
2. "they should never be used in isolation either to reward or to penalize developers." (Myth: activity)
3. "teams and leaders (and even individuals) should capture several metrics across multiple dimensions of the framework—at least three are recommended." (How to use the framework)
4. "Including metrics from multiple dimensions and types of measurements often creates metrics in tension; this is by design" (How to use the framework)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| STATUS Q15 lists "DORA/SPACE baselining" | SPACE is a framework for choosing metrics, not a baseline set; DORA's lead time and deploy frequency sit inside its efficiency-and-flow dimension | ⚠️ refine: use SPACE as the rule for picking heartbeat numbers, DORA as the baseline numbers |
| F-005 / S-057: 7–8 numbers weekly, misses are "code red" | SPACE warns against one number and against using counts to reward or penalize; it recommends several in tension | ✅ consistent if the 7–8 numbers span several dimensions |

## Relevance to our framework
- **(a) Pattern:** the heartbeat's numbers are chosen **in tension** across at least three SPACE dimensions, so no single number (e.g. merged PRs) can look good while the system degrades.
- **(b) Lightest adoption:** map each heartbeat number to a dimension and compute it from existing data:
  - *Activity:* changes merged per week per app (forge, `Refs:` key → work item → lane).
  - *Efficiency and flow:* lead time accepted-brief → release (run log `brief.accepted` + signals release comment) and **review wait** (PR ready → first human review, forge timestamps), which also reads review load.
  - *Performance:* change fail rate and reverts (release step "rolled back", forge reverts).
  - *Communication/collaboration:* share of human decisions that were "approved unchanged" vs "edited" vs "rejected", already recorded by the F-006 learning loop; it measures how well agents and reviewers work together.
  - *Satisfaction:* the one perceptual item SPACE asks for could be a single monthly question in the existing digest ("Was this week's review load OK? yes/too much"), not a survey tool. That is optional and the thinnest way to meet the rule.
- **(c) Values:** serves *Protect human attention* (review load visible as a number) and *Everyone builds* (aggregates, never per-person rankings). Tension with *Thin by default* if a perceptual measure becomes a new component; resolve by keeping it as one digest question or leaving it out.
