# Common Paper Professional Services Agreement (Version 1.1) (+ Common Paper AI Addendum v1.0 and the 2026 SaaS Contract Benchmark Report)

> **Source record**
> - **ID:** S-444
> - **Author / org:** Common Paper, Inc. (standards drafted by a committee of attorneys; the AI Addendum by "a committee of over 40 attorneys")
> - **Type:** platform/repository (published standard contracts plus a usage benchmark)
> - **Date:** PSA v1.1 released 2023-12-12; AI Addendum v1.0 (release date not stated on its page); benchmark covers June 2025 to June 2026 (publication date not stated)
> - **URL:** https://commonpaper.com/standards/professional-services-agreement/1.1/ (+ https://github.com/CommonPaper/AI-Addendum, https://commonpaper.com/standards/ai-addendum/, https://commonpaper.com/resources/2026-saas-contract-benchmark-report/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ PSA v1.1 standard terms read in full (page text); ✅ AI Addendum v1.0 read in full from the GitHub repository. 🟡 the benchmark report was read through a summarising fetcher; its methodology section and charts were not inspected directly. The PSA Cover Page (where caps, covered claims and insurance minimums are filled in) was not read.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes. All Common Paper standards are licensed CC BY 4.0 (stated in the repository README and on the PSA page); the benchmark report is copyrighted, notes only.

## Summary
Common Paper's PSA is a short, plain-language services standard: customer owns deliverables after a "Time of Assignment", the provider keeps and licenses its Pre-Existing Materials, and Third-Party Materials (which include open source) may be incorporated **only if the SOW allows it and the customer authorises it in writing**. Like Bonterms (S-443), its provider warranty includes a flat promise that deliverables do not infringe copyright, and it is silent on AI. Common Paper's separate **AI Addendum** is written for software/cloud products, not services, but its clauses are the clearest published model of AI terms: no training on customer input or output unless the Cover Page says so, customer owns output with an assignment "if any", a disclaimer that output may be wrong and "may not be protectable as intellectual property", and an explicit **no-warranty of non-infringement for output**. The 2026 benchmark (16,140 signed agreements, 2,223 companies, all SaaS/NDA/design-partner forms) shows AI language in 53% of cloud agreements and 96% using a 1x fees cap. A services firm thus faces two templates that pull opposite ways on output IP.

## Detailed notes
**PSA v1.1 (released 2023-12-12)**
- *Services:* SOWs under one agreement; change orders binding only when both sign; optional acceptance with a Rejection Period and Resubmission Period; subcontractors need prior customer permission, provider liable for them; provider uses its own equipment and tools.
- *IP:* except Pre-Existing and Third-Party Materials, provider assigns all rights in Deliverables at the Time of Assignment. Pre-Existing Materials (developed before the agreement, or outside it, plus derivatives "not unique to Customer" that do not contain customer confidential information) are licensed non-exclusively, perpetually, only as needed to use the deliverables. Provider may use customer materials only to provide the services.
- *Third-Party Materials:* defined as anything owned by anyone other than provider, its affiliates or the customer, so open-source libraries and any third-party code fall here. Allowed only if the SOW allows it **and** the customer authorises in writing (email counts); provider must obtain all rights for what it procures.
- *Feedback and usage data:* provider may use usage data to improve its own products and share it only aggregated and de-identified.
- *Provider warranties:* competent and professional performance; deliverables "do not and will not infringe" copyright, trademark, trade secret or publicity rights; conformance to SOW; all rights needed. Remedy for non-conformance: notice within 45 days of discovery, reperformance within 45 days, else terminate and prorated refund (exclusive remedy).
- *Liability:* General Cap Amount and optional Increased Cap Amount for "Increased Claims" are set on the Cover Page; mutual waiver of lost profits and consequential damages; "Unlimited Claims" are set on the Cover Page. Indemnities cover "Provider Covered Claims" and "Customer Covered Claims", also defined on the Cover Page.
- *Insurance:* each party carries the Insurance Minimums in the SOW, if any, during the term and six months after.

