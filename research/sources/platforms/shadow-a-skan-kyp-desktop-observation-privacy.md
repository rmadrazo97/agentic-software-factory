# Continuous desktop observation for AI agents: Skan AI (Agentic Operating Procedures, PRISM, privacy-first guide) and KYP.ai (private-by-design process intelligence)

> **Source record**
> - **ID:** S-549
> - **Author / org:** Skan AI (blog posts by Aman Rangrass, CRO, and unsigned company posts); KYP.ai (company blog)
> - **Type:** platform / vendor articles (two vendors, read together)
> - **Date:** Skan "Why AI Agents Need More Than Standard Procedures" 2026-05-19; Skan "Privacy-First AI Process Observation" 2026-07-10; Skan "Skan PRISM" 2024-01-18; KYP.ai "Privacy in Process Intelligence Software" 2026-07-24
> - **URL:** https://www.skan.ai/blogs/from-sops-to-aops-agentic-operating-playbook · https://www.skan.ai/blogs/privacy-first-ai-process-observation-implementation · https://skan.ai/blogs/skan-prism-privacy-and-information-security-at-the-forefront · https://kyp.ai/privacy-in-process-intelligence-software-why-private-by-design-wins/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: all four pages read in full, but they are vendor marketing with no technical documentation behind them; no public product docs found. Celonis Task Mining documentation (docs.celonis.com) was also sought but requires sign-in and was not read
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (copyrighted)

## Summary
Skan and KYP.ai are the vendors that now sell **always-on desktop observation as the context source for AI agents**, the closest commercial match to the owner's "shadowing" concept. Skan argues that written SOPs describe an ideal and that agents need an **"Agentic Operating Procedure" (AOP)** built from observed work: steps, variations, decisions, exceptions and the *intent* behind odd-looking moves, kept current by continuous observation. Its headline example: one ~10-minute, 40-action claims task showed **365 distinct variations across 125 operators**. Both vendors make privacy architectural: **redact and pseudonymise on the device or an on-premises gateway before anything leaves**, allowlist in-scope apps, keep raw screenshots inside the client's network, send only metadata to the cloud, and involve the data protection officer and works council in a pilot first. All numbers are vendor claims. It matters to us because it shows where the market is heading (observation → agent context) and gives a concrete privacy architecture we can require of any recording input.

## Detailed notes

### Skan: from SOPs to Agentic Operating Procedures (2026-05-19)
- Claim: most enterprises assume their SOPs plus interviews are a good base for agents; the author predicts this will make most agent projects fail.
- SOPs are a snapshot of the intended process; they miss judgement calls (opening a spreadsheet for a calculation the system cannot do), drift with every system change, and miss the different ways a team really works.
- A person given an SOP fills gaps by asking colleagues and building intuition; an agent given only an SOP is like a new hire who never watched the job and fails at the first exception.
- **AOP:** a "living" representation of every step, variation, intent and decision, captured on the desktop. Built by a lightweight sensor observing all applications (legacy, web, Excel, email), then a **"Context Graph of Work"**: attributes (data used), screens, steps, business rules (why), and users (human and agent).
- Example: group disability claims, eligibility and "mark-up"; 125 operators, 365 variations of one ~10-minute, 40-action task. Some variations are workarounds, some are top performers' habits.
- **Intent** is the key addition: an agent that does not know *why* an operator switched to Excel will copy the workaround blindly, skip it, or fail.
- AOPs are continuously refreshed; agent executions feed back into the model ("observe, distil, act, improve").

### Skan: privacy-first observation guide (2026-07-10)
- Privacy must be an architectural decision, not configuration added later.
- Seven steps: (1) classify every captured element (PII, sensitive operational, non-sensitive metadata); (2) **pixel-level redaction at the desktop agent before data leaves the endpoint**, raw screenshots never leave the customer environment, only anonymised metadata goes to analytics; (3) **pseudonymise employee identifiers at capture**, not during processing; (4) least-privilege roles (analysts see aggregates, not individual records; compliance gets logged, time-limited access); (5) document the GDPR lawful basis and update the record of processing; (6) **pilot** on a small representative group, then a formal DPO review (Allianz Munich cited as reaching full works council approval this way); (7) policy-as-code: redaction rules, retention and access in versioned configuration with audit logs.
- Pseudonymisation vs anonymisation: pseudonymised data is still personal data under GDPR; true anonymisation of observation data is hard because **behavioural patterns can re-identify people in small teams**. Default: pseudonymise, guard the mapping table.
- Vendor claims: event-log mining sees roughly 15 to 20% of work; desktop observation sees all of it, with first insight in weeks. Case figures (e.g. $28M savings across 26,000 agents at a health insurer) are self-reported.

