# Common Paper Data Processing Agreement, Version 1.1 (Cover Page + Standard Terms)

> **Source record**
> - **ID:** S-439
> - **Author / org:** Common Paper (standard agreements drafted with a committee of attorneys)
> - **Type:** platform/repository (open contract standard)
> - **Date:** v1.1 released 2025-05-09 (v1.0 July 2022), per the versions page
> - **URL:** https://commonpaper.com/standards/data-processing-agreement (+ https://commonpaper.com/standards/data-processing-agreement/1.1/, https://commonpaper.com/standards/data-processing-agreement/versions, https://help.commonpaper.com/en/articles/9039391-approved-subprocessors)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 standard page and v1.1 Standard Terms read through a summarising fetcher (sections 2.6, 4.1, 5 checked twice); the DOCX cover page was not opened. Version dates come from search results of the versions page.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes plus short quotes; the source is licensed CC BY 4.0 (attribution: Common Paper Data Processing Agreement v1.1, https://commonpaper.com/standards/data-processing-agreement/1.1/)

## Summary
Common Paper's DPA is a free, CC BY 4.0 standard that a tiny vendor can adopt as-is: fixed Standard Terms hosted at a versioned URL, plus a short Cover Page where the parties fill in the variables (sub-processor list or URL, security contact, security policy, optional extra indemnity and liability cap, governing member state, and the SCC Annex I/II details). It incorporates the EU SCCs (Module 2 or 3, general authorisation for sub-processors), the UK Addendum and Swiss adjustments, so one document covers GDPR Art. 28 and transfers. Defaults a vendor can live with: 10 business days' notice of sub-processor changes with 30 days to object, breach notice within 72 hours, audits satisfied by a confidential summary of a third-party report plus at most one questionnaire a year, and return or deletion at the end. The security policy field accepts anything from "commercially reasonable efforts" to SOC 2 Type I/II or ISO 27001, so the DPA works before any certification exists.

## Detailed notes
- **Scope:** built for GDPR; controller-to-processor and processor-to-processor; not for controller-to-controller, joint controllers or processor-to-controller. Optional CCPA "service provider" clause on the Cover Page.
- **Structure:** Cover Page controls over Standard Terms; changes go in a Cover Page addendum, not edits to the Standard Terms. Versions are frozen at fixed URLs; new versions don't alter signed agreements.
- **Cover Page fields:** agreement reference; Approved Subprocessors (URL, or inline name, country, task); Provider Security Contact; Security Policy (as defined in the main agreement, commercially reasonable efforts, a policy URL, or annual reports/certifications: ISO 27001, pen test, SOC 2 Type I or II, PCI, HITRUST, FedRAMP, other); optional DPA Covered Claim (indemnity for DPA breach or gross negligence causing an incident) and separate DPA Liability Cap (greater of a fixed amount or a multiple of 12 months' fees); governing state; restricted-transfer member state; Annex I(A) parties, I(B) transfer details (data subjects, data categories, special categories, frequency, nature, purpose, duration), I(C) supervisory authority; Annex II technical and organisational measures (by reference to the Security Policy, or 17 listed categories from pseudonymisation and encryption to portability and erasure).
- **§2.6 Subprocessors:** only approved sub-processors; written notice at least 10 business days before adding or replacing one; 30 days to object, otherwise deemed accepted; good-faith cooperation on objection; written flow-down contracts; copies on request (redactable); provider fully liable.
- **§3 Transfers:** EEA SCCs (2021/914) Module 2 if customer is controller, Module 3 if processor; no docking clause; Option 2 general authorisation with 10 business days' notice; UK Addendum; Swiss FDPIC substitution.
- **§4 Security incidents:** notify without undue delay, no later than 72 hours after awareness; share information as it becomes known; notification is not an admission of fault.
- **§5 Audits and reports:** information and audits including inspections (with IP and confidentiality limits); records kept 3 years; customer agrees to exercise audit rights via (5.2) a confidential summary of the current third-party report and (5.3) written questionnaires to the security contact, at most once a year.
- **§6 Assistance:** third-party requests, DPIAs and transfer impact assessments.
- **§7 Deletion and return:** customer can delete via the service during the term; at expiry return or delete on instruction; deletion certificate on request under the SCCs.
- **§8 Liability:** follows the main agreement's caps, except where the optional DPA cap applies.

## Key quotes
- License: Common Paper agreements are "free to use and modify under CC BY 4.0". (standard page)
- §4.1: "notify Customer without undue delay when feasible, but no later than 72 hours after becoming aware of the Security Incident."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-356: Anthropic DPA: 15 days to object, 48-hour breach notice, deletion within 30 days | Common Paper defaults: 10 business days' notice plus 30 days to object; 72-hour breach notice; deletion on instruction | ⚠️ differs by design: upstream terms are tighter than this downstream default, so a vendor using Common Paper defaults stays inside its provider's commitments on breach timing (48 h upstream, 72 h downstream) |
| S-438: SCC Option 2 leaves notice period to the parties | Common Paper fixes 10 business days in its SCC configuration | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** a versioned, open-licence standard DPA with a one-page cover sheet; the vendor fills variables, never edits terms, and points the sub-processor list at a URL.
- **(b) Lightest adoption:** the consulting kit ships the Common Paper DPA v1.1 cover page pre-filled for our factory: sub-processor list URL (generated from the deployment's model map plus forge, host and telemetry), security policy = "Security Policy URL" pointing at the client-facing summary of our security invariants until a SOC 2 exists, Annex I data categories for code work, Annex II by reference. Attribution line satisfies CC BY. Check that our downstream breach-notice and sub-processor-notice periods sit inside the model provider's upstream ones (S-356).
- **(c) Values:** strong fit for *borrow proven parts* (no invented contract format) and *thin by default* (one cover page, no options beyond the template's); *the client owns it* is served because the CC BY licence lets the template live in the client's own repo, unlike the VSA questionnaire (S-436). Needs counsel review before use (this is research, not legal advice).
