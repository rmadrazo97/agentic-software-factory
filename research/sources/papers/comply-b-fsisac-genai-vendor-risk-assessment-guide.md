# Generative AI Vendor Risk Assessment Guide (+ CSA, "Revamping Third-Party Vendor Assessments for the Age of Large Language Models")

> **Source record**
> - **ID:** S-437
> - **Author / org:** FS-ISAC (group chair Benjamin Dynkin, Wells Fargo; vice chair Hiranmayi Palanki, American Express; contributors from NBT Bancorp, Ally, Broadridge, Principal, CME Group, Mastercard, Goldman Sachs and others); MJ Schwenger, CSA AI Working Group
> - **Type:** paper (industry-body white paper, TLP WHITE) plus article
> - **Date:** FS-ISAC guide February 2024; CSA article 2024-07-10
> - **URL:** https://www.fsisac.com/hubfs/Knowledge/AI/FSISAC_GenerativeAI-VendorEvaluation&QualitativeRiskAssessment.pdf (+ https://cloudsecurityalliance.org/articles/revamping-third-party-vendor-assessments-for-the-age-of-large-language-models)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ FS-ISAC guide PDF read in full (14 pages, text extracted). 🟡 The companion Excel workbook that holds the actual question wording was **not** found or read, so individual vendor questions are not recorded. CSA article read through a summarising fetcher.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes only (copyrighted; FS-ISAC reserves all rights)

## Summary
The most conservative buyers (banks) published a free, tiered generative-AI vendor questionnaire. A buyer first rates the GenAI use across five domains (use case, business integration, use of confidential data, business resiliency, potential for exposure); the highest rating picks a due-diligence level 1, 2 or 3, and the vendor questionnaire grows with the level. The vendor questionnaire covers seven categories: general discovery; data privacy, retention and deletion; model training, validation and maintenance; information security; technology integration; Nth-party risk; legal, regulatory and compliance. Level 1 (R&D or education use) asks about basic GenAI use, privacy notices, which foundation model, security, API integration and Nth parties; Level 2 (confidential data in prompts, outputs in business processes) adds legal and regulatory questions, vulnerability management, model validation and vendor moderation; Level 3 (customer-facing or critical processes) adds data retention, change management, audit validation, security configuration, log management, DLP and integration. Answers produce no score; each institution rates risk itself. The CSA article adds the same core questions in plain form: will our data train or fine-tune your models, how long are inputs and outputs kept, how is human oversight built in, and how do you resist prompt injection.

## Detailed notes
**FS-ISAC guide (Feb 2024)**
- Purpose: help financial institutions of any size assess and select GenAI vendors, supplementing (not replacing) their existing third-party risk management (TPRM).
- Two ways to use it: a starting point for firms with comprehensive due diligence or low risk appetite; a complete process for firms with modest due diligence or higher appetite.
- Workbook: four worksheets (assessment model, internal stakeholder questionnaire, vendor questionnaire, final report). Steps: enter vendor; do the risk analysis; accept/adjust stakeholder questions; accept/adjust vendor questions; accept/adjust "Additional Considerations" (model risk, federal guidance, legal, TPRM).
- Risk analysis drives the plan: each of the five domains rated 1 to 3; the highest rating sets the plan. Questions are cumulative (Level 3 includes Levels 1 and 2) and customisable per level.
- Frameworks consulted: NIST AI RMF 1.0, NIST CSF, FFIEC IT Examination Handbook, 2023 Interagency Guidance on Third-Party Relationships.
- No risk rating from answers; institutions apply their own methodology. Final report is printed to PDF as the point-in-time due-diligence record; periodic re-assessment recommended.
- Caveat in the guide: GenAI and regulation change fast; the paper is "not all-encompassing".

**CSA article (2024-07-10)**
- Training: ask whether proprietary or sensitive data will be used to train or fine-tune the vendor's models, and ask for documentation.
- Retention: evaluate retention across the LLM lifecycle, including generated outputs.
- Human review: ask how human oversight and intervention are built into model creation and output validation, with roles and escalation.
- Robustness: susceptibility to adversarial attacks and prompt injection; output filtering and how faulty outputs are detected and corrected.
- Does not address sub-processors.

## Key quotes
- "Lower risk scenarios will have fewer questions and higher risk scenarios will have more in-depth questions." (FS-ISAC, Step 2)
- "While the questionnaire includes risk tiering to determine a due diligence plan, the responses to the questions do not yield a risk rating." (FS-ISAC, Risk Considerations)
- "Will any of our proprietary or sensitive data be used to train/finetune the vendor's models?" (CSA sample question)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/security Compliance: sheet states "no training on client content" from provider terms [S-356] | Training on customer data is the first AI category in both FS-ISAC and CSA lists; buyers also ask about retention of inputs and outputs, Nth parties and human oversight | ✅ training is the right lead item; ⚠️ retention, Nth-party and human-oversight answers are missing from the sheet |
| F-003: humans review agent output, tiered by risk | Buyers (CSA) explicitly ask how human oversight is built into output validation | ✅ consistent; our risk-tiered approvals are a ready answer |

## Relevance to our framework
- **(a) Pattern:** buyers tier AI due diligence by how the AI is used (what data, how integrated, customer-facing or not), and the questions that recur at every tier are: does our data train any model, how long are inputs and outputs kept, which model and which Nth parties, and who reviews outputs.
- **(b) Lightest adoption:** add an "AI data answers" block to the per-client "AI use and compliance" sheet with five fixed lines a buyer can lift into any questionnaire: (1) training: none, by provider contract (S-356); (2) retention: provider standard or ZDR, plus where run logs live (client's git and our telemetry, with retention); (3) models and Nth parties: the pinned provider and plan per run (the service already records this); (4) human review: risk-tiered approvals, never self-approved (F-003); (5) prompt-injection stance: credentials outside the sandbox, egress rules, inputs treated as data. A Level 3 buyer will also ask for change management, log management and DLP evidence; that is the trigger for a heavier (SOC 2) path, not a default.
- **(c) Values:** serves *safe by structure* (answers are structural facts, not promises) and *protect human attention* (one reusable answer block); *thin by default* holds because the service only needs to keep recording provider and plan per run.
