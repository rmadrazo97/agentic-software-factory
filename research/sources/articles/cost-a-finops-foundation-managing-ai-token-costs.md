# Managing AI Token Costs from Direct Model Provider APIs (FinOps Foundation paper)

> **Source record**
> - **ID:** S-412
> - **Author / org:** FinOps Foundation (a series of LF Projects, LLC); acknowledged contributors: Becky Canterbury (Shutterstock), Adam Richter (Amazon Web Services), Brent Eubanks (Wayfair), Joshua Collier (Superhuman, formerly Grammarly), Tammy Burnitt (FinOps Foundation), Vitaly Belyasov (Align Technology)
> - **Type:** article (working-group paper)
> - **Date:** last updated 2026-10-28
> - **URL:** https://www.finops.org/wg/token-economics-saas/ (canonical; reached via https://www.finops.org/insights/token-economics/, which redirects there)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (fetch-tool summary plus the downloaded page text, against which figures and quotes were checked)
> - **Cited in:** —
> - **Agenda:** Q4, Q31
> - **Content policy:** notes only (the page is licensed CC BY 4.0, so fuller reuse with attribution would be allowed; notes kept short anyway)

## Summary
The FinOps Foundation's practitioner paper on direct provider API spend is the closest thing to an industry standard for budgeting tokens. Its core moves: tie every API key to **one team, app and cost centre with a named owner**; measure **unit costs**, above all **cost per successful outcome** in which "failed and discarded runs are still cost"; set budgets **only after a 30–60 day baseline**, at 110–120% of it, with alerts at 80% and 100%; watch **tokens per minute** to catch runaway agent loops; and remember that the surrounding harness (vector DBs, orchestration, caches, observability) is often **40–60% of an agentic feature's spend** and never appears on the provider invoice. It ranks levers by savings (routing 60–90%, batch ~50%, caching 50–90% on cached tokens) and gives a crawl/walk/run maturity model ending in cost estimation inside CI/CD. Survey context: 98% of State of FinOps 2026 respondents manage AI spend (31% two years earlier); 86% of State of Tokenomics (Sept 2026) respondents evaluate or use a model router.

## Detailed notes
- **1. Why token spend needs its own playbook.** Direct API bills lack business context, purchasing bypasses procurement, usage can spike within hours ("the hardest AI channel to manage").
- **2. How organisations buy AI.** Six channels compared (direct APIs, cloud marketplaces, SaaS seats, etc.) in a procurement table.
- **3. Why direct APIs are hard.** Keys created by developers on cards; no native business dimensions; cross-provider attribution missing.
- **4. Token pricing mechanics.**
  - Output typically 3–5× input per token.
  - Agents and multi-turn sessions resend history, so input dominates conversational spend.
  - A frontier model can cost 50–100× more per token than the same provider's smallest model.
  - Batch is about half price.
  - Cached prefix reads are discounted 50–90%, but writes cost extra, so caching pays only on reuse.
  - Provisioned throughput is a fixed cost whose effective rate depends on utilisation (break-even commonly at 50–80%).
