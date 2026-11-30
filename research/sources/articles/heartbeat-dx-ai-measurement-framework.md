# Measuring AI code assistants and agents: the DX AI Measurement Framework (+ DX Core 4 page)

> **Source record**
> - **ID:** S-430
> - **Author / org:** Abi Noda (CEO) and Laura Tacho (CTO), DX (getdx.com, developer-productivity analytics vendor); DX Core 4 page also by Margaret-Anne Storey and Michaela Greiler
> - **Type:** article (vendor research whitepaper, 6-page PDF + web page)
> - **Date:** PDF "Copyright © 2025" (no exact date); web pages show no date
> - **URL:** https://getdx.com/research/measuring-ai-code-assistants-and-agents/ ; PDF https://getdx.com/uploads/ai-measurement-framework.pdf ; DX Core 4: https://getdx.com/research/measuring-developer-productivity-with-the-dx-core-4/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the PDF (including Table 1, which is an image on the web page but text in the PDF). 🟡 for the DX Core 4 page: its metric table is an image, so only the four dimension names and the text guidance were read
> - **Cited in:** —
> - **Agenda:** Q15, F-005
> - **Content policy:** notes only (copyrighted)

## Summary
DX proposes measuring AI-assisted engineering on three dimensions, **utilization, impact and cost**, which it maps to the stages of adoption (first usage, then impact, then governance and cost efficiency). It pairs these with its DX Core 4 (speed, effectiveness, quality, business impact) so AI metrics never stand alone. For agents it adds three metrics (tasks assigned to agents, human-equivalent hours of agent work, agent hourly rate) and recommends counting agent PRs **as part of the team that directs them**, not as separate contributors. It explicitly warns against using these metrics for individual evaluation and calls code-generation volume easy to game. This is the closest published template to a weekly "AI factory" scorecard that includes cost.

## Detailed notes

### Framing (PDF p.1–2)
- Companies are less limited by how many engineers they hire than by how much they can augment them with AI.
- Customer examples cited by DX: Booking.com rolled the framework out to 3,500+ engineers and saw a 16% throughput increase within several months; Intercom nearly doubled AI-assistant adoption and reported a 41% increase in AI-driven time savings; Block (4,000+ engineers) uses it to steer its AI strategy, including its agent "goose". These are vendor-reported outcomes, not independent studies.
- Start with **direct** impact metrics (AI-driven time savings per developer per week), then use **indirect** ones: regression and longitudinal analysis of Core 4 metrics (PR throughput, perceived rate of delivery, Developer Experience Index) to find longer-term benefits and hidden risks. Combine both; never rely on one measure.

### Table 1: the framework (PDF p.2; * = metrics for autonomous agents)
| Utilization | Impact | Cost |
|---|---|---|
| AI tool usage (DAUs/WAUs) | AI-driven time savings (dev hours/week) | AI spend (total and per developer) |
| % of PRs that are AI-assisted | Developer satisfaction | Net time gain per developer (time savings − AI spend) |
| % of committed code that is AI-generated | DX Core 4 metrics, including PR throughput, perceived rate of delivery, Developer Experience Index (DXI), code maintainability, change confidence, change fail percentage | Agent hourly rate (HEH / AI spend)* |
| Tasks assigned to agents* | Human-equivalent hours (HEH) of work completed by agents* | |

### Guidance (PDF p.2–4)
- **Balance velocity with quality and maintainability:** AI code may be harder for humans to understand later; track short-term speed and longer-term quality together.
- **Agents as extensions of teams:** include agent-authored PRs in the PR throughput of the team that directs them. Developers will increasingly be measured like managers, by the performance of the agents they lead. Agentic measurement is early and will change.
- **Set goals from real data:** even leading organizations reach only ~60% active usage of AI tools (DX data); DX holds 4M+ benchmark samples across hundreds of organizations.
- **Expand the definition of "developer":** PMs, designers and analysts now produce working software; distinguish production-grade contributions from disposable prototypes.
- **Rollout:** no top-down mandates, no individual performance evaluation; code-generation volume is especially gameable; tell people the metrics will not enter performance reviews, that the purpose is to understand effects on experience and quality, and that the data guides investment.
- **Bigger picture:** the biggest bottlenecks are often in the outer loop and human factors (collaboration, alignment, deep work), so keep measuring overall productivity next to AI-specific metrics.

### DX Core 4 page (partial)
- Four dimensions: speed, effectiveness, quality, business impact. Presented as encapsulating DORA, SPACE and DevEx. The key speed metric named in the text is diffs per engineer, used only when counterbalanced by the DXI, with no targets or rewards tied to it, and with a communicated rollout.

## Key quotes
1. "Effectively measuring AI code assistants and agents requires focusing on three key dimensions: utilization, impact, and cost." (PDF p.1, The framework)
2. "The most effective approach is to treat agents as extensions of the developers and teams that oversee their work." (PDF p.3, pull quote)
3. "we strongly caution against top-down mandates or using metrics for individual performance evaluation." (PDF p.4, How to roll out metrics)
4. "Metrics like code generation volume are particularly susceptible to gaming." (PDF p.4)
5. "Speed and throughput metrics, when used in isolation, often incite fear and counterproductive behaviors" (DX Core 4 page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-006 implication 6: track cost per change and spend on work that never merged, in the weekly heartbeat | DX's cost dimension: AI spend total and per developer, net time gain, agent hourly rate (HEH / spend). It does not mention spend on unmerged work | ⚠️ partly: DX confirms cost belongs in the scorecard; "waste spend" is our addition |
| F-008/F-003: every work item has an accountable human and an executing agent | Agents are measured as extensions of the team that directs them; their PRs count in that team's throughput | ✅ consistent |
| F-005: everyone builds, including non-engineers | "Expand the definition of developer", but separate production-grade work from disposable prototypes | ✅ consistent, with a useful distinction |

## Relevance to our framework
- **(a) Pattern:** a three-part scorecard: **how much the factory is used** (utilization), **what it delivered and at what quality** (impact), **what it cost** (cost), with agent work attributed to the accountable human's team, never ranked per person.
- **(b) Lightest adoption, from data the factory already has:**
  - *Utilization:* work items started per lane and share of merged PRs that came from factory runs: run log rows (`factory.lane`, `factory.work_item`) joined to the forge's merged PRs via the `Refs:` key the service stamps on every commit (signals).
  - *Impact:* merged changes per week and change fail rate per app (forge + release step, see S-431/S-432); skip DX's "time saved" and "human-equivalent hours", which are estimates, not records (see S-429).
  - *Cost:* model spend per merged change = Langfuse cost of all runs carrying a work-item key ÷ merged PRs with that key; plus **spend on runs whose work item never merged** (F-006 waste). Both come from the proxy-recorded `generation` spans and the run log; no new store.
  - Report by app and lane, never by person (DX rollout rule; matches telemetry's opaque `user.id`).
- **(c) Values:** serves *Thin by default* (three questions, numbers computed from existing traces), *The client owns it* (Langfuse org and run log are the client's), *Protect human attention*. Strains *Thin* if we copied DX's survey-based metrics (DXI, satisfaction, time saved): those need a survey component we do not have.
- **Caution:** vendor framework; the customer outcomes are self-reported by DX and its customers.
