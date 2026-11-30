# How Missions Work (+ Missions docs: "Planning & Validation")

> **Source record**
> - **ID:** S-151
> - **Author / org:** Theo Luan, Factory (blog); Factory docs team (docs page)
> - **Type:** article (company engineering blog + product docs) (folder: `articles/`)
> - **Date:** 2026-04-10 (blog); docs page undated, current as retrieved
> - **URL:** https://factory.ai/news/missions-architecture (redirects to https://factory.com/news/missions-architecture); https://docs.factory.com/features/missions/planning
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of both pages read (charts read as their text labels)
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Factory's Missions run large builds with an orchestrator, fresh worker agents per feature, and independent validators. The key move for Q23: **before any feature is defined, the orchestrator writes a "validation contract"**, a finite checklist of behavioural assertions, each naming the tool to test it with and the **evidence to capture** (screenshots, network calls). Workers write tests before code; at each milestone, fresh "user-testing validators" exercise the running app as a black box against the contract, and "scrutiny validators" review code and trajectories. Failures become fix features, and the milestone re-validates until it passes. The docs add what the *project* must supply so the factory can test itself: one command to start the stack, logs on disk, and a programmatic way to drive the app (Factory ships `agent-browser` and `tuistory`).

## Detailed notes

### Rationale (blog)
- Agents are "highly reactive to their context". Two failure modes: irrelevant context accumulates on broad tasks; "adversarial" context accumulates when an implementer evaluates its own work (bias toward confirming what it did).
- Design principles: separation of concerns and incentives (orchestrator plans and steers; workers implement but do not judge correctness; validators judge but do not fix); **TDD at two levels**; externalised state; per-role model choice (validators chosen for "thoroughness and skepticism").

### The validation contract
- Order: user describes the goal → orchestrator asks clarifying questions until requirements are unambiguous → writes the validation contract → only then decomposes into features, each of which *claims* the assertions it will fulfil → groups features into milestones.
- Why first: if features came first, the contract "would be influenced by the implementation it had already planned".
- Shared state files: `validation-contract.md`, `features.json`, `services.yaml`, `AGENTS.md`, plus a knowledge library that grows during the mission.
- Example assertions (shown in the post): an ID (`VAL-AUTH-001`), a behaviour ("valid credentials → redirected to dashboard"), `Tool: agent-browser`, and `Evidence: screenshot, network(POST /api/auth/login -> 200)`; a cross-cutting one (`VAL-CROSS-001`) requires two screenshots (guest view, authenticated view).

### Execution and validation
- A programmatic runner spawns a fresh worker per feature; each writes tests first, then implements.
- At milestone end: **scrutiny validators** review each worker's implementation and trajectory and write knowledge updates into shared state; **user-testing validators** use the system "the way a real user would" and check the contract.
- Orchestrator turns findings into targeted fix features, re-validates; loop until pass. If implementation or validation is blocked, the mission halts and control returns to the user.

### Reported numbers (one Slack-clone mission, Factory's own figures)
- 16.5 h runtime: orchestration 2.3%, implementation 60.5%, **validation 37.2%**.
- 185 agent runs (1 orchestrator with 12 subagents, 63 workers, 27 validators with 82 subagents); 778.5M tokens (validation 263.8M).
- 38.8k lines, 52.5% of them tests; 89.25% statement coverage.
- Six milestones, each converging in 2–4 validation rounds; validators raised 81 issues (65 blocking); 21 fix features vs 40 original (34.4% of implementation work).

### Docs: Planning & Validation
- Planning is "where Missions deliver the most value": features, order, milestones, skills involved and how work gets validated; Droid pushes back and iterates with the user; execution then follows an "approved plan" monitored in Mission Control.
- Milestones set validation frequency; QA-style validation can be disabled per mission.
- **"Development scripting for QA"**: one command that starts backend, frontend and services; logs routed to files on disk; modest resource use; a programmatic way to send input. Factory ships `tuistory` and `agent-browser` for web, Electron and terminal UI apps; other app types need a custom toolchain. Warning to redact secrets in logs and keep logs out of VCS and CI artefacts.
- Cost heuristic: runs ≈ features + 2 × milestones, as a floor.

## Key quotes
1. "An agent that implemented something is worse at objectively evaluating its own work than a fresh, unbiased reviewer." (blog, Rationale)
2. "If it had created the features first, the contract would be influenced by the implementation it had already planned." (blog, TDD at two levels)
3. "a finite checklist of testable behavioral assertions that define completion and correctness for the mission." (blog, The System)
4. "Missions validate their own work by exercising your running application" (docs, Development scripting for QA)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-040: Missions do planning + validation | Confirmed; validation is milestone-based, contract-first, with separate scrutiny and user-testing validators | ✅ confirmed (adds detail) |
| F-003: the agent that does the work never approves its own gate | Same principle inside the factory: workers never judge correctness; independent validators do | ✅ consistent |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** adopt the **validation contract written before the plan** as the per-work-item artefact that defines "done". It is generated from requirements, reviewed by the human at plan approval, and then drives both worker TDD and black-box validation. Pair it with Factory's onboarding checklist for the project (single start command, logs to disk, a driver) as the factory's first job on a new client repo.
- **(b) Choosing the method:** each assertion names its *tool* (`agent-browser`, network check, etc.), so method choice is made per assertion at planning time rather than globally. Our contract format should carry a `Tool:` field the factory fills from what the repo supports.
- **(c) Evidence:** each assertion names its *evidence* (screenshot of state X, network call Y → 200). That makes evidence required and checkable, and gives us a natural attachment list when closing a ticket. Budget note: validation took 37% of runtime in Factory's example, so evidence-heavy gates must be sized.
