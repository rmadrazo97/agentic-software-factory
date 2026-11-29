# How to Build a Software Factory That Improves Itself

> **Source record**
> - **ID:** S-004
> - **Author / org:** Zach Lloyd (founder and CEO, Warp; former principal engineer at Google, engineering lead on Google Docs)
> - **Type:** talk (with live product demo of Warp Factories)
> - **Date:** Video uploaded 2026-11-09 to the AI Engineer channel (22:01). The talk page does not name the event.
> - **URL:** https://www.youtube.com/watch?v=nKjPBAw_N_0 (+ talk page with full transcript and slide text: https://ai.engineer/talks/nKjPBAw_N_0-build-software-factory-that-improves-itself)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (full transcript from the ai.engineer talk page; YouTube blocked automated subtitle download)
> - **Cited in:** landscape/01 §3; deep-dives/agent-design/agent-specs-and-constitution.md (Warp row, links this video); deep-dives/observability-and-learning/production-tracing.md (rows "Private Replay Suites", "Warp"); deep-dives/economics/roi-and-maintenance-economics.md ("Warp's 63% Cost-per-PR Reduction", "Observer-Driven Factory PRs"); deep-dives/delivery-workflow/git-and-version-history.md (Warp row)
> - **Content policy:** notes only (copyrighted)

## Summary
Lloyd argues that companies stuck at "interactive prompting" (engineers running Claude Code/Codex on laptops) hit limits on cost control, governance and security, and should move to a **cloud software factory**: a loop where humans put work in and sandboxed cloud agents triage, spec, implement, verify, with humans reviewing spec, code and product. He frames the factory as infrastructure that must be **open** (any model/harness), **adaptable** (fits existing infra) and **defined in code** (versioned), plus "AI sovereignty". The demo shows Warp's internal factory: dashboards (cycle time, spend, cost per PR, human interactions per PR), LLM-as-judge "scorers" (e.g., redundant tests), a self-improvement view that turned 37 observed failures into a proposed PR to the factory definition, and a private benchmark ("WarpBench 0.1") replaying past tasks to map cost vs. correctness.

