# A/B Testing Intuition Busters: Common Misunderstandings in Online Controlled Experiments

> **Source record**
> - **ID:** S-502
> - **Author / org:** Ron Kohavi (Kohavi), Alex Deng (Airbnb), Lukas Vermeer (Vista)
> - **Type:** paper (KDD '22, Washington DC, DOI 10.1145/3534678.3539160)
> - **Date:** 2022-08 (KDD '22, 14–18 August 2022)
> - **URL:** https://doi.org/10.1145/3534678.3539160 ; author's version read from https://airbnb.tech/wp-content/uploads/sites/19/2025/10/ABTestingIntuitionBusters.pdf (author short link https://bit.ly/ABTestingIntuitionBusters)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (§1 to §8; the appendix on courts and legislation was not in the copy read)
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (author's version, "Not for redistribution")

## Summary
Three people who ran tens of thousands of experiments at Microsoft, Amazon, Booking and Airbnb list misconceptions that vendors, agencies and books spread about A/B tests. The ones that matter for proving a factory's value: a p-value of 0.05 does **not** mean a 5% chance of a false positive (the **False Positive Risk** depends on the prior success rate and power, and is 6 to 26% at real companies even at 80% power); **low-power experiments are not trustworthy**, because a "significant" result is then likely false and its size exaggerated (the **winner's curse**); **post-hoc power is meaningless**, so the minimum effect of interest must be **pre-registered**; and **flexible analysis choices** (outlier rules, segments, stopping when significant) inflate false positives, so processing must be fixed in advance with an audit trail. A vendor's case study is exactly the low-power, flexible, surprising result this paper warns about.

## Detailed notes

### Motivating example (§2)
- A published landing-page test claimed a **337% lift** with about 80 users per arm (3 vs 12 conversions), p = 0.009 and "observed power" of 97%. The authors argue it should not be trusted; after feedback the site added that it was underpowered and suggested a replication.
- A tool vendor's documentation and A/B testing books are cited as stating the p-value incorrectly.

### Surprising results need lower p-values (§3)
- p-value = P(result this extreme | H0 and all assumptions). It is not P(H0 | result).
- **False Positive Risk** = α·π / (α·π + (1 − β)(1 − π)), where π is the prior probability that the idea does nothing. With published success rates of 8 to 33% (Airbnb search, Booking/Google Ads/Netflix, Bing, Microsoft) and 80% power, FPR is **5.9% to 26.4%**.
- **Twyman's law:** any figure that looks interesting or different is usually wrong. Highly surprising results should require a very low p-value and **replication**.
- Recommendation: platforms should show FPR or posterior probabilities, not just p-values; Microsoft's ExP uses priors from historical experiments.

### Low power is not trustworthy (§4)
- Sample size per arm for 80% power at α = 0.05: **n ≈ 16σ²/δ²**; equivalently, the detectable effect is about **2.8 standard errors**.
- In the example, detecting a 10% relative change would need about 41,642 users per arm; with 80 the power was about 3%, making the experiment "meaningless".
- Below 10% power the chance of getting the **sign** wrong approaches 50% (Gelman and Carlin). At 20% power, over half of significant results can be false positives for typical success rates.
- **Winner's curse:** a significant result from a low-power study overstates the effect; in neuroscience (power 8 to 31%) initial effects were estimated as inflated by 25 to 50%.
- Guidance: A/B tests detect reasonable effects with at least thousands, preferably tens of thousands, of users. Platforms should discourage underpowered experiments.

### Post-hoc power is noisy and misleading (§5)
- "Observed power" is a function of the p-value alone, so it adds nothing; a non-significant result always shows low post-hoc power. Instead, **pre-register the minimum effect of interest** and compute power from it before starting (Booking's tool asks for this at creation).

### Minimise data-processing options (§6)
- Example: a "significant" business result that was only significant with an extreme-outlier option switched on. Outlier removal within each variant can push false-positive rates to 43%.
- Peeking and stopping when significant, optional exclusions and post-hoc segmentation are researcher degrees of freedom (the "garden of forking paths").
- Recommendation: standardise processing; any deviation is pre-specified in the experiment configuration with an **audit trail** (as at Booking). If a segment looks interesting, pre-register it and replicate.

### Unequal variants (§7)
- A large shared control looks efficient but, with skewed or zero-inflated metrics, breaks the t-test's error rates on each tail; equal arms behave far better. The authors recommend against a large shared control.

## Key quotes
1. "any figure that looks interesting or different is usually wrong" (§3, Twyman's law)
2. "With so little power, the experiment is meaningless." (§4)
3. "a statistically significant finding with low power is likely to highly exaggerate the size of the effect." (§4)
4. "Outlier removal must be blind to the hypothesis." (§6)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: every number shows its count; under 10 events, widen or show counts only | Power, not just count, decides whether a difference means anything; detectable effect ≈ 2.8 SE | ✅ consistent; a pre-computed detectable effect would make the rule sharper |
| Q15: a vendor can prove its factory beats the baseline from one client's case | A single small, surprising, flexibly analysed result is likely a false positive or exaggerated | ⚠️ one client's before/after cannot be marketed as proof; pooled, pre-registered results across clients can |

## Relevance to our framework
- **(a) Pattern:** **pre-register the minimum effect of interest and the analysis** (metric, window, exclusions) before the pilot; compute power from it; fix the processing with an audit trail; treat surprising wins with suspicion and replicate them; never quote post-hoc power. Across clients, a vendor's honest track record is the pooled, pre-registered results, including the misses, not the best case studies (the winner's curse is survivorship at portfolio level).
- **(b) Lightest adoption:** the heartbeat script already fixes the rules (definitions, windows, minimum counts) in one committed script with git history, which is the audit trail. Add the pre-registered success criteria (S-500) to the same PR, including the **detectable effect** computed from the pre-install series (about 2.8 × the standard error of the weekly mean, per this paper's formula). Our illustration, not from the source: if weekly lead times vary with a coefficient of variation near 1, detecting a 20% change at 80% power needs about 16 / 0.2² = 400 changes per side; a team releasing 10 changes a week would need many months, so small clients should expect to show direction and interval, not significance. For our own sales material: publish every client's pre-registered criteria and outcome, wins and misses alike.
- **(c) Values:** serves *Safe by structure* in a measurement sense (the rules are fixed in code before results, not chosen after) and *The client owns it* (the criteria and script are in the client's git). Serves *Protect human attention* by refusing noisy claims. Strains *Thin by default* not at all: it removes options rather than adding them.
- **Caution:** written for web A/B tests with thousands of users; software teams have far fewer units, which makes its warnings stronger, not weaker.
