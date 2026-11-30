# Claude Code docs: "Monitoring" — OpenTelemetry metrics, events and beta traces (`claude_code.*`), `TRACEPARENT` propagation into `-p`/SDK runs, a span for time blocked on the user, session/repo/PR attributes, and cloud-session telemetry

> **Source record**
> - **ID:** S-592
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** platform documentation
> - **Date:** living docs, read 2026-11-30 (traces marked beta)
> - **URL:** https://code.claude.com/docs/en/monitoring-usage (read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: read in full were Quick start, Traces (beta) incl. span hierarchy, Telemetry from cloud sessions, Standard attributes, Repository attributes, Metrics table and the session-counter details. Not read: admin configuration, mTLS, dynamic headers, the per-event attribute tables, interpretation sections.
> - **Cited in:** —
> - **Agenda:** Q34 (complements S-366, which covers Langfuse ingestion of coding-agent traces)
> - **Content policy:** notes only (copyrighted documentation)

## Summary
Claude Code exports **standard OpenTelemetry** (metrics, log-events, and beta traces over OTLP, configured only with `OTEL_*` variables plus `CLAUDE_CODE_ENABLE_TELEMETRY=1`). Metrics include sessions, lines changed, **pull requests created**, commits, cost (USD), tokens, edit-tool decisions and active time; every record carries `session.id`, organization and user IDs, `app.entrypoint`, and optionally the repository (`vcs.*`, derived from `origin`) and custom `OTEL_RESOURCE_ATTRIBUTES`. Traces give one `claude_code.interaction` root span per prompt with `llm_request`, `hook` and `tool` children, and each tool span has a **`tool.blocked_on_user`** child measuring time spent waiting on a permission decision. In `claude -p` and Agent SDK runs Claude Code **reads `TRACEPARENT`/`TRACESTATE` from its environment**, so a calling orchestrator can make the agent's spans children of its own run span, and event log records then carry the caller's `trace_id`. Cloud sessions add `ccr.session.id`. Prompts, tool inputs and tool content are redacted by default.

## Detailed notes

### Setup
- `CLAUDE_CODE_ENABLE_TELEMETRY=1`; `OTEL_METRICS_EXPORTER` (otlp, prometheus, console, none); `OTEL_LOGS_EXPORTER`; `OTEL_EXPORTER_OTLP_PROTOCOL/ENDPOINT/HEADERS`; export intervals (metrics default 60 s, logs 5 s). Verify with `claude_code.session.count` or a `claude_code.user_prompt` event. Exporter failures appear as `[3P telemetry]` lines in `--debug-file`.

### Traces (beta)
- Enable with `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1` and `OTEL_TRACES_EXPORTER`. Span redaction of prompts/tool details/content by default; opt in with `OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_TOOL_DETAILS`, `OTEL_LOG_TOOL_CONTENT`.
- Hierarchy: `claude_code.interaction` → `claude_code.llm_request`, `claude_code.hook` (detailed beta), `claude_code.tool` → `claude_code.tool.blocked_on_user` and `claude_code.tool.execution`; subagent spans nest under the Agent tool.
- Bash/PowerShell subprocesses inherit `TRACEPARENT` for the active tool span. Model requests carry a W3C `traceparent` header when talking directly to the Anthropic API (not by default through other base URLs, since some proxies reject unknown headers).
- In Agent SDK and `-p` sessions, an inbound `TRACEPARENT` makes `claude_code.interaction` a child of the caller's span; event records carry `trace_id`/`span_id` even with no traces exporter.

### Attributes
- Standard on all metrics/events: `session.id`, `ccr.session.id` (cloud), `app.version` (opt-in), `app.entrypoint` (cli, sdk-cli, sdk-ts, sdk-py, claude-vscode, claude-desktop…), `organization.id`, `user.account_uuid`, `user.account_id`, `user.id` (anonymous), `user.email`, `terminal.type`, custom resource attributes, and opt-in `vcs.repository.url.full`, `vcs.owner.name`, `vcs.repository.name`, `vcs.provider.name` (`OTEL_METRICS_INCLUDE_REPOSITORY=true`). Anthropic's own telemetry drops `vcs.*`.
- Events (not metrics) also carry `prompt.id`, `workflow.run_id`/`workflow.name`, `agent_id` and `parent_agent_id` for subagents.
- Session counter attribute `start_type`: `fresh`, `resume`, `continue`, `agents_view`.

### Metrics
- `claude_code.session.count`, `lines_of_code.count`, `pull_request.count`, `commit.count`, `cost.usage` (USD), `token.usage`, `code_edit_tool.decision`, `active_time.total` (s).

### Cloud sessions
- Configure via server-managed settings `env` or the cloud environment's variables; do not put collector tokens in environment variables (readable by everyone using the environment); the session's network must reach the collector. Group cloud sessions by `ccr.session.id`, not `session.id`. In Claude Tag channel sessions the identity is the org's shared identity, so `user.*` does not identify who tagged Claude.

## Key quotes
1. "Tool spans have two child spans of their own: one for the time spent waiting on a permission decision and one for the execution itself." (Span hierarchy)
2. "This lets an embedding process pass its active W3C trace context into the subprocess so Claude Code's spans appear as child" spans (Traces, on `TRACEPARENT` in SDK and `-p` sessions; quote truncated in our fetch)
3. "To tell cloud sessions apart, group or filter on `ccr.session.id`, not `session.id`." (Attribute telemetry to cloud sessions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/telemetry: "The sandbox emits nothing"; model calls are recorded by the run's proxy | Claude Code can emit its own OTel, including into a caller's trace via `TRACEPARENT` | ⚠️ an option our design deliberately does not use for sandboxed runs; relevant for lane C |
| Brief: OTel as the vendor-neutral telemetry standard across sessions | Claude Code exports plain OTLP configured by standard `OTEL_*` variables | ✅ confirmed |

## Relevance to our framework
- **(a) Pattern:** *one trace per work unit across tools*: the orchestrator sets `TRACEPARENT`, the agent's spans nest under it; *human wait time as a span* (`tool.blocked_on_user`); session ↔ repo ↔ PR counts on the same attributes.
- **(b) Lightest adoption:** for lane C, `factory start` can set `TRACEPARENT` (the item's trace) and `OTEL_RESOURCE_ATTRIBUTES=factory.item=<key>` in the child environment and leave `CLAUDE_CODE_ENABLE_TELEMETRY` to the person or client policy, so attended sessions show up beside factory runs in the same backend (Langfuse by default). Sandboxed lanes keep the current rule (the proxy records model calls; the sandbox emits nothing).
- **(c) Values:** fits *borrow proven parts* (OTLP, W3C trace context) and *seams, not vendors* (other harnesses can do the same with standard variables). Exporting prompts or tool content would strain the telemetry design's "fixed fields only" rule; keep redaction defaults.
