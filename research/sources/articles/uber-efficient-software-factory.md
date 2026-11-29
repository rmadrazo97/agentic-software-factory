# Running a Software Factory Efficiently at Uber Scale

> **Source record**
> - **ID:** S-029
> - **Author / org:** Uday Kiran Medisetty (VP, Distinguished Engineer), Uber Engineering
> - **Type:** article
> - **Date:** 2026-08-27
> - **URL:** https://www.uber.com/blog/efficient-software-factory/ (fetched through the /us/en/ locale path)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read. Figures were not viewed as images; their alt text was read, which gives the cost-equation formula.
> - **Cited in:** landscape/02 §4; landscape/06 (row "Efficient software factory at scale"); deep-dives/economics/roi-and-maintenance-economics.md ("Uber Engineering's SDLC Optimization"); deep-dives/observability-and-learning/production-tracing.md (case-study table)
> - **Content policy:** notes only (copyrighted)

## Summary
Uber describes how it keeps AI coding spend under control as agent use grows. More than 70% of PRs are attributed to local or cloud agents, engineers have built over 3,600 agent skills, and there are 30K+ skill executions per day. From February to August 2026, weekly active users grew 7x and weekly agent requests 9.4x, while total AI spend "relatively stabilized since April". The core tool is a **six-term multiplicative cost equation**: *users × sessions/user × turns/session × requests/turn × tokens/request × price/token*. Each term is measured and optimised separately. The post lists levers for each term: Pareto-optimal model selection, subagent model defaults, 400K compaction, medium reasoning, cache TTLs, CLI-resolved MCP, tool search, code-mode, graph-grounded context, cost visibility. Its conclusion is that managed agents are more cost-efficient than optimising individual interactive sessions.

## Detailed notes
- **Intro metrics.**
  - Over 70% of PRs are attributed to local or cloud agents. 3,600+ agent skills; 30K+ skill executions per day.
  - A growing share of sessions are started by **managed agents**: code review, self-healing CI, end-to-end PRs with visual validation, on-call triage, bug debugging, code maintenance. Humans review and escalate.
  - February to August 2026: WAU 7x, weekly agentic requests 9.4x, total AI spend stable since April.
  - With the model held fixed (Feb–Jul): cost per 1,000 model requests down almost 34% from peak; cost per session down 52% from its June peak (session data starts end of May).
  - Caveat: the numbers are environment-specific; the method is the general part.
- **Four layers of agent usage.** From most specialised to most general, the higher the layer, the more control over cost, quality and model choice. The layers are shown in Figure 3, which was not viewed; its alt text points to managed agents for generation, validation, deployment, observation and maintenance.
- **The cost equation (Figure 4, "six terms that multiply").**
  - Formula, per figure alt text: **Total spend = users × sessions/user × turns/session × requests/turn × tokens/request × price/token**.
  - The first two terms (users, sessions/user) measure adoption and engagement and should keep growing.
  - The "three middle terms" are the main optimisation targets, i.e. overhead work the agent does on top of the user's request. Read literally that would be turns/session, requests/turn and tokens/request; the post does not list them by name in that sentence.
  - The last term, price/token, is set by the vendor and controlled through model choice.
- **Measurement framework** (tracked weekly and monthly):
  - *Portfolio*: total attributed cost, distinct users, per-tool cost and share.
  - *Unit economics per tool*: cost/user, requests/user, cost per 1K requests, tokens per request, cost per 1M tokens, cost per 1K sessions, cost per active session hour, cache hit rate.
  - *Model economics*: cost, requests and unit costs per model.
  - *Driver decomposition*: cost change split sequentially into adoption, engagement, input workload and output workload, with no unexplained residual.
  - *Managed-agent outcomes*: outcome-denominated cost (per merged PR, review, alert, cleanup), quality signals (revert rate, F1, MTTR) and volume.
- **Levers by term:**
  - **Price/token.**
    - Benchmark-driven, Pareto-optimal model selection: build a benchmark from real work; run it on a harness that serves any model (frontier or open-weight); move to whatever is Pareto-optimal and keep re-checking.
    - Example: uReview, the AI review of all PRs. Its benchmark is built from real PRs with known bugs graded easy/medium/hard and is scored on precision, recall and F1 plus cost, latency, timeouts and noise. Switching models improved F1 and cut cost per PR.
    - An internal Uber SWE Benchmark covers task types across the monorepos.
  - **Model defaults.** The **subagent default model** is "the most impactful lever". Subagents default to a cheaper model, and the main model does decomposition and evaluation.
  - **Tokens/request.**
    - Automatic compaction at **400K tokens**, even on 1M-context models.
    - **Medium reasoning effort** by default.
    - Prompt caching: a 1-hour TTL for interactive sessions, because idle gaps are often longer than 5 minutes. Subagents keep a 5-minute TTL. The cost model: reads 0.1x, 5-minute writes 1.25x, 1-hour writes 2x.
    - MCP: a unified gateway fronts **1,000+ MCP servers**. Preloading schemas for about 100 tools cost roughly 50–70K tokens. Fixes: **CLI tool resolution** (all 1K+ MCP tools projected as shell commands) and **tool search**.
    - **Code-mode**: batch tool calls in scripts. Measured token savings per SQL query were 55–71%, and about 100% for a wide SELECT. 25+ prebuilt code-mode skills exist.
    - **SaaS MCPs** route through the gateway, exposed as CLIs plus skills. Example vendor servers carry about 22K tokens of schema.
  - **Requests/turn: graph-grounded context.**
    - The **AI Context Graph** has 24M nodes and 80M edges (the text says "across 86 nodes and 117 edge types", presumably node *types*). It draws on 30+ internal systems (services, teams, incidents, PRs, design docs, deployments, datasets, historical query usage) and can be queried in natural language.
    - Example: with the graph, the agent answered correctly in 38 s. Without it, the agent took about 20 minutes, spawned 2 subagents, hit 3 errors and concluded wrongly.
    - The "Continuous Skill Optimization" lever is listed under this term but not detailed in the body.
  - **Visibility and education.**
    - A live cost counter in the harness status line.
    - Spend tiers instead of hard caps: one shared pool for interactive harnesses and separate tiers for managed agents; Slack nudges at 50/80/100% of expected spend; easy manager approval for upgrades; a cost-check skill.
    - A **session analysis dashboard** skill flags 16 anti-patterns with their cost impact (e.g. Opus used where Sonnet would do, context bloat from large MCP payloads, expired caches, 100K-token prompt preloads).
