# DORA: 2024 Accelerate State of DevOps Report (chapter "Exploring the downstream impact of AI") + 2025 State of AI-assisted Software Development (AI outcomes and the DORA AI Capabilities Model)

> **Source record**
> - **ID:** S-396
> - **Author / org:** DORA, Google Cloud (2024 announcement by Nathen Harvey and Derek DeBellis); survey-based research reports
> - **Type:** paper (industry research reports)
> - **Date:** 2024 report announced 2024-10-22 (PDF v. 2024.3; survey fielded in early 2024, 39,000+ respondents over DORA's decade). 2025 report: PDF v. 2025.2, survey June 13 to July 21, 2025, nearly 5,000 respondents plus 100+ hours of qualitative data
> - **URL:** https://services.google.com/fh/files/misc/2024_final_dora_report.pdf + https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf (+ announcement https://cloud.google.com/blog/products/devops-sre/announcing-the-2024-dora-report ; landing pages https://dora.dev/report/2024 and https://dora.dev/dora-report-2025/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: read the 2024 executive summary and the full "Exploring the downstream impact of AI" chapter; the 2025 executive summary, "Exploring AI's relationship to key outcomes" chapter, and the DORA AI Capabilities Model sections on version control, small batches and AI-accessible data. Other chapters (platform engineering, team profiles, VSM, methodology) were skimmed or not read
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (both reports are CC BY-NC-SA 4.0; we keep notes and short attributed quotes)

## Summary
DORA's two most recent reports are the largest survey evidence on AI and delivery health, and both find the same split: AI adoption goes with *better* perceived code quality and individual effectiveness but *worse* delivery stability. In 2024, every 25% increase in AI adoption was associated with an estimated 7.2% drop in delivery stability and 1.5% drop in throughput, even though perceived code quality rose 3.4% and code complexity fell 1.8%. DORA's main hypothesis is batch size: AI makes it easy to produce much more code per change, and larger changes are slower and less stable. In 2025, throughput turned positive but instability still rose; the new AI Capabilities Model finds AI's benefits depend on small batches, frequent commits, easy rollback and a good internal platform. For us it is the strongest evidence that *change size and reversibility* are code-health controls in their own right.

## Detailed notes
**2024 report, "Exploring the downstream impact of AI".**
- Method: estimated change in each outcome for a 25% increase in AI adoption (Bayesian models, 89% uncertainty intervals); survey measures, so "code quality" is respondents' satisfaction with the code of their primary service and "code complexity" their perception of it.
- Process outcomes (Figure 9): documentation quality +7.5%, code quality +3.4%, code review speed +3.1%, approval speed +1.3%, cross-functional coordination +0.1%, tech debt −0.8%, code complexity −1.8%.
- Delivery outcomes (Figure 10): throughput −1.5%, stability −7.2% per 25% more AI adoption. DORA calls this "contrary to our expectations": the process measures that historically *lead* to better delivery improved, yet delivery got worse.
- DORA cautions that faster reviews and approvals may come from over-reliance on AI or too much trust in AI code, and that "quality" may rise partly because AI helps people make sense of lower-quality code (the bar moves).
- Hypothesis: AI made the field forget small batch sizes; changelists are likely growing, and DORA has consistently found larger changes slower and more prone to instability. Improving the development process does not automatically improve delivery without the basics, "like small batch sizes and robust testing mechanisms."
- Trust: 39.2% reported little or no trust in AI; 87.9% reported some level of trust in AI-generated code quality.

**2025 report, key findings and "Exploring AI's relationship to key outcomes".**
- 90% of respondents use AI at work, more than 80% believe it raised their productivity, 30% report little or no trust in AI-generated code.
- Central claim: AI is an amplifier of the organization's strengths and dysfunctions; without a sound system, "AI creates localized pockets of productivity that are often lost to downstream chaos."
- Holding everything else equal, higher AI adoption goes with higher individual effectiveness, organizational performance, valuable work, **code quality**, product performance, **throughput** (a shift from 2024) and team performance; similar burnout and friction; and **higher software delivery instability**. 59% perceive improved code quality from AI, 30% no impact, 10% any worsening.
- Interpretation: AI "turns up at the keyboard", so individual outputs benefit, while friction, burnout and instability sit in the sociotechnical system and do not improve unless it changes. More change volume without evolved guardrails, roles and golden paths may raise verification and coordination costs; friction moves from manual grind to deciding and verifying.

**2025 DORA AI Capabilities Model.** Seven capabilities (from 15 candidates, 78 interviews) shown to amplify AI's effects: clear and communicated AI stance, healthy data ecosystems, AI-accessible internal data, strong version control practices, working in small batches, user-centric focus, quality internal platforms.
- *Strong version control:* AI's benefit to individual effectiveness is amplified by frequent commits; its benefit to team performance by frequent use of rollback/revert. DORA reads rollback as a safety net when working with larger AI batches, and repeats that instability may come partly from larger batches being harder to review.
- *Small batches* (measured as lines per change, changes per release, task duration): amplify AI's positive effect on product performance and turn its neutral effect on friction into a reduction; they slightly reduce the individual-effectiveness gain, which DORA reads as evidence that AI's perceived boost comes largely from generating a lot of code quickly. DORA judges the net effect positive.

## Key quotes
1. "The negative impact on delivery stability is larger (an estimated 7.2% reduction for every 25% increase in AI adoption)." (2024, Exploring the downstream impact of AI)
2. "DORA has consistently shown that larger changes are slower and more prone to creating instability." (2024, same chapter)
3. "AI adoption now improves software delivery throughput, a key shift from last year. However, it still increases delivery instability." (2025, Key findings)
4. "AI’s primary role in software development is that of an amplifier." (2025, Executive summary)
5. "We have hypothesized that this is likely, in part, because it is harder to review larger batches of code." (2025, DORA AI Capabilities Model: Strong version control practices)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-252 (DORA metrics): throughput and instability are the delivery measures | 2025 uses the same split (throughput: lead time, deployment frequency, recovery time; instability: change fail rate, rework rate) | ✅ confirmed |
| F-003: review capacity is the binding constraint as agent output grows | DORA hypothesizes instability rises partly because larger AI batches are harder to review; friction shifts to verifying | ✅ consistent |
| S-141 (GitClear): AI code quality is falling | DORA's *perceived* code quality rises with AI; only delivery stability falls | ⚠️ differs: self-reported quality vs. measured structure; the two must not be mixed in our KPIs |
| F-006: auto-merge tiny diffs, full review for large ones | Small batches amplify AI's benefits; large AI changes are linked to instability | ✅ supports size limits as a routing rule |

## Relevance to our framework
- **(a) Pattern:** guard code health through *change shape*, not only code metrics: cap diff size per change, keep commits small and frequent, and make every agent change cheap to revert. Pair a structural metric (S-394, S-398) with a delivery metric (change fail rate, rework) because perceived quality can rise while stability falls.
- **(b) Lightest adoption:** already mostly in our designs. Make the size limit explicit in the merge tiers (a change above N changed lines can never reach auto-merge; F-006 "tiny diffs"), ask the implementer to split work into stacked small PRs, and report change fail rate and revert rate per lane in the weekly heartbeat from the client's existing deploy and incident signals (docs/signals, docs/telemetry). No new kind or field.
- **(c) Values:** serves *Protect human attention* (small batches are what review capacity can absorb) and *Autonomy inside bounds* (size is a fixed check). Survey evidence is correlational and self-reported, so it should justify defaults, not hard numbers we impose on a client (*The client owns it*: thresholds live in the client's policy file).
