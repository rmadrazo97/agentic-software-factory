# Payment Page Security and Preventing E-Skimming: Guidance for PCI DSS Requirements 6.4.3 and 11.6.1 (PCI SSC information supplement, v1.0)

> **Source record**
> - **ID:** S-514
> - **Author / org:** PCI Security Standards Council (task force of PCI SSC staff, payment brands, assessors and merchant stakeholders)
> - **Type:** paper (standards-body information supplement) + the PCI SSC blog announcement
> - **Date:** March 2025 (announced 2025-03-10)
> - **URL:** https://blog.pcisecuritystandards.org/new-information-supplement-payment-page-security-and-preventing-e-skimming (PDF read from a copy hosted at https://developer.swedbankpay.com/assets/documents/guidance-for-pci-dss-points.pdf; the PCI SSC document library requires a click-through)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (the 1,409-line text of the PDF, from a third-party mirror whose title page and footers match the PCI SSC v1.0 document; the PCI DSS v4.0.1 standard itself not read)
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (copyrighted)

## Summary
The payment-card industry has already made S-510's pattern a **requirement** for any site that takes card payments. PCI DSS 6.4.3 requires every script on a payment page to be authorised, integrity-assured and listed in an inventory with a written justification; 11.6.1 requires a **change- and tamper-detection mechanism** that alerts staff to new, changed or deleted scripts and security-impacting HTTP headers *as received by the browser*, run at least weekly (or at a risk-analysis-defined frequency), with "frequent or even real-time monitoring" recommended. The supplement compares the controls (CSP, SRI, webpage monitoring, proxy-based) with their limits, including that **SRI fails silently** and cannot handle dynamic third-party scripts. It gives our clients a compliance reason, not only a security one, to run a script-change sensor.

## Detailed notes

### Threat (pp. 4 to 6)
- Scripts running in consumers' browsers are a main target for card-data theft (e-skimming). The supplement describes "silent skimming" and "double-entry skimming" (a fake form overlay collects the card, then the real form is shown).

### Requirement 6.4.3 (p. 7 to 8)
- All payment-page scripts loaded and executed in the browser must be managed: (1) a method confirms each script is **authorised**; (2) a method assures each script's **integrity**; (3) an **inventory** of all scripts is kept with a written business or technical justification.
- Authorisation: the standard does not say how, by whom, or whether manual or automated. Because third-party scripts change without the entity's knowledge, authorisation may happen **before a change or as soon as possible after it**.
- Integrity: checked when a script is introduced and when it is updated. No mechanism mandated; CSP and SRI are examples; specialised script-management tools allowed.
- Inventory: a spreadsheet may suffice in simple environments; automated tools in complex ones. 3DS scripts are exempt from 6.4.3.

### Requirement 11.6.1 (pp. 8 to 9)
- A change- and tamper-detection mechanism alerts personnel to unauthorised modification (indicators of compromise, changes, additions, deletions) of **security-impacting HTTP headers and script contents of payment pages as received by the consumer browser**.
- What should alert: a header or script that **newly appears** (e.g. a second CSP or a new `.js` file), **is changed** (content or behaviour differs from the authorised state), or **is deleted** (e.g. a CSP directive or a defensive script removed).
- Frequency: **at least weekly**, or a frequency set by a targeted risk analysis (Req. 12.3.1). Malicious changes may persist between checks, so frequent or real-time monitoring is recommended where feasible.
- An unauthorised change typically triggers a review of the 6.4.3 controls. If the mechanism only alerts (does not block), the entity should plan to respond promptly. Roles and responsibilities must be defined (11.1.2). The 6.4.3 inventory can be used to configure the 11.6.1 mechanism.

### Controls compared (pp. 17 to 20, Table 4)
- **CSP:** good for authorisation (`script-src`, nonces, hashes) and, with the Reporting API, partial detection; but it **keeps no baseline**, cannot itself list unauthorised scripts or alert on content changes, is hard to maintain with hashes in dynamic environments, and cannot detect deletion of security headers.
- **SRI:** simple for static scripts, including some third-party ones with predictable updates. **Not practical for rapidly or unpredictably changing scripts**; fails silently with no native alert; no reporting.
- **Webpage monitoring:** agent-based (a monitoring script in the page watching DOM changes, requests and behaviour) or **agentless** (a headless browser that regularly walks checkout flows and observes scripts, headers and behaviour). Agentless struggles with CAPTCHAs, logins and stateful flows, and relies on scheduled checks.
- **Proxy-based:** inspect or rewrite HTML and scripts at a reverse proxy or CDN edge; can enforce CSP and block in real time; may be complex, add latency, and false positives depend on detection quality.
- Techniques include file hashing, limiting scripts by URL, nonces, behaviour monitoring and static analysis. Best practices: minimise scripts, move them into isolated iframes, limit sources, **baseline script behaviour**, run technical assessments, and integrate the inventory into the development lifecycle.

## Key quotes
1. (11.6.1) "To alert personnel to unauthorized modification (including indicators of compromise, changes, additions, and deletions) to the security-impacting HTTP headers and the script contents of payment pages as received by the consumer browser."
2. (Frequency) "malicious modifications could persist without detection between those times, so frequent or even real-time monitoring is recommended where feasible."
3. (SRI disadvantages) "SRI fails silently—there is no native alert mechanism to inform website owners if a script was blocked."
4. (CSP disadvantages) "CSP does not maintain a baseline of normal activity."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-510: SRI is often impossible for dynamic go-to-market scripts | SRI "is not practical for rapidly changing scripts or content that changes unpredictably (for example, dynamic third-party scripts)" | ✅ confirmed |
| S-510: the best option is to monitor scripts for changes and triage them | 11.6.1 mandates exactly a change- and tamper-detection mechanism with alerts to personnel, plus prompt response | ✅ confirmed, and required for card-taking sites |
| S-510: fetch the script with `curl` and diff | The requirement is about content *as received by the consumer browser*; the supplement's agentless option is a headless browser walking checkout flows. A server-side `curl` sees one response, not what a given browser receives (geo-, user-agent- or cookie-targeted payloads) | ⚠️ curl is a partial sensor |

## Relevance to our framework
- **Coverage: missing.** Neither security nor [compliance](../../../docs/compliance/README.md) mentions PCI DSS or payment pages; the compliance sheet covers AI terms, the EU AI Act and contracts.
- **What it adds to S-510's design:** (1) headers matter as much as scripts (a removed CSP is an alert); (2) an **inventory with a justification per script** is the baseline the sensor diffs against, and it belongs in the client's repo, reviewed like code; (3) the sensor should see what a browser sees, so a headless browser beats `curl` where pages are personalised; (4) weekly is the floor, not the target.
- **(a) Pattern:** inventory (authorised baseline) + deterministic change/tamper detection + defined human responder.
- **(b) Lightest adoption:** in the security add-on pack, the script inventory is a file in the client's repo (never-auto-merge, since it is the authorised baseline); the client-CI sensor diffs scripts *and* security headers against it and posts to `alert`; onboarding asks one question, "does this app take card payments?", and if so names the 11.6.1 responder as the lane's accountable human (identity: Requester for alert lanes). One row on the compliance sheet notes that the factory's monitor can serve as part of the 11.6.1 mechanism but does not by itself make the client compliant.
- **(c) Values:** serves *the client owns it* (inventory and sensor in their repo and CI), *borrow proven parts* (an existing control framework), *protect human attention* (alert only on change). The responder role strains *autonomy inside bounds* only if someone expects the agent to "be" the responder; PCI expects personnel.
