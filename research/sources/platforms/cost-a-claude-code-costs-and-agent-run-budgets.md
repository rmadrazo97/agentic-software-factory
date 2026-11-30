# How Anthropic's harnesses meter and cap agent spend: Claude Code "Manage costs effectively", Agent SDK "Track cost and usage" and "How the agent loop works" (turns and budget), Managed Agents "Session budgets", and Messages API "Task budgets"

> **Source record**
> - **ID:** S-408
> - **Author / org:** Anthropic (Claude Code docs; Claude Platform docs)
> - **Type:** platform/repository (product documentation, five pages)
> - **Date:** living docs, undated; read 2026-11-30 (pages mention Claude Code versions up to v2.1.305; Managed Agents beta header `managed-agents-2026-04-01`; task budgets beta header `task-budgets-2026-03-13`)
> - **URL:** https://code.claude.com/docs/en/costs · https://code.claude.com/docs/en/agent-sdk/cost-tracking (redirected from platform.claude.com/docs/en/agent-sdk/cost-tracking) · https://code.claude.com/docs/en/agent-sdk/agent-loop.md · https://platform.claude.com/docs/en/managed-agents/budgets · https://platform.claude.com/docs/en/build-with-claude/task-budgets
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (all five pages, as markdown; images not viewed)
> - **Cited in:** —
> - **Agenda:** Q4, Q31
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic's own docs give the most concrete published numbers for what an agentic coding seat costs and the clearest catalogue of **budget mechanisms at three layers**. (1) Claude Code: enterprise deployments average about **$13 per developer per active day and $150–250 per developer per month**, with 90% of users under $30 per active day; spend is reported at list price unless an admin sets a `modelPricing` table; caps live in seat allowances, workspace spend limits, gateway spend limits or the cloud's budgets. (2) Agent SDK: per-run **`maxTurns` and `maxBudgetUsd`** stop the loop with result subtypes `error_max_turns` / `error_max_budget_usd`; the cap covers subagents but can be overshot by one response; the dollar figure is a **client-side estimate**, "not authoritative billing data". (3) Platform: Managed Agents **session budgets** are a server-enforced hard cap in cents at list price that **pauses** (not kills) a session, and can be copied onto every run of a scheduled deployment; the Messages API **task budget** is an advisory token countdown the model paces itself against. Together they show the industry pattern: a hard per-run dollar cap enforced outside the model, plus soft model-side pacing, plus org-level pooled limits.

## Detailed notes

### 1. Claude Code: "Manage costs effectively"
- **Billing basis.** Claude Code charges by API token consumption; per-developer costs vary widely with model, codebase size and usage patterns (many instances, automation).
- **Published averages.** Across enterprise deployments: ~$13 per developer per active day, $150–250 per developer per month, below $30 per active day for 90% of users. Advice: run a pilot group and baseline before wide rollout.
- **Local cost view (`/usage`).** Session block shows estimated cost, API vs wall duration, lines changed, and usage by model with input, output, cache read and cache write tokens. Example in the doc: $0.55 for a session with 940K cache-read tokens vs 1.2K uncached input. Dollar figure is computed locally from token counts at list price, unless the `modelPricing` managed setting (contracted rates, a multiplier or per-model overrides) is in effect. Totals reset on `/clear`. Data-residency responses are multiplied by 1.1 and the multiplied figure counts toward `--max-budget-usd`.
- **Prompt cache line.** Shows requests, share of input served from cache, misses (with likely cause, e.g. "tool definitions changed"), expected rebuilds after compaction, and warm/cold state with TTL. Example line shows "91% of input tokens from cache".
- **Plan usage breakdown.** Attribution of recent usage to skills, subagents, plugins and MCP servers; recommendation rows (each ≥10% of usage, e.g. "Trim CLAUDE.md · 49k tokens per request", "Switch from max to high effort"), a fix shortcut, and a "Loops" row for the heaviest scheduled tasks by total tokens.
- **Organisation controls, by setup.**
  - Teams/Enterprise plans: per-seat allowance on a rolling five-hour and weekly window (Standard or Premium seats); usage credits with spend limits at org, group or member level; spend report CSV; Enterprise Analytics API. "Budget more for a coding seat than a chat seat."
  - Console (API): workspace spend limits; a dedicated "Claude Code" workspace; workspace rate limits; Claude Code Analytics API (daily per-user metrics, spend and lines accepted).
  - Bedrock / Google Cloud / Foundry: cloud billing budgets; per-user attribution only through OpenTelemetry export, a self-hosted Claude apps gateway (per-user spend limits) or an LLM gateway such as LiteLLM (spend per virtual key).
  - OpenTelemetry export "is the only option that streams per-user token and cost metrics into your own observability stack in near real time".
