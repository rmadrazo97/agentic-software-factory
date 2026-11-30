# Evals from your own traffic: OpenAI "Evaluation best practices" + Langfuse "Datasets" and "Experiments via SDK"

> **Source record**
> - **ID:** S-389
> - **Author / org:** OpenAI (API docs); Langfuse (product docs)
> - **Type:** platform/repository (official documentation)
> - **Date:** living documents; read 2026-11-29
> - **URL:** https://developers.openai.com/api/docs/guides/evaluation-best-practices · https://langfuse.com/docs/evaluation/experiments/overview (served the "Datasets" page) · https://langfuse.com/docs/evaluation/experiments/experiments-via-sdk
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (pages read through a fetch tool that returned structured summaries and short verbatim segments; Langfuse's separate "Compare experiments" and CI/CD guides were not read)
> - **Cited in:** —
> - **Agenda:** Q21
> - **Content policy:** notes only (copyrighted; Langfuse core is MIT-licensed code but the docs are not reproduced here)

## Summary
OpenAI's guide frames evals as the substitute for unit tests in non-deterministic systems: set success criteria, build a dataset that mirrors production (logs, historical data, edge and adversarial cases), pick metrics and graders, run and compare across versions, and keep evaluating on every change. It adds architecture-specific checks for agents (tool selection, argument precision) and multi-agent systems (handoff accuracy). The guide does not talk about model upgrades or snapshots explicitly. Langfuse supplies the plumbing for the same loop: versioned datasets that can be filled by promoting real production traces, and SDK "experiments" that run a task function over a dataset with item-level and run-level evaluators, with runs compared side by side in the UI. Together they describe "replay your own past work as a private benchmark" with off-the-shelf open-source tooling.

## Detailed notes

### OpenAI: Evaluation best practices
- Premise: generative output varies, so classic tests are insufficient; evals measure accuracy, performance and reliability.
- Process: (1) define success criteria, (2) collect a dataset (synthetic, expert-written, purchased, human-labelled, production, historical), (3) define metrics and thresholds, (4) run and compare across versions, (5) evaluate continuously: on every change, watch for new failure modes, grow the set.
- Log from day one so logs can be mined for eval cases; datasets should match production traffic and cover typical, edge and adversarial cases.
- By architecture: single calls (instruction following, functional correctness); workflows (evaluate each step); single agents (add tool-selection and argument-precision tests); multi-agent (add handoff accuracy; adopt multi-agent only if evals justify it).
- Graders: metric-based (fast, may miss nuance), human (best, slow), LLM-as-judge (scalable; watch position and verbosity bias; validate against human labels).
- Anti-patterns: generic academic metrics only, datasets unlike production, judging by impression ("it seems to work"), ignoring human feedback when calibrating.
- Not covered on this page: model snapshot pinning or upgrade procedures (checked explicitly).

### Langfuse: Datasets
- Dataset = inputs plus optional expected outputs and metadata; names unique per project, folders via slashes.
- Items can be added by SDK, UI, CSV import, or by **promoting production traces/observations** (single or in batch from the Observations table, with field mapping and optional schema validation).
- **Versioning:** every add/update/delete/archive creates a new dataset version; reads default to latest, but experiments can be pinned to a past timestamp. Archived items drop out of future runs.

### Langfuse: Experiments via SDK
- An experiment loops a task function (your app or prompt) over a dataset (local or hosted); the runner traces each item automatically.
- Item-level evaluators score each output; run-level evaluators compute aggregate metrics.
- Runs from local or hosted data show up under Experiments in the UI for comparison; a separate guide covers CI/CD use to catch regressions (not read).
- Experiments can also be triggered from the UI via webhook.

## Key quotes
1. "Log as you develop so you can mine your logs for good eval cases." (OpenAI)
2. "Evaluation is a continuous process." (OpenAI)
3. "Create test cases for your application with real production traces" (Langfuse, Datasets)
4. "By default, fetching a dataset returns its latest version." (Langfuse, Experiments via SDK)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q21: evaluate candidate models on the factory's own work | OpenAI: build datasets from production logs and compare across versions; Langfuse: promote traces into versioned datasets and run experiments | ✅ confirmed (method), no model-upgrade wording in OpenAI guide |
| S-363 to S-367 (Langfuse already chosen for telemetry) | The same Langfuse instance provides datasets and experiments | ✅ consistent |

## Relevance to our framework
- **Replay as private benchmark:** the factory already sends agent traces to Langfuse (S-363, S-366). Promoting finished runs (task spec + repo commit + accepted diff/tests) into a versioned dataset gives a per-client "replay set" with no new system.
- **Pin the dataset version** used for an upgrade decision (timestamp) so old and candidate runs are compared on identical items, and freeze it before looking at the candidate.
- **Agent-specific graders:** beyond "tests pass", score tool selection and handoffs (OpenAI's agent and multi-agent checks), since harness changes mostly show up there.
- **Light for solo/SMB:** a local dataset (JSONL of past tasks) plus the SDK experiment runner is enough; hosted datasets and UI comparison are optional.