- **Next.**
  - More managed agents, each with outcome metrics, an eval benchmark and a Pareto model.
  - Dynamic model routing.
  - Wider context-graph integration.
  - Real-time session guidance.
  - Automated skill improvement that records "papercuts" from skill executions and auto-generates skill updates from traces.
- **Conclusion.** Remove zero-value token use rather than relying only on lower prices. The strategic shift is from interactive workflows to fully managed agents, which give control over routing, harness and spend.
- **Related later post** (not reviewed here): "How Uber Evals 1 Million Agent Skill Invocations a Month" (2026-11-23).

## Key quotes
1. Introduction: "More than 70% of pull requests are attributed to local or cloud agents."
2. Introduction: "Engineers have built over 3,600 agent skills across the software development life cycle, and executed more than 30K agent skill executions per day."
3. Cost equation: "we can decompose the cost of an agentic session into the following terms, which we could measure and optimize independently."
4. Default model selection: "The subagent default setting has proven to be the most impactful lever"
5. Requests/turn: "An ungrounded agent fails slowly rather than cheaply"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Title and date "Running a Software Factory Efficiently at Uber Scale" (Aug 2026) | Exact title, published 2026-08-27 | ✅ confirmed |
| More than 70% of all PRs attributed to agent activity (landscape/02 §4) | "More than 70% of pull requests are attributed to local or cloud agents." | ✅ confirmed |
| 3,600+ reusable SDLC skills, 30,000+ executions per day (landscape/02 §4; economics; production-tracing) | Over 3,600 agent skills across the SDLC; more than 30K skill executions per day | ✅ confirmed |
| Formal 6-term cost equation | users × sessions/user × turns/session × requests/turn × tokens/request × price/token (Figure 4: "six terms that multiply") | ✅ confirmed. **The terms are now captured.** |
| Cost equation used "to stay on the Pareto frontier" (landscape/02 §4) | Pareto-optimality applies to **model selection** (the price/token lever), not to the equation as a whole | ⚠️ partially |
| Graph grounding used to shrink the **per-turn context payload** (landscape/02 §4; economics) | Graph grounding is the lever for **requests/turn**: fewer wasted search turns. Per-request payload is cut by other levers (400K compaction, tool search, CLI MCP, code-mode, caching). | ⚠️ differs: graph grounding is mis-assigned |
| "Uber stabilized total AI spend" despite org-wide adoption (economics) | Total AI spend "relatively stabilized since April" while WAU grew 7x and requests 9.4x | ✅ confirmed |
| "Trace monitoring isolated token churn in tool arguments, prompting graph grounding" (production-tracing) | No such causal story. Graph grounding is motivated by agents spending most turns locating information. The tool-related token issue is MCP **schema** preloading (50–70K tokens), addressed by CLI resolution and tool search. | ❌ not in source |
| Uber cited as "large-scale infrastructure based on knowledge graphs" (landscape/02 §4) | One AI Context Graph (24M nodes, 80M edges, 30+ source systems) | ✅ confirmed (one graph) |
| Specific savings (not in our docs, for reference) | −34% cost per 1K requests, −52% cost per session (model held constant) | (new data) |

## Relevance to our framework
- **Economics plane (primary):** adopt the six-term decomposition as our cost model:
  - users and sessions/user are growth terms;
  - turns/session, requests/turn and tokens/request are efficiency terms;
  - price/token is set by model routing.
  - Add Uber's driver decomposition (no unexplained residual) and outcome-denominated unit costs (cost per merged PR, review or alert, paired with a quality signal).
- **Model routing:** a per-agent benchmark built from real work, a harness that serves any model, and Pareto re-evaluation every few weeks. A cheap default model for subagents is the biggest lever.
- **Context plane:** a context graph for grounding; CLI-projected MCP and tool search to avoid schema bloat; code-mode for chatty tools; compaction thresholds and cache-TTL policy.
- **Observability and learning:** a session-analysis skill with a catalogue of anti-patterns; live cost in the status line; soft spend tiers; automated skill improvement from traces ("papercuts").
- **Strategy:** a move from interactive sessions to managed agents, which matches our factory direction. The managed-agent catalogue (review, CI self-heal, triage, maintenance) is a useful checklist.
