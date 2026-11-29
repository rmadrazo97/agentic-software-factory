# The AI Act Implementation Timeline: What Changes Under the AI Omnibus? (+ AI Act Article 3 definitions and Annex III, Orrick and Slovenian regulator (AKOS) summaries of the Digital Omnibus on AI)

> **Source record**
> - **ID:** S-360
> - **Author / org:** Andreea Șerban and Bianca-Ioana Marcu, Future of Privacy Forum (FPF); supporting: Julia Apostle (Orrick); AKOS (Slovenia); AI Act text via artificialintelligenceact.eu
> - **Type:** article (policy analysis) plus statute text
> - **Date:** FPF 2026-07-28 (updated 2026-08-05); Orrick 2026-07-29; AKOS page undated
> - **URL:** https://fpf.org/blog/the-ai-act-implementation-timeline-what-changes-under-the-ai-omnibus (+ https://artificialintelligenceact.eu/article/3/, https://artificialintelligenceact.eu/annex/3/, https://www.orrick.com/en/Insights/2026/07/EU-AI-Act-Update-Digital-Omnibus-Finalizes-8-Compliance-Changes, https://www.akos-rs.si/en/umetna-inteligenca/explore/frequently-asked-questions-and-answers/digital-omnibus-on-artificial-intelligence)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 all pages read through a summarising fetcher; the Official Journal text of Regulation (EU) 2026/1744 itself was not read. Exact publication date (24 July 2026) comes from search snippets only; AKOS gives entry into force as 27 July 2026.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes only (copyrighted); AI Act definitions are EU legislation

## Summary
The Digital Omnibus on AI (Regulation (EU) 2026/1744, adopted 8 July 2026, in force 27 July 2026 per AKOS) changed the AI Act's timeline and some duties. For a consulting vendor using coding agents, the relevant facts are: (1) the vendor is a **deployer** (it uses an AI system under its own authority), not a **provider**, unless it develops an AI system or puts one on the market under its own name; (2) software development is **not** an Annex III high-risk area, so coding agents are not high-risk by default; (3) the duty that already applies to deployers is AI literacy (Art. 4, in force since 2 February 2025), softened by the Omnibus from "ensure a sufficient level" to "take measures to support the development of" AI literacy; (4) GPAI-model obligations (since 2 August 2025) fall on model providers such as Anthropic or OpenAI, not on their users; (5) Article 50 transparency started applying on 2 August 2026, with Art. 50(2) synthetic-content marking deferred to 2 December 2026 for systems already on the market. High-risk deadlines moved to 2 December 2027 (Annex III) and 2 August 2028 (Annex I).

## Detailed notes
**Timeline (FPF)**
- 2025-02-02: prohibited practices and AI literacy apply.
- 2025-08-02: GPAI-model rules, governance and penalties apply (GPAI Code of Practice published 2025-07-10).
- 2026-08-02: Act generally applicable; Article 50 transparency applies.
- 2026-12-02: Art. 50(2) deadline for providers of synthetic-content systems placed on the market before 2026-08-02; new prohibitions on AI generating CSAM and non-consensual intimate imagery.
- 2027-08-02: providers of GPAI models placed on the market before 2025-08-02 must comply; each Member State must run at least one regulatory sandbox.
- 2027-12-02: high-risk obligations for Annex III systems (previously 2026-08-02).
- 2028-08-02: high-risk obligations for Annex I (product-safety) systems (previously 2027-08-02).

**AI literacy (Art. 4, as amended, per FPF)**
- Providers and deployers "shall take measures to support the development of AI literacy"; the obligation does not require guaranteeing any specific level for any individual; Commission and Member States support with guidance and examples.

**Other Omnibus changes (Orrick)**
- Narrower "safety component" definition (must be intended to prevent or mitigate health and safety risks).
- SME-style relief extended to "small mid-caps" (non-SMEs under 750 staff and up to €150m turnover or €129m balance sheet): simplified documentation, proportionate quality management, priority sandbox access, tailored penalty caps.
- AI Office gets exclusive supervision of AI systems built on a GPAI model by the same provider or group.
- New Art. 4a legal basis for processing special-category data for bias detection (no obligation to do so).
- Public-authority high-risk systems: 2030-08-02.

**Definitions (Art. 3)**
- Provider: develops an AI system or GPAI model (or has one developed) and places it on the market or puts it into service under its own name or trademark, paid or free.
- Deployer: uses an AI system under its authority, except for personal non-professional use.
- GPAI system: AI system based on a GPAI model that can serve many purposes, used directly or integrated into other systems.

**Annex III areas:** biometrics; critical infrastructure; education; employment and workers' management; essential services; law enforcement; migration; justice and democratic processes. Software development or code generation is not listed. Item 4(b) covers AI used to monitor and evaluate the performance and behaviour of workers, so an agent-analytics feature that scores individual developers could fall in scope.

## Key quotes
1. "shall take measures to support the development of AI literacy" (FPF quoting amended Art. 4)
2. "does not require providers or deployers to guarantee any specific level of AI literacy of any individual." (FPF quoting amended Art. 4)
3. "will now take effect on 2 December 2027 instead of 2 August 2026" (Orrick, on Annex III high-risk rules)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| SCOPE row "Compliance: SOC 2, DPAs, EU AI Act" is red | For coding agents used by a vendor, the AI Act duties are light: deployer, not high-risk, AI literacy plus Art. 50 only where systems interact with people or generate published synthetic content | ✅ can move toward green with a short position note |

## Relevance to our framework
- **(a) Preventing or containing compromise:** not a security source. The legal risk to avoid is becoming a *provider*. If the factory is sold as a product under the vendor's own name (e.g. a client-facing chat agent built on a GPAI model), provider and Art. 50 transparency duties follow. Keep the consulting offer framed as a service the vendor operates (deployer), and label any client-facing bot as AI.
- **(b) Limiting blast radius:** keep factory telemetry about *runs and diffs*, not scores of *individual developers*. Per-person performance scoring is the one feature that could move the factory into Annex III item 4(b).
- **(c) Keeping it light:** the lightest artefacts are a one-page "AI Act position" (role: deployer; systems: listed providers' GPAI models; not high-risk; Art. 50 only where applicable) and an AI-literacy record (a short onboarding note on how agents work, their limits and the review rules, plus who has read it). Both reuse existing factory docs.
