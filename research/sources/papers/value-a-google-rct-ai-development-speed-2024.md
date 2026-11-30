# How much does AI impact development speed? An enterprise-based randomized controlled trial

> **Source record**
> - **ID:** S-496
> - **Author / org:** Elise Paradis, Kate Grey, Quinn Madison, Daye Nam, Andrew Macvean, Vahid Meimand, Nan Zhang, Ben Ferrari-Church, Satish Chandra (Google)
> - **Type:** paper (randomized controlled trial)
> - **Date:** arXiv v1 2024-10-16; v3 2024-11-11 (the version read)
> - **URL:** https://arxiv.org/abs/2410.12944 (HTML read: https://arxiv.org/html/2410.12944)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (HTML v3: introduction, design, framework, limitations, results, discussion); figures seen only as captions
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (the paper is CC BY 4.0; we keep notes and short attributed quotes)

## Summary
Google randomized 96 full-time engineers to do one standardized, "enterprise-grade" C++ task with or without three in-house AI coding features. The AI group finished faster (96 vs 114 minutes on average; t-test on log time p = .038). The best estimate after controlling for developer factors is **about 21% faster**, but its 95% interval includes zero (p = 0.086). Even with a designed RCT, logged time on task and 96 engineers, the estimate stays wide. For a vendor this shows the ceiling of rigour that is practical, and how little a small sample can prove. The authors also say plainly that they evaluated their own team's tools, a conflict a vendor shares.

## Detailed notes

### Design (§IV)
- **Recruitment:** June and July 2024, by a team independent of the researchers. Criteria: at least one year at Google, proficient in C++, using the internal IDE (Cider V), some experience with the task domain.
- **Sequence:** pre-task questionnaire, then training on the AI tools for **everyone** (an incentive to join), then **random assignment** to AI or no-AI, then the task, then a post-task questionnaire. Assignment came after the questionnaire and training, so neither could be affected by it.
- **Task:** start from an existing change list (10 files, 474 lines) and implement a logging service to the internal storage, updating build, data-structure and test files. "Completed" means all tests pass. It was pre-tested with 8 engineers (half with AI) and expected to take 30 minutes to 2.5 hours. Modelled on Peng et al.'s Copilot task, made harder.
- **Outcome:** time on task, **logged** from IDE and adjacent tools (code search, debugger): from workspace creation to the last IDE interaction. Not self-reported.
- **Theoretical framework before analysis:** hypotheses H1 to H5 were written in advance, from the literature, with covariates chosen up front: daily coding hours, seniority level, breadth of prior AI use (13 areas), C++ in top three languages, domain expertise.
- **Analysis:** a two-tailed t-test on log time, then three linear regressions with covariates, then interaction models. The effect in percent is (1 − exp(β)) × 100.

### Results (§VI)
- 96 participants, 48 per arm. Time ranged from 4.4 to 271.1 minutes, mean 104.4. 93 of 96 completed.
- **Balance check:** covariates did not differ between arms (all p > .1), as expected from randomization.
- **Main effect:** AI arm 96 min (N = 47, SE 9.3) vs no-AI 114 min (N = 46, SE 8.1); t(83.6) = 2.11, p = .038. H1 supported.
- **With covariates:** β between −0.24 and −0.30, which is **21% to 26% faster**. The best-fit model (developer factors) gives 21%, 95% CI for β [−0.51, 0.03], **p = 0.086, not significant**. H2 only partly supported.
- Coding five or more hours a day: 32% faster regardless of arm. One seniority level: 15% faster.
- **Interactions:** heavy daily coders may gain more from AI (β −0.29, not significant). Seniority and prior AI use show no significant interaction. Adjusted R² of the models is low (0.02 to 0.10).

### Limitations stated (§V)
- Adequately powered only for the main effect. Interactions need larger samples; "A/B tests or field experiments" suit that better.
- External validity: Google engineers only; one task capped at about 3 hours, unlike open-ended real work.
- **Self-evaluation:** the risk of a team evaluating its own tools cannot be fully removed. An outside vendor was not possible because the tools are internal.
- The "true" effect is a moving target as tools and skills change.

### Discussion (§VII)
- 21% is much less than Peng et al.'s 56% (freelancers on Upwork) and close to Cui et al.'s 26% (enterprise field experiments, S-497). The authors attribute the gap mainly to the population studied.
- They invite research on impact at the ecosystem level and across suites of AI tools, since a lab effect may not carry over.

## Key quotes
1. "Our best estimate of the size of this effect, controlling for factors known to influence developer time on task, stands at about 21%, although our confidence interval is large." (Abstract)
2. "We cannot, however, fully eliminate the risk associated with us evaluating our own team's developer tools." (§V)
3. "a 'true estimate' of the contribution of AI tools to developer speed will be a moving target." (§V)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: "No self-reported time saved [S-429]"; numbers come from events | Google also measured logged IDE time, not self-report, and still got a wide interval at n = 96 | ✅ supports event-based numbers; adds that even good event data is noisy |
| Q15: prove the factory beats the client's baseline | A designed RCT with 96 engineers gives about 21% with a 95% CI that crosses zero once covariates are added | ⚠️ a client-sized team cannot reach this precision; report intervals, not a point claim |

## Relevance to our framework
- **(a) Pattern:** write the hypothesis, the outcome definition and the covariates **before** looking at the data; randomize at the unit you control; measure from logs; publish the interval, not just the point estimate; disclose the conflict of a vendor measuring its own product.
- **(b) Lightest adoption:** delivery already fixes the heartbeat rules before install (same script, committed baseline). Add one pre-stated line to the onboarding report: the expected direction of numbers 2, 3 and 4 and the window in which we will judge them. Any "better than before" claim is shown with its interval and count, never as a bare percentage. The footer already says "not a with-and-without-AI comparison"; this study shows why that honesty matters.
- **(c) Values:** serves *Protect human attention* (no surveys, logged data) and *The client owns it* (the definition lives in the client's repo before results exist). Strains *Thin by default* only if we tried a lab-style RCT, which we should not: a client cannot staff 96 engineers on one task.
- **Fit with closed designs:** the heartbeat's "Small counts" rule (under 10 events, widen the window; show counts) matches the lesson that small samples give wide intervals. The `brief.accepted`-to-completion lead time is the logged analogue of this study's time on task.
