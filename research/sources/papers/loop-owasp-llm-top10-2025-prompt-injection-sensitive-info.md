# OWASP Top 10 for LLM Applications 2025: LLM01:2025 Prompt Injection and LLM02:2025 Sensitive Information Disclosure

> **Source record**
> - **ID:** S-331
> - **Author / org:** OWASP GenAI Security Project (OWASP Top 10 for LLM Applications)
> - **Type:** paper (industry standard / risk list) (folder: `papers/`)
> - **Date:** 2025 edition (pages marked 2025)
> - **URL:** https://genai.owasp.org/llmrisk/llm01-prompt-injection/ ; https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of both risk pages read (reference links not followed)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (license of the pages not checked; treated as copyrighted)

## Summary
The 2025 OWASP LLM Top 10 ranks prompt injection first and sensitive information disclosure second. LLM01 distinguishes direct injection (the user's own prompt) from **indirect** injection (instructions hidden in external content the model reads, such as web pages, files, documents or emails) and states that no fool-proof prevention is known, so mitigations aim to limit impact: least privilege, human approval for high-risk actions, segregating and labelling untrusted content, deterministic output validation and adversarial testing. LLM02 covers leaks of PII, credentials and confidential business data, and recommends scrubbing or masking PII before processing, tokenization and pattern-based redaction, least-privilege data access, and clear retention policies, while noting that system-prompt restrictions can be bypassed by injection.

## Detailed notes

### LLM01:2025 Prompt Injection
- Definition: user prompts alter the model's behaviour or output in unintended ways; inputs can be invisible to humans; RAG and fine-tuning do not fully prevent it. Jailbreaking is a form of it.
- Direct vs indirect; either can be intentional or accidental. Multimodal variants hide instructions in images.
- Impacts: sensitive data disclosure, system prompt exposure, manipulated output, unauthorized use of functions, arbitrary commands in connected systems, corrupted decisions. Severity grows with the model's agency.
- Scenarios relevant to customer text: #1 a support chatbot told to ignore its guidelines, query private data stores and send emails; #2 a summarized web page with hidden instructions that exfiltrates the conversation via an image URL; #4 a poisoned document in a RAG store; #5 an LLM email assistant exploited (CVE-2024-5184); #6 a résumé with instructions split across sections; #9 multilingual or encoded payloads (Base64, emoji) to evade filters.
- Mitigations: (1) constrain model behaviour in the system prompt; (2) define and validate output formats with deterministic code, ask for source citations; (3) filter inputs and outputs (semantic and string filters); (4) least privilege, privileged functions handled in code, the app's own API tokens; (5) human approval for high-risk actions; (6) segregate and clearly label external content; (7) adversarial testing that treats the model as an untrusted user.

### LLM02:2025 Sensitive Information Disclosure
- Covers personal data, financial and health records, confidential business data, credentials, legal documents, and proprietary model details.
- Examples: PII leakage, proprietary algorithm exposure, sensitive business data in responses. Scenarios include one user receiving another user's personal data through inadequate sanitization.
- Mitigations: scrub or mask sensitive content (including PII) before training or processing; strict input validation; least-privilege data access and limited access to external data sources; federated learning and differential privacy; user education, retention and deletion policies, opt-out from training; secure configuration (limit viewing or overriding system settings); homomorphic encryption; "tokenization and pattern-based redaction" before processing.
- Limitation stated: restrictions in the system prompt on what data may be returned may not be honoured and can be bypassed through prompt injection.

## Key quotes
1. LLM01: "Indirect prompt injections occur when an LLM accepts input from external sources, such as websites or files."
2. LLM01: "it is unclear if there are fool-proof methods of prevention for prompt injection"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q27 brief: keep PII and prompt injection out of customer signals entering the factory | OWASP says injection cannot be fully kept out, only contained; PII can be reduced by masking/redaction before processing but prompt-level data rules are bypassable | ⚠️ refines: "keep out" should read "redact PII, contain injection" |

## Relevance to our framework
- **(a) Signals entering as requests:** treat every customer signal as indirect-injection input. Pattern: **redact PII first, then have a tool-less model extract a fixed schema** (title, problem, quotes, source link, customer ID), validated by deterministic code (mitigations 2 and 6); the raw text never reaches a session with write tools.
- **(b) Dedupe and evidence:** evidence quotes are copied verbatim from the source and kept as labelled, quoted data in the request, never merged into agent instructions; links point to the original ticket or recording, which stays in its system of record (least privilege).
- **(c) Tracing and closing the loop:** the customer notification is a high-risk outbound action (mitigation 5): use a fixed template filled from trusted fields (release, version, link) or a human approval, not free generation from ticket text.
