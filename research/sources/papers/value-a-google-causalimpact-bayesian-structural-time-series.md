# Inferring causal impact using Bayesian structural time-series models (+ the CausalImpact R package documentation)

> **Source record**
> - **ID:** S-498
> - **Author / org:** Kay H. Brodersen, Fabian Gallusser, Jim Koehler, Nicolas Remy, Steven L. Scott (Google). Package: Kay H. Brodersen, Alain Hauser (Google)
> - **Type:** paper (Annals of Applied Statistics 2015, Vol. 9, No. 1, 247–274) + platform/repository (R package docs)
> - **Date:** arXiv 2015-06-01; package page version 1.2.1; package DESCRIPTION version 1.4.1, dated 2025-09-24
> - **URL:** https://arxiv.org/abs/1506.00356 ; https://google.github.io/CausalImpact/CausalImpact.html ; https://github.com/google/CausalImpact (DESCRIPTION read via raw.githubusercontent.com)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: package documentation page read in full; paper abstract and Discussion section read from the arXiv PDF; the model and simulation sections (§2 to §4) not read in detail
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (paper: arXiv non-exclusive licence; package: Apache License 2.0, but we keep notes only)

## Summary
CausalImpact estimates what an outcome series **would have done without an intervention**, using the series' own history plus **control series that the intervention did not touch**, in a Bayesian structural time-series model. The difference between observed and predicted, with a posterior interval, is the estimated effect, shown pointwise and cumulatively. Google built it for ad campaigns, where randomization is unavailable. It generalises difference-in-differences and synthetic control (trends, seasonality, time-varying covariates, full uncertainty). The documentation is unusually honest about assumptions and gives two checks a vendor can run before claiming anything: a **placebo run on a fake intervention date in the pre-period**, and a **power analysis from past data**. For one client with one team, this is the strongest method that needs no randomization, provided some comparable series is unaffected by the factory.

## Detailed notes

### What the package does (docs: overview)
- Input: a response series (e.g. clicks) and control series (e.g. the same metric in unaffected markets). Output: a counterfactual prediction for the post-period, and the causal effect as observed minus predicted, with intervals.
- One entry point, `CausalImpact(data, pre.period, post.period)`. Results come as a plot (original vs counterfactual, pointwise effect, cumulative effect), a summary table, or a written report (`summary(impact, "report")`).
- The summary gives average and cumulative effects, absolute and relative, with 95% intervals, a posterior tail-area probability and the "posterior probability of a causal effect". The cumulative column suits **flow** quantities (counts per period), not stock quantities.

### Assumptions stated (docs)
1. The control series were **not affected by the intervention**. If they were, the effect is under- or over-estimated, or a false effect is found.
2. The relationship between controls and the response, learned in the pre-period, **stays stable in the post-period** (a dynamic regression option relaxes this).
3. The priors matter, especially the local-level prior; 0.01 is the default for stable series, and 0.1 is "a safer option" when in doubt, at the cost of wider intervals.

### How to check the assumptions (docs FAQ)
- Reason explicitly why each control series was not affected; plot them.
- **Run the model on an imaginary intervention in the pre-period** and check that it finds no effect (a placebo test).
- When presenting results, list the assumptions and the priors and discuss them with the audience.

### Paper (abstract and Discussion)
- The model is a diffusion-regression state-space model that predicts the counterfactual "in a synthetic control". Compared with classical difference-in-differences it (i) shows how the effect evolves over time, (ii) uses empirical priors in a fully Bayesian treatment, (iii) handles local trends, seasonality and time-varying covariates.
- Inference by MCMC took under 30 seconds per data set on a standard Linux machine.
- **Power analysis:** pick a past date as a hypothetical intervention and fit the model. The resulting interval shows how large an effect would have to be to fall outside what would have happened anyway.
- Special cases: classical regression (ignores autocorrelation and parameter uncertainty, overfits), synthetic control restricted to convex combinations with no trends or seasonality (Abadie et al.), AR and MA models.
- A planned intervention is easier to analyse than a genuinely observational one. The main threat in observational settings is **endogeneity** (omitted variables). Propensity scores need individual-level exposure and can still fail, e.g. under "activity bias". Counterfactual modelling avoids these issues **when the treated market was chosen at random**.

## Key quotes
1. "As with all non-experimental approaches to causal inference, valid conclusions require strong assumptions." (docs, overview)
2. "It's the elephant in the room with any causal analysis on observational data: how can we verify the assumptions that go into the model?" (docs, FAQ)
3. "This can be done by running CausalImpact() on an imaginary intervention." (docs, FAQ)
4. "This provides an estimate of what incremental effect would have been required to be outside of the 95% central interval of what would have happened in the absence of treatment." (paper, Discussion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: a "before" is computed by the same script over pre-install history | CausalImpact uses exactly such a pre-period, but adds unaffected control series and a modelled trend instead of a flat "before" number | ⚠️ our before/after ignores trend and seasonality; a placebo run would show how much noise a flat before hides |
| Q15: prove the factory beats the client's baseline | A counterfactual from history plus unaffected controls, with a placebo check and a power check, is the method designed for one treated unit without randomization | ✅ applicable, with stated assumptions |

## Relevance to our framework
- **(a) Pattern:** a **pre-registered counterfactual from the client's own history**, with two honesty checks run before any claim: a placebo on a fake date (does the model find "effects" where none exist?) and a power estimate (how big must the effect be to show?). Controls are series the factory cannot touch: an app or team not yet on the factory, or a work type held out of it.
- **(b) Lightest adoption:** no new component. At install, the heartbeat's one-off baseline run (delivery) also runs the same weekly series through a placebo split of the pre-install history and records **the smallest change that would stand out** for numbers 2, 3 and 4. That one line in the onboarding report tells the client, before any result exists, what the factory would need to achieve to be distinguishable from noise. A full CausalImpact model stays an optional analysis a client's analyst can run on the committed data, not a service feature.
- **(c) Values:** serves *Borrow proven parts* (an established Apache-2.0 package and method, nothing invented) and *The client owns it* (inputs are the client's own committed series). Strains *Thin by default* if built into the service; keep it as a documented recipe, not code we ship. Serves *Protect human attention*: one sentence before, one interval after.
- **Caution:** the factory changes the team's whole way of working, so "unaffected" controls are rare in a small client. Without them this reduces to an interrupted time series (S-499) and the trend assumption carries all the weight.
