# Build the Workshop Before the Software Factory (slides: "The Software Atelier")

> **Source record**
> - **ID:** S-010
> - **Author / org:** Armin Ronacher (co-founder, Earendil Inc.; creator of Flask)
> - **Type:** talk
> - **Date:** Delivered at AI Engineer Code Summit 2026 (November 2026); video uploaded 2026-11-22
> - **URL:** https://www.youtube.com/watch?v=JNexz3Tbiu8 (+ talk page with full transcript and slide text: https://ai.engineer/talks/JNexz3Tbiu8-build-workshop-before-software-factory)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (full transcript and all 16 slide texts from the ai.engineer talk page; YouTube blocked automated subtitle download)
> - **Cited in:** landscape/01 §4; deep-dives/observability-and-learning/production-tracing.md (Ronacher row); deep-dives/economics/roi-and-maintenance-economics.md ("Generation vs. Attention Bottleneck", "Code Mode")
> - **Content policy:** notes only (copyrighted)

## Summary
Ronacher argues that before building a software factory (mass, unattended production) engineers should build an "atelier" or workshop: learn to use agents as power tools to make more ambitious, higher-quality software. Using analytics of his own Pi coding-agent sessions (March–November 2026), he shows that the unchanged Pi harness became far more capable purely through model progress (fewer corrections, much longer runs), while his human attention stayed flat: ~120–190 prompts/day and only ~10–15 regularly maintained projects despite 141 repos started. He warns about "Wildwuchs" (uncontrolled growth) harming interoperability and open-source collaboration, calls for spending the new capacity on verified, faster, memory-safe software, and sketches where harnesses should evolve: durable (suspendable) agents and Codemode with fast classifier models.

## Detailed notes
**Slide structure (16 slides, four parts):** I · Stable harness; II · What the factory scales; III · The atelier; IV · Where the harness can evolve.

