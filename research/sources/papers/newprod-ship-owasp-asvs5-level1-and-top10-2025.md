# OWASP Application Security Verification Standard 5.0.0 ("What is the ASVS?", levels, forking; Level 1 requirements) + OWASP Top 10:2025 category list

> **Source record**
> - **ID:** S-381
> - **Author / org:** OWASP Foundation (ASVS project; Top 10 project)
> - **Type:** paper (standard)  (folder: `papers/`)
> - **Date:** ASVS 5.0.0, May 2025 (per the Frontispiece); Top 10:2025 (page gives no exact date, copyright "2021-2025")
> - **URL:** https://github.com/OWASP/ASVS/tree/master/5.0/en (site: https://asvs.owasp.org/) + https://top10.owasp.org/2025
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for ASVS 5.0 chapter "What is the ASVS?" and the requirement tables of all 17 chapters (repo clone); 🟡 Top 10:2025 landing page only (category list and purpose line; category pages not read)
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (the ASVS is CC BY-SA 4.0, so quoting is allowed with attribution; we still keep notes and short quotes)

## Summary
ASVS 5.0 is a list of about 350 verifiable security requirements for web apps and services in 17 chapters, sorted into three levels. **Level 1 is explicitly the "minimum" and the starting point**: about 20% of requirements, chosen for high risk reduction per unit of effort and a low barrier to entry. The standard says an early-stage startup holding limited sensitive data may reasonably aim for Level 1 first, and that organisations should **fork** the ASVS, dropping irrelevant chapters and starting from Level 1. A large share of Level 1 concerns authentication, sessions, tokens and OAuth, which is exactly the part a new product can buy from an identity provider. The OWASP Top 10:2025 is an awareness list, not a checklist; its 2025 edition adds "Software Supply Chain Failures" (A03) and "Mishandling of Exceptional Conditions" (A10).

## Detailed notes

### Scope (chapter "What is the ASVS?")
- ASVS defines security *outcomes in the application*; it does not prescribe the lifecycle or how CI/CD builds the app. It notes that attackers have no scope, so CI/CD, hosting and operations need guidance from elsewhere.
- Out of scope by design: things outside the app's responsibility, e.g. DNS, and **backups** ("usually the responsibility of an external process"). So a product baseline needs ASVS plus separate ops items (backups, deploy, monitoring).
- Every requirement must be verifiable as pass/fail. ASVS holds only requirements ("must"), not recommendations.
- **Documented security decisions:** some requirements ask the organisation to document its approach (e.g. authorization rules, rate limiting, dependency remediation time frames); a paired requirement checks the implementation matches. The doc can be a literal document or a mandated common library.

### Levels
- **Level 1:** "minimum requirements", "a critical starting point", around 20% of requirements, as few as possible to lower the barrier to entry. First-layer defences against common attacks that need no other precondition. Password requirements weigh more here because higher levels add MFA. L1 is not necessarily black-box testable; verifying it may need code or docs.
- **Level 2:** what most applications should strive for; L1 + L2 is about 70% of requirements.
- **Level 3:** the last ~30%, defence in depth and hard-to-implement controls.
- **Which level:** the organisation decides by risk. Worked example in the text: an early-stage startup collecting limited sensitive data may focus on Level 1; a bank would struggle to justify less than Level 3.
- **Forking:** organisations are "strongly encouraged" to create an organisation- or domain-specific fork that keeps requirement IDs traceable, omits irrelevant sections, and starts from Level 1.
- **Versioning:** Major.Minor.Patch; patch releases never make a compliant app non-compliant. Requirement IDs are `<chapter>.<section>.<requirement>`.

### Level 1 content (our count from the repo's `5.0/en` requirement tables)
Our regex count gives **70 Level-1 requirements out of 345** listed. By chapter: V1 Encoding and Sanitization 8, V2 Validation and Business Logic 4, V3 Web Frontend Security 8, V4 API 2, V5 File Handling 4, **V6 Authentication 13, V7 Session Management 6**, V8 Authorization 4, **V9 Self-contained Tokens 4, V10 OAuth and OIDC 5**, V11 Cryptography 3, V12 Secure Communication 3, V13 Configuration 1, V14 Data Protection 2, V15 Secure Coding and Architecture 3, V16 Logging 0, V17 WebRTC 0. Authentication, sessions, tokens and OAuth together are 28 of the 70.

