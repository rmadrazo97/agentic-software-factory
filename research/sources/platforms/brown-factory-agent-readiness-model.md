# Agent Readiness (Factory): the Agent Readiness Model, `/readiness-report`, `/readiness-fix` and the readiness dashboard (+ launch post "Introducing Agent Readiness")

> **Source record**
> - **ID:** S-220
> - **Author / org:** Factory (factory.ai, now also factory.com)
> - **Type:** platform/repository: product documentation + launch post (folder: `platforms/`)
> - **Date:** launch post 2026-01-20; docs undated (current as retrieved)
> - **URL:** https://docs.factory.ai/agent-readiness/overview ; https://docs.factory.ai/agent-readiness/readiness-report ; https://docs.factory.ai/agent-readiness/dashboard ; launch post https://factory.com/news/agent-readiness (redirected from https://factory.ai/news/agent-readiness)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ the three docs pages read in full as Markdown; 🟡 the launch post read through a summarising fetch plus a raw-HTML grep (pillar-by-pillar click-through content and the example reports at factory.com/agent-readiness were not read; the Readiness Reports API reference was not read)
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted)

## Summary
Factory scores how well a **repository** supports autonomous agents, not how good the agent is. The Agent Readiness Model checks 60+ mostly file-existence and configuration criteria, grouped into technical pillars (nine in the current docs, eight in the launch post) and five gated maturity levels (Functional, Documented, Standardized, Optimized, Autonomous). A droid runs the check with `/readiness-report` (detects languages, discovers each deployable app in a monorepo, scores repo-scoped and app-scoped criteria), stores the report, and `/readiness-fix` starts an agent session that remediates failing criteria (e.g. adds an `AGENTS.md`, linters, pre-commit hooks). An org dashboard tracks levels over time, with custom criteria. The launch post frames Level 3 as the target for most teams and reports that grounding each LLM evaluation on the previous report cut score variance from ~7% to 0.6%.

## Detailed notes

### Why (launch post)
- Inconsistent agent results are usually blamed on the model; Factory argues the cause is the environment: slow CI, undocumented env vars, build steps that live only in chat. Without feedback loops an agent cannot verify its own work. Good feedback loops help every agent, not just Factory's.

### Levels (docs, overview)
| Level | Name | Example criteria |
|---|---|---|
| 1 | Functional | README, linter, type checker, unit tests |
| 2 | Documented | AGENTS.md, devcontainer, pre-commit hooks, branch protection |
| 3 | Standardized | integration tests, secret scanning, distributed tracing, metrics |
| 4 | Optimized | fast CI feedback, regular deployment frequency, flaky-test detection |
| 5 | Autonomous | self-improving systems; complex requirements decompose into parallel execution |
- Gating: a level unlocks when 80% of the previous level's criteria pass (the launch post words it as 80% of that level plus all previous levels). Criterion "difficulty"/tier follows level: Basic (L1–2), Intermediate (L3), Advanced (L4–5).
- Launch post (as summarised by our fetch; wording not verified verbatim): Level 3 is the production baseline (E2E tests, maintained docs, security scanning, observability) that supports routine bug fixes, tests, docs and dependency upgrades. Verified in the raw page: the key org metric is the percentage of active repos at Level 3 or higher, which the post calls more actionable than an average score.

### Pillars
- **Docs (nine):** Style & Validation; Build System; Testing; Documentation; Development Environment; Debugging & Observability; Security; Task Discovery (issue/PR templates, labels); Product & Experimentation (analytics, experiment infra). Each has a "why it matters for agents" rationale, e.g. build commands must be documented and deterministic so agents need not guess flags; Documentation must be "discoverable, accurate, and maintained" (AGENTS.md, README, documentation freshness).
- **Launch post (eight):** Style & Validation, Build System, Testing, Documentation, Dev Environment, Code Quality, Observability, Security & Governance. The two lists differ (the docs add Task Discovery and Product & Experimentation; the post has Code Quality). We record both; the docs are the newer text.

### Scopes and monorepos
- **Repository scope** criteria run once (CODEOWNERS, branch protection). **Application scope** criteria run per app in a monorepo (linter, unit tests), giving scores like `3 / 4` apps passing.
- `/readiness-report` steps: language detection (JS/TS, Python, Rust, Go, Java, Ruby) → sub-application discovery (mono-repo vs single service; finds "independently deployable applications") → criteria evaluation → report storage → summary with 2–3 highest-impact action items. Requires a git repo with an `origin` remote (used to key the report).

### Remediation and tracking
- `/readiness-fix` loads the latest stored report and runs a normal, reviewable agent session that fixes failing criteria one at a time; accepts natural-language focus (e.g. "do not touch CI configuration"). Re-run `/readiness-report` to confirm.
- Dashboard: org score = floor(average repo level); radar chart by category; level over time; per-criterion cards with pass/fail reason and a **Remediate** button; a banner when reports are older than 30 days; repo tags and filters. Managers/Owners can define **custom criteria** (name, description, level, scope, evaluation instructions); Droid evaluates them, but they do not affect the level.
- API: a Readiness Reports API for CI checks, custom dashboards and alerts when scores drop (launch post).

### Non-determinism (launch post)
- LLM-evaluated criteria varied between runs. Grounding each evaluation on the previous report for the same repo reduced variance from an average of 7% (spikes to 14.5%) to 0.6%, stable for six weeks across 9 benchmark repos.
- Example open-source scores in the post: CockroachDB Level 4 (74%), FastAPI Level 3 (53%), Express Level 2 (28%).

## Key quotes
- "The agent is not broken. The environment is." (launch post)
- "Level 3 is the target. Most teams should aim here first." (launch post)
- "We solved this by grounding each evaluation on the previous report for that repository." (launch post)
- "Agents need written instructions that are discoverable, accurate, and maintained." (docs, Documentation pillar)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-040 lists "Agent Readiness: a model/score of how agent-ready a repository is (`/readiness-report`, dashboard, API)" from index descriptions only | Confirmed in the docs, with five levels, 80% gating, repo vs app scope, `/readiness-fix` remediation and custom criteria | ✅ confirmed (and detailed) |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** adopt a readiness check as the first step of onboarding a client repo: a skill (e.g. `core:assess-readiness`) that emits a scored report with repo-scoped and app-scoped criteria, gated levels, and 2–3 action items, followed by a remediation lane that opens normal PRs. Ground each new evaluation on the previous stored report to keep scores stable. Make "Level 3" (tests, docs, CI, security scanning) the precondition for autonomous lanes; below it, only the human-hours lane or a "readiness-fix" lane runs.
- **(b) Declaring stacks and apps as code:** the "sub-application discovery" step is the bridge: the assessment can *propose* the app list that the `.factory/` manifest then declares (we have no App kind yet; the discovered list is a natural input for one).
- **(c) Sharing context across apps:** custom criteria per org are a central, shared standard applied to every repo; the org dashboard is a cross-repo view.
- **(d) Stack-agnostic:** criteria are capabilities (has linter, has type checker, build command documented) rather than tool names, so they apply to any stack. Fits our "capabilities, not vendors" rule.
- **Fit with `.factory/`:** readiness criteria could live in a pack skill's `references/`; org-specific custom criteria in `.factory/skills/`; a Policy could require a minimum readiness level before a lane with `maxOpenPRs > 0` is allowed (a guardrail, not a setting).
