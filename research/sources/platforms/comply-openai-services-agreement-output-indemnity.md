# OpenAI Services Agreement and Service Terms (output indemnity) (+ Google Cloud "Generative AI Indemnified Services" list)

> **Source record**
> - **ID:** S-358
> - **Author / org:** OpenAI; Google Cloud
> - **Type:** platform/repository (legal terms)
> - **Date:** OpenAI Services Agreement effective 2026-01-01 (page updated 2025-12-01); OpenAI Service Terms undated at retrieval; Google list last modified 2026-07-20
> - **URL:** https://openai.com/policies/services-agreement/ (+ https://openai.com/policies/service-terms/, https://cloud.google.com/terms/generative-ai-indemnified-services)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 OpenAI pages read through a summarising fetcher (section-level extraction); Google list read in full as page text; Google's Service Specific Terms that define the indemnity were **not** read
> - **Cited in:** —
> - **Agenda:** Q7, Q18
> - **Content policy:** notes only (copyrighted)

## Summary
OpenAI's business terms match Anthropic's and GitHub's on the basics: no use of customer content to improve the services without explicit agreement, output assigned to the customer, and a DPA incorporated by reference. The Services Agreement indemnity covers claims that *the Services* infringe. The output indemnity (the "Copyright Shield" idea) is in the Service Terms and covers API and ChatGPT Enterprise/Edu/Healthcare/Business customers. It excludes output the customer knew or should have known was infringing, output produced after the customer **disabled, ignored or did not use citation, filtering or safety features**, and output that was **modified, transformed or combined** with other products. For agent-written code that is edited and combined with a codebase, these exclusions matter more than the headline. The Service Terms also warn that code-generation output (including Codex) may be subject to third-party licences, including open-source ones. Google Cloud keeps a public list of services covered by its generative-AI indemnities, including Gemini for Google Cloud and Gemini models on its agent platform (formerly Vertex AI).

## Detailed notes
**OpenAI Services Agreement (effective 2026-01-01)**
- §4.1: customer owns Output to the extent the law allows; OpenAI assigns its rights in Output.
- §4.2: Customer Content used only to provide the services, comply with law, enforce policies and prevent abuse; not to develop or improve the services unless the customer explicitly agrees.
- §5.3 / §17: if personal data is processed, the DPA (openai.com/policies/data-processing-addendum) applies and is incorporated.
- §13.1: OpenAI defends and indemnifies against third-party claims that the Services infringe IP; exclusions for combination with non-OpenAI products, modification by others, Customer Content, and Customer Applications. Output-specific indemnity is in the Service Terms.

**OpenAI Service Terms – Indemnity**
- §1(a) (API) and §3(b) (ChatGPT Enterprise, Edu, Healthcare, Business): OpenAI covers third-party claims that the customer's use or distribution of Output infringes IP.
- Exclusions: customer or end users knew or should have known the output was (likely) infringing; disabled, ignored or did not use citation, filtering or safety features or restrictions; output modified, transformed or combined with non-OpenAI products or services; customer lacked rights to the input or fine-tuning files; trademark claims from using output in commerce; output from third-party offerings. Beta services and Prompt-to-Voice are excluded.
- §4: output of code-generation features, including Codex, may be subject to third-party licences, including open-source licences.

**Google Cloud Generative AI Indemnified Services (last modified 2026-07-20)**
- Covered by "Additional Google Indemnification Obligations" in the Service Specific Terms: Gemini for Google Cloud; Gemini Enterprise Agent Platform API (formerly Vertex AI API) with GA versions of Codey, Gemini, Imagen, PaLM, Veo; several agent/search/grounding features; Gemini Enterprise; NotebookLM Enterprise; Gemini in Workspace; Google Vids.
- The page has many prior versions (back to October 2023), so the covered list changes often.

## Key quotes
1. "OpenAI will not use Customer Content to develop or improve the Services, unless Customer explicitly agrees to such use." (Services Agreement §4.2)
2. "OpenAI hereby assigns to Customer all OpenAI's right, title, and interest, if any, in and to Output." (Services Agreement §4.1)
3. "any third party claim that Customer's use or distribution of Output infringes a third party's intellectual property right" (Service Terms §1(a))
4. "Customer or Customer's End Users knew or should have known the Output was infringing or likely to infringe" (Service Terms, exclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| None yet (Q7 open) | — | — |

## Relevance to our framework
- **(a) Preventing or containing compromise:** OpenAI's exclusion for disabled or ignored "citation, filtering or safety features" means the factory must leave provider safety and citation features on and log that they were on. That is a configuration-as-code item in factory-as-code.
- **(b) Limiting blast radius:** indemnities are per provider and per product tier (API and business plans yes; beta and consumer no). A model router that silently falls back to a beta model or a consumer account removes coverage for that run, so the factory should pin providers and tiers per client and record the model and tier in each run's provenance.
- **(c) Keeping it light:** a vendor cannot pass these indemnities through. They protect the provider's direct customer (the vendor), with exclusions for modified and combined output, which describes nearly all agent-written code. The lightest honest client promise is: commercial terms only, no training, safety and citation features on, licence scan on every PR, and the client owns the deliverable to the extent the law allows (see S-359).
