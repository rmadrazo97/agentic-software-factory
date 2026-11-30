# The Total Economic Impact™ of GitLab Duo Agent Platform (Forrester Consulting, commissioned by GitLab) + Forrester "Methodologies: Total Economic Impact"

> **Source record**
> - **ID:** S-506
> - **Author / org:** Forrester Consulting (study commissioned by GitLab); Forrester Research (methodology page)
> - **Type:** paper (commissioned vendor ROI study, web edition) + methodology page
> - **Date:** study published June 2026 (cover says July 2026); methodology page living
> - **URL:** https://tei.forrester.com/go/gitlab/duoagentplatform/ · https://www.forrester.com/policies/tei/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (web study downloaded as text; summary, benefits, costs, financial summary, methodology and disclosures read; figures checked against the tables). The interactive "estimate your ROI" tool was not used.
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
A Forrester TEI is the analyst-standard way vendors publish ROI: four components (**benefits, costs, flexibility, risks**), a **composite organisation** built from a handful of customer interviews, a three-year cash-flow model **discounted at 10%**, and **risk adjustments** drawn from a triangular distribution (here benefits cut 15%, costs raised 15–20%). This 2026 study of an **agent** product is a clean recent example: from **four interviews**, a $3B-revenue composite with 150 → 250 users gets $9.4M benefits vs $1.9M costs, **NPV $7.5M, ROI 400%, payback under six months**. Over three quarters of the benefit is one line: **interview-estimated 20% productivity × $164k salary × a 50% "recapture rate"**. Nothing was measured in the composite; consumption credits ($300k–$500k a year) are the main cost. The study shows how to structure an ROI case, and also its weak points: a commissioned study, few interviews, self-reported time savings priced at salary, and at least one table inconsistency.

## Detailed notes

### TEI method (methodology page and study appendix)
- Four components: **costs, benefits, flexibility, risks**; used for over 20 years.
- Studies are commissioned by technology vendors; built from due diligence, independent customer interviews and a financial model. Forrester keeps editorial control, does not endorse vendors, results are not guaranteed, and commissioned TEIs are marked as such and kept out of syndicated research.
- **Risks** express uncertainty that estimates meet projections and that they will be tracked over time; risk factors use a **triangular distribution**.
- **Flexibility** = value of future options built on the investment; can be given a PV (not quantified here).
- **ROI** = (benefits − costs) ÷ costs; NPV and payback from discounted cash flows; typical discount rates 8–16%; time-0 costs undiscounted.
- Disclosures in the study: GitLab supplied customer names but did not join the interviews; Forrester makes no ROI claim for other organisations and tells readers to use their own estimates; "not meant to be used as a competitive analysis".

### Interviews and composite
- Four decision-makers: head of automation (financial services), operations manager (software development), senior engineering manager (entertainment), senior systems engineer (insurance and financial services).
- Composite: global, $3B revenue, 3,000 employees, existing GitLab customer. Users: 150 in Year 1 (100 developers, 30 platform/DevSecOps, 15 security/QA, 5 data science), 250 in Years 2–3. Pilot at time 0.
- Interview anecdotes: 20–40% development time savings; a 16-hour enhancement in 2 hours; 60% more merge requests and about 10 hours saved per developer per week (one interviewee); a CVE fix estimated at 3–4 weeks done in about 15 minutes.

### Quantified benefits (three-year PV, risk-adjusted)
| Benefit | Key assumptions | PV |
|---|---|---|
| Team member productivity | Users × $164k × **20%** improvement × **50% recapture**; −15% risk | $7.4M |
| Code migration acceleration | 5 developers, one Year-1 migration cut from 8 to 2 months; 50% recapture; −15% | $157k |
| Security remediation | 15 → 25 QA/security engineers × $143k × 40% time saving × 50% recapture; −15% | $1.3M |
| New-developer onboarding | 80 h → 16 h (−80%); −15% | $582k |
| **Total** | | **$9.43M** (undiscounted $11.5M) |
- **Recapture rate:** Forrester applies 50% "to account for the portion of time savings that can be converted into incremental productive output".
- Unquantified: tool consolidation (less informal chatbot use), developer experience, collaboration, code quality and release stability.

### Costs (three-year PV, risk-adjusted)
- **Consumption credits:** $20k pilot, then $300k, $500k, $500k a year; **+20%** risk adjustment ("will vary depending on adoption rates and usage patterns") → PV $1.30M. That is about **$2,000 per user per year** before risk adjustment (our arithmetic). No separate licence fee is shown.
- **Implementation and ongoing management:** pilot of 10 staff at 20% for three months; 12 hours of training per user; about $82k a year of ongoing internal management; +15% → PV $589k.
- **Total costs PV $1.89M** (undiscounted $2.26M).

### Weak points visible in the document (our reading)
- **Small, vendor-selected sample:** four interviewees, names supplied by the vendor.
- **Benefits are estimates, not measurements:** the productivity line (about 79% of benefit PV) rests on interviewees' estimates of time saved, converted to money at salary; the recapture rate is a methodology constant, not observed.
- **No quality or rework cost** is counted; quality appears only as an unquantified benefit. Review time is not a cost line.
- **Table inconsistency:** the onboarding assumptions say 25 new developers in Year 2, but the table row shows 125 for Year 2.
- Cover date (July 2026) and publication date (June 2026) differ.

## Key quotes
1. "Forrester applies a 50% productivity recapture rate to account for the portion of time savings that can be converted into incremental productive output." (Team member productivity gains)
2. "TEI risk factors are based on 'triangular distribution.'" (Glossary, Risks)
3. "GitLab provided the customer names for the interviews but did not participate in the interviews." (Disclosures)
4. "Forrester does not endorse a company or its solution, and clients cannot purchase favorable opinions or results." (Methodology page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: "A 'before' is shown only where it is computed by the same rule" | The TEI's "before" values (e.g. 80 h onboarding, 8-month migration) are interviewee estimates, not measured by the same rule as the "after" | ✅ our rule is stricter than the analyst standard, deliberately |
| Cost: model spend is counted per accepted change; "failed and discarded runs are still cost" | TEI counts consumption as one aggregate line with a +20% risk margin; no unit cost | ✅ ours is finer; TEI's +20% is a usable variance margin for sales sizing |
| S-413: token cost per developer (Jellyfish median ~$52/month) | Composite's consumption ≈ $2,000 per user per year (≈ $167/month) for an agent platform | ✅ same order as Jellyfish's upper-middle users |

## Relevance to our framework
- **(a) Pattern:** **benefits / costs / flexibility / risks, each line with its source tagged** (interview, composite, methodology), **explicit haircuts** (benefits down, costs up) and a **recapture rate** that admits saved time is not all output.
- **(b) Lightest adoption:** in the readiness assessment's "recommended offer", give the client a one-page TEI-shaped estimate built from **their** inputs, with each number labelled *measured* (from their git or bills), *client estimate* or *our default*, costs raised 20% and benefits cut 15% by default, and a 50% recapture rate on any time-saving claim. After go-live, replace estimate lines with measured ones in the quarterly note (S-505). Never show a TEI-style ROI percentage in the weekly heartbeat.
- **(c) Values:** serves **9 The client owns it** (their inputs, their file) and **1 Thin by default** (a template, not a tool). Using composite or vendor ROI figures in our sales material would strain trust; we cite them only as "vendor-commissioned".
