# The Effects of Generative AI on High-Skilled Work: Evidence from Three Field Experiments with Software Developers

> **Source record**
> - **ID:** S-497
> - **Author / org:** Kevin Zheyuan Cui (Princeton), Mert Demirer (MIT), Sonia Jaffe (Microsoft), Leon Musolff (Wharton), Sida Peng (Microsoft), Tobias Salz (MIT)
> - **Type:** paper (three randomized field experiments, pooled)
> - **Date:** draft of February 2025 (the version read); SSRN 4945566; later published in Management Science (DOI 10.1287/mnsc.2025.00535, not read)
> - **URL:** https://economics.mit.edu/sites/default/files/inline-files/draft_copilot_experiments.pdf (read) ; https://papers.ssrn.com/abstract=4945566 ; https://pubsonline.informs.org/doi/10.1287/mnsc.2025.00535
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the February 2025 MIT-hosted draft read through the conclusion (§1 to §6, Tables 1 and 2, Figures 1 to 6); appendices not read; the published Management Science version not read
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
Microsoft, Accenture and a Fortune 100 electronics manufacturer each randomized access to GitHub Copilot as part of normal business, to decide whether to buy it: 4,867 developers in all. Pooled, using Copilot raised completed pull requests per week by **26.08% (SE 10.3%)**. But each experiment alone is noisy. The control groups gained access after 2 to 8 months. Only about 60 to 70% of the treated group ever tried the tool. Most developer-weeks have zero pull requests. The method is the lesson for a vendor: a **holdout group (or staggered start) inside the client's own work, analysed on forge data, with assignment as an instrument for real use**. It also shows how much a non-experimental adopters-vs-non-adopters comparison can mislead (the non-experimental estimate at Accenture was 52.65% vs 17.94% experimental).

## Detailed notes

### The three experiments (§2.2)
| Firm | Start | Developers | Design | Control access |
|---|---|---|---|---|
| Microsoft | Sept 2022 | 1,746 (50.4% treated) | 616 randomized individually, 1,130 by team (mean team 6.2) | After about 8 months (ended May 2023 as control developers sought access) |
| Accenture | July 2023 | 320 (61.3% treated) | Individual; treated also got training and manager encouragement | December 2023 (about 4 months) |
| Anonymous Company | Sept/Oct 2023 | 3,054 | **Staggered rollout**: invitation dates randomized weekly; some teams got access six weeks before others | All within about 2 months |

- These experiments were "rather ad-hoc", driven by business decisions, and the firms shared the data afterwards. The trial was **post-registered** (AEARCTR-0014530).
- A second Accenture experiment was abandoned after a layoff hit 42% of participants (appendix).

### Outcomes (§2.3)
- Primary outcome: **completed pull requests per developer-week**, read from GitHub. A pull request is the unit of work, and its scope is stable within an organisation by norm.
- Secondary: commits, builds, and **build success rate** as a quality proxy. Usage: suggestions shown and accepted.
- **Balance table:** pre-period outcomes balanced except Accenture commits. For almost every outcome, **the standard deviation exceeds the mean**, driven by many zero weeks (only 37%, 13% and 34% of developer-weeks had any pull request). This limits power.

### Adoption (§3)
- Microsoft: only 8.5% of the treated group signed up in the first two weeks; two reminder emails lifted take-up to 42.5%. In Jan 2024 the control group (64.0%) was still below treated (75.6%).
- Accenture: training plus nudges gave faster take-up, plateauing near 60%. By April 2024 treated 69.4% vs control 24.4%.
- Across firms, **30 to 40% of engineers never tried the tool**, even though it needs no complementary investment.

### Method (§4.1)
- Developer-week panel with developer and week fixed effects. Adoption is **instrumented by random assignment** (two-stage least squares), because compliance was imperfect. The estimate is therefore effect on those who use it.
- Because control groups later gained access, the instrument weakens over time. The authors **weight each period by the adoption gap** between arms (weighted IV) instead of choosing a cut-off ad hoc.
- Pooled estimate: precision-weighted average of the three per-firm estimates (designs too different to pool in one regression).

