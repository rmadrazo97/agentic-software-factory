# OpenTelemetry GenAI semantic conventions: "Semantic Conventions for GenAI agent and framework spans" (create_agent, invoke_agent client/internal, invoke_workflow, plan, execute_tool) and `gen_ai.conversation.id` — now in the separate `semantic-conventions-genai` repository

> **Source record**
> - **ID:** S-601
> - **Author / org:** OpenTelemetry (GenAI SIG)
> - **Type:** platform/repository (specification)
> - **Date:** living spec; repository last commit 2026-11-25; all conventions read are **Development** status
> - **URL:** https://github.com/open-telemetry/semantic-conventions-genai (README, LICENSE, docs/gen-ai/gen-ai-agent-spans.md, docs/registry/attributes/gen-ai.md) ; old location https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-agent-spans/ (now a "page has moved" notice)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: read the README, the agent-spans page structure, the create-agent, invoke-agent-internal and plan span definitions, and the `gen_ai.conversation.id` registry entry; not read: execute-tool details, metrics, MCP and provider pages, the reference implementations.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** full identifiers and short excerpts; the repository is Apache-2.0

## Summary
The vendor-neutral way to make many agent sessions comparable in one backend is OpenTelemetry's GenAI semantic conventions, which in 2026 moved out of the main semconv repo into **`open-telemetry/semantic-conventions-genai`** (Apache-2.0, generated with Weaver). The agent-spans document defines span types for **creating an agent**, **invoking an agent** (a client span for a remote agent service, an internal span for an in-process agent), **invoking a workflow** (when the application, not the LLM, drives control flow), a **plan** span for an agent's planning/task-decomposition phase, and **execute_tool**. Key attributes are `gen_ai.operation.name` (required), `gen_ai.agent.id`, `gen_ai.agent.name` (must be low-cardinality) and `gen_ai.conversation.id` (a session or thread identifier). **Everything read is marked Development**, i.e. not yet stable; names can still change.

## Detailed notes
- Repository: extends the core OpenTelemetry semantic conventions with GenAI spans, metrics and events for clients, MCP and providers (OpenAI, Anthropic, AWS Bedrock, Azure AI Inference); reference implementations and per-signal compliance reports under `reference/` (scenarios include `claude-agent-sdk`, `openai-agents`, `aws-bedrock-agentcore`, `a2a-python`). Schema URL still "TODO" in the README.
- Agent-spans document status: Development. It "extend[s] and override[s]" the general GenAI span conventions.
- **Create agent span:** `gen_ai.operation.name` SHOULD be `create_agent`; span name `create_agent {gen_ai.agent.name}`; `gen_ai.agent.id` conditionally required (for hosted agents, the provider's stable ID such as a Bedrock agent ARN); `gen_ai.agent.name` conditionally required, low cardinality.
- **Invoke agent internal span:** for an in-process agent, workflow or framework entrypoint. `gen_ai.operation.name` = `invoke_agent` when an LLM drives control flow through tool calls (LangChain `create_agent`, OpenAI Agents `Agent`, CrewAI `Agent`, Microsoft Agent Framework `Agent`, Pydantic AI, ADK `LlmAgent`); `invoke_workflow` when the application defines control flow (LangGraph `StateGraph`, MAF `Workflow`, CrewAI `Crew`, ADK `Workflow`); `invoke_{framework_entrypoint}` otherwise (e.g. `invoke_runner`). Remote agent services use the `gen_ai.client.invoke_agent` span instead. An exception event `gen_ai.invoke_agent.exception` is defined.
- **Plan span:** `gen_ai.operation.name` = `plan`; represents the decision phase before execution; the LLM call that generates the plan is its child, and the tool/task spans it produces are siblings under the same `invoke_agent` span; report only when planning can be reliably distinguished; span kind INTERNAL; name `plan {gen_ai.agent.name}`.
- **Execute tool span:** defined (section present; not read in detail).
- **`gen_ai.conversation.id`** (registry, Development): unique identifier for a conversation (session, thread) used to store and correlate messages; must not be used as a realtime session identifier.

## Key quotes
1. "**Status**: Development" (gen-ai-agent-spans.md, header)
2. "Represents an agent planning or task decomposition phase." (gen-ai-agent-spans.md, Plan span)
3. "The unique identifier for a conversation (session, thread), used to store and correlate messages within this conversation." (registry, `gen_ai.conversation.id`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/telemetry: plain OTel traces, Langfuse default, `session.id` = work-item key [S-363] | GenAI conventions add `gen_ai.conversation.id` for a session/thread and agent/workflow/plan/tool span types, all Development status | ✅ compatible; ⚠️ unstable names, so pin the semconv version |
| Brief: OTel as the vendor-neutral standard for telemetry across sessions | Confirmed: an Apache-2.0 spec with reference scenarios for several vendors' agent SDKs | ✅ confirmed |

## Relevance to our framework
- **(a) Pattern:** one vendor-neutral vocabulary for "a run of an agent" (`invoke_agent`), "the factory's own control flow" (`invoke_workflow`), "the plan step" (`plan`) and "a tool call" (`execute_tool`), keyed by a conversation ID.
- **(b) Lightest adoption:** name the factory's run span `invoke_workflow` with `gen_ai.operation.name`, keep the work-item key in `session.id` (Langfuse) and also set `gen_ai.conversation.id` to it, and nest any harness spans (e.g. Claude Code via `TRACEPARENT`, S-592) beneath. Pin the semconv version in config because the names are still Development.
- **(c) Values:** the textbook case of *borrow proven parts* and *seams, not vendors*: every harness that adopts these names lands in the same view, so the client can swap backends or harnesses by configuration. Watch for churn: Development status means occasional renames.
