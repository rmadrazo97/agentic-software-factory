# Presidio: PII identification and anonymization SDK (README, project transition, Anonymizer docs, and the LiteLLM and "Data Protection toolkit for OpenAI" samples for masking LLM calls)

> **Source record**
> - **ID:** S-332
> - **Author / org:** Presidio (originally Microsoft; now a community-governed project under the Data Privacy Stack GitHub organization)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** unknown for the docs; latest release in CHANGELOG 2.2.366 (2026-10-27); repository HEAD cloned 2026-11-29
> - **URL:** https://github.com/microsoft/presidio (redirects to https://github.com/data-privacy-stack/presidio); docs read from the repo: `README.MD`, `docs/project_transition.md`, `docs/anonymizer/index.md`, `docs/samples/docker/litellm.md`, `docs/samples/deployments/openai-anonymaztion-and-deanonymaztion-best-practices/index.md`, `docs/community.md`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the listed files read in full (code samples skimmed; the external LiteLLM docs page was not read)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only, with short quotes (license: MIT)

## Summary
Presidio is an open-source SDK that detects PII in text and images (named-entity recognition, regular expressions, rules and checksums, with context, in several languages) and replaces it using operators such as replace, mask, redact, hash or encrypt. A deanonymizer can reverse reversible operators (e.g. decrypt). The documented LLM pattern is a proxy or middleware that masks PII in the prompt ("my name is [PERSON]"), sends the masked text to the model, and maps placeholders back in the response for the user, so the model provider never sees the raw values. Presidio itself warns that automated detection gives no guarantee of finding all PII. It has since moved from Microsoft to an independent, community-governed project (transition date not stated in the files read), still MIT-licensed.

## Detailed notes

### What it is (README)
- Identification and anonymization modules for entities such as credit card numbers, names, locations, social security numbers, crypto wallets, phone numbers and financial data.
- Predefined or custom recognizers; can call external PII detection models; runs from Python or PySpark, Docker or Kubernetes; image redaction including DICOM.
- Goals include supporting "both fully automated and semi-automated PII de-identification flows".
- Warning: detection is automated, so it cannot guarantee finding all sensitive information; other protections are needed.

### Project transition
- Completed transition from a Microsoft-owned project to the Data Privacy Stack organization; still MIT; maintained by community contributors with a Technical Steering Committee; Docker images now on GitHub Container Registry.

### Anonymizer
- Anonymizers replace detected entities via operators (replace, mask, redact, encrypt, and others); deanonymizers revert reversible ones (e.g. decrypt with the key). Available as a Python library or an HTTP service (`/anonymize`, `/deanonymize`).

### LLM samples
- **LiteLLM proxy:** App ↔ LiteLLM proxy with Presidio masking ↔ LLM provider. Masks input to the provider; with `output_parse_pii` the proxy swaps placeholders in the response back to the original values. Masking can be turned off per virtual key or per request; ad-hoc recognizers can be added.
- **Data Protection toolkit for OpenAI ("Invisio"):** a session-scoped anonymization context so the same PII value always maps to the same placeholder within a session, stored in Redis, enabling de-anonymization of the model's answer.
- **Community integrations listed:** LangChain and LlamaIndex (reversible anonymization), LiteLLM, Guardrails AI, LLM Guard, Dataiku LLM Mesh.

## Key quotes
1. README: "there is no guarantee that Presidio will find all sensitive information. Consequently, additional systems and protections should be employed."
2. Toolkit sample: the approach "ensures that the LLM never has access to actual PII, while still facilitating meaningful conversations."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q27 brief: keep PII out before model calls | A standard, MIT-licensed way to mask PII before the provider sees it exists and is widely integrated, but detection is best-effort | ⚠️ refines: redaction reduces, not eliminates, PII exposure |

## Relevance to our framework
- **(a) Signals entering as requests:** put a **redaction step at the intake boundary**: ticket text, transcripts and notes pass through a Presidio-style masker (or an LLM gateway with it enabled) before any factory model sees them. Use consistent placeholders per customer ("[PERSON_1]") so meaning survives.
- **(b) Dedupe and evidence:** the request keeps masked quotes plus a **link to the original** in the support or CRM system (which keeps the access control); the factory stores no raw PII. Clustering runs on masked text.
- **(c) Tracing and closing the loop:** the customer identity needed to notify the requester stays in the support tool (S-328, S-329), keyed by the link, so the factory only needs to update the tracker item; it never needs the customer's email address.