- **Rate-limit sizing table (TPM per user by team size).** 1–5 users: 200–300K TPM; 5–20: 100–150K; 20–50: 50–75K; 50–100: 25–35K; 100–500: 15–20K; 500+: 10–15K. Per-user TPM falls with team size because fewer users are concurrent. Example: 200 users × 20K = 4M TPM.
- **Agent teams.** Each teammate is a separate context window; token usage roughly proportional to team size; "approximately 7x more tokens than standard sessions when teammates run in plan mode".
- **Reduce token usage (levers).** Clear between tasks; custom compaction instructions; pick Sonnet over Opus for most work and Haiku for simple subagents; MCP tool definitions deferred by default; prefer CLIs (`gh`, `aws`) to MCP; code-intelligence plugins; hooks that pre-filter output (example PreToolUse hook trims test output to the last 100 lines); move workflow instructions from CLAUDE.md into on-demand skills (keep CLAUDE.md under 200 lines); lower effort or thinking budget; delegate verbose work to subagents; specific prompts; plan mode; give verification targets.
- **Why usage climbs in a long session.** Full context resent each request (at cache-read rate); cache misses after idle gaps longer than the TTL; scheduled tasks and cross-session messages firing while idle; goal check-ins; subagents and workflows; teammates; compaction itself is a large request.

### 2. Agent SDK: "Track cost and usage"
- **Warning.** `total_cost_usd` and `costUSD` are client-side estimates from a price table bundled at build time (or `modelPricing`); they drift on price changes, unknown models, or billing rules the client cannot model. "Don't bill end users or trigger financial decisions from these fields."
- **Scopes.** A `query()` call has many steps; each emits a result with cumulative `total_cost_usd`; sessions chained via `resume` carry earlier spend (since v2.1.277).
- **Dedup.** Parallel tool calls in one turn share a message ID with identical usage; count each ID once. Per-step `output_tokens` is a placeholder; read output from the result.
- **Subagents.** `usage` excludes subagents; `total_cost_usd` and `modelUsage` include them. `modelUsage` gives per-model cost with a `costBasis` (`list`, `managed`, `unknown`).
- **Failures still cost.** Every result subtype carries cost; on `error_max_budget_usd`, `usage` omits the response that crossed the budget while `total_cost_usd` includes it; a crash may zero the cost fields, so recover from earlier results.
- **Budget scope.** `maxBudgetUsd` counts only the call's own spend; a resumed session's restored totals don't count; `/clear` restarts it.
- **Caching.** Automatic; `cache_creation_input_tokens` (charged above input) and `cache_read_input_tokens` (reduced). 5-minute TTL by default for API-key and cloud-provider auth; `ENABLE_PROMPT_CACHING_1H` or per-bucket TTL settings (`CLAUDE_CODE_PROMPT_CACHE_TTL`, `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL`) trade higher writes for more reads.

### 3. Agent SDK: "How the agent loop works" (turns and budget)
- A **turn** is one model output plus its tool execution; count each tool-calling turn plus one for the final text reply, else the run ends `error_max_turns` with no final response.
- Options table: `max_turns`/`maxTurns` default no limit; `max_budget_usd`/`maxBudgetUsd` ("Estimated spend at which the loop stops") default no limit. "Setting a budget is a good default for production agents."
- Budget covers subagents; at the cap new subagent spawns fail with "Budget limit reached" and background subagents stop (v2.1.217+).
- **Headroom.** Spend is compared with the cap after each response arrives, so spend can pass the cap by up to one response plus anything still-running subagents spend.
- Result subtypes: `success`, `error_max_turns`, `error_max_budget_usd`, `error_during_execution`, `error_max_structured_output_retries`; all carry `total_cost_usd`, `usage`, `num_turns`, `session_id`.
- `effort` (low, medium, high, xhigh, max) is the per-step cost dial; worked example uses `max_turns=30` with `effort="high"`.

### 4. Managed Agents: "Session budgets" (beta)
- Optional hard ceiling set at session creation: `budget: {type: "limit", max_list_cost: {amount: "<cents as string>", currency: "USD"}}`. Amount is whole cents as a string to avoid float rounding.
- **List cost** = model tokens at list price + web searches ($10 per 1,000) + session running time ($0.08 per hour). It is not the contracted price; a discounted org reaches the cap before its billed spend does.
- **Enforcement between model requests.** The in-flight request completes, so spend can land "a fraction past" the cap (example: cap 50¢, paused at 53¢); at most one model request per thread over.
- **At the cap the session pauses** (`stop_reason: budget_reached`), keeps history and sandbox; only settle events (tool results, confirmations, interrupt) are accepted; raising or removing the budget resumes work. Removal is one-way.
- Multiagent sessions share one budget across threads (no per-thread caps); advisor calls count.
- **Deployments** (scheduled runs) copy the budget onto each session they start, bounding each run, not cumulative spend.
- Budgeted sessions are refused if any model involved lacks a public list price.
- Distinct from task budgets: session budgets are platform-enforced dollars; task budgets are advisory tokens.