- **5. Applying the FinOps framework.**
  - *Data ingestion*: FOCUS billing format; key-level attribution expected as providers adopt FOCUS v1.5.
  - *Allocation*: map each key to team, application and cost centre with a named owner; manage the key lifecycle (provision, naming, scope, rotation, revocation, audit). "Start native, and add a proxy when native is not enough": a gateway/proxy adds user, application, feature and environment metadata and enforces per-key policy.
  - *Unit economics*: cost per query or API call; cost per active user per month; **cost per successful outcome** (a multistep process counted only where output clears the workload's quality floor; failed and discarded runs still count as cost); cost per business transaction.
  - *Budgeting*: budgets without a baseline are either too tight or too loose; instrument, measure 30–60 days, then budget at 110–120% of baseline with alerts at 80% and 100%; expect higher forecast variance than cloud and use shorter windows.
  - *Alerts*: account-level provider alerts are a backstop; proxies and observability tools enforce per-key or per-app budgets by rate limiting or blocking.
  - *Anomaly management*: watch tokens per minute per application, not only daily spend. Causes: runaway agent loops (an agent calling itself or a recursing tool chain "can consume millions of tokens in minutes"; the Tokenomics Foundation's "Big-T Notation" classifies such unbounded patterns and how agent depth multiplies consumption); prompt injection or abuse; context accumulation without pruning; model or config changes.
  - *KPIs*: unit costs above; tokens per minute; input:output ratio and tokens per session by archetype (simple Q&A 3:1 to 5:1 and 500–2,000 tokens; agentic workflows 2:1 to 4:1 and 10,000–200,000+ tokens); prompt cache hit rate; provisioned cost per million tokens at real utilisation.
- **6. Optimisation levers (indicative savings, effort).**
  - Model right-sizing and routing: 60–90%, medium effort.
  - Batch API: ~50%, low–medium.
  - Prompt caching: 50–90% on cached tokens, low.
  - Context management: 20–60%, medium–high.
  - Output length control: 10–40%, low–medium.
  - Volume/commitment discounts: 10–30%, low.
  - Also: routing can cut average cost per query 60–80%; semantic cache hit rates of 20–50% for repetitive queries; good RAG cuts context tokens 80–95%.
- **7. Governance and operating model.**
  - Approved model lists, context limits, data classification, review of agentic designs (bound agent depth and retries), and a procurement threshold above which spend leaves developer cards.
  - Three ownership models: FinOps-led, platform-engineering-led, AI centre of excellence.
  - Developer enablement: "Governance that slows engineering will be worked around"; surface cost in the tools developers already use (a prompt that costs 3× more with no quality gain makes the choice obvious).
  - Organisations with defined AI-economics ownership were 3.7× more likely to show value to the CFO (State of Tokenomics).
- **8. Tooling ecosystem.** Native provider consoles, gateways/proxies, observability tools.
- **The cost beyond the model call.** In production RAG and agentic architectures the harness (vector databases, embeddings, rerankers, orchestration runtime, caches, cross-region transfer, observability) is often 40–60% of total feature spend and is absent from the provider invoice.
- **9. Maturity model.**
  - **Crawl** (months 1–3): inventory accounts and keys, key governance, native attribution, basic dashboards, backstop alerts.
  - **Walk** (3–9): showback, model review above spend thresholds, caching and batching, context optimisation, anomaly detection, unit costs paired with outcomes.
  - **Run** (9+): chargeback where mature, dynamic routing, commitments from forecasts, **cost estimation in CI/CD**, value-based design, contribute to FOCUS.
- **10. From token cost to AI value.** Survey context: 43% name proving value/ROI as the top challenge; 23% ask providers for more transparency vs 4% for lower prices.

## Key quotes
1. §Unit economics: "Failed and discarded runs are still cost."
2. §Data ingestion: "Start native, and add a proxy when native is not enough."
3. §Budgeting: "Account-level alerts tell you spend happened."
4. §Developer enablement: "Governance that slows engineering will be worked around."
5. §Cost beyond the model call: "the surrounding infrastructure often represents 40 to 60 percent of total feature spend."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-029 (Uber): spend tiers with Slack nudges at 50/80/100% of expected spend instead of hard caps | FinOps: budgets at 110–120% of a measured baseline with alerts at 80% and 100%; proxies may rate-limit or block per key | ✅ consistent (alerts at fixed fractions of a baseline; hard blocks only at the proxy) |
| docs/telemetry: model calls recorded by the run's proxy, one generation per call | FinOps recommends exactly a proxy in the request path for attribution and per-key enforcement once native tools fall short | ✅ supports the design |
| Q4 framing "cost per accepted change" | FinOps' "cost per successful outcome" counts failed and discarded runs against the successes | ✅ same unit; adopt their rule on failed runs |

## Relevance to our framework
- **(a) Pattern:** **one owner per key, cost per successful outcome (failures included), baseline-then-budget, alerts at 80/100%, tokens-per-minute anomaly guard, harness cost counted separately.**
- **(b) Lightest adoption:** (1) our run proxy already holds the model key per run (identity design); tag each model call with work item, lane, task class and accountable human, which gives FinOps-style allocation with no new store; (2) compute **cost per accepted change** as all run spend for a work item (including discarded and failed runs) divided by merged changes, per task class, and show it in the digest weekly; (3) ship **no default dollar budget** beyond per-run caps for the first 30–60 days, then propose one at ~120% of the measured baseline as a human-merged Policy change; (4) a tokens-per-minute circuit breaker at the proxy for runaway loops (fails closed); (5) report sandbox, CI and Langfuse cost next to tokens, because the harness can be half the bill.
- **(c) Values:** serves **5 Safe by structure** (enforcement at the proxy, not in a prompt), **9 The client owns it** (spend data in the client's Langfuse and bills; FOCUS is an open format), **4 Borrow proven parts** (FinOps framework and FOCUS instead of our own cost model) and **6 Autonomy inside bounds** (budgets widen only by human-merged change); a full FinOps practice would strain **1 Thin by default**, so we stop at Walk unless a client has a FinOps team.