- **0:00–2:30 Thesis ("Before the factory, the atelier").** Everyone is trying to build factories; most of us have not learned to use these tools well in the workshop; the goal is excellent software, "not mass-produced slop". Artist analogy: CNC machines and 3D printers raise ambition. Earendil works on the Pi coding agent; Pi's core harness has not changed in a year (same tools as December 2025) but became much more powerful through models. Many prompting/harness tricks are no longer needed (e.g., the "Pi Auto Research" plugin for goal-driven work became unnecessary).
- **2:30–4:30 Data from his Pi sessions ("I step in less with every model").** Corrections per 100 prompts (keyword heuristic): GPT-5.3 Codex 8.5 → GPT-5.5 7.2 → GPT-5.6 5.3 → Opus 5.5 3.9; Esc-aborts per 100 prompts 13.1 → 12.0 → 10.6 → 7.2. P90 agent work time per prompt: Opus 4.6 2.4 min, GPT-5.3 Codex 5.4, GPT-5.5 5.6, GPT-5.6 8.5, Opus 5.5 14 min; P90 tool calls per prompt 19 → 54 (GPT-5.6). Tool mix with the same harness: newer models lean on Bash (Opus 5.5: 43% Bash text utilities, 6% read tool); Codemode "slowly creeping up". "Astra" and "Sol" omitted for lack of data.
- **4:30–8:00 "The human did not" (what the factory scales).** Human attention is limited and we don't have more humans; starting got fast, finishing and maintaining did not; agents tax systems never designed for it (GitHub, npm, old websites). His prompts/day stayed ~120–190 while agent-active time went from less than a workday to many workdays per day. Repos started (cumulative): 24 (Mar) → 141 (Oct); projects worked on 5+ days per month: 6–13 per month (spoken: "between 10, 15"). Anecdote: a friend fully automated an OSS project's issue→review→commit loop and then turned it off when he stopped caring about the project.
- **8:00–11:00 What the workshop needs.** (1) Being able to say "not like this" (agents are rewarded for completing goals, like RL; risk of the "Simpsons car" of features); (2) true skill vs. agent skill (his son's PRs with the same prompting setup are clearly worse; frustration when colleagues defer to the agent without understanding); (3) moderating speed by one's understanding. His technique: prompt the agent to produce a short executive summary as a typeset HTML page just before verification (~70% through the run), which he often reads instead of the code.
- **11:00–13:30 Resist the temptation.** Sometimes building your own is bad for the ecosystem; "Wildwuchs" (German: uncontrolled growth) harms interoperability; example of a crafted tar archive read differently by different implementations; risk of everyone having divergent "Photoshop clones"; open protocols, specs and file formats matter, but human collaboration is slow; too many forks instead of upstreaming.
- **13:30–15:00 Spend the power on excellence.** More verified software (tooling not there yet), faster and more memory-efficient native software instead of Electron wrappers, more memory-safe languages such as Rust (relevant as models get good at finding security issues).
- **15:00–16:50 Durability.** Runs outlive the process and the human's attention; humans answer in hours so waiting must be durable; durable agents that create durable workflows (start, stop, suspend, resume); flex-scheduled inference is discounted but may stall for minutes, so suspend the agent *and* its sandbox to avoid paying for idle resources.
- **16:50–19:20 Codemode and classifier models.** Bash remains central, but orchestrating subagents and non-LLM decision/classifier models requires composing workflows. Credits Cloudflare with the idea: give the agent JavaScript (in addition to Bash) and route tool calls through it, so loops and concurrency run harness-side without passing through the context; state lives in the transcript; already possible in Codex and Pi. Classifier models (slide: "Fev, Clef, …"; spoken name transcribed as "Jeff"; his blog spells it "Jev") are cheap and fast and avoid the no-KV-cache penalty. Example: 3,000 incoming support requests; the agent writes an on-demand workflow once, each branch decision goes to the classifier (send to an agent vs. ask the customer for more info); "previously that would have taken you hours".
- **19:20 Close: "We can build anything, but should we?"** Push toward more enjoyable and more ambitious software.

> Text cross-checked on 2026-11-29 against your copy of the auto-caption transcript. It matches. Auto-caption errors in that copy: "Amin Ronaha" (Armin Ronacher), "artillery/atilier" (atelier), "Arendel" (Earendil), "vilvs" (Wildwuchs), "Jeff" (Jev); "Chef", used to analyze his sessions, is likely another mis-transcribed tool name.

## Key quotes
1. "Most of us, me included, have not learned to use these tools well in the workshop" (slide 2, ~0:50)
2. "the pi coding agent has not really changed in a year on the core harness" (~1:40)
3. "Human attention is limited, and we do not have more humans" (slide 7, ~4:40)
4. "Starting got fast, finishing and maintaining did not" (slide 7)
5. "'Wildwuchs' harms interoperability" (slide 11, ~11:10)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Ronacher: creator of Flask, co-founder of Earendil "/ the Pi agent" | Co-founder of Earendil; Earendil works on Pi. Pi was created by Mario Zechner, who joined Earendil in April 2026 (Ronacher blog "Mario and Earendil") | ⚠️ differs (not Pi's original author) |
| Venue: AI Engineer | AI Engineer Code Summit 2026 | ✅ confirmed |
| Workshop (atelier) before factory | Core thesis | ✅ confirmed |
| P90 autonomous run time per task grew from 2.5 to >14 minutes | 2.4 min (Opus 4.6, Dec) → 14 min (Opus 5.5); per prompt, his personal sessions | ✅ confirmed |
| Prompts per human per day flat (~120–190) | Confirmed (his own usage) | ✅ confirmed |
| Core Pi harness unchanged for a year; gains from models | Confirmed | ✅ confirmed |
| "Wildwuchs": unattended codebases, loss of standards, fork fragmentation | Confirmed (interoperability, formats, forks vs. upstreaming) | ✅ confirmed |
| Code Mode: agent writes and runs JavaScript/Bash to orchestrate tool calls without saturating context | JavaScript in addition to Bash; tool calls run harness-side outside the context | ✅ confirmed |
| Ultra-fast classifier models "such as 'Jeff'" | Spoken name auto-transcribed as "Jeff"; slide reads "Fev, Clef"; Ronacher's own blog spells it "Jev" | ⚠️ differs (name is a transcription error) |
| Durable agents; suspend/resume sessions and sandboxes for flex scheduling | Confirmed | ✅ confirmed |
| Deep-dive: engineer starts "over 140 repositories in a year", maintenance plateaus at 10–15 | 141 repos started March–October 2026; regularly maintained ~10–15 (spoken) / 6–13 per month (slide); personal data + informal survey of friends | ✅ confirmed (personal data, ~8 months) |
| Deep-dive: "Traced session runtimes climbing … (10–15 repos)" and "Tracing validated replacing context-heavy tool loops with code-mode execution" | Runtimes and repo counts confirmed; he does **not** claim tracing validated code mode (he only notes code mode usage "creeping up") | ⚠️ differs (overstated) |
| Deep-dive: "Filtering 3,000 raw tickets or logs in code … collapses token usage by orders of magnitude" | Example is 3,000 customer support requests routed via a classifier; says it saves hours; no token figures | ⚠️ differs (no token claim) |
| Deep-dive: "Cloudflare's triage pipeline" | Cloudflare credited only for the Codemode idea | ❌ not in source |

## Relevance to our framework
- **Human-attention budget** as a first-class constraint (prompts/day flat, maintenance capacity ~10–15 projects): supports WIP limits and portfolio decisions in our control plane.
- **Review UX:** pre-verification executive summary (typeset HTML) as a checkpoint for humans to intervene mid-run.
- **Execution plane:** durable, suspendable agents and sandboxes (cost-aware scheduling with flex inference); Codemode + classifier models for high-volume, low-latency decisions.
- **Governance/ecosystem:** prefer upstreaming and shared formats over agent-generated forks; dependency policy vs. "write it yourself".
- **New vs. our docs:** model progress alone changed harness behavior (tool mix shifted to Bash) — re-benchmark harnesses on model upgrades; the "true skill vs. agent skill" point for staffing.
