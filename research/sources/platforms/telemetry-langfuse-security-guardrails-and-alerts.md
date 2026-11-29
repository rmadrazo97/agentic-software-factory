# Langfuse LLM Security & Guardrails (monitoring guardrails with traces and scores), Observation Types (`guardrail`), and Alerts (threshold alerts with Slack, PagerDuty, webhook and GitHub Actions automations)

> **Source record**
> - **ID:** S-367
> - **Author / org:** Langfuse documentation
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** living documents; current as retrieved (Alerts require Langfuse v4+ when self-hosted)
> - **URL:** https://langfuse.com/docs/security-and-guardrails ; https://langfuse.com/docs/observability/features/observation-types ; https://langfuse.com/docs/observability/features/alerts (read as Markdown by appending `.md`); docs semantic search at https://langfuse.com/api/search-docs was used to locate them
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ Security & Guardrails page read in full including the video transcript and FAQ; Alerts page read through the automations section; Observation Types page read for the type definitions only. The linked security cookbook notebook and the AI Gateway guardrails pages were not read
> - **Cited in:** —
> - **Agenda:** Q28, D6
> - **Content policy:** notes plus short quotes (docs are copyrighted)

## Summary
Langfuse's security guidance is about **LLM application security** (prompt injection, PII leakage, harmful topics), not infrastructure or agent-compromise detection. Its model is two layers: run-time security libraries (LLM Guard, Prompt Armor, NeMo Guardrails, Azure AI Content Safety, Lakera) block or redact, and Langfuse is used **ex post** to trace each check, record risk scores, evaluate how well the checks work (annotation and LLM-as-a-judge) and track their latency cost. Langfuse has a dedicated `guardrail` observation type and threshold **Alerts** on observation metrics or numeric, categorical or boolean scores, routed to Slack, PagerDuty, an HMAC-signed webhook or a GitHub Actions dispatch. There is no built-in anomaly detection (alerts are static thresholds over a window) and no guidance on detecting a compromised agent or on using traces as a security audit log; the docs themselves say no single approach to prompt injection is fully effective.

## Detailed notes

### Security & Guardrails page
- Risks named: prompt injection, PII leakage, harmful prompts; Langfuse can "monitor and protect against these security risks, and investigate incidents when they occur".
- Run-time measures (by external libraries): block harmful prompts before the model; redact PII before the model and un-redact in the response; evaluate prompts and completions for toxicity, relevance or sensitive material and block if needed.
- Monitoring with Langfuse: (1) manually inspect traces to investigate security issues; (2) monitor security scores over time in dashboards; (3) validate security checks with scores, by comparing tool verdicts with human annotations on a share of production traces, or with asynchronous LLM-as-a-judge evaluators that scan traces for toxicity or sensitivity; (4) track the latency of security checks.
- Video walkthrough: an LLM Guard topic scanner blocks a violent topic and logs an "input violence" score; Anonymize/Deanonymize redact names in a court transcript; LLM Guard's PromptInjection scanner **misses** a role-play jailbreak that Lakera Guard blocks; each step is visible as a trace. The point made: traces show where security tools fail.
- Example code decorates each scanner step with `@observe()` so each check is its own observation with its risk score.
- FAQ on prompt injection: layered defence (guardrail library, separation of system instructions and user input, tracing to monitor attempts, automated evaluations); "No single approach is 100% effective". FAQ on production monitoring: trace every request through the guardrail pipeline, LLM-as-a-judge scores for toxicity, PII leakage and injection, dashboards, annotation queues for human review, latency tracking.

### Observation types
- `guardrail` is defined as "a component that protects against malicious content or jailbreaks". Other types: `agent`, `tool`, `chain`, `retriever`, `evaluator`, `embedding`, `generation`, `span`, `event`. Agent-framework integrations set types automatically; over OTLP the attribute is `langfuse.observation.type` (S-363).

