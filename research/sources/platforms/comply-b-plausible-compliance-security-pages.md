# Plausible Analytics: Compliance and security for vendor reviews (+ Security Practices page and About page)

> **Source record**
> - **ID:** S-441
> - **Author / org:** Plausible Insights (Plausible Analytics), a bootstrapped EU software company
> - **Type:** platform/repository (a small vendor's trust pages)
> - **Date:** Security page "Last updated: November 2026"; compliance and about pages undated
> - **URL:** https://plausible.io/compliance (+ https://plausible.io/security, https://plausible.io/about)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 all three pages read through a summarising fetcher. The DPA (plausible.io/dpa), privacy page with the sub-processor list, and procurement page were not opened, and the pre-filled CAIQ Lite is available only by email and was not requested.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes only (copyrighted)

## Summary
Plausible is a worked example of a tiny vendor passing large-buyer procurement without advertising SOC 2 or ISO 27001. It is "a team of 11", self-funded, with more than 22,000 paying subscribers, and it says organisations such as Hugging Face, Harvard and the Scottish and Welsh governments have completed its review. Its kit is a single "compliance and security" page for vendor reviews: a DPA that applies automatically to every customer (no request needed; signed copy on request), a published sub-processor list, a security overview, policies, a vulnerability disclosure programme, public source code, EU hosting details, a status page, and, on request, a pre-filled CAIQ Lite and a VPAT accessibility report. A procurement page covers purchasing steps and supplier documentation. The security page makes concrete, checkable statements (EU-only hosting with named providers, TLS 1.2+, AES-256 backups, SSO and MFA internally, routine non-access to customer data, breach notification within 48 hours).

## Detailed notes
**Compliance page (for vendor reviews)**
- Self-serve: DPA (in place automatically for all customers, 48-hour breach obligation), sub-processor list (on the privacy page), security overview (infrastructure, access control, encryption, backups, monitoring, updates), privacy policy, data policy, terms, imprint, vulnerability disclosure, public GitHub source, EU hosting details, status page.
- On request by email: signed DPA copy; CAIQ Lite questionnaire; VPAT 2.5.
- No mention of SOC 2 or ISO 27001 either way. Custom questionnaires not addressed beyond "contact us".
- Enterprise plan adds SAML SSO (Google Workspace, Okta, Entra ID) and scheduled raw-data exports.
- Social proof: lists organisations that completed the review.

**Security page (Nov 2026)**
- Hosting: EU-owned infrastructure; main servers Hetzner (Falkenstein, Germany); UpCloud (Finland) for databases and exports; Bunny (Slovenia) CDN; Paddle payments. Sub-processors bound by data protection agreements.
- Encryption: TLS 1.2+ (1.3 preferred) in transit; data secured at rest; AES-256 encrypted backups; salted, hashed passwords.
- Access: role-based; restricted, logged and monitored server access; zero-trust internal systems with SSO and MFA; staff do not routinely access customer data.
- Incidents: formal plan with severity levels, drills and post-incident reviews; customer breach notification no later than 48 hours.

**About page**
- "Today Plausible is a team of 11." Self-funded, no outside investors; subscription revenue only; >22,000 paying subscribers; >2,400 teams paying for 5+ years; passed $1M ARR in 2022.

## Key quotes
- "A DPA is in place automatically for all customers. You do not need to request one." (compliance page)
- "Our team does not access customer data on a routine basis." (security page)
- "Today Plausible is a team of 11." (about page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q18 premise: a tiny vendor needs SOC 2 / ISO mapping to pass procurement | An 11-person vendor reports passing reviews at universities, governments and an AI company with a self-serve DPA, published sub-processors, a security page and a pre-filled CAIQ Lite, and no advertised SOC 2 | ⚠️ SOC 2 is not always required; one counter-example (not a survey) |

## Relevance to our framework
- **(a) Pattern:** a one-page "for vendor reviews" hub where every artefact is self-serve or one email away: auto-applied DPA, public sub-processor list, concrete security facts, a pre-filled standard questionnaire, and named customers who completed review.
- **(b) Lightest adoption:** publish one static "Factory trust" page per deployment (it can live in the client-facing docs of our consulting kit and be generated from `.factory/` and the model map): DPA (S-439) applied by default via our terms, sub-processor list, the security invariants written as plain facts, the AI answer block (S-437), and a pre-filled CAIQ-Lite / VSA CORE (S-436) on request. No trust-center SaaS needed at our size.
- **(c) Values:** serves *thin by default* (static page, no platform), *borrow proven parts* (standard questionnaire and DPA), and *protect human attention* (buyers self-serve; fewer calls). Caveat: Plausible is analytics, not agents on client code; buyers will ask the AI questions it never faces, so the AI block is the part we must add.