### Results (§4.2, Table 2; percent of control mean)
| Outcome | Microsoft W-IV | Accenture W-IV | Anon. W-IV | Pooled W-IV | Pooled naive DiD |
|---|---|---|---|---|---|
| Pull requests | 27.38 (SE 12.88) | 17.94 (18.72) | 54.03 (42.63) | **26.08 (10.3)** | 6.24 (1.72) |
| Commits | 18.32 (11.25) | −4.48 (21.88) | — | 13.55 (10.0) | 7.25 |
| Builds | 23.19 (14.20) | 92.40 (26.78) | — | 38.38 (12.55) | 8.23 |
| Build success rate | −1.34 (4.23) | −17.40 (7.12) | — | −5.53 (3.64) | −1.13 |

- Only Microsoft's pull-request effect is significant on its own. **Non-experimental difference-in-differences differs from the experimental estimate in both directions** (Accenture DiD on pull requests 52.65% vs W-IV 17.94%; Microsoft 7.63% vs 27.38%).
- More builds may mean more trial-and-error coding. The build success rate falls only at Accenture.
- Including the abandoned Accenture experiment: pull requests +21.34% (SE 9.92%).

### Heterogeneity (§5, Microsoft only)
- Short-tenure developers adopt more (81.6% vs 72.1%) and keep using it more. Junior developers gain 21 to 40% on outputs; senior 7 to 16%. All are noisy, not significant at conventional levels.
- Less productive developers (before the experiment) accept more suggestions.

### Conclusion (§6)
- 26% is well below the lab estimate of Peng et al. (2023), plausibly because coding is only part of the job and not all tasks are assisted. The large real-workplace sample supports external validity.

## Key quotes
1. "Though each experiment is noisy, when data is combined across three experiments and 4,867 developers, our analysis reveals a 26.08% increase (SE: 10.3%) in completed tasks" (Abstract)
2. "The exact implementation of these experiments was rather ad-hoc as they were driven by business considerations at these companies rather than research goals." (§1, footnote 3)
3. "our analysis must confront challenges related to statistical power despite the large number of software developers in the experiments." (§1)
4. "we find that our difference-in-difference estimates are sometimes larger and sometimes smaller than the experimental estimates" (§4.2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-496 (Google RCT) cites "26% increased throughput measured by Cui et al." | 26.08% (SE 10.3%) more completed pull requests per week, pooled, treatment on the treated | ✅ confirmed |
| Delivery: merge rate and changes released are read from the forge, not surveys | The field experiments used forge pull-request counts as the main outcome | ✅ same data source |
| Q15: a vendor can show its factory beats the client's own baseline | Even 4,867 developers gave a 95% interval of about ±20 points (1.96 × SE 10.3, our arithmetic); non-experimental (adopter vs non-adopter) estimates diverged from the experimental ones | ⚠️ a single small client cannot prove a causal effect of this size; it can only show a direction with an interval |

## Relevance to our framework
- **(a) Pattern:** a **randomized holdout or staggered start** run as part of normal business, measured on forge outcomes already recorded, analysed as intention-to-treat (assignment) because not every eligible item or person will use the tool. Pre-period balance is checked first.
- **(b) Lightest adoption:** at a Startup or SMB client with several teams or apps, turn the factory's lanes on **app by app or team by team in a random order** (a staggered rollout, like the Anonymous Company), a few weeks apart. The order is committed beside the onboarding report before the first lane opens. The heartbeat script already computes the same numbers per app, so the comparison is "apps on" vs "apps not yet on" in the same weeks, which removes calendar effects. At Solo size there is nothing to stagger: report before/after only, and say so.
- **(c) Values:** serves *Borrow proven parts* (forge counts, no new instrument) and *The client owns it* (the order and the script are in the client's repo). Strains *Thin by default* slightly: one committed rollout order and one comparison line. It must not delay the client's value; the stagger is weeks, not months.
- **Caution:** this studied code completion for humans, not agent lanes. Pull-request counts can be gamed by splitting work (delivery pairs number 1 with fail rate and merge rate for that reason).