Examples of L1 items (paraphrased):
- **Auth (V6):** passwords at least 8 characters (15 strongly recommended); no composition rules; paste and password managers allowed; check against at least the top 3000 common passwords; no default admin accounts; no password hints or secret questions; documented and implemented anti-credential-stuffing controls.
- **Frontend (V3):** cookies `Secure` with `__Host-`/`__Secure-` prefix; HSTS on all responses with max-age at least one year; CORS `Access-Control-Allow-Origin` fixed or validated against an allowlist; sensitive functions not reachable with "safe" HTTP methods; safe text rendering.
- **Authorization (V8):** documented access rules; function-level and data-level checks (IDOR/BOLA) enforced at a trusted service layer, not client-side JavaScript.
- **Transport (V12):** TLS 1.2/1.3 only, TLS everywhere externally, publicly trusted certificates.
- **Configuration (V13):** the only L1 item is that `.git`/`.svn` metadata is not deployed or not reachable.
- **Supply chain (V15):** documented risk-based remediation time frames for vulnerable third-party components, and no component past those time frames; return only the needed subset of fields from a data object.
- **Data (V14):** no sensitive data (API keys, session tokens) in URLs or query strings; clear authenticated data from client storage at logout.
- **Files (V5):** size limits; extension and content-type checks; uploaded files never executed; internally generated file paths.

### OWASP Top 10:2025 (landing page)
A01 Broken Access Control; A02 Security Misconfiguration; A03 Software Supply Chain Failures; A04 Cryptographic Failures; A05 Injection; A06 Insecure Design; A07 Authentication Failures; A08 Software or Data Integrity Failures; A09 Security Logging and Alerting Failures; A10 Mishandling of Exceptional Conditions. The page calls it "a standard awareness document". The landing page does not mention ASVS.

## Key quotes
1. "This level contains the minimum requirements to consider when securing an application and represents a critical starting point." (ASVS 5.0, Level 1)
2. "The goal for this level is to have as few requirements as possible, to decrease the barrier to entry." (ASVS 5.0, Level 1)
3. "an early-stage startup that is only collecting limited sensitive data may decide to focus on Level 1 for its initial security goals" (ASVS 5.0, Which level to achieve)
4. "Forking should start with ASVS Level 1 as a baseline, advancing to Levels 2 or 3 based on the application's risk." (ASVS 5.0, Forking the ASVS)
5. "The OWASP Top 10 is a standard awareness document for developers and web application security." (top10.owasp.org/2025)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| No design doc yet names an application-security baseline for apps the factory builds (`docs/security/README.md` covers the factory's own isolation) | ASVS L1 is offered as the minimum, startup-sized baseline | ❌ not in our docs (gap) |
| Q29 brief: "OWASP ASVS level 1, OWASP Top 10" as the security baseline | ASVS L1 is a verifiable pass/fail standard; the Top 10 calls itself an awareness document | ⚠️ differs: use ASVS L1 as the checklist, the Top 10 as background |

## Relevance to our framework
- **(a) Idea to first spec:** the spec template can carry one line "data sensitivity: limited / personal / financial", which sets the ASVS level (L1 by default for a new product with limited sensitive data; L2 when personal or financial data is in scope). ASVS's "documented security decisions" (authorization rules, rate limits, remediation time frames) fit as a short security section of the first spec.
- **(b) Stack and scaffold:** a factory stack pack can ship a **forked ASVS L1 checklist** (traceable IDs, irrelevant chapters dropped, as ASVS recommends) as a `security-baseline` skill. Buying auth from an identity provider covers most of the 28 auth/session/token/OAuth L1 items in one decision; the scaffold then only has to cover headers (HSTS, cookies, CORS), authorization checks at the server, upload handling, no secrets in URLs and no `.git` in the image.
- **(c) First deploy and handover:** the L1 checklist becomes a check in the first production-readiness PR, and later a standing verify step in normal lanes. Backups are explicitly outside ASVS, so the deploy baseline must cover them separately (see S-386). Raising the level (L1 to L2) is a human decision recorded in policy, not something the factory infers.
