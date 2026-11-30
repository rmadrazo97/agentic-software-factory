# Running data-driven evaluations of AI engineering tools (Engineering Enablement podcast, episode 92)

> **Source record**
> - **ID:** S-500
> - **Author / org:** Laura Tacho and Abi Noda (DX); Engineering Enablement podcast
> - **Type:** talk (podcast episode with show notes and full transcript on the page)
> - **Date:** unknown (the page shows no date; it refers to DX's Q4 AI impact report as published "last week" and to 2026 budgets, so most likely early 2026)
> - **URL:** https://getdx.com/podcast/running-data-driven-evaluations-of-ai-engineering-tools/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (show notes and transcript as page text)
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
DX's practitioners describe how enterprises should run a proof-of-value for AI coding tools: start from a business outcome and a hypothesis, **set success criteria before the trial**, take a **baseline** (of the incumbent, or pre-AI), pick **representative cohorts, not volunteers**, give each tool equal enablement, run **at least 8 to 12 weeks** to get past the novelty phase, and measure throughput and quality from systems while treating self-reported time savings as directional only. They admit the cohort design needs a large developer population: "That's not possible for your fifty-person startup." This is the current enterprise practice our factory's pilot must meet, and the admission defines where a small client needs something lighter.

## Detailed notes

### Why evaluate (show notes, opening)
- Structured, measurable trials prevent decisions driven by novelty hype or a few loud voices. Evaluations must inform a real decision, not tick a procurement box.
- Triggers: new tool launches, organic adoption of a tool, leadership direction, renewals. Re-evaluate incumbents every **8 to 14 months**, starting about four months before renewal.

### Design the trial
- **Outcome first:** reduce toil, improve delivery speed, raise code quality, free time for innovation. Then a research question and hypothesis.
- **Success criteria defined in advance** to avoid subjective decisions. Developer sentiment is necessary but not sufficient.
- **Shortlist** by use case and interaction mode (chat, agentic IDE, code review), so comparisons are fair. Typically one or two challengers plus the incumbent; the largest bake-off mentioned was six tools.
- **Baseline:** every challenger is compared like-for-like with the incumbent. Tacho calls getting a baseline "the single best thing" an organisation can do; DX uses its Core 4 and AI Measurement Framework (S-430) for it. Break results out by seniority, tenure, language and team.

### Cohorts
- Parallel cohorts per tool need many developers; a 50-person startup cannot do it.
- Keep the tool as the only variable between cohorts.
- **Opt-in cohorts self-select**: volunteers show only where the tool already works. Include sceptics and late adopters. Team-level cohorts capture system-level gains.
- **Equal enablement:** e.g. a one-page wiki per tool. Fifty hours of enablement for one tool and one hour for another would bias the result. In DX's data, structured enablement correlated with better results across the board.

### Duration
- **Eight to twelve weeks minimum** to pass the novelty phase into sustained use. Short trials "either inflate enthusiasm or create false negativity". A three-week trial gives people only "one sprint and a half" (two-week sprints) to learn the tool. Align evaluation windows with the procurement calendar.

### Measures
- Utilization and adoption by cohort attribute; impact: PR throughput, PR revert rate, change failure rate, time spent on innovation.
- **Self-reported time savings and CSAT are directional**: people misremember time, often benchmarking against recent AI use. Objective metrics validate ROI.
- Procurement criteria too: security, price, support, roadmap influence; standard scoring across tools.
- Use real business-as-usual work, not demos or prototypes.

### Expect variation
- DX's Q4 data (PR throughput by tool, 32,700 developers across 170 companies): differences between tools were modest and often explained more by organisation size and complexity than by the tool. Not an endorsement; each organisation should test its own shortlist. Multiple tools may be the right answer.

## Key quotes
1. "Success criteria must be defined in advance to avoid subjective decision-making." (show notes)
2. "Eight to twelve weeks is the minimum to get past the novelty phase and into sustained usage." (show notes)
3. "Volunteer-only trials distort results and won't scale to full org rollout." (show notes)
4. "That's not possible for your fifty-person startup." (transcript, on parallel cohort designs)
5. "Treat CSAT and time savings as directional, not the final truth." (show notes)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: "No self-reported time saved [S-429]" | Self-reported time savings and CSAT are directional only; objective metrics validate ROI | ✅ confirmed |
| Delivery: like-for-like baseline at install, by the same script | A like-for-like baseline is "the single best thing" to do before an evaluation | ✅ confirmed |
| Delivery: first four weeks become the reference where no "before" exists | Novelty lasts into the first 8 to 12 weeks; a four-week reference taken during the novelty phase may be inflated or deflated | ⚠️ the reference window may need to start after week 4 or be labelled as novelty-period |

## Relevance to our framework
- **(a) Pattern:** a **proof-of-value with success criteria agreed in writing before the start**, a like-for-like baseline, a representative (not volunteer) scope, equal enablement, and a **fixed 8-to-12-week judging window**, measured from systems with sentiment as a secondary signal.
- **(b) Lightest adoption:** one section in `HANDOVER.md` or the onboarding report, written and merged by the client before the first lane opens: (1) the business outcome, (2) which heartbeat numbers should move and by how much, chosen from the ones that have a "before", (3) the judging week (week 12 by default), (4) what counts as "no better" and what we do then (e.g. the client may stop without fee, or lanes shrink). The heartbeat already computes the numbers; the PR that merges this section is the agreement. The lanes put on the factory should include ordinary work picked by the client, not only items we choose as easy wins.
- **(c) Values:** serves *The client owns it* (criteria are the client's, in their git, merged by them) and *Protect human attention* (one judgement at a set date, not a weekly debate). Fits *Thin by default*: a template section, no component. Tension with *Autonomy inside bounds*: none; the criteria judge the factory, they do not steer runs.
- **Fit with closed designs:** delivery's "four-week reference" for numbers with no before falls inside the novelty window this source describes; consider labelling it as such.
- **Caution:** DX sells measurement tooling; the 8-to-12-week figure is practitioner judgement, not a measured threshold.
