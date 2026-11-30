# Vendor Security Alliance Questionnaire 2027 (CORE and FULL) (+ CSA "CAIQ-Lite: The Lighter-weight Security Assessment Option" and CSA STAR Self-Assessment page)

> **Source record**
> - **ID:** S-436
> - **Author / org:** Vendor Security Alliance (VSA, non-profit coalition; member logos include Airbnb, Atlassian, Docker, Dropbox, Uber, Palantir, Square); Cloud Security Alliance (John DiMaria interviewing Nick Sorenson, Whistic)
> - **Type:** platform/repository (standard questionnaire publishers' pages)
> - **Date:** VSA 2027 editions page undated (first VSA questionnaire released 2016-10-01 per the page); CSA CAIQ-Lite article 2022-01-22; CSA STAR Self-Assessment page undated
> - **URL:** https://www.vendorsecurityalliance.org/ (+ https://cloudsecurityalliance.org/articles/caiq-lite-the-lighter-weight-security-assessment-option, https://cloudsecurityalliance.org/star/self-assessment/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 VSA homepage HTML read in full (curl, text extracted); the questionnaire workbooks themselves were **not** read because download needs registration with a personal work email. CSA pages read through a summarising fetcher. The Shared Assessments SIG Lite was not read (licensed product); SIG Lite question counts seen only in vendor blogs (about 125 to 150) and are not recorded as fact.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes only (copyrighted; the VSA licence allows only unmodified copies for assessing your own security or your direct vendors and explicitly prohibits use "in connection with a security consulting or hosted vendor management service")

## Summary
The two free, standard questionnaires a small vendor is most likely to be handed (or can pre-fill and send unprompted) are the VSA questionnaire and CSA's CAIQ family. The VSA's new 2027 editions are "rebuilt for AI, resilience and privacy": CORE has at most 122 questions (13 on AI), FULL at most 278 (39 on AI), across 21 sections, with three new AI sections asking whether customer data trains any model, how AI is governed, and how AI features resist prompt injection and over-permissioned agents. A new section covers sub-processors, fourth parties and exit. Every CORE question appears word for word in FULL, and scoping questions switch off sections that don't apply. CSA's CAIQ-Lite (73 questions versus 295 in the then-current CAIQ, per the 2022 article) is the lighter CSA option, and CSA argues a cloud vendor should self-publish a CAIQ to the public STAR Registry (STAR Level 1, a self-assessment) before answering any questionnaire. STAR for AI Level 1 uses an AI-CAIQ in the same way (see S-361).

## Detailed notes
**VSA 2027 at a glance (homepage)**
- Two editions, one question bank. CORE: "the essentials", for lower-risk services or a first pass; at most 122 questions; covers security, AI and privacy. FULL: for services handling sensitive data or critical operations; at most 278 questions; deeper coverage including software supply chain and AI security.
- 21 sections in both: Service Overview & Scoping; Data Inventory; Governance, Policies & Personnel; Identity & Access Management; Data Protection & Cryptography; Infrastructure, Cloud & Tenant Isolation; Vulnerability Management & Security Testing; Secure Development & Software Supply Chain; Detection, Incident Response & Notification; Resilience (new); Sub-processors, Fourth Parties & Exit (new); Customer-Facing Application Controls; AI: Customer Data & Training (new); AI: Governance (new); AI: Security (new); Privacy: Global Baseline; Privacy: EU/EEA/UK; Privacy: United States; Privacy: Philippines (new); Privacy: India (new); Assurance & Track Record.
- AI question counts: 13 in CORE, 39 in FULL. Privacy: four regions; vendors only see the regions that apply.
- What's new: (01) AI and your data; (02) resilience with recovery objectives, immutable backups, restore testing and ransomware recovery; (03) privacy in four regions; (04) sub-processor lists and change notice, fourth-party visibility, data return and deletion at contract end; (05) identity, cloud, supply chain and incident-notification questions rewritten, outdated items such as Privacy Shield retired; (06) Excel workbook with dropdowns and progress tracking plus a web questionnaire that keeps answers in the vendor's browser until saved.
- Scoring: "Reviewer weights included as guidance, with no automated score."
- Access: free for evaluating your own security and your direct vendors; registration required; personal download links last 14 days. The registration form asks whether you will "Assess our vendors" or "Answer it as a vendor".
- Licence: unmodified copies only, for (a) evaluating your own security processes and your direct vendors, or (b) feedback; all other uses prohibited, explicitly including use with a security consulting or hosted vendor-management service.

**CSA CAIQ-Lite (article, 2022-01-22)**
- CAIQ had 295 questions; CAIQ-Lite 73, covering all 16 original control domains. Derived from CSA research, Whistic customer feedback and a panel of 600+ IT security professionals who identified the most relevant questions.
- CSA's position: a cloud vendor should self-publish to the STAR Registry and align with CAIQ before responding to questionnaires; self-publishing is expected to become a buyer norm.
- The article does not say whether CAIQ-Lite is aligned to CCM v4. (Vendor blogs give 124 questions for a v4-era Lite; not verified here.)

**CSA STAR Self-Assessment page**
- STAR Level 1 = self-assessment; the CAIQ is the submitted artifact for Level 1 and supports Level 2. For STAR for AI, the AI-CAIQ is the artifact for Level 1 and Level 2.
- Optional "Valid-AI-ted" automated scoring adds a badge (fee not stated on the page read).
- Registry entries are public: listing, level, badges and submitted artifacts are published.

## Key quotes
- VSA: "The vendor security questionnaire, rebuilt for AI, resilience and privacy." (homepage hero)
- VSA: "Every CORE question appears word for word in FULL, so a vendor who has answered CORE can carry those answers straight into FULL." (Two editions)
- VSA: "Three new sections ask whether customer data trains any model, how AI is governed, and how AI features are secured against prompt injection and over-permissioned agents." (What's new, 01)
- CSA: "It makes no sense to respond to a questionnaire without first self-publishing to STAR and aligning with CSA CAIQ." (Sorenson, CAIQ-Lite article)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-361: STAR for AI Level 1 is a published AI-CAIQ self-assessment, not a certification | STAR Self-Assessment page: AI-CAIQ is the submitted artifact for STAR for AI Level 1 and Level 2; listings and artifacts are public | ✅ confirmed |
| docs/security Compliance: the client sheet covers provider terms, AI Act role and contract terms | Standard questionnaires now also ask about AI training on customer data, AI governance, prompt injection, over-permissioned agents, sub-processors and exit | ⚠️ sheet is narrower than what a VSA CORE will ask |

## Relevance to our framework
- **(a) Pattern:** answer one free, standard questionnaire once, publish it, and send it instead of filling each buyer's custom form ("pre-filled CORE + public self-assessment"). The VSA 2027 CORE (122 questions max, 13 AI) is the closest fit to a tiny vendor running agents on client code, because its new AI sections ask exactly what buyers worry about: training on their code, agent permissions and prompt injection.
- **(b) Lightest adoption:** the consulting kit keeps one completed VSA CORE 2027 (answered as a vendor, which the licence allows) and one CAIQ-Lite, refreshed yearly; most answers point at structural facts the factory already has (credentials outside the sandbox, egress rules, digest-pinned tools, provider plan pinned per run, `.factory/` in the client's git). Caveat: the VSA licence forbids using the questionnaire "in connection with a security consulting" service, so we must not ship VSA files as part of our consulting kit for clients to assess *their* vendors; we only answer it about ourselves. Optional: a free STAR Level 1 (and STAR for AI Level 1) registry listing as a public, linkable artifact.
- **(c) Values:** serves *borrow proven parts* (standard questionnaires, no custom format) and *protect human attention* (one answer set instead of per-buyer forms); *safe by structure* makes the AI-security answers checkable rather than promises. Strains *thin by default* only a little (a yearly refresh). Mild tension with *the client owns it*: VSA's licence restricts redistribution, so the template cannot live in the client's kit.
