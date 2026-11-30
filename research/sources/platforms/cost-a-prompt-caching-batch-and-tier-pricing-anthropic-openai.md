# Price levers below the model choice: Anthropic "Pricing" (prompt caching, Batch API, fast mode, data residency, Managed Agents runtime) + OpenAI API "Pricing" (Batch, Flex, Fast/Ultrafast, background discounts) and "Prompt caching" guide

> **Source record**
> - **ID:** S-409
> - **Author / org:** Anthropic (Claude Platform docs); OpenAI (API docs)
> - **Type:** platform/repository (pricing and feature documentation, three pages)
> - **Date:** living pages, undated; read 2026-11-30 (OpenAI page notes "Priority processing was renamed Fast mode on July 30, 2026")
> - **URL:** https://platform.claude.com/docs/en/about-claude/pricing · https://developers.openai.com/api/docs/pricing (redirected from platform.openai.com/docs/pricing) · https://developers.openai.com/api/docs/guides/prompt-caching
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the Anthropic page; 🟡 OpenAI pages read via a fetch-tool summary, with key figures and quotes checked against the downloaded page text (full model tables not transcribed)
> - **Cited in:** —
> - **Agenda:** Q4, Q31
> - **Content policy:** notes only (copyrighted)

## Summary
Both large providers now publish the same family of price levers on top of per-model token prices: **cache reads at 2.5–10% of input price**, **cache writes at a premium (1.25× for short TTL, 2× or 2.5× for long TTL)**, a **~50% batch discount**, a **premium "fast" tier** (Anthropic fast mode ~2× Opus 5.5 prices; OpenAI Fast ~2× Standard, Ultrafast 3×), and a **~10% uplift for regional/data-residency processing**. OpenAI adds discounted **background windows** (30% off for a 2-hour completion window, 40% off for 8 hours). Anthropic's Managed Agents add a runtime meter ($0.08 per session-hour) and exclude batch. For an agent loop that resends a growing history every turn, the cache-read rate, not the headline input price, dominates cost, which is why Uber and Claude Code both track cache hit rate (S-029, S-408). Agent work is mostly interactive, so batch fits only offline jobs (eval replays, bulk triage), not the coding loop itself.

## Detailed notes

### Anthropic "Pricing"
- **Model table (per million tokens; input / 5m cache write / 1h cache write / cache hit / output).** Examples:
  - Claude Opus 5.5: $4 / $5 / $8 / $0.20 / $20.
  - Claude Sonnet 5.5: $2 / $2.50 / $4 / $0.10 / $10.
  - Claude Haiku 5.5 (prompts ≤100K): $0.10 / $0.125 / $0.20 / $0.01 / $0.50; above 100K: $0.50 / … / $2.50.
  - Claude Fable 5.2 and Mythos 5.2: $8 / $10 / $16 / $0.20 / $40.
  - Older: Opus 4.5–4.8 and Opus 5: $5 / … / $25; Sonnet 4.5/4.6: $3 / $15; Haiku 4.5: $1 / $5.
  - Spread: Fable 5.2 output ($40) is 80× Haiku 5.5 output ($0.50).
- **Cache multipliers.** 5-minute write 1.25× input; 1-hour write 2× input; read 0.1× on most models, but 0.05× on Opus 5.5 and Sonnet 5.5 and 0.025× on Fable/Mythos 5.1–5.2. Break-even: a 5-minute write pays off after one read, a 1-hour write after two. Multipliers stack with batch and data residency. Automatic caching via one top-level `cache_control` field, or explicit breakpoints.
- **Tokenizer note.** Claude 4.7+ models use a tokenizer that produces about 30% more tokens for the same text, so per-token prices are not directly comparable across generations.
- **Batch API.** 50% off input and output (e.g. Opus 5.5 $2 / $10; Sonnet 5.5 $1 / $5). Batch and caching discounts combine. Not available with fast mode, and not applicable to Managed Agents sessions ("Sessions are stateful and interactive").
- **Fast mode.** Up to 2.5× output tokens per second at premium prices (Opus 5.5 $8 / $40, i.e. 2× standard; Fable/Mythos 5.2 $16 / $80). Caching and residency multipliers stack on top.
- **Long context.** Claude 4.6+ (except Haiku 5.5) bill the full 1M window at standard rates.
- **Data residency.** `inference_geo: "us"` costs 1.1× on all token categories; regional endpoints on Bedrock / Google Cloud carry a 10% premium.
- **Tool overheads.** Tool-use system prompt adds 286–804 input tokens per request depending on model; bash tool +325 tokens; text editor +974; computer-use toolset ~4,500; browser toolset ~6,600. Web search $10 per 1,000; web fetch free beyond tokens; code execution free with web search/fetch, else 1,550 free hours per org per month then $0.05 per container-hour.
- **Managed Agents.** Tokens at model rates plus **$0.08 per session-hour**, metered only while `running` (idle time is free). Worked example: a 1-hour Opus 5.5 session with 50K input and 15K output costs $0.58; with 40K of the input as cache reads it costs $0.428.
- **Listed optimisation strategies.** Right model for the task, prompt caching, batch for non-urgent work, monitor usage.

