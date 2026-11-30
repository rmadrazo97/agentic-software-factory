# Deloitte refunds Aussie gov after AI fabrications slip into $440K welfare report (+ CFO Dive report on the refund amount, 2025-10-21; exact headline not captured)

> **Source record**
> - **ID:** S-449
> - **Author / org:** Carly Page, The Register; Alexei Alexis, CFO Dive
> - **Type:** article (trade press, news)
> - **Date:** The Register 2025-10-06; CFO Dive 2025-10-21
> - **URL:** https://www.theregister.com/2025/10/06/deloitte_ai_report_australia/ (+ https://www.cfodive.com/news/deloitte-refunds-60k-report-ai-errors-australian-government-accounting/803321/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 both articles read through a summarising fetcher; quotes come from that extraction. Primary documents were **not** read: the original (July 2025) and revised (October 2025) report on the DEWR site, the AusTender contract notice, and any DEWR or Deloitte statement. The Register's account of Deloitte's internal review relies on an unnamed source quoted by the Australian Financial Review.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes only (copyrighted)

## Summary
The best-known case so far of a professional-services firm paying back fees over undisclosed generative-AI use in a deliverable. Deloitte Australia was paid about AU$440,000 by the Department of Employment and Workplace Relations (DEWR) for an independent assurance review of the Targeted Compliance Framework, the IT system that automates welfare penalties. After publication in July 2025, a University of Sydney academic, Dr Christopher Rudge, found fabricated citations, a fictional extract from a court judgment and a made-up quote attributed to a judge. The revised report (October 2025) removed more than a dozen bogus references and, for the first time, disclosed that part of the work used a generative-AI tool chain based on Azure OpenAI GPT-4o, licensed by DEWR and hosted in DEWR's own Azure tenancy. Deloitte agreed to repay the final instalment; CFO Dive reports the refund as over AU$97,000 (about US$63,000), less than a quarter of the fee. DEWR said the substance and recommendations were unchanged. The lesson for a consultancy is that the cost came less from AI use itself than from **late disclosure plus unreviewed output in a deliverable the client relied on**.

## Detailed notes
**The Register (2025-10-06)**
- Contract: AU$440,000 (about US$291,245); review commissioned the previous December, published July 2025.
- Errors found by Rudge: citations to imaginary reports by two academics; a fictional extract from the robo-debt case *Amato v Commonwealth*; a quote attributed to "Justice Davis" (apparently Justice Jennifer Davies) from paragraphs that do not exist.
- Disclosure timeline: the July report did not mention AI; when Rudge suggested chatbot "hallucinations", Deloitte would not confirm. The October revision's methodology section discloses the Azure OpenAI GPT-4o tool chain, used to address "traceability and documentation gaps".
- Remedy: repayment of the final instalment of the contract.
- Positions: DEWR says the substance and recommendations stand. Rudge calls the disclosure a "confession" and argues the AI was used for a core analytical task without upfront disclosure. An AFR source says Deloitte's internal review blamed human error rather than AI misuse. Deloitte did not comment to The Register.

**CFO Dive (2025-10-21)**
- Refund: over AU$97,000 (about US$63,000), announced by a DEWR spokesperson; contract executed December 2024, valued at about AU$440,000 on AusTender, which was being updated to reflect the refund.
- DEWR earlier: Deloitte "has confirmed some footnotes and references were incorrect".
- Commentary from an accounting academic (Jack Castonguay, Hofstra): firms must train staff to use AI well and review AI output as if prepared by a junior.
- The article reports no new contract or government disclosure rules arising from the case.

## Key quotes
- DEWR (via The Register): "substance of the independent review is retained, and there are no changes to the recommendations."
- DEWR (via CFO Dive): "Deloitte conducted the independent assurance review and has confirmed some footnotes and references were incorrect".
- Jack Castonguay (via CFO Dive): "the AI output must be reviewed as if it were prepared by an intern or new hire".

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-362: tech E&O policies are adding AI exclusions, so a consultancy's AI-written deliverables sit in a coverage gap | This case was settled by fee refund, not an insurance claim; it shows the contractual exposure (refund of fees) that caps and E&O are meant to address | — (illustrates, does not test, S-362) |
| docs/security Compliance: one "AI use and compliance" sheet per client | The firm's harm came from disclosing only after errors were found; a sheet given at contract time would have been the upfront disclosure | ✅ supports disclosing at contract start |

## Relevance to our framework
- **(a) Pattern:** **disclose AI use up front, and attach review evidence to the deliverable.** The client tolerated the AI use (the tool chain even ran in its own tenancy); what triggered the refund and the reputational cost was unreviewed fabricated content found by a third party, followed by after-the-fact disclosure.
- **(b) Lightest adoption:** the consulting kit's "AI use and compliance" sheet is handed over at signature, not on request, and states plainly that agents write most of the code and how review works. Every delivered PR already carries the run's evidence (tests run, review, provenance trailer, licence scan), which is the code equivalent of checking that citations resolve. Nothing new to build.
- **(c) Values:** serves *protect human attention* (review with evidence instead of trusting output) and *the client owns it* (the client knows what produced its code and holds the records). Caveat: this is a report, not code, and the facts come from press accounts; Deloitte has not attributed the errors to AI.
