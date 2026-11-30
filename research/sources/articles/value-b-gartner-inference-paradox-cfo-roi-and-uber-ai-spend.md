# Analyst and press signals on AI cost variance and ROI: Gartner's "Inference Paradox" (agentic cost per workflow up >5× through 2028), "CFOs Need to Rethink the ROI of AI Investments", "GenAI cost per resolution will exceed offshore human agent costs by 2030", and Fortune on Uber's AI coding spend

> **Source record**
> - **ID:** S-508
> - **Author / org:** Gartner (Will Sommer; Twisha Sharma), as reported by VentureBeat (Sean Michael Kerner), CPA Practice Advisor (Isaac M. O'Bannon, carrying the release) and CMSWire (Scott Clark); Fortune (Jake Angelo) on Uber
> - **Type:** article (press coverage of analyst releases + a news article)
> - **Date:** Gartner releases 2026-01-26, 2026-03-24 and 2026-08-17; coverage 2026-03-02 (CMSWire), 2026-03-25 (CPA Practice Advisor), 2026-10-16 (VentureBeat); Fortune 2026-05-26
> - **URL:** https://venturebeat.com/orchestration/gartner-says-agent-costs-will-rise-fivefold-by-2028-even-as-tokens-get-cheaper-here-is-how-to-keep-them-in-check · https://www.cpapracticeadvisor.com/2026/03/25/gartner-says-cfos-need-to-rethink-the-roi-of-ai-investments/180193/ · https://www.cmswire.com/contact-center/will-ai-cost-more-than-offshore-human-agents-in-customer-service · https://fortune.com/2026/05/26/uber-coo-ai-spending-tokens-claude-code/ (Gartner originals: https://www.gartner.com/en/newsroom/press-releases/2026-08-17-gartner-predicts-ai-inference-costs-per-agentic-workflow-will-increase-more-than-fivefold-through-2028 , …/2026-03-24-gartner-says-cfos-need-to-rethink-the-roi-of-ai-investments , …/2026-01-26-gartner-predicts-genai-cost-per-resolution-for-customer-service-will-exceed-offshore-human-agent-costs-by-2030)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. gartner.com returned HTTP 403 to our fetches, so none of the three Gartner releases was read at source; all Gartner statements here come from the press coverage listed (all four articles read through a fetch-tool summary). Reports that Uber's CTO said the 2026 AI budget was used up by April come from The Information and Bloomberg, which we did not read; Fortune attributes them only to "reports". Gartner's 2024 "500%–1,000% cost estimate error" statement appeared only in search snippets and is not used.
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
Four 2026 signals point the same way: **agentic AI spend is volatile and hard to tie to value**, and analysts now tell buyers to plan for that rather than assume falling token prices fix it. Gartner's "Inference Paradox": token unit costs fall, but cost **per agentic workflow** rises more than fivefold through 2028, because agents use 5–30× more tokens per task and labs reinvest efficiency in pricier models; costs move in "jagged waves", not a smooth line. Gartner's CFO advice: treat AI as a **portfolio** with different cost curves and value types, dissect cost models or face "budget surprises", and scale winners and cut weak ideas early. In service, Gartner forecasts **GenAI cost per resolution above $3 by 2030**, above many offshore human agents. Fortune reports that Uber's COO said the link between rising Claude Code use and consumer innovation "is not there yet", after reports that Uber used up its 2026 AI coding budget in about four months, driven partly by an internal usage leaderboard.

## Detailed notes

### Gartner "Inference Paradox" (release 2026-08-17; VentureBeat, 2026-10-16)
- **Forecast:** inference cost per agentic workflow up more than 5× through 2028, despite better token economics. Routing a task to an agentic reasoning model costs at least 5× a basic chatbot exchange, more as complexity grows.
- **Drivers (Sommer):** labs ship new models that cost more per token rather than passing savings on; efficiency makes heavier workloads practical; competitive pressure pushes adoption of advanced use cases. "AI agents need 5-30x more tokens/tasks than basic AI chatbots for the same task."
- **Shape:** "jagged waves"; spending jumped in spring 2026 with the "tokenmaxxing" fad, now a "belt-tightening phase", with more waves expected.
- **Basis:** Gartner's Tokenomics Forecast, an econometric model with 300+ inputs.
- **Recommendations:** invest in observability (AI FinOps); tie every AI feature to an outcome metric and forecast against a range of uncertainty; tier inference (block default frontier-model use for routine tasks; "agentic harnesses" that govern where and how models run); set success thresholds and stress-test against token-price swings before approval; use domain data and fine-tuning.
- VentureBeat's own survey (September, 109 respondents; not Gartner): 21% of enterprises with an orchestration platform have nothing that automatically stops agent token spend; 31% route routine tasks to cheaper models.

### Gartner "CFOs Need to Rethink the ROI of AI Investments" (2026-03-24; carried by CPA Practice Advisor)
- Presented at Gartner Finance Symposium/Xpo, Sydney, by Twisha Sharma.
- One ROI standard for all AI spend undervalues many investments; manage AI as a **portfolio**: routine (automate repetitive tasks), advanced (analysis and decisions), transformational (selective, larger bets).
- Analyse cost models precisely; evaluate each use case on its own timeline, ambition, risk and ongoing cost; count non-financial value (decision support, agility, innovation capacity) that appears before financial statements; scale winners and cut weak ideas early.
- No numbers in the release as carried.

### Gartner GenAI cost per resolution (2026-01-26; as reported by CMSWire)
- By 2030, GenAI cost per resolution in customer service will exceed **$3**, more than many B2C offshore human agents; leaders should temper expectations that AI inherently cuts support cost; full automation will be prohibitively expensive for most, so balance AI with people.
- CMSWire's own commentary (not Gartner): real costs include orchestration, governance, retrieval, monitoring and human fallback; offshore human figures often omit management, training and QA; "value per interaction" matters more than cost per resolution.

### Fortune on Uber (2026-05-26)
- COO Andrew Macdonald (Rapid Response podcast): hard to connect rising Claude Code use with consumer-facing innovation; "That link is not there yet"; the trade "becomes harder to justify".
- CEO Dara Khosrowshahi (earnings call): about 10% of committed code is built by autonomous agents.
- Reports (unnamed in Fortune) say Uber used up its entire 2026 AI coding-tools budget in about four months, driven by an internal leaderboard ranking teams by AI tool usage. Uber did not comment to Fortune.
- Context in the article: Microsoft reportedly moved engineers from direct Claude Code licences toward GitHub Copilot CLI (per The Verge); Gartner forecasts AI agent software spend of about $207B in 2026.

## Key quotes
1. Gartner (Sommer, via VentureBeat): "In this way, token costs aren't falling; they're widening."
2. Gartner (Sommer, via VentureBeat): "Enterprises cannot optimize what they cannot observe."
3. Gartner (Sharma, via CPA Practice Advisor): "If finance teams don't dissect cost models with precision, they will face budget surprises later."
4. Gartner (Sharma): "The value of AI is not always captured first in traditional financial metrics."
5. Uber COO Macdonald (via Fortune): "That link is not there yet"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cost: one monthly cap; 80% notice reserves the last fifth for human-asked work; size at 120% of the measured month after 30 days | Gartner: spend moves in jagged waves and should be forecast as a range and stress-tested; Uber: an uncapped, leaderboard-driven rollout ran through a year's budget in about four months | ✅ supports hard monthly caps and a range, not a point forecast |
| Cost: "Routing is fixed: one tier, one model ID, no router" | Gartner recommends inference tiering, blocking frontier models by default for routine tasks | ⚠️ differs in mechanism; our per-lane tier in the model map is a static form of tiering |
| Delivery: "Model cost per accepted change" in the heartbeat | Gartner: tie every AI feature to an outcome metric | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** **plan agent spend as a range with hard stops, and judge it per outcome**: a cap the service enforces, a forecast band (not a point), and value claimed per use case, with weak lanes cut early. Usage leaderboards are an anti-pattern: they reward spend, not outcomes.
- **(b) Lightest adoption:** in the monthly report, show model spend as **actual vs cap vs the forecast band** (e.g. the last three months' min–max), with the cost design's event lines (80%, 100%) listed when they fired; per lane, show spend next to accepted changes so a lane whose spend rises without accepted changes is flagged for the client to cut. Never rank people or teams by token use.
- **(c) Values:** serves **6 Autonomy inside bounds** (caps, not goodwill, bound spend) and **8 Protect human attention** (one band and one flag, not a dashboard). Tiering by router would strain **1 Thin by default**; the static tier per lane already covers the routine-vs-frontier split.
