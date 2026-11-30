# AICPA proposes update of SOC 2 Trust Services Criteria (+ AICPA TQA 9561 on a service organization's use of AI, per Schneider Downs; CSA "The SOC 2 AI Gap" research note; CSA AI Controls Matrix to ISO/IEC 42001 mapping and STAR for AI)

> **Source record**
> - **ID:** S-361
> - **Author / org:** AICPA & CIMA (news release); Bill Deller, Schneider Downs (TQA 9561 summary); Cloud Security Alliance AI Safety Initiative (research note); Jim Reavis, CSA (AICM and ISO/IEC 42001 mapping)
> - **Type:** article (standard-setter release plus practitioner and industry-body commentary)
> - **Date:** AICPA release 2026-10-28; Schneider Downs 2026-09-30 (TQA released 2026-09-11 per that article); CSA note 2026-08-30; CSA AICM mapping post 2025-08-20
> - **URL:** https://www.aicpa-cima.com/news/article/aicpa-proposes-update-of-soc-2-r-trust-services-criteria-to-enhance-the-relevance-usability-and-value-of-cpas-reports (+ https://schneiderdowns.com/our-thoughts-on/ai-in-soc-examinations-what-the-aicpas-new-tqa-section-9561-means-for-service-organizations/, https://labs.cloudsecurityalliance.org/research/csa-research-note-soc2-ai-controls-gap-20260830-csa-styled/, https://cloudsecurityalliance.org/blog/2025/08/20/announcing-the-ai-controls-matrix-and-iso-iec-42001-mapping-and-the-roadmap-to-star-for-ai-42001)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 all read through a summarising fetcher. The exposure draft itself, the TQA 9561 text, the AICM spreadsheet and the ISO/IEC 42001 standard (iso.org returned 403) were **not** read.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes only (copyrighted)

## Summary
SOC 2 still runs on the 2017 Trust Services Criteria (points of focus revised 2022), which have no AI-specific criteria. On 2026-10-28 the AICPA issued an exposure draft that restructures the criteria and adds points of focus on AI governance, model monitoring, prompt manipulation, data poisoning, transparency of AI-generated outputs, training-data management and automated decision risks. Comments close 2027-01-15, and if approved it would apply to engagements beginning on or after 2027-12-31. In the meantime, AICPA Technical Q&A 9561 (September 2026) handles AI inside the existing model: third-party AI providers are treated as **subservice organizations** (carve-out or inclusive), the system description must stay accurate when AI is part of the service, and processing-integrity controls cover output review and error correction. CSA's note says auditors are improvising AI evidence requests, so two clean SOC 2 reports can test different AI controls. CSA's free AI Controls Matrix (AICM) maps to ISO/IEC 42001, and its lightest assurance step, STAR for AI Level 1, is a published AI-CAIQ self-assessment rather than a certification.

## Detailed notes
**AICPA exposure draft (release 2026-10-28)**
- Merges overlapping criteria, drops some and adds others, rewords for consistency; goal is more usable reports.
- New AI-related points of focus: AI governance, model monitoring, prompt manipulation, data poisoning, transparency of AI-generated outputs, training-data management, automated decision-making risks.
- Comment deadline 2027-01-15; proposed effective date: engagements beginning on or after 2027-12-31, early adoption permitted.

**TQA 9561 (as summarised by Schneider Downs)**
- No separate model for AI vendors: decide whether the provider is a subservice organization and use carve-out or inclusive; under carve-out, identify complementary subservice organization controls (CSOCs).
- Informally adopted AI tools may require updated vendor inventories and system-boundary documentation.
- Where AI output is part of a service commitment, controls over model validation, output review and error correction become relevant to processing integrity.
- Suggested steps: inventory all AI use against the system boundary; keep the system description current; add AI providers to the subservice roster; check AI-specific risks (drift, accuracy, data quality, explainability) for in-scope processes; don't widen scope to sandboxes or general productivity tools that don't affect the system.

**CSA research note (2026-08-30)**
- Auditors are building their own AI evidence requests (model lineage, inference logging, drift monitoring, AI subprocessor risk) and mapping them onto existing criteria; there is no common AI baseline.
- Agent actions create an accountability gap because access-control criteria don't clearly attribute an autonomous agent's actions to a responsible party.
- Advice: check report scope for AI items; review the LLM provider's SOC 2/ISO 27001 status and retention settings; have AI evidence named in the system description; use AICM as an interim baseline.

**CSA AI Controls Matrix and ISO/IEC 42001 (2025-08-20)**
- CSA published a control-by-control mapping of AICM v1.0 to ISO/IEC 42001:2023, pointing to ISO/IEC 27001/27002 controls for partial gaps.
- STAR for AI Level 1: publish an AI-CAIQ self-assessment in the STAR Registry (launched 2025-10-23). Level 2: ISO/IEC 42001 certificate plus a scored AI-CAIQ (2025-11-20).
- Search results (not read in full) indicate AICM v1.1 was released in July 2026.

## Key quotes
1. "effective for engagements beginning on or after Dec. 31, 2027" (AICPA release)
2. "These proposed revisions are intended to improve the usability of SOC 2 reports" (AICPA release)
3. "the control environment around model validation, output review and error correction" (Schneider Downs, on processing integrity under TQA 9561)
4. "no common AI baseline exists for auditors to test against." (CSA research note)
5. "Publish your AI CAIQ self-assessment to the STAR Registry" (CSA, STAR for AI Level 1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| STATUS Q18: procurement may require "SOC 2/ISO mapping" | SOC 2 has no AI criteria until at least end-2027; AI providers are handled as subservice organizations; ISO/IEC 42001 is the AI management-system standard, with CSA's free AICM mapping and a self-assessment route | ✅ confirms the question; suggests a self-assessment can come before any audit |

## Relevance to our framework
- **(a) Preventing or containing compromise:** the new points of focus (prompt manipulation, data poisoning, output transparency) are the same risks as Q28. Factory controls already planned (no credentials in sandboxes, egress proxy, untrusted agent requests, human review on always-human paths) map directly to them, and the audit log is the evidence.
- **(b) Limiting blast radius:** CSA's accountability gap (who is responsible for an agent's action) is answered by F-013's design: every agent action runs under an identity tied to a human requester, so the control can be shown, not just described.
- **(c) Keeping it light:** a tiny vendor should not start with a SOC 2 audit or ISO/IEC 42001 certification. Lightest path: (1) a subservice/sub-processor list naming the model providers and forge with their own SOC 2 reports (carve-out); (2) a filled AI-CAIQ or the client's questionnaire, answered from factory-as-code; (3) SOC 2 Type I or 42001 only when a client contract requires it, ideally using the AI-aware criteria from 2028.
