# Bayesian Data Analysis in Empirical Software Engineering Research

> **Source record**
> - **ID:** S-501
> - **Author / org:** Carlo A. Furia (USI Lugano), Robert Feldt and Richard Torkar (Chalmers University of Technology and University of Gothenburg)
> - **Type:** paper (IEEE Transactions on Software Engineering, DOI 10.1109/TSE.2019.2935974)
> - **Date:** arXiv v1 2018-11-13; v5 2019-08-26 (the version read)
> - **URL:** https://arxiv.org/abs/1811.05422 (PDF v5 read)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: §1 (introduction, related work), §2 (Bayesian overview, frequentist vs Bayesian, priors) and §5 to §6 (practical guidelines, threats, analytics bad smells) read; the two reanalysis case studies (§3, §4) skimmed only
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (arXiv non-exclusive licence)

## Summary
The authors argue that software engineering should move from null-hypothesis testing and p-values to Bayesian data analysis, and show it by reanalysing two published SE studies. Bayesian analysis gives a full posterior distribution of the effect (e.g. "how much faster, with what probability") instead of a yes/no significance verdict; it lets prior evidence enter explicitly and be stress-tested with **prior sensitivity analysis**; and it reframes errors as **sign (type S) and magnitude (type M) errors**, which is what matters for practical decisions. For a vendor reporting to a small client, this is the vocabulary for an honest claim: "given these weeks, the probability that lead time improved is X, and the improvement is likely between A and B", with the prior stated and shown not to drive the answer.

## Detailed notes

### Problems with p-values (§2.2.1)
- The p-value is P(data at least this extreme | H0), not P(H0 | data). Treating one as the other is the "confusion of the inverse"; rejecting H0 on a small p-value applies an unsound probabilistic modus tollens.
- With enough data some effect is almost always "significant", so negligible effects pass and interesting ones that miss p < 0.05 are discarded. The dichotomy hides sign and size.

### Error types (§2.2.2)
- α bounds the type 1 error rate only before the experiment and only without multiple testing.
- Following Gelman, focus on **type S** (wrong sign) and **type M** (wrong magnitude, e.g. claiming 3× when it is at most 5%) errors. The null of exactly zero effect is rarely true in practice.

### Posteriors instead of scalars (§2.2.3)
- A full posterior supports any summary (mean, credible interval, probability above a practical threshold) and can be updated with new data by applying Bayes' theorem again.

### Priors (§2.2.4)
- Priors make previous knowledge explicit; "uninformative" priors still encode assumptions (a uniform prior can overfit).
- **Data swamps the prior** when conclusions hold under very different priors: then the evidence is strong. If only a strongly biased prior gives sharp results, the evidence is weak and more data is needed.
- **Prior sensitivity analysis** (McElreath): try several justifiable priors and report all of them.

### Practice and tools (§5)
- Stan, JAGS, BUGS, Turing as back ends; interfaces from R, Python and Julia; JASP offers a point-and-click route to both frequentist and Bayesian analyses.

### Threats and "bad smells" (§6)
- Bayesian analysis does not fix construct validity (measuring the wrong thing) or internal validity from design flaws; it can reduce conclusion-validity problems and help external validity by integrating prior information.
- Of Menzies and Shepperd's 12 analytics "bad smells", Bayesian practice helps with underpowered studies (via type M/S and sensitivity analysis), p < 0.05 fixation, hidden assumptions, missing visualisation and unexplored stability.

## Key quotes
1. "the widely popular techniques for null hypothesis statistical testing—based on computing the infamous p-values—have been de facto deprecated" (§1)
2. "Whenever the posterior distribution is largely independent of the chosen prior, we say that the data swamps the prior, and hence the experimental evidence is decidedly strong." (§2.2.4)
3. "the goal of sensitivity analysis is not choosing a prior, but rather better understanding the statistical model and its features." (§2.2.4)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: "Small counts … Under 10 there too, the block shows counts and totals only" | Small samples raise type M and type S risk; a posterior with its interval is the honest summary, rather than hiding or dichotomising | ✅ consistent in spirit; suggests showing an interval rather than only hiding |
| Q15: prove the factory beats the client's baseline | Proof is a probability, not a verdict: report P(improvement) and its likely size, with priors stated and a sensitivity check | ⚠️ reframes "prove" as "quantify how sure" |

## Relevance to our framework
- **(a) Pattern:** **Bayesian updating** of the claim "the factory improved number N", week by week: a sceptical prior (no change, or the published field effect of about 20 to 26%, S-496, S-497), updated with the client's own weeks; report the probability of improvement and a credible interval; show that a sceptical and an optimistic prior agree before claiming anything.
- **(b) Lightest adoption:** none in the service. At the agreed judging week (S-500), the review compares the post-install weeks with the committed pre-install series and states two things: the probability that the number improved, and a likely range, under a sceptical prior. It can be done in a notebook from the committed CSV. If the sceptical-prior answer is weak, the honest report says "not yet distinguishable" and keeps going, instead of quoting a percentage.
- **(c) Values:** serves *Protect human attention* (one probability and one range are easier to act on than p-values) and *The client owns it* (the data and the analysis script are reproducible by the client). Fits *Thin by default*: a recipe, not a feature. Fits *Borrow proven parts*: Stan or JASP, nothing written by us.
- **Caution:** the paper is about research analysis, not commercial claims; the choice of prior is exactly where a vendor could tilt the result, so the sceptical prior must be fixed in the pre-agreed criteria.
