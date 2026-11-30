# GDPR Article 28 "Processor" (+ European Commission, "New Standard Contractual Clauses – Questions and Answers"; status of the EU-US Data Privacy Framework after Latombe)

> **Source record**
> - **ID:** S-438
> - **Author / org:** European Parliament and Council (Regulation (EU) 2016/679, via gdpr-info.eu); European Commission (DG JUST Q&A on Implementing Decisions (EU) 2021/914 and 2021/915); WilmerHale and IAPP reporting on Latombe v Commission
> - **Type:** article (statute text plus regulator Q&A and legal news)
> - **Date:** GDPR 2016 (applies from 2018-05-25); Commission Q&A undated "dynamic" page (2026 image paths; EDPB statement of 2026-11-10 says the FAQs were updated); General Court judgment T-553/23 on 2025-09-03; appeal lodged 2025-10-31
> - **URL:** https://gdpr-info.eu/art-28-gdpr/ (+ https://commission.europa.eu/law/law-topic/data-protection/international-dimension-data-protection/new-standard-contractual-clauses-questions-and-answers-overview_en, https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20251201-european-court-of-justice-to-review-challenge-to-eu-us-data-privacy-framework)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 Article 28 and the Commission Q&A read through a summarising fetcher (Art. 28 paragraph by paragraph); the SCC annex texts on EUR-Lex were not read clause by clause. DPF status from search results only (General Court ruling, appeal filed; no CJEU judgment found) — treat as unverified beyond that.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes only; Art. 28 is EU legislation (short quotes)

## Summary
When a vendor's agents read client code that contains any personal data (author names and emails in git history, test fixtures, logs), the vendor is a **processor** and GDPR Art. 28 fixes what the contract must say: process only on documented instructions; confidentiality of staff; Art. 32 security; sub-processors only with prior written authorisation (specific or general, with notice and a chance to object) and the same obligations flowed down, with the vendor fully liable for them; help with data-subject requests and with Arts. 32 to 36 (security, breach notice, DPIA); delete or return at the end; and provide information and "allow for and contribute to audits". The Commission's two sets of standard contractual clauses (SCCs) are the free, unmodifiable way to meet this: 2021/915 for controller-processor terms inside the EEA, and 2021/914 for transfers out of the EEA, whose Modules 2 and 3 already include the Art. 28 terms so no separate DPA is needed for those transfers. SCCs may not be edited beyond choosing modules and options, filling brackets and annexes, or adding protective clauses. They do not work for an importer already subject to the GDPR under Art. 3; the Commission says a separate set is being developed. US transfers can also rely on the EU-US Data Privacy Framework, upheld by the General Court in September 2025 and under appeal to the Court of Justice.

## Detailed notes
**Article 28 (paragraph by paragraph)**
- (1) Use only processors giving sufficient guarantees of appropriate technical and organisational measures.
- (2) No sub-processor without the controller's prior specific or general written authorisation; under general authorisation, inform the controller of intended additions or replacements so it can object.
- (3) A binding contract setting out subject-matter, duration, nature and purpose, types of personal data, categories of data subjects, and the controller's rights and obligations; the processor must: (a) act only on documented instructions, including on transfers, and flag instructions it thinks infringe the law; (b) bind staff to confidentiality; (c) take Art. 32 measures; (d) respect paragraphs 2 and 4 for sub-processors; (e) assist with data-subject rights; (f) assist with Arts. 32 to 36; (g) delete or return all personal data at the end of services, at the controller's choice; (h) make available all information needed to demonstrate compliance and allow and contribute to audits and inspections.
- (4) Sub-processors get the same obligations by contract; the initial processor stays fully liable.

**Commission SCC Q&A**
- 2021/914 (international transfers): four modules (C2C, C2P, P2P, P2C) for importers outside the EEA not subject to the GDPR. Modules 2 and 3 incorporate Art. 28, so a separate processing agreement is generally not needed for those transfers. 2021/915 (Art. 28(7)) covers controller-processor relations within the EEA and can be used where the processor is in an adequacy country.
- Modification: text may only be adapted to select modules or options, complete brackets, fill annexes, or add safeguards that increase protection; extra clauses are fine if they don't contradict the SCCs. Edited SCCs lose their status (for transfers, only usable as ad hoc clauses approved by a DPA).
- Sub-processors: Option 1 prior specific authorisation; Option 2 general written authorisation with an agreed notice period, during which the controller can object. In both cases the processor must name individual sub-processors, not just categories.
- Audits: compliance can be shown via approved codes of conduct or certifications (Arts. 40/42), without removing the controller's right to decide on an audit.
- Gap: SCCs "do not work for importers whose processing operations are subject to the GDPR pursuant to Article 3"; a separate set is under development (no adoption found in this pass).

**DPF status (search results)**
- General Court dismissed Latombe's challenge to the DPF adequacy decision on 2025-09-03 (T-553/23); appeal lodged 2025-10-31; no CJEU hearing, AG opinion or judgment found. More than 2,800 US companies certified (reported figure). Many vendor DPAs (e.g. S-442) offer DPF or SCCs as alternatives.

## Key quotes
- Art. 28(3)(h): the processor shall "allow for and contribute to audits, including inspections, conducted by the controller or another auditor mandated by the controller."
- Commission Q&A: "The text of the SCCs may not be altered, except (i) to select modules and/or specific options offered in the text."
- Commission Q&A: "In both cases, the processor has to provide the name(s) of the individual sub-processor(s) to the controller."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-356: Anthropic DPA gives 15 days to object to new sub-processors | Art. 28(2) requires a chance to object under general authorisation but sets no fixed period; SCC Option 2 leaves the period to the parties | ✅ consistent (period is contractual) |
| docs/security Compliance sheet lists provider and terms | A vendor touching personal data must itself offer Art. 28 terms and name every sub-processor (including the model provider) individually | ⚠️ sheet should name our own sub-processors, not only the provider's terms |

## Relevance to our framework
- **(a) Pattern:** the processor contract is fixed by law and free, unmodifiable templates exist; the only real choices are modules, notice period, and the annexes (data categories, security measures, named sub-processors).
- **(b) Lightest adoption:** don't draft a bespoke DPA. Use a standard DPA (S-439) that incorporates SCC Module 2/3 by reference, and fill Annex I/II/III from facts the factory already holds: data categories (source code, commit metadata, issue text), security measures (the security design's invariants), and a named sub-processor list (model provider per the deployment's model map, forge, sandbox host, telemetry). Because the service records the provider and plan per run, the sub-processor list can be generated from the model map rather than maintained by hand. Default to "process no personal data on purpose" and say so.
- **(c) Values:** serves *borrow proven parts* (EU templates, no invented contract) and *the client owns it* (deletion/return at end is a legal duty, and `.factory/` already lives in the client's git). *Seams, not vendors* gets a legal echo: swapping a model provider is a sub-processor change that needs notice and an objection window, so a config-only vendor swap still needs a notice step.