## Detailed notes
- **0:00–1:00 Intro.** Warp Factories platform; Warp Terminal open source (~65K stars, ~1M active devs per Lloyd).
- **1:00–3:00 Interactive prompting vs. automated development.** Interactive agents are bottlenecked by a person, hard to cost-control and hard to govern. Local agents can do whatever the logged-in user can if compromised; everyone configures their own MCPs/skills/tools, nothing is auditable. Slides: "More AI usage != more business value", "Local agents are ungovernable agents", "Sandbox your agents".
- **3:00–4:00 Cloud software factory loop.** Humans put work in; agents triage, co-write the spec, implement, do computer-use verification; humans review spec, code and product; ship; monitor.
- **4:00–6:00 Infrastructure principles.** Open (open-weight and frontier models; multiple harnesses), adaptable (works with existing infra), defined in code (workflows, skills, MCPs, where agents run), which enables testing factory versions and letting coding agents update the factory. "AI sovereignty matters": own data in/out, own compute, own inference gateway, any model/any harness.
- **6:00–7:00 Measurement first.** Public benchmarks (SWE-bench, Terminal-Bench) and Twitter opinions are not enough; score runs (online evals), feed scores into improvement agents, build your own benchmarks from real tasks.
- **7:00–8:00 Two engineer types.** Product engineers put work into the factory; factory engineers (platform team or everyone) improve skills, context, model mix.
- **8:00–12:00 Demo: control room.** Productivity, DORA-like cycle time, spending views (slides: median cycle time, human interactions per PR, cost per PR $17.63, spend by source). Every engineer's and automation's runs, artifacts and full traces are stored: "the raw material for improving them." Work enters from Slack, Linear (or Jira), GitHub PR comments. Default workflow: an orchestrator agent (slide: "Foreman") dispatches to triage, spec, implementation, code-review steps; each agent definition holds secrets, MCPs, prompt, model. A backing repo holds the full factory definition (agent definitions, automations, benchmarks, where agents run, skills, webhooks).
- **12:00–14:30 Scorers and self-improvement.** Online LLM-as-judge scorers, e.g., "Redundant Tests" (does the implementation agent's final test diff include redundant/low-signal tests); each failure is an improvement opportunity. Self-improvement loop: agents aggregate failure modes, find patterns, propose changes to the factory definition. Example: "Read matching repository skills before implementing" — observed failing 37 times, with a proposed PR to the factory definition. Lloyd shows the proposal; no before/after effect is shown.
- **14:30–17:00 Private benchmarks.** Add past runs to a benchmark suite (the live attempt to add one failed on his chosen example), replay against configurations, get a cost vs. correctness chart. Example: "GLM 5.3 Flash" ~93% correct at ~$2 (slide: $1.99/trial, "most efficient"); "GPT-5.6 Sol (high)" ~95% (slide: 94.8%, $6.23 average cost), about 3× the cost. Use results for model routing on your own stack.
- **17:00–18:00 The factories stack.** Slide layers: 00 factories-as-code, 01 data & context, 02 compute (sandboxed), 03 inference, 04 improvement (benchmarks, scoring), 05 orchestration, 06 access (existing tools).
- **18:00–22:00 Q&A.** Verification: spec-driven development plus computer-use verification producing user-level evidence, to reduce PR pile-ups. Budgeting: measure cost per PR and the share spent on scoring/benchmarking, extrapolate. Building benchmark sets: start by hand with small/medium/hard tasks, or ask the factory to mine past sessions. Correctness in the chart is LLM-as-judge only; human grading recommended but not yet built. Warp Factories is not open source; meant for teams (~10+ engineers), overkill for individuals.

## Key quotes
1. "local agents are ungovernable agents" (slide, ~2:15)
2. "what your coding agents are doing is the raw material for improving them" (9:30)
3. "I saw this fail 37 times and then it's saying okay we can actually fix this with a PR to the factory definition" (14:00)
4. "everything in this chart is driven by LLM as a judge" (20:40)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Local agents inherit user credentials (security) and lack central audit (governance) | Confirmed | ✅ confirmed |
| Three pillars: open, adaptable, defined in code (workflows, skills, MCP servers, environments in Git) | Confirmed ("where do these run" ≈ environments) | ✅ confirmed |
| AI sovereignty: own data, own compute and inference | Confirmed | ✅ confirmed |
| …and "compliance with zero-data-retention (ZDR) policies" | ZDR is not mentioned in the talk; it appears in Warp's launch blog post (see `lloyd-introducing-warp-factories.md`) | ⚠️ differs (different Warp source) |
| Online scorers (LLM-as-judge) detect failure patterns such as redundant test generation | Confirmed | ✅ confirmed |
| Observer agents aggregate failures and propose automated PRs to the factory configuration | Confirmed in substance (the term "observer" is not used in this talk; it is used in the Sept 2026 talk and launch post) | ✅ confirmed |
| 37 failures of agents not reading repository skills → PR to the factory control repo | Confirmed | ✅ confirmed |
| …"permanently resolving the issue across all subsequent runs" | Only the *proposal* is shown; no effect is measured | ❌ not in source |
| Private benchmarks from real past tasks; cost-vs-correctness frontier drives model routing | Confirmed | ✅ confirmed |
| "Mid-tier models achieved 93% accuracy at $2.00 per PR vs. 95% at $6.00 per PR on unoptimized frontier models" | ~93% at ~$2 (GLM 5.3 Flash) vs ~95% at ~3× (GPT-5.6 Sol high, $6.23). These are *per benchmark trial*, scored by an LLM judge, not per PR; "unoptimized frontier" is our framing | ⚠️ differs (unit and framing wrong) |
| "63% cost reduction per PR" from replaying workloads | Not in the talk. The 63% figure is from Warp's Sept 2026 blog posts ($80→$30 per PR), driven mainly by switching to Grok 4.6 (high), not by the GLM result (see `lloyd-warp-factory-benchmarks.md`) | ❌ not in source (different source) |
| "Automated 20–30% of Warp's own PRs" | Not in this talk. Warp's launch post says "about 30% of our tasks" | ❌ not in source (and ⚠️ the number differs elsewhere) |
| Product engineers vs. factory engineers | Confirmed | ✅ confirmed |
| Versioned role files `roles/triager.yaml`, `roles/implementer.yaml`, `roles/reviewer.yaml`, each with MCPs, secrets, models, eval scorers | Talk shows agent definitions with secrets, MCPs, prompt and model in a backing repo, and agents "Foreman", triage, spec, implementation, code-review. No file names are shown; Warp's blog mentions `factory.yaml` + agent definitions. The `roles/*.yaml` paths appear invented | ⚠️ differs (file names not in source) |
| Venue "AI Engineer / Warp" | Published on AI Engineer channel; event not named on the page | ✅ confirmed (event unspecified) |
| Lloyd: founder/CEO of Warp, former Principal Engineer at Google | Confirmed | ✅ confirmed |

## Relevance to our framework
- **Control plane:** factory-as-code repo (agent definitions, automations, triggers, skills, benchmarks, routers) is directly applicable to our factory definition design.
- **Observability/learning:** store all traces and artifacts; online scorers per failure mode; an improvement agent that proposes PRs to the factory definition (human-reviewed); private replay benchmarks with explicit LLM-judge caveats.
- **Economics:** cost per PR, including scoring/benchmark spend, as the core unit; human interactions per PR as an automation metric.
- **Caveats for our docs:** correctness numbers are LLM-judged; the self-improvement effect is not measured in the talk; vendor demo.
