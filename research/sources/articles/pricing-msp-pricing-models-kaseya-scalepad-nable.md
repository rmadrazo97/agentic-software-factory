# How managed service providers price: Kaseya "MSP Pricing: A Guide to Managed IT Services Pricing" (2023 Global MSP Benchmark data), ScalePad "2026 MSP Trends Report" (financial performance chapter) and N-able "MSP Pricing Guide: Security-Inclusive Tiers That Scale"

> **Source record**
> - **ID:** S-525
> - **Author / org:** Kaseya (MSP software vendor); ScalePad (MSP software vendor); N-able (MSP software vendor)
> - **Type:** article (vendor guides and a vendor survey report)
> - **Date:** Kaseya page undated (© 2026; data from the 2023 benchmark, 1,091 respondents); ScalePad survey fielded November 2025, report © 2026; N-able 2026-08-27
> - **URL:** https://www.kaseya.com/resource/msp-pricing-managed-it-services-pricing/ (+ https://www.scalepad.com/2026-msp-trends-report/, https://www.scalepad.com/2026-msp-trends-report/financial-performance, https://www.n-able.com/blog/msp-pricing-guide)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: all pages read through a fetch-tool summary. ScalePad's ARPU question is not defined on the pages read (per user or per client is unclear), and its full PDF was not read. N-able's price bands are its own estimates with no named source. Service Leadership's 2026 profitability report (per-user package prices) is paid and was not read; a figure attributed to it in search results could not be confirmed
> - **Cited in:** —
> - **Agenda:** Q12, Q4
> - **Content policy:** notes only (copyrighted)

## Summary
MSPs are the nearest existing business to our A4 Operate retainer: small firms running SMB systems for a fixed monthly fee. Kaseya's 2023 benchmark (1,091 MSPs, 83% Americas) shows no single model dominates: **per-user and per-device combined 26%, all-in per-user seat 21%, value-based flat fee 14%, per-device 13% (falling), à la carte 12%, tiered 10%**. Typical bands then were **$50–100 per user or per device per month**, with average client contracts mostly **$1,000–5,000 a month**. By late 2025 ScalePad's survey of 1,100+ North American MSPs puts the modal ARPU band at **$151–200** (20%), with 43% above $200; N-able's 2026 guide estimates **$110–175 per user per month** for standard service and **$200–275** with a security bundle. All three vendors warn about the same traps: unbounded labour under flat fees, power users and extra devices that raise cost without revenue, and vague tier boundaries.

## Detailed notes

### Kaseya pricing guide (2023 Global MSP Benchmark data)
- Sample: 1,091 respondents; 83% Americas, 11% EMEA, 6% APAC; 63% general-purpose MSPs, 19% network/data-centre, 18% MSSPs. (The same survey's staffing data is in S-455.)
- **Billing models:** combination per-user + per-device 26%; per-user all-in seat 21%; value-based (fixed-fee subscription) 14%; per-device 13% (17% in 2022); à la carte 12%; tiered 10%; incident response 3%.
- **Price bands:** per device: 28% charge $50–100/month, 20% under $50, 30% do not offer it. Per user: 22% charge $50–100/month, 17% $101–150, 28% do not offer it.
- **Average monthly contract per client:** up to $1,000: 22%; $1,001–2,500: 26%; $2,501–5,000: 23%.
- About 7% reported falling monthly recurring revenue, nearly double 2022.
- Pitfalls per model: per-device gets messy with phones, tablets and BYOD; per-user revenue swings with the client's headcount and extra devices add cost without revenue; tiers are harder to run than one offer; value-based flat fees hide per-service prices and expose the MSP to unforeseen work.

### ScalePad 2026 MSP Trends Report (survey November 2025, 1,100+ North American MSPs, anonymous)
- **ARPU bands:** $1–50: 2%; $51–100: 9%; $101–150: 14%; **$151–200: 20%**; $201–250: 18%; $251–300: 13%; $300+: 12%; not sure / not tracked / not profitable: 12%. The chapter does not define the denominator.
- **Recurring revenue as a share of total:** 41–60%: 34%; 21–40%: 26%; 61–80%: 24%; 81–100%: 6%. 78% grew recurring revenue in the year.
- Only 35% track client churn; 44% track ARPU; 32% track service multiple of wages. "Top performers" (10%) have 60%+ recurring revenue, churn of 10% or less and 11%+ projected growth.
- Compliance work is 11–25% of revenue for 38% of MSPs.

### N-able, "MSP Pricing Guide: Security-Inclusive Tiers That Scale" (2026-08-27)
- Models: per user, per device, tiered good-better-best, flat fee, value-based (fees tied to uptime or compliance readiness, which "requires proof of those results").
- **Estimated market bands (no named source):** standard managed services $110–175 per user per month; advanced security bundle $200–275; regulated premium up to $400.
- Build price from hard costs (tools, licences) + fully burdened labour (from historical support hours per user) + margin; write annual price escalators into contracts from the start.
- **Traps:** flat fee without defined scope means unbounded labour; flat fee without automation erodes margin; unclear tier edges cause scope disputes; "24/7 monitoring" (alerts) is not "24/7 support" (a human).
- **Usually billed outside the flat fee:** onboarding and documentation (by statement of work), after-hours and emergency response, projects (migrations, upgrades), compliance audit preparation. Keep an itemised exclusion list and a separate project budget line.

## Key quotes
- "This pricing model can confuse clients since they never get to know the individual price of each service provided." (Kaseya, on value-based pricing)
- "Interestingly, only a little over one-third of MSPs track client churn, even though losing contracts impacts MRR." (ScalePad, financial chapter)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §5: A4 Operate as a "monthly retainer with SLOs", "the recurring-revenue anchor" | MSPs run SMB support on monthly recurring fees; recurring revenue is 41–60% of revenue for the largest group, and top performers exceed 60% | ✅ consistent |
| S-455: MSP staffing ratios depend on who you ask | Pricing models are equally fragmented: no model above 26% share | ✅ consistent |

## Relevance to our framework
Informs vision §5 (A4 Operate, Line B B3 Factory Care), the operator model and Q12.
- **(a) Pattern:** SMBs already buy technical operations as a **monthly per-user or per-device fee in good-better-best tiers** (about $100–275 per user per month in 2025–2026), with **onboarding, projects and after-hours billed outside the flat fee** and an explicit exclusion list. Flat "all-you-can-eat" fees work only with automation and a defined scope.
- **(b) Lightest adoption:** price A4 Operate the way an SMB already buys IT: a monthly fee per **app under care** (our analogue of a device; the onboarding readiness level sets the tier), one page listing what is inside (triage, dependency updates, fixes up to the review slot) and what is outside (new features, migrations, incident response out of hours, which the operator model already says we do not give). Onboarding is a fixed-fee statement of work: the Readiness Assessment. No new surface; the app is already the unit in cost and value.
- **(c) Values:** serves *protect human attention* (an exclusion list protects review capacity) and *the client owns it* (no per-seat lock-in to our tools). Per-user pricing would strain *everyone builds*: charging per client employee taxes the people we want to invite into the queue, so the per-app unit fits our values better than the MSP default.