### 5. Messages API: "Task budgets" (beta)
- `output_config.task_budget: {type: "tokens", total, remaining?}`; minimum total 20,000 tokens.
- The model sees a server-injected countdown of tokens left in the current agentic loop (thinking, tool calls, tool results, output) and paces itself to "finish gracefully". The remaining figure is not returned to the client.
- Counts what the model **sees** once, not resent payload; worked example: 19,000 tokens counted against the budget while the client sent ~20,820 tokens across three requests.
- **Advisory, not enforced**; `max_tokens` remains the hard per-request cap. "For a hard cap on cost or latency, combine task budgets with a reasonable `max_tokens` value."
- Too-small budgets cause refusal-like behaviour (declining, aggressive down-scoping, early partial stops). Sizing advice: measure per-task token spend without a budget, start from the p99, tune.
- Changing the budget mid-task breaks prompt-cache prefixes; set it once.
- Not supported on Claude Code or Cowork surfaces.

## Key quotes
1. costs §intro: "Across enterprise deployments, the average cost is around $13 per developer per active day and $150-250 per developer per month, with costs remaining below $30 per active day for 90% of users."
2. cost-tracking §warning: "The `total_cost_usd` and `costUSD` fields are client-side estimates, not authoritative billing data."
3. agent-loop §Budget headroom: "Spend can therefore pass the cap by up to the cost of that one response, plus anything that subagents still running at that moment spend before they stop."
4. budgets §When a session reaches its budget: "Treat the budget as a bound on new work rather than an exact stopping point, and size the cap with that margin in mind."
5. task-budgets §advisory: "Task budgets are a **soft hint, not a hard cap**."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Factory-as-code Runner `limits: {maxTurns, maxBudgetUsd, timeoutMinutes}` and `ceilings.maxBudgetUsd` (docs/factory-as-code) | The Agent SDK exposes exactly `maxTurns` and `maxBudgetUsd` (estimated USD, subagents included, overshoot up to one response); no wall-clock option in the SDK table | ✅ names match the SDK; ⚠️ the SDK's dollar figure is a client estimate at list price, so a factory cap built on it is an estimate too |
| S-029 (Uber): prompt-cache 1-hour TTL for interactive sessions, 5-minute for subagents | Claude Code has separate TTL controls for the main conversation and for subagents/helpers, 5-minute default on API keys, 1-hour opt-in at a higher write price | ✅ consistent (the mechanism Uber describes exists as two settings) |
| Telemetry design: cost from the run's proxy log is "truth", harness result is "evidence" (docs/telemetry) | Anthropic itself says the SDK cost fields are estimates and authoritative billing is the Console/cloud bill; OpenTelemetry or a gateway gives per-user cost | ✅ supports our split; the proxy log gives tokens, but dollars still need a price table (list vs contracted) |

## Relevance to our framework
- **(a) Pattern:** a **hard per-run dollar cap enforced outside the model that pauses rather than kills**, layered with a soft model-side pacing budget and pooled org limits; caps priced at **list** cost so they are deterministic; failed runs still carry their cost.
- **(b) Lightest adoption:** keep `limits.maxBudgetUsd` / `maxTurns` / `timeoutMinutes` as they are, and (1) pass them straight to the harness's native flags (`--max-budget-usd`, `maxTurns`; Managed Agents `budget`) rather than building our own meter; (2) let the run's proxy count tokens and price them with one list-price table in deployment config, so cap, digest and Langfuse agree; (3) on `error_max_budget_usd` or `budget_reached`, park the item in "Needs you" with the spend so far instead of failing silently; (4) document a headroom rule (cap = target × ~1.2, a cap can be overshot by one response). Size defaults from a measured p90/p99 of per-run cost per task class, as the task-budget page advises.
- **(c) Values:** serves **6 Autonomy inside bounds** (every run capped in turns, budget and time; fixed checks decide) and **5 Safe by structure** (cap enforced by the harness or proxy, not by a prompt); **3 Seams, not vendors** is strained if we expose vendor-specific knobs (task budgets, session budgets), so they belong behind the runner adapter; **8 Protect human attention**: a budget stop must arrive as a brief with evidence, not a raw failure.