### Alerts
- Available on all Cloud plans (2/20/50/100 alerts per org by plan) and self-hosted v4+ without a limit.
- Definition: data source (`Observations`, `Scores (numeric)`, `Scores (categorical)`, `Scores (boolean)`), metric (aggregation + measure, e.g. count, avg latency, p95 cost), filters (model, tags, user ID, environment, boolean value, …), operator and alert/warning thresholds, evaluation window (e.g. 1 hour, 1 day, 1 week).
- Boolean scores: the average is the share of `true`, so alerts can fire on rates such as policy-check passes or detected hallucinations; custom error signals can be recorded as scores and alerted on.
- No-data handling (treat as 0, OK, notify NO_DATA, silence, keep previous) and optional renotify every N minutes. States: UNKNOWN, OK, WARNING, ALERT, NO_DATA, PAUSED; notifications on breach and recovery.
- Automations (Admin/Owner to create; Members can attach): Slack, PagerDuty (resolves on recovery), **Webhook** (HMAC-signed JSON POST), **GitHub Actions** (`workflow_dispatch`). After 5 consecutive delivery failures the automation's trigger is disabled automatically.

### What the docs do not cover (searched)
- Searching the docs for security monitoring, prompt-injection detection and anomaly detection returned only the Security & Guardrails page and the Alerts page. No page describes statistical or ML anomaly detection, detection of a compromised agent, cross-agent propagation of injected instructions, or SIEM export of security events. The closest related controls are elsewhere: read-access audit logs (EE, S-364) and the coding-agent guide's statement that hook-based tracing is telemetry, not enforcement (S-366).

## Key quotes
1. "Langfuse can be used to monitor and protect against these security risks, and investigate incidents when they occur." (Security & Guardrails, intro)
2. "Langfuse for the ex-post evaluation of the effectiveness of these measures" (How does LLM Security work?)
3. "No single approach is 100% effective, so a defense-in-depth strategy with monitoring is recommended." (FAQ, prompt injection)
4. "`guardrail` is a component that protects against malicious content or jailbreaks." (Observation Types)
5. "After **5 consecutive delivery failures**, Langfuse automatically disables the automation's trigger." (Alerts, Automations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-034: the agent improver sweeps for telemetry anomalies with sample thresholds (e.g. p95 latency, cost spikes, repeated tool calls) | Langfuse Alerts are static thresholds over a window on observation metrics or scores; "anomaly" detection beyond thresholds is left to the sweeping agent or external tools | ✅ consistent; no built-in anomaly model |
| Q28 framing: traces could serve security monitoring of compromised agents | Langfuse's guidance covers guardrail effectiveness for LLM apps only; nothing on compromised agents, cross-agent injection or memory poisoning | ❌ not in source |

## Relevance to our framework
- **(a) Preventing or containing compromise.** Langfuse is a **detective and forensic** layer, not a preventive one: blocking must happen in the harness, policy engine or egress proxy (as Langfuse itself says for guardrails and gateways). Pattern to adopt: every enforcement point in the factory (egress proxy deny, policy guardrail on an always-human path, secret-scan hit, tool-permission denial, injection scanner on fetched content) emits its own `guardrail` observation with `level=WARNING|ERROR`, a security tag, and a **boolean score** (e.g. `security.blocked`), written by the service, not the agent.
- **(b) Limiting blast radius.** Langfuse Alerts on those scores (e.g. any `security.blocked = true` in production over 1 hour, filtered by environment or tag) can fire an HMAC-signed webhook or a GitHub Actions `workflow_dispatch` that pauses the run, revokes the run's tokens or quarantines the agent's memory writes. Note that automations disable themselves after 5 delivery failures, so the factory must monitor the monitor (a NO_DATA alert or a heartbeat).
- **(c) Keeping it light.** No SIEM is needed for solo/SMB clients: OTel spans + Langfuse scores + one alert + one webhook. Anomaly detection, if wanted, can be the S-034 pattern: a scheduled agent with a Viewer key sweeps the last 24 h of traces for unusual tool calls, egress attempts or repeated denials and reports them, with no auto-remediation.
