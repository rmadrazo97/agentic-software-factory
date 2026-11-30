# State of AI-assisted Software Development 2025 (DORA report)

> **Source record**
> - **ID:** S-432
> - **Author / org:** DORA (Google Cloud), with IT Revolution, GitHub, GitLab, SkillBench and Workhelix as research partners; AI-outcomes chapter by Derek DeBellis
> - **Type:** paper (annual survey research report, v. 2025.2, 141 pages)
> - **Date:** 2025-09 (dora.dev page dated 2025-09-15; survey fielded 2025-06-13 to 2025-07-21)
> - **URL:** https://dora.dev/research/2025/dora-report/ (full PDF: https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf); related: "Choosing measurement frameworks to fit your organizational goals", https://dora.dev/insights/measurement-frameworks/ (2025-08-06, D'Angelo, Murillo, Inman, Storer)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: executive summary, the software delivery performance chapter (metric definitions and 2025 distributions), "Exploring AI's relationship to key outcomes" and parts of the AI Capabilities Model chapter (small batches, rollback) read in full; the team-profile, VSM and platform chapters read only through the summary. The measurement-frameworks insight read in full from the site's repository (CC BY 4.0)
> - **Cited in:** —
> - **Agenda:** Q15, F-005
> - **Content policy:** notes only (report licensed CC BY-NC-SA 4.0; dora.dev content CC BY 4.0; notes and short quotes kept anyway)

## Summary
DORA's 2025 report (nearly 5,000 respondents plus 100+ hours of qualitative data) calls AI an **amplifier**: it magnifies the strengths of well-run organizations and the dysfunctions of struggling ones. 90% of respondents use AI at work and over 80% say it raised their productivity, yet 30% have little or no trust in AI-generated code. The key shift from 2024: AI adoption is now associated with **higher delivery throughput** and more valuable work, but **still with higher delivery instability**, and instability still hurts product performance and burnout, so it is not an acceptable price for speed. The report gives 2025 survey distributions for all five delivery metrics (including rework rate), which are the best public reference for "what is normal". DORA's measurement guidance says: pick a framework for the decision you want to make, keep existing metrics as the baseline, and expand them for AI rather than starting over.

## Detailed notes

### Key findings (executive summary)
- AI use is near universal (90%); >80% believe it increased productivity; 30% report little or no trust in AI-generated code.
- The **DORA AI Capabilities Model** names seven capabilities that amplify AI's benefit: clear and communicated AI stance, healthy data ecosystems, AI-accessible internal data, strong version control practices, working in small batches, user-centric focus, quality internal platforms.
- AI adoption **now improves throughput**, a shift from 2024, but **still increases instability**: teams adapted for speed, but their systems have not evolved to safely manage AI-accelerated development.
- Seven team profiles from cluster analysis (from "harmonious high-achievers" to "legacy bottleneck"); "simple metrics are not enough", use profiles to see a team that is fast but burning out.
- Value stream management is a force multiplier: it turns local productivity into team and product gains instead of "downstream chaos". 90% of organizations have platform engineering.

### Five metrics (chapter "Software delivery performance")
- **Throughput:** lead time for changes (commit → running in production), deployment frequency, failed deployment recovery time.
- **Instability:** change fail rate (deployments needing immediate intervention: rollback or hotfix), **rework rate** (unplanned deployments caused by a production incident).
- Apply per application or service; use for learning, not for reaching "top" performance.
- **2025 distributions (survey):** lead time <1 day for 24.4% of respondents (<1 hour 9.4%); deploy on demand 16.2%; recovery <1 hour 21.3%; **change fail rate** 0–2% for 8.5%, 0–8% for 36.2%, 8–16% the modal band (26%), >32% for 18.4%; **rework rate** 0–8% for 26.5%, 8–16% for 26.1%, 16–32% for 24.7%, >32% for 22.7%.

