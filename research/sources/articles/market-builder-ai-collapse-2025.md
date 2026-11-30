# Once worth over $1B, Microsoft-backed Builder.ai is running out of money (TechCrunch) (+ Wikipedia "Builder.ai")

> **Source record**
> - **ID:** S-535
> - **Author / org:** Amanda Silberling (TechCrunch); Wikipedia contributors (secondary, CC BY-SA 4.0)
> - **Type:** article (news report + encyclopedia entry)
> - **Date:** TechCrunch 2025-05-20; Wikipedia entry as of retrieval
> - **URL:** https://techcrunch.com/2025/05/20/once-worth-over-1b-microsoft-backed-builder-ai-is-running-out-of-money/ · https://en.wikipedia.org/wiki/Builder.ai
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: both read through a fetch-tool summary. Wikipedia is secondary; its key claims are attributed below to the outlets it cites (FT, WSJ, Bloomberg, The Register, NYT, TechSpot), which were **not** read. Figures seen only in search snippets (e.g. Bloomberg's 2024 revenue restated from ~$220M to ~$50M; "700 engineers") were not verified and are not used. No 2026 developments were found in what was read.
> - **Cited in:** —
> - **Agenda:** Q12
> - **Content policy:** notes only (TechCrunch copyrighted; Wikipedia CC BY-SA, paraphrased)

## Summary
Builder.ai (formerly Engineer.ai) was the best-funded attempt to sell **AI-assisted custom software as a service** to non-technical buyers: it advertised app and website building "as easy as ordering pizza" and raised more than $450M, with Microsoft as a backer and a valuation once over $1B. In May 2025 it entered insolvency after creditors seized borrowed funds and after reports that revenue had been overstated; by June 2025 about 80% of staff (~1,000 people) had been cut. A 2019 Wall Street Journal report, repeated by TechCrunch, said the platform relied heavily on human engineers despite claims of automation. For a governed factory sold as a service, it is the cautionary competitor: demand for "custom software without hiring engineers" was large enough to fund a unicorn, but opaque "AI" delivery, inflated metrics and labour-cost economics destroyed buyer and investor trust.

## Detailed notes

### TechCrunch (2025-05-20)
- Builder.ai, also known as Engineer.ai Corporation, offered an AI-based platform to simplify building apps and websites; Microsoft-backed; raised more than $450M.
- Entering insolvency proceedings and appointing an administrator; company statement cited "historic challenges and past decisions" that strained its finances.
- Context given: Bloomberg (March 2025) reported a 25% cut to its estimated revenue for H2 2024; former employees alleged sales inflated by more than 20% on multiple occasions; auditors hired to review financials; Manpreet Ratia appointed CEO in February 2025.
- Earlier: Engineer.ai claimed its app development was largely automated; according to the WSJ it relied heavily on human engineers.

### Wikipedia (secondary; cited outlets in brackets)
- UK-based app development company, founded 2016 by Sachin Dev Duggal; marketed app creation as "as easy as ordering pizza" [FT, May 2025]; products listed as mobile and web app development.
- 2019: WSJ reported human engineers did most coding work, contradicting marketing; a former executive sued, calling the company "smoke and mirrors" [NYT, Aug 2025].
- Funding: $29.5M Series A (2018) [TechCrunch]; $230M in 2023 from investors including Microsoft, Insight Partners, SoftBank and Qatar Investment Authority [Bloomberg]; Microsoft planned Azure integration.
- 2025: allegations of revenue inflation via round-tripping with VerSe (VerSe denied) [Bloomberg]; Duggal stepped down as CEO 2025-02-27; insolvency after creditors seized $50M borrowed in October 2024 [FT]; ~80% of workforce (~1,000) cut by June 2025 [TechSpot].

## Key quotes
1. "unable to recover from historic challenges and past decisions that placed significant strain on its financial position" (company statement, via TechCrunch)
2. "as easy as ordering pizza" (Builder.ai marketing line, per Wikipedia citing the FT)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §6: "Traditional dev shop / outsourcing" has "linear cost"; our answer is "factory economics" | Builder.ai sold factory-like economics on top of a large human delivery workforce; reported overstatement of revenue and of automation ended it | ⚠️ cautionary: buyers and investors were sold factory economics that the delivery did not have |

## Relevance to our framework
- **Q12 (demand and competitors):** this is evidence that **demand exists** among SMBs and non-technical buyers for custom software delivered as a productised, AI-branded service (enough to raise >$450M), and evidence of **what kills such a business**: unverifiable claims about how much is automated, labour-heavy delivery hidden behind the AI story, and metrics that did not hold. It is also why sophisticated buyers will be suspicious of "AI software factory as a service" pitches in 2026.
- **(a) Pattern:** make the factory's work inspectable by the buyer: every change carries evidence from an executed run, the run log and `.factory/` live in the client's own git, and the share of agent vs human work is reported from telemetry, not claimed.
- **(b) Lightest adoption:** add one line to the Line A offer and contract: the client gets read access to the run log and the PR evidence from day one, and our marketing states only numbers the client can recompute from its own repo. No new component: this is the existing telemetry export and value 9.
- **(c) Values:** strongly supports *the client owns it* and *protect human attention* (evidence, not "done"); argues against outcome pricing that hides the human share. It also tempers Vision §6's "factory economics" claim: until measured on real engagements, it should be stated as a target, not a fact.