### OpenAI "Pricing"
- **Processing tiers.** Standard (baseline); **Batch** listed at half of Standard for the models checked (e.g. gpt-6.2-astra input $4 vs $8); **Flex** priced below Standard and being wound down; **Fast** (renamed from Priority on 2026-07-30) about 2× Standard; **Ultrafast** for GPT-6.2 Astra and Sol at 3× Standard through 2027-02-28 and 6× from 2027-03-01.
- **Background discounts.** For eligible background requests on GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Terra and GPT-6 Luna: 30% below Standard for a 2-hour completion window, 40% below for an 8-hour window.
- **Standard rows (input / cached input / output per 1M).** gpt-6.2-astra $8 / $0.40 / $40; gpt-6.2-sol $2 / $0.10 / $10; gpt-6.1-terra $1 / $0.05 / $5; gpt-6-luna $0.10 / $0.01 / $0.50. Codex: gpt-5.3-codex cached input $0.175.
- **Cache writes** priced per lifetime: gpt-6.2-astra $10 (30-minute write) and $20 (12-hour write), i.e. 1.25× and 2.5× input.
- **Regional processing** (data residency) and FedRAMP endpoints: 10% uplift for models released on or after 2026-03-05.

### OpenAI "Prompt caching" guide
- On by default for supported models; implicit breakpoint at the latest eligible message; explicit breakpoints only on GPT-5.6+.
- Minimum cacheable prefix 1,024 tokens on GPT-5.6+.
- Cached input "discounted up to 95%"; lower time to first token.
- Lifetimes: GPT-5.6+ default minimum 30 minutes (write at 1.25× input), optional 12-hour minimum in the Responses API (write at 2.5× input); older models 5–10 minutes in memory, or a 24h option.
- `prompt_cache_key` affects routing (older models) or separates cache accounting by customer (GPT-5.6+).
- Structure: static content first (instructions, tool definitions, reference material), dynamic content last; append, don't rewrite history. Usage fields: `usage.input_tokens_details.cached_tokens`, plus `cache_write_tokens` on GPT-5.6+.

## Key quotes
1. Anthropic §Prompt caching: "Caching saves money after a small number of cache reads"
2. Anthropic §Batch processing: "The Batch API allows asynchronous processing of large volumes of requests with a 50 percent discount on both input and output tokens."
3. OpenAI pricing: "Priority processing was renamed Fast mode on July 30, 2026."
4. OpenAI caching: "Prompt caching is enabled by default for supported OpenAI models."
5. OpenAI caching: "Cache reuse requires the entire rendered prefix to match."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-029 (Uber) cache cost model: reads 0.1×, 5-minute writes 1.25×, 1-hour writes 2× | Same multipliers on most Anthropic models; Opus 5.5 / Sonnet 5.5 reads are now 0.05× and Fable/Mythos 5.1+ 0.025× | ✅ confirmed for the base rule; ⚠️ newer models read cheaper than Uber's figure |
| FinOps paper (S-412): batch "about half"; cached reads discounted 50–90% | Batch is 50% at both providers; cached reads are discounted 90–97.5% (Anthropic) and up to 95% (OpenAI) | ✅ batch; ⚠️ the cache discount is now deeper than the FinOps range |

## Relevance to our framework
- **(a) Pattern:** **price is a function of how you call, not only which model**: cache hit rate, TTL choice, batch/background windows and fast tiers move unit cost by 2–40× with no change in model. A stable prompt prefix (system prompt, tools, skills, CLAUDE.md) is a cost asset.
- **(b) Lightest adoption:** no new field. (1) Keep the run's prompt prefix stable by construction (fixed order: skill bodies and tool list before the brief, brief before dynamic context), so every harness caches it. (2) Add `cache hit rate` and `cost per run` to the digest from the proxy log (telemetry already records tokens; add cache-read and cache-write tokens). (3) Route **non-interactive** work that can wait (agent replays in docs/agents, nightly triage) through the provider's batch or background tier via the deployment's tier map (`tier/coding-mid` → model + processing tier), never in an agent or skill. (4) Treat fast/priority tiers as a ceiling item (`ceilings.models` could list tiers with a fast suffix) so speed premiums are a human-merged choice.
- **(c) Values:** serves **3 Seams, not vendors** (tiers and processing modes live in deployment config), **1 Thin by default** (reuses the proxy log and the tier map), and **4 Borrow proven parts** (provider caching and batch, no own cache). Strains **8 Protect human attention** only if batch latency (hours) delays a person's brief, so batch stays off any path that a human is waiting on.
