# Interrupted time series regression for the evaluation of public health interventions: a tutorial

> **Source record**
> - **ID:** S-499
> - **Author / org:** James Lopez Bernal, Steven Cummins, Antonio Gasparrini (London School of Hygiene and Tropical Medicine)
> - **Type:** paper (methods tutorial, International Journal of Epidemiology)
> - **Date:** published online 2016-06-08; issue February 2017 (Int J Epidemiol 46(1))
> - **URL:** https://doi.org/10.1093/ije/dyw098 ; full text read via Europe PMC (PMC5407170): https://www.ebi.ac.uk/europepmc/webservices/rest/PMC5407170/fullTextXML
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (all sections; the supplementary Stata/R code was not read)
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (the article is CC BY 4.0; we keep notes and short attributed quotes)

## Summary
A step-by-step guide to the **interrupted time series (ITS)** design: a series observed before and after an intervention at a known time, with the pre-intervention trend projected forward as the counterfactual. It is "one of the strongest evaluative designs when randomization is not possible", and its charts are easy for non-statisticians to read. The two biggest threats are choosing the model **after** seeing the data and **other changes at the same time** (time-varying confounders). The fixes are stating the impact model a priori and adding a control series, staggered start or withdrawal. For a factory working on a single small client with no comparison team, ITS on weekly delivery numbers is the lightest defensible design.

## Detailed notes

### The design
- A time series of an outcome sets an underlying trend that the intervention "interrupts" at a known point. The **counterfactual** is the pre-existing trend continued unchanged.
- Worked example: the Italian smoking ban (January 2005) and monthly hospital admissions for acute coronary events.

### Step 1: is ITS appropriate?
- **Intervention:** needs a clear pre/post boundary. A gradual roll-out can be modelled as a slope change.
- **Outcome:** works best for short-term outcomes that change quickly or after a known lag.
- **Data:** no fixed minimum number of points. Power depends on the number of points, their split before/after, variability, effect size and seasonality. Studies with few points or small expected effects may be underpowered and should **simulate power a priori**. More points are not always better if the historical trend changed. Equal numbers of points before and after increase power.
- Data quality: watch for **changes in how data is recorded that coincide with the intervention**.

### Step 2: propose the impact model a priori
- Decide before analysis whether the effect is a level change, a slope change, both, lagged, or temporary (six shapes shown).
- Choosing the model from the outcome data is discouraged, because it raises the chance of finding an effect by chance.

### Step 3 and 4: describe, then segmented regression
- Plot the series first; then the model Y = β0 + β1·T + β2·X + β3·T·X, where T is time, X is 0 before and 1 after: β2 is the level change, β3 the slope change.
- Counts can use Poisson regression with an offset; continuous outcomes, ordinary least squares.
- Example result: admissions fell about 11% (RR 0.894, 95% CI 0.864–0.925).

### Step 5: methodological issues
- **Seasonality:** uneven seasons before and after bias short series; adjust with calendar-month terms, Fourier terms or splines (the example barely changed: RR 0.885).
- **Time-varying confounders:** slow-moving confounders are absorbed by the trend, but **other events at the same time** (simultaneous interventions, new measurement methods) are not.
- **Stronger designs when confounders are unknown:** a **control group or control outcome** not affected (controlled ITS); a **multiple-baseline design** (introduce at different times in different places); or **introduce then withdraw** to see whether the effect reverses.
- **Over-dispersion** (variance above the Poisson assumption) needs a scale correction. **Autocorrelation** must be checked (residual plots, partial autocorrelation, Breusch-Godfrey) and corrected (Prais, ARIMA) if present.

### Step 6: model checking and sensitivity
- Residual and autocorrelation plots; sensitivity analyses with different lags, impact models and seasonal adjustments.

### Summary section
- Strength: often more detail on the longitudinal effect than an RCT, and stronger external validity in real settings. Results are easy to present.
- Threats: data-driven model specification, and lack of control for time-varying confounders.

## Key quotes
1. "Relying on the outcome data to select the best impact model is discouraged as this increases the likelihood of an effect being detected due to random fluctuations or chance" (Step 2)
2. "ITS analyses are one of the strongest evaluative designs when randomization is not possible" (Summary)
3. "graphical and numerical presentation of results can be easily understood by those with little expert knowledge of statistical and epidemiological methods." (Summary)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: the "before" is a one-off number from pre-install history by the same rule | ITS uses a pre-intervention **trend**, not one average; a single "before" number cannot separate the factory's effect from a trend already under way | ⚠️ the heartbeat's before should be a weekly series with its trend, not one figure |
| Delivery: "Under 10 events in the week, the window is the last four weeks" | ITS power depends on the number of points and their variability; it recommends simulating power when points are few | ✅ consistent; adds that the window choice should be fixed in advance |

## Relevance to our framework
- **(a) Pattern:** **interrupted time series with the impact model stated in advance**: before install, write down which heartbeat numbers should move, in which direction, as a level or slope change, after what lag. Then compare the post-install weeks with the pre-install trend, not with a single "before" average. Strengthen it, when the client has more than one app or team, with a **multiple-baseline** start (S-497's staggered rollout) or a **control outcome** the factory does not touch.
- **(b) Lightest adoption:** the heartbeat's install-time baseline run (delivery) already reads pre-install history by the same rule. Have it commit the **weekly series** for numbers 3, 4 and 7 (the ones with "before" inputs), not one figure, plus a three-line **impact statement** written by the client and us before the first lane opens (expected direction, shape, lag). At the 8-to-12-week review, one chart: pre-trend, projected line, actual weeks. No new store; the series is a file beside the onboarding report.
- **(c) Values:** serves *The client owns it* (series and impact statement live in the client's repo, readable without us) and *Protect human attention* (one chart a founder can read). Fits *Borrow proven parts* (segmented regression is standard). Strains *Thin by default* by one file and one committed paragraph.
- **Caution:** for agent factories the "intervention" changes the work itself (who writes code, what gets attempted), and onboarding fixes (tests, CI) are simultaneous interventions. The impact statement should name them as co-interventions instead of crediting everything to the agents.