**AI Addendum v1.0 (CC BY 4.0, read from GitHub)**
- Designed as an add-on to the Common Paper Cloud Service Agreement or Software License Agreement; the help pages warn definitions may not fit a non-Common Paper agreement.
- §1.2 Restrictions: customer will not use the AI services for regulated decision-making without proper human oversight, to infringe IP, or to "falsely state Output was created by a human".
- §1.3 Training: no training on customer input or output unless the Cover Page names Training Data and Training Purposes; §1.4 allows non-training improvement subject to Improvement Restrictions.
- §2.1 Ownership: customer retains input and owns output; provider assigns its rights in output "if any", to the extent the law permits.
- §3.1 Nature of AI: output may be inaccurate; AI services are "not a substitute for human oversight"; output "may not be protectable as intellectual property".
- §3.2 Similarity of output: no warranty that output does not incorporate others' materials, does not infringe, or will not be reproduced for other users.

**2026 SaaS Contract Benchmark Report (Common Paper platform data)**
- Sample: 16,140 signed agreements from 2,223 companies; trailing 12 months (June 2025 to June 2026); forms are Cloud Service Agreements, mutual NDAs and design partner agreements. **No professional-services data.**
- Caps: 99% of SaaS agreements use a multiplier cap, 96% at 1x fees; 0.5x fell from 7% (2024) to 2.5% (2026). Increased claims rose to 6.9% of CSAs (4.1% in 2025); unlimited claims rose to 10.2% (1.1% in 2025).
- Indemnification covered claims appear in 85–90% of SaaS agreements over three years.
- AI: language mentioning AI in 38% (2024), 47% (2025), 53% (2026); AI-specific edits to standard terms about 20% (under 4% in 2024); prohibitions on AI training 14% in 2026 (under 1% in 2024); vendor training rights flat at about 3%.
- Insurance requirements in CSAs: any 13%, cyber 12%, E&O flat at about 7%.

## Key quotes
- AI Addendum §3.1: "Output generated by the AI Services may not be protectable as intellectual property."
- AI Addendum §3.2: Provider does not warrant that Output "will not violate, misappropriate, or otherwise infringe upon the intellectual property or other proprietary rights of another person or entity".
- AI Addendum §1.2: customer will not "falsely state Output was created by a human."
- PSA §6.3: Provider warrants that "the Deliverables ... do not and will not infringe or misappropriate anyone else's copyright, trademark, trade secret, or right of publicity".

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-359 (c): suggested clause "client owns all deliverables to the extent rights exist; vendor assigns whatever rights it has; vendor makes no warranty that AI-generated portions are copyrightable" | The AI Addendum has almost exactly this shape for products (§2.1 "if any", §3.1 "may not be protectable"); the PSA does not | ✅ a published CC BY model exists, but for products; adapting it to a PSA is custom drafting |
| S-362 (b): "Liability capped at fees paid" is the vendor's main blast-radius control | 96% of SaaS agreements cap at 1x fees, but unlimited claims rose from 1.1% to 10.2% in a year | ✅ for SaaS; ⚠️ no services data, and customers are pushing carve-outs |

## Relevance to our framework
- **(a) Pattern:** separate the **services contract** (who owns deliverables, what third-party code may go in) from **AI terms** (no training, output ownership "if any", output may be unprotectable, no output non-infringement warranty), each a small standard document with a one-page Cover Page.
- **(b) Lightest adoption:** a consulting kit with (1) the Common Paper or Bonterms PSA Cover Page, deliverables assigned to the client; (2) an SOW line that pre-authorises open-source Third-Party Materials under permissive licences listed in the delivered SBOM (so we do not need written approval per library); (3) an "AI use" schedule adapted from AI Addendum §§1.3, 2.1 and 3.1, with counsel narrowing §3.2 because the client is buying our *service*, not a tool: we warrant process (scan clean, human review, no knowing copying), not output. The factory already records the evidence (run provenance, PR review, scan result).
- **(c) Values:** serves *borrow proven parts* (CC BY standards with real usage data) and *the client owns it* (assignment plus pre-existing-materials licence for our reusable factory parts). The tension is commercial, not technical: clients' procurement teams may refuse the AI Addendum's output disclaimers; the benchmark shows unlimited-claim carve-outs rising. Research, not legal advice.