### Skan PRISM (2024-01-18)
- An on-premises **gateway server** (customer hardware, Docker image) that receives the screen feeds from the desktop capture agent, **redacts at pixel level irrecoverably**, can anonymise to delink performance from named people (on client request), keeps core data inside the firewall and sends **only metadata** to Skan's cloud, where models build the process model with all variants.

### KYP.ai: private-by-design (2026-07-24)
- Risks named: sensitive data in captured content (email subjects, fields, screens); **trace and case disclosure** (a workflow map can reveal one person's behaviour or one customer interaction); **re-identification** by combining anonymised data sets.
- Mechanisms: anonymisation/pseudonymisation, granular configuration of what is captured, role-based access to outputs, defined retention. The deciding factor is **where** they apply: on the workstation before data leaves, versus in the cloud after upload ("privacy-by-design vs privacy-by-cleanup").
- "Private by design" does not mean no visual capture; capture is configurable.
- Positions its product as producing "ready-to-execute agent code with structured business context" from observed work. Vendor claims: insight in about three weeks; Qatar Airways reached ROI in two months.

## Key quotes
1. (Skan, AOP) "SOPs are what organizations want their processes to look like. What actually happens on the desktop is something else entirely."
2. (Skan, AOP) "across 125 operators, Skan observed 365 distinct process variations for the same workflow"
3. (Skan, privacy guide) "Pseudonymization applied upstream means that every downstream system works only with tokenized identifiers."
4. (Skan, privacy guide) "Behavioral patterns can themselves be re-identifying, particularly in small teams or specialized roles."
5. (KYP.ai) "The key question to ask any vendor is when anonymisation happens: before data leaves the device, or after it reaches the cloud."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding: authors become pseudonyms before any model call; no named mode ("employee profiling") | Pseudonymise at capture; anonymise only after a privacy review; behaviour can re-identify people in small teams | ✅ supports; adds the small-team re-identification caveat |
| Security: credentials and customer data stay out of the sandbox; fail closed | Redact at the endpoint or an on-prem gateway; raw screenshots never leave the client network | ✅ same principle applied to recordings |
| Values 9 (the client owns it) | PRISM: data stays on customer hardware; client owns the data | ✅ consistent |

## Relevance to our framework
- **Planes:** intake, governance and security, control (context).
- **What it adds to shadowing (Q33):** (1) the market thesis that **observed work, including variations and intent, is the context agents lack**; (2) a privacy architecture for recordings: **redact and pseudonymise before leaving the device, allowlist apps, pilot with DPO and works council, policy as versioned config**; (3) a warning sign: continuous, organisation-wide observation is surveillance-shaped and needs works council approval in Europe.
- **What fails or is unproven:** no public accuracy numbers; "every variation" is a lot of noise for an agent (365 variants of one task); intent is inferred, not stated, unless someone narrates or annotates.
- **(a) Pattern:** capture-time redaction and pseudonymisation, app allowlist, raw media kept in the client's environment, only derived text crosses to the model; and "intent per step" as a required part of the learned procedure.
- **(b) Lightest adoption:** no continuous sensor. Shadowing is **opt-in, per task, started by the person being shadowed**; recordings live in the client's storage (their repo or drive), are redacted by the recording tool before upload, and the skill's draft must state the **why** of each non-obvious step (asked of the person in the pull request when the trace cannot show it). The allowlist and retention live in the existing `dataBoundaries` policy rather than new fields, if they fit.
- **(c) Values:** serves *safe by structure* (redaction before the model, not a prompt), *the client owns it*. Strains *thin by default* if we built a capture agent or gateway; we should not, and *everyone builds* is better served by a person-initiated recording than by passive monitoring.
