# Code for Machines, Not Just Humans: Quantifying AI-Friendliness with Code Health Metrics (+ "CodeHealth Predicts the Token Cost of Agentic Code Review" and the CodeScene CodeHealth MCP server's agent guidance)

> **Source record**
> - **ID:** S-395
> - **Author / org:** Markus Borg (CodeScene and Lund University), Nadim Hagatulah (Lund University), Adam Tornhill (CodeScene), Emma Söderberg (Lund University). Follow-up: Lo Gullstrand Heander, Markus Borg, Emma Söderberg, Christofer Rydenfält. Product: CodeScene AB (`codescene-oss/codescene-mcp-server`)
> - **Type:** paper (+ platform/repository)
> - **Date:** arXiv 2601.02200 v1, 2026-01-05; follow-up arXiv 2610.21914 v1, 2026-10-15; MCP repo last commit 2026-11-23
> - **URL:** https://arxiv.org/abs/2601.02200 (HTML: https://arxiv.org/html/2601.02200v1) + https://arxiv.org/abs/2610.21914 + https://github.com/codescene-oss/codescene-mcp-server (README, docs/AGENTS-standalone.md, docs/tools.md)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: 2601.02200 read in full via HTML (methods, results, recommendations, limitations); 2610.21914 abstract only; MCP repo README, agent guidance and tool reference read (the server's closed-source analysis engine was not inspected)
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (2601.02200 under arXiv non-exclusive licence; 2610.21914 CC BY 4.0; MCP server under CodeScene's own mixed open/closed licence)

## Summary
CodeScene's research group tests whether code that is healthy for humans is also easier for AI. On 5,000 Python files, five open-weight models broke tests less often when refactoring **Healthy** code (CodeHealth ≥ 9) than Unhealthy code (8.6 to 15.1 points lower break rate); frontier Claude showed no significant difference and broke only about 5% overall. CodeHealth was the best of the tested predictors but a weak classifier (AUC about 0.55), so the authors recommend it as a **soft gate**: let AI work first where code is healthy, and expect more human oversight where it is not. A pre-registered follow-up on 465 real agent-authored PRs finds each CodeHealth point associated with 3.5% to 6.1% lower token cost for an agentic review-and-fix pipeline. CodeScene ships the idea as a local MCP server whose agent guidance makes a "code health safeguard" mandatory before commit and before PR.

## Detailed notes
**Paper 1: "Code for Machines, Not Just Humans" (2601.02200).**
- *Metric.* CodeHealth (CH) is CodeScene's proprietary file-level score from 10 (best) to 1, built from the number and severity of detected code smells (25 for Python). Bands: Healthy ≥ 9, Warning 4 to < 9, Alert < 4; the paper groups Warning and Alert as Unhealthy.
- *RQs.* RQ1 does LLM perplexity differ between Healthy and Unhealthy code; RQ2 does the AI refactoring break rate differ; RQ3 how well does CH predict breaking.
- *Data.* 5,000 Python solutions from DeepMind's CodeContests: each has at least one CodeScene smell, 60 to 120 SLOC, passing tests, diversity enforced by CodeBLEU filtering; stratified Healthy/Unhealthy.
- *Models.* Gemma-3-27b, GLM-4-32B, Granite-4.0-H-Small, gpt-oss-20b, Qwen3-Coder-30B on all 5,000; Claude Sonnet 4.5 via API and Claude Code (v2.0.13) as an agent on 1,000. A refactoring is correct if tests still pass.
- *Results.* RQ1: perplexity differences are negligible, so "how surprising the code is to the model" does not track health. RQ2: all five open models break tests less often on Healthy code (risk differences −8.6 to −15.1 pp; relative risks 0.69 to 0.85); Sonnet and Claude Code show no significant Healthy/Unhealthy gap, with Claude Code at about 5% breaks. RQ3: CH is the top feature in every decision tree and carries roughly 3 to 10 times the predictive information of perplexity or SLOC, but the trees classify poorly (AUC 0.544 to 0.565); odds ratios 1.22 to 1.42 per standard deviation of CH.
- *Recommendations.* Use CH as a soft gate for AI deployment: start AI refactoring in Healthy code, raise CH in target areas before scaling AI there, plan more human oversight in Unhealthy code. The right threshold is task- and model-specific.
- *Limitations.* Only refactoring measured; competitive-programming code, not production; single runs of non-deterministic models; the Claude sample is smaller; very low CH (< 7) under-represented; several authors work for CodeScene, which sells the metric.

**Paper 2: "CodeHealth Predicts the Token Cost of Agentic Code Review" (2610.21914, abstract).**
- Pre-registered. 465 agent-authored PRs from 246 repos (AIDev dataset), stratified by CodeHealth and PR footprint; a frozen five-agent review-and-fix pipeline run with three LLMs; mixed model with a repository random intercept.
- For all three LLMs the CodeHealth coefficient is negative with a 95% CI excluding zero: each point is 3.5% to 6.1% lower token cost. CodeHealth is unrelated to PR footprint, so size does not explain it. Two of three registered smells predicted fix cost. Batch fixing left median CodeHealth unchanged.
- Exploratory: the extra cost sits in the review stage, where agents iterate more on unhealthy code without writing more comments. Adjusting for the size of the scored files removes the association, which the authors read as mediation by file size. Their conclusion: refactoring pays off for agent-reviewed code when it changes structure and file size, not just the score.

**Product: CodeHealth MCP server (repo).**
- Runs locally; exposes CodeScene's analysis as MCP tools to Copilot, Cursor, Claude Code, Kiro and others; ships public agent skills (safeguarding AI-generated code, guiding refactoring, prioritizing technical debt, risk-based testing, routing work with code ownership) and a git `pre-commit` hook.
- Tools: `code_health_score` (one file, 10.0 to 1.0), `code_health_review` (score plus smell findings), `pre_commit_code_health_safeguard` (all modified and staged files, reports regressions), `analyze_change_set` (branch vs base ref, a PR pre-flight), `code_health_refactoring_business_case` (stepwise targets: 5.15 "industry average", 9.1 "top 5%", 10.0), and tools to validate and edit a `code-health-rules.json` of thresholds and weights.
- The copy-into-your-repo `AGENTS.md`: treat Code Health as authoritative; target 10.0; safeguard all AI-touched code before suggesting a commit; on regression, review, refactor until restored, and do not mark ready unless the risk is explicitly accepted; refactor in 3 to 5 small reviewable steps, re-scoring after each; if asked to bypass, warn and recommend follow-up refactoring.
- Note: the enforcement is an instruction to the agent plus an optional local hook; nothing in the repo shows a server-side merge gate.

## Key quotes
1. "Our findings confirm that human-friendly code is also more compatible with AI tooling." (2601.02200, Conclusion)
2. "In practice, code quality will likely be a prerequisite to realize the promised benefits of the AI acceleration." (2601.02200, closing discussion)
3. "each CodeHealth point was associated with 3.5% to 6.1% lower token cost" (2610.21914, Abstract)
4. "If Code Health regresses or violates goals, **refactor — don't declare done.**" (MCP repo, docs/AGENTS-standalone.md, Agent TL;DR)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-248 (CodeScene docs): hotspots and code health guide where to spend effort | Code health also predicts AI refactoring break rates (open models) and agent review token cost | ✅ extends to agents |
| docs/agents: `core:verify` review brief is advisory and can only raise a tier | CodeScene's own guidance says CH should be a *soft* gate; the predictor is weak (AUC ~0.55) | ✅ consistent: a health signal fits "raise review", not "decide merge" |
| F-006: route low-risk classes to auto-merge | Healthy areas are where AI changes break less; unhealthy areas need more oversight | ✅ supports using area health as one routing input |

## Relevance to our framework
- **(a) Pattern:** (1) a *no-regression* health check on the diff (before commit and before PR), and (2) *area health as a routing input*: changes that touch unhealthy files get more review, and cleanup is scheduled in hotspots before autonomy is widened there.
- **(b) Lightest adoption:** borrow, don't build. If the client has CodeScene (or another health tool), the project verify skill (F-007) calls it and the result becomes one more required status in the client CI; a "health regressed" result raises the merge tier, it never lowers one (docs/agents). A client without such a tool gets the free equivalents (S-397 Sonar new-code gate, S-398 jscpd baseline, linters with complexity rules). The MCP server is just another door-side tool the implementer may use inside its loop.
- **(c) Values:** serves *Safe by structure* only when the check runs in CI as a required status, not as an `AGENTS.md` instruction (CodeScene's mandatory safeguard is a prompt; our value test "does it hold if no skill is loaded?" fails unless CI enforces it). Serves *Seams, not vendors* if the factory names the capability ("code-health check on the diff") and the client maps it to CodeScene, Sonar or jscpd. Strains *Thin by default* if we standardize on one proprietary score.
