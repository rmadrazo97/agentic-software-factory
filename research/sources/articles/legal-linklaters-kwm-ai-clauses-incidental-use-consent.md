# What should my contract say about AI? Protection vs operational reality (+ King & Wood Mallesons, "The DTA's model AI clauses: suppliers using AI in service delivery to government")

> **Source record**
> - **ID:** S-445
> - **Author / org:** Marion Barbezieux and Sonia Cisse, Linklaters (Digilinks blog); Rachael Lewis, Annabel Griffin and Bryony Evans, King & Wood Mallesons (KWM)
> - **Type:** article (law-firm analysis)
> - **Date:** Linklaters 2026-07-29; KWM 2025-08-12
> - **URL:** https://www.linklaters.com/insights/blogs/digilinks/2026/july/what-should-my-contract-say-about-ai (+ https://www.mallesons.com/au/en/insights/latest-thinking/the-dtas-model-ai-clauses-suppliers-using-ai-in-service-delivery-to-government.html)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 both articles read through a summarising fetcher (section-level extraction; quotes come from that extraction). The Australian Digital Transformation Agency (DTA) AI model clauses themselves were **not** read: the BuyICT resource page (KB0010685) did not render, and the Australian Government Solicitor's update (Legal update no. 327) returned 503. A DTA "AI contract template (Cloud version)", Version 1, was downloaded but is for buying AI systems, not for suppliers using AI, so it is not used here.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes only (copyrighted)

## Summary
Two views of the same clause from opposite sides. The Australian government's model clauses (as described by KWM) are the strict buyer template: a supplier must get **written approval before using any AI system** in delivering services, run quality checks on AI output, keep records of which AI systems were used and how, hand those records over on request, and never use a list of banned systems anywhere in its supply chain. Linklaters argues that this kind of blanket consent becomes unworkable once AI is built into delivery, and proposes the alternative: classify uses as **incidental vs outcome-driving** and **closed vs open** systems, carve out incidental use by objective criteria (does output reach the client, how much human oversight), require closed-system safeguards, and narrow training bans to training or fine-tuning models for general use or for others. Linklaters notes that the same tool (Copilot is its example) can be incidental or not "depending on the output", which is the crux for a consultancy whose deliverable *is* agent-written code.

## Detailed notes
**Linklaters (2026-07-29)**
1. *Principled approach:* AI is now part of service delivery, often unbadged; clients want control and no "black box" in their supply chain; the contract position should be standardised, flexible, risk-calibrated and realistic for both sides. Treating AI as an optional add-on is a common mistake.
2. *Consent:* blanket prior consent for any AI use is a frequent negotiation flashpoint and often unworkable (embedded platforms, frequent updates). It leads to deadlock, cost, or parallel manual processes, and it targets AI "in the abstract" rather than risks. Recommendation: no blanket "no AI without consent"; define categories with proportionate controls; check whether confidentiality, quality and IP clauses already cover the risk; reserve consent for client-facing output with limited human review or automated decisions on the client's behalf.
3. *Incidental use and closed systems:* incidental = internal tool use (research, drafting support, quality checks) that does not itself become the service or a deliverable. Non-incidental = a deliverable, or a substantial part of one, goes to the client "without meaningful human input or transformation". The test is use, not tool. Closed system = the supplier's segregated environment, no sharing of client data with third parties, no training. Recommendations: incidental-use carve-out based on objective criteria; closed-system safeguards on top of confidentiality; stricter controls (prior approval, testing, documentation, oversight) only for AI that directly produces relied-on outputs or business decisions.
4. *Training restrictions:* "train, develop or improve" bans are hard to interpret because suppliers configure third-party foundation models; client data in a closed system does not train the foundation model but may refine prompts, knowledge bases or workflows. Recommendation: prohibit training or fine-tuning for general purposes or for other clients; consider permitting "confined optimisation" (no model change, no benefit to others, inside a closed system); require a plain-language explanation of how client data meets the AI tools.
5. *Beyond risk:* efficiency and gainshare mechanisms, given agentic AI; supplier explains how AI creates efficiencies; possible termination right if work can be automated. EU AI Act high-risk duties are disproportionate for incidental use. Liability, IP and data clauses need reassessment (not developed further).
6. *Practical steps:* review templates for blanket consents and broad training bans; classify uses with supplier input; keep an internal AI-clause playbook.
- Gaps: warranties, indemnities, audit rights and output IP ownership are not addressed.

**KWM on the DTA model clauses (2025-08-12)**
- Clause on **AI system approval**: the seller needs the agency's written approval before using an AI system to provide goods or services. KWM notes it is broad enough to catch background research or coding assistance, and agencies must choose between approving per use case or per system.
- **Accuracy and reliability**: the seller must run quality assurance on AI outputs. KWM: suppliers cannot guarantee accuracy but can build oversight such as human checking.
- **Record-keeping**: which AI systems, how used, what data was collected, processed and stored, which systems the AI interacted with; records provided on request, but only while AI is used to deliver the services.
- **Banned AI systems**: not to be used anywhere in the supply chain; the Statement of Requirement should cross-refer to the Home Affairs list (DeepSeek at the time).
- Burdens KWM flags: per-use-case approvals slow AI-heavy projects; QA rarely solves accuracy; record-keeping is costly and may be passed to the agency; many suppliers cannot yet show supply-chain compliance in an auditable way; clauses should be tailored, not copied.

## Key quotes
- Linklaters: "Requiring consent for each use of AI can quickly lead to operational deadlocks."
- Linklaters: "the qualification turns not on the tool but on how it is used."
- Linklaters: "A closed AI tool operates within the supplier's own segregated environment."
- KWM: "Sellers must obtain the Agency's written approval prior to using an AI system for the provision" of the goods or services.
- KWM: suppliers "are going to need to consider how they will demonstrate that they have complied".

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/security Compliance: a one-page "AI use and compliance" sheet per client listing provider, plan and terms (no training) | Both sources expect exactly this content: which AI systems, how client data meets them, no training; the DTA clauses add usage records on request | ✅ consistent; DTA-style clients will also want run-level records |
| S-356 (c): one provider organisation or key per client gives a clean retention boundary | Linklaters' "closed system" (segregated environment, no sharing, no training) is the contractual version of this | ✅ |

## Relevance to our framework
- **(a) Pattern:** **classify AI use, don't ban it**: a short schedule that names the categories (agents write code that a human reviews and merges; agents run tests and reviews; no client-facing AI without review), states the closed-system safeguards, and reserves prior consent for outcome-driving use. For government-style buyers, the same schedule answers the approval, QA, records and banned-systems clauses.
- **(b) Lightest adoption:** the client-facing "AI use and compliance" sheet (docs/security) becomes the contract schedule. Its facts come from factory-as-code: the deployment's model map (approved providers and plans, answering "approval" and "banned systems"), the review gate (QA with a human), and run provenance already recorded per run (records on request). No new component: one template in the consulting kit plus an export of existing run records.
- **(c) Values:** serves *protect human attention* (no per-use consent loop for clients) and *safe by structure* (closed system enforced by provider pinning and no-training terms, not by promises). Our deliverable is mostly agent-written, so under Linklaters' test it is **non-incidental** unless human review is meaningful; the factory's evidence-carrying review (F-003) is what keeps it defensible. Research, not legal advice.