### AI and outcomes (pp. 33–43)
- Adoption measured as one factor of three items: reliance, trust, and reflexive use of AI.
- Higher AI adoption is associated with higher individual effectiveness, organizational performance, valuable work, code quality, product performance, throughput and team performance; **higher instability**; no measurable change in burnout or friction.
- Reversals since 2024: valuable work (negative → positive), throughput (negative → positive), product performance (neutral → positive). Instability did not reverse.
- DORA tested whether AI's speed blunts the harm of instability: no such moderating effect; instability still damages product performance and burnout.
- Cites METR (S-429): developers slowed 19% still believed they were 20% faster, and calls for realistic expectations.

### AI Capabilities Model excerpts (small batches, version control)
- Higher code volume and velocity from AI make rollback ability and small batches more important; AI's benefit to team performance is larger where teams rely on rollback/revert, and working in small batches amplifies AI's benefit to product performance and reduces friction.

### Measurement frameworks insight (dora.dev, CC BY 4.0)
- Decide **why** (which decision measurement informs), then **what and how**: self-reported data (surveys, interviews, diary studies) vs logs-based measures (counts, times, frequencies). Logs are not automatically objective: instrumentation varies and interpretation is biased.
- For AI, do not overhaul the framework: keep existing measures as the baseline and add a few (e.g. acceptance of AI suggestions, trust), then Plan–Do–Check–Adjust.

## Key quotes
1. "AI's primary role in software development is that of an amplifier." (Executive summary)
2. "AI adoption now improves software delivery throughput, a key shift from last year. However, it still increases delivery instability." (Key findings)
3. "instability still has significant detrimental effects on crucial outcomes like product performance and burnout, which can ultimately negate any perceived gains in throughput." (p. 41)
4. "you can use existing measures as a baseline to help identify how a paradigm shift is changing the developer experience." (Measurement frameworks insight; CC BY 4.0)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-252 notes: DORA defines five metrics; apply per app; never as targets | Same five definitions; per application; "learning and improvement, not necessarily achieving top" performance | ✅ confirmed |
| S-431 / DORA 2024: AI lowers throughput 1.5% and stability 7.2% per 25% adoption | 2025 restates the 2024 numbers, then reports throughput turned positive while instability stayed worse | ✅ confirmed, and updated |
| Faros 2026 (S-434) "directly contradicts DORA's 2025 findings" | DORA 2025 itself reports instability rising with AI; the disagreement is about whether mature teams are shielded | ⚠️ partial overlap, not a full contradiction |
| F-006: keep the codebase sustainable; small changes, revert ability | Small batches and rollback ability are two of the seven capabilities that amplify AI | ✅ supports |

## Relevance to our framework
- **(a) Pattern:** a weekly heartbeat that always pairs **one throughput number with one instability number**, per app, against the client's own "before" baseline; DORA's 2025 distributions are context, not targets.
- **(b) Lightest adoption from existing data:**
  - *Lead time:* DORA's definition starts at commit; ours can start earlier (accepted brief) because the run log records `brief.accepted`; report both if the client wants comparability: commit time from git, release time from the signals deploy step.
  - *Deploy frequency:* count of the release step's "released in `<app>@<version>`" comments per week (client CI, already in signals).
  - *Change fail rate:* releases later marked "rolled back" or followed by a revert PR with the same `Refs:` key ÷ releases.
  - *Rework rate:* merged changes whose work item came from an `alert` (AMS lane) or was reopened after release ÷ merged changes, from run-log `factory.trigger` and tracker status.
  - *Recovery time:* "rolled back" comment time minus the failing release time.
  - No new component: the release step is client-owned CI; the factory only reads forge, tracker and run log.
- **(c) Values:** serves *Borrow proven parts* (DORA definitions), *The client owns it* (numbers derive from the client's forge, tracker and CI), *Safe by structure* (instability is shown beside speed). Strains *Thin* only if we add DORA's survey-based outcomes (burnout, friction); keep those out of the weekly heartbeat, maybe quarterly.
- **New for us:** the measurement-frameworks advice ("expand, don't replace; keep the baseline") is exactly the Q15 before/after design: compute the same five numbers at onboarding (S-252 notes) and weekly afterwards.
