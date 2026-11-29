# Introducing Factory Benchmarks / WarpBench: Measuring Coding Agents

> **Source record**
> - **ID:** S-019
> - **Author / org:** Zach Lloyd, Warp
> - **Type:** article (two related company pages: blog launch post + case-study page)
> - **Date:** Blog post 2026-09-03; WarpBench case-study page dated 2026-09-02 (per page)
> - **URL:** https://www.warp.dev/blog/warp-factory-benchmarks (+ case study: https://warp.dev/factories/benchmarks/warpbench ; note: a search result titled "WarpBench: How we reduced our cost-per-PR 75%" at /blog/warpbench-case-study-reduce-cost-per-pr returned HTTP 404)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (article text of both pages; charts only via captions)
> - **Cited in:** deep-dives/economics/roi-and-maintenance-economics.md ("Warp's 63% Cost-per-PR Reduction"); deep-dives/observability-and-learning/production-tracing.md ("Private Replay Suites", Warp row); deep-dives/delivery-workflow/git-and-version-history.md (Warp row)
> - **Content policy:** notes only (copyrighted)

## Summary
These two pages are the actual origin of the "63% cost-per-PR reduction" that our deep-dives attribute to Lloyd's talk. Warp launched "Benchmarks" for Warp Factories: replay a team's own past agent tasks across model/harness configurations, score with LLM-as-judge scorers, and view Pareto charts; then encode the winner as a classifier-driven custom model router defined in code. Internally ("WarpBench", 30 tasks), switching the default implementation model from an Opus-5-heavy auto-router to Grok 4.6 (high) dropped cost from about $80 to about $30 per completed PR (≈63%), with merge rate unchanged and LLM-judged task compliance rising 69% → 87%; a broader run then favored GPT-5.6 Sol.

## Detailed notes
**Blog post (2026-09-03), "Introducing Factory Benchmarks".**
- Benchmarks in early access: "the first model bench generated from your own coding tasks"; like SWE-bench/Terminal-Bench but on your own tasks and context; frontier and open-weight models; other harnesses (Claude Code, Codex) "soon".
- Claim: internal configuration changes reduced costs by 63% "on certain types of tasks without impacting quality"; later: WarpBench lowered internal cost per PR by about 63% over the past couple of weeks; GPT-5.6 Sol (high) wins WarpBench overall.
- Primitives: (1) factory defined as `factory.yaml` + agent definitions (A/B-testable states); (2) all traces and metadata stored (prompt, conversation, git state pre/post, PR, artifacts; can be kept inside an enterprise security boundary), enabling replay from initial state under any configuration; (3) Scorers = LLM-as-judge rubrics (correctness, efficiency, verbosity, cost, …), also used for self-improvement.
- Execution: matrix of tasks × configurations, configurable repetitions (cost vs. variance); Pareto graphs per dimension.
- Walkthrough: ask the foreman in Slack to build a task set (e.g., 5 tasks with ≤50 LOC UI changes); bake-off of Grok 4.6 (med), GLM 5.3 Flash, Claude Opus 5 (med) in Warp's harness. Benchmarks are "not cheap"; run on new model releases or prompt/skill/context changes.
- Apply results via custom model routers: classifier-driven rules defined in code that the agent can create and edit; example routes simple server-UI tasks to Grok 4.6 (med).

**Case-study page (2026-09-02), "WarpBench".**
- Headline: cost per PR $80 → $30. Public benchmarks are saturated/leaked; internal ones grade your real workflows.
- Task set: foreman mined past runs for 30 representative tasks (S/M/L/XL) across Go/React server and Rust client (UI, DB, business logic, systems). Models: Opus 5, GPT-5 Sol, Gemini 3.7, Grok 4.6, GLM 5.3 Flash; harness Warp Agent. Setup < 30 min.
- Replay: git rehydrates code *and* the factory configuration at that point in time; sandboxes; LLM-as-judge scoring (cost, quality, verbosity, custom). Full run took 3h46m and cost $2,130.57.
- Results: first iteration (simple UI/backend tasks) → Grok 4.6 (high) matched quality at half the cost; made primary implementation agent; previously "auto (genius)" routing mostly to Opus 5 on complex tasks. Outcome ≈$80 → $30 per completed PR, merge rate constant, task-compliance score 69% → 87%. Broader run → GPT-5.6 Sol now default, expecting ~25% further improvement. (The results chart's alt text gives median cost per PR of $81.13 on Aug 26 vs. $19.06 on Aug 30, which is lower than the "$30" headline; the page does not reconcile the two.)
- Next: slice task sets (language, complexity, client/server) for routing; cross-harness benchmarking; A/B testing routing rules because retroactive benchmarks assume future tasks resemble past ones.

## Key quotes
1. "Using Benchmarks, we reduced Warp's internal factory cost per PR from $80 to $30" (WarpBench headline)
2. "We've used WarpBench to lower internal cost per PR by about 63% over the past couple weeks." (blog post)
3. "Note that these benchmarks are not cheap to run" (blog post)
4. "custom model routers are defined in code and the agent can create and tweak them" (blog post)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Warp cut cost-per-PR by 63% via private replay benchmarks | ≈63% ($80 → $30 per completed PR), self-reported, over ~2 weeks; "on certain types of tasks" in one sentence | ✅ confirmed (source is these blog pages, not the talk) |
| Attributed to the talk "How to Build a Software Factory That Improves Itself" | The talk does not mention 63% | ⚠️ differs (wrong citation) |
| 63% driven by mid-tier models at 93% accuracy / $2 per PR vs. frontier at 95% / $6 per PR | The saving came mainly from switching to Grok 4.6 (high) ("same quality, half the cost"); the 93%/$2 vs 95%/$6 figures are per-trial benchmark numbers from the talk (GLM 5.3 Flash vs GPT-5.6 Sol), and GPT-5.6 Sol (the expensive one) then became the default | ❌ conflated (numbers from different contexts) |
| "without sacrificing output quality" | Merge rate constant; LLM-judged compliance 69% → 87% | ✅ confirmed (with LLM-judge caveat) |
| Replays historical production sessions (e.g., frontend bug fixes) | Replays past agent runs; simple UI tasks used as example | ✅ confirmed |
| Model routing driven by benchmarks | Custom classifier-driven routers in code | ✅ confirmed |

## Relevance to our framework
- **Learning/economics planes:** concrete recipe for private benchmarks: store full traces + factory config snapshot; replay from initial git state; LLM-judge scorers with repetitions; Pareto selection; encode as routing rules in code; re-run on model releases.
- **Cost model:** benchmark runs themselves cost real money (~$2.1K for 30 tasks × 5 models), so budget for evaluation explicitly.
- **Caveats:** self-reported vendor numbers; correctness is LLM-judged; retroactive benchmarks may not predict future work (Warp itself calls for A/B tests). Our deep-dive numbers should be corrected.
