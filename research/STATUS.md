# Research Status

> Last updated: 2026-11-30 · The living view of **what we know, what is missing, and what to research next**. Update it whenever a source or finding is added.
> Legend: ✅ well covered · 🟡 partial · 🔴 missing · ❓ needs your input

## 1. Coverage by design area

How well the research supports each area we must design. **Feeds** = the phase that will consume it.

| # | Design area | Status | What we have | What's missing / needs clarification | Feeds |
|---|---|---|---|---|---|
| 1 | Agent roles & AgentSpec | 🟡 | Schema; 4 role templates (Triager/SRE, Implementer, Reviewer, FinOps) | No roles for the *front* of the line: discovery/spec writer, architect/planner, QA/E2E, docs/handover writer | Ph 4 |
| 2 | Skills (format, lifecycle, registry) | ✅ | Schema, progressive loading, crystallization flywheel, security rings, deprecation | Format is Claude-style; must become **harness-neutral** (ADR-0002) | Ph 4 |
| 3 | Git / PR workflow | ✅ | Dual-level commits, `.factory/` state, worktrees, PR dossier, diff backstop | GitHub-specific (`gh`); **who merges** (us vs. client) and how to adapt to each client's existing conventions | Ph 3, 5 |
| 4 | Verification funnel | ✅ | Cost-ordered 4-stage funnel; plan-stripped reviewer; evidence requirements | Stance on **LLM-as-judge** is now clear from primary sources ([F-002 §2.2](findings/F-002-primary-source-verification.md)): deterministic gates first, model review as an *advisory* layer. Still open: **who writes acceptance tests** to avoid circular verification (StrongDM holdout scenarios are a candidate) | Ph 3, 6 |
| 5 | Observability & learning loop | ✅ | Trace hierarchy, trace selection, daily sweep, living spec, graduation protocol | Langfuse-specific (need OTel-neutral); **who does daily rulings across many clients** (your attention budget); per-client vs. cross-client learning | Ph 4, 5 |
| 6 | Execution / sandboxes | 🟡 | Options named (E2B, Modal, devboxes), pre-warmed snapshots, suspend/resume | No selection criteria, cost model, or client-hosted (Line B) variant | Ph 5 |
| 7 | Intake / event bus | 🟡 | Normalized bus, dedupe, circuit breakers, cheap classifiers | No intake design for *human* requests (feature asks from clients), only alerts and tickets | Ph 3, 5 |
| 8 | Control plane / orchestration | 🟡 | Factory-as-code, concurrency caps, kill switch, observer PRs | No orchestration model (state machine, durable workflows, retries, human-gate mechanics) | Ph 5 |
| 9 | Model routing & cost | 🟡 | Pareto routing, private replay benchmarks, budget caps | Uber's 6-term equation now captured (users × sessions × turns × requests × tokens × price). Still missing: our own unit-cost model for pricing | Ph 5, 7 |
| 10 | Security & governance | ✅ | Identity (F-013), security and isolation (F-015), one factory per client (decision log) | Compliance sheet and contract terms need counsel | Ph 6 |
| 11 | Day-2 AMS | 🟡 | Telemetry triage, read-only SRE, GitOps mutation, FinOps | SLO definitions, production-access model per client, incident communication with the client, on-call | Ph 3, 7 |
| 12 | Maturity model | 🟡 | Cortex's 5 levels captured (1 Evangelists → 2 Automations → 3 Human-driven/agent-assisted → 4 Human-assisted/agent-driven → 5 Autonomous delivery); Ronacher's "workshop" | Our own autonomy ladder (decision D1) | Ph 1, 3 |
| 13 | **Discovery → spec** (front of the line) | 🔴 | StrongDM NLSpecs and scenario/holdout validation now captured; Horthy's "plan by expected pain" | Everything: how vague business intent becomes machine-verifiable specs, plus the human gates on it | Ph 3 |
| 14 | **Brownfield onboarding / readiness** | 🔴 | — | Assessment method, readiness scoring, `AGENTS.md` bootstrap, test-gap handling | Ph 3 |
| 15 | **Greenfield bootstrapping** | ✅ | [F-017](findings/F-017-starting-a-new-product.md), [new-product design](../docs/new-product/README.md) | Second stack reference when a client needs it | Ph 3, 4 |
| 16 | **Migration method** | 🔴 | Case metrics only (Spotify) | Fleet-wide change method, per-repo verification, rollout waves | Ph 3, 4 |
| 17 | **Handover & comprehension** | 🔴 | Problem is named (comprehension debt) | Which artifacts the client receives and how we verify they *understand* them | Ph 3, 6 |
| 18 | **Commercial model** | 🔴 | — | Pricing per offer, inference cost pass-through, sharing efficiency gains | Ph 7 |
| 19 | **Legal / IP / liability** | 🔴 | — | Code ownership, license hygiene of generated code, provider data terms, liability for defects | Ph 6, 7 |
| 20 | **Operator / team model** | 🟡 | Warp's product vs. factory engineers; Cognition's 2–3 person pods | Solo at launch (owner, 2026-11-30); ❓ first hire | Ph 2 |
| 21 | **Client value reporting** | 🔴 | Internal ROI scorecard only | Client-facing metrics and report format | Ph 7 |

**Summary:** the *engine room* (rows 2–5) is well researched. The *front of the line* and the *business wrapper* (rows 13–21) are mostly missing. Most of those gaps are **design work, not research**: we will fill them in Phases 2–7 from your experience and judgment, not from more reading.

---

## 2. Research agenda (open questions)

Questions we still want sources for, ordered by how much they block the design. Add sources to [inbox.md](inbox.md) against a question number.

> **Advisor review (2026-11-29):** two independent reviews (one by Fable, one from a buyer's perspective) found the same blind spot: our evidence is almost all supply-side, from large companies with platform teams and from vendors. Nothing yet shows that our target clients want this or will pay for it, and the planned Factory Core risks becoming a platform that vendors are about to ship. Q11–Q21 come from that review; Q4, Q5 and Q10 were reframed.

| # | Question | Blocks | Known leads |
|---|---|---|---|
| Q1 | How do practitioners turn vague client intent into machine-verifiable specs? | Phase 3 (row 13) | **Answered in draft by [F-008](findings/F-008-intent-to-spec.md)**; ideas I-029 to I-032 |
| Q2 | How should an existing (possibly large, complex) codebase be assessed and onboarded, and how does one factory work across several apps with centralized context, agnostic to stack? | Phase 3 (row 14) | **Answered in draft by [F-010](findings/F-010-onboarding-and-multi-app.md)** and the [onboarding design draft](../docs/onboarding/README.md) |
| Q3 | Who writes acceptance tests so verification isn't circular? | Phase 3, 6 (row 4) | **Answered in draft by [F-007](findings/F-007-self-built-qa-gates.md)** (validation contract, I-023) |
| Q4 | What is our cost per accepted change by task class, including human review time? (Pricing follows from it; reframed after the advisor review.) | Phase 7 (row 18) | **Answered (v1 decided) by [F-027](findings/F-027-business-first-proposal.md)** and the [business design](../docs/business/README.md); numbers calibrated in pilots |
| Q5 | Should clients share a factory at all, or does per-client deployment (client's own VCS, model keys, cloud) remove the tenancy problem? If they share: how to isolate them (reframed after the advisor review). **Closed for v1 (2026-11-29):** no sharing; Line A is one VM per client ([decision log](../docs/decisions/README.md), round 2, item 16) | Phase 6 (row 10) | Deployment models of Warp [S-044](sources/platforms/warp-factories.md), Devin [S-039](sources/platforms/devin.md), Factory.ai [S-040](sources/platforms/factory-ai-droids.md), Mastra [S-042](sources/platforms/mastra-factory.md) |
| Q6 | What handover artifacts actually preserve client comprehension? | Phase 3, 6 (row 17) | **Answered in draft by [F-022](findings/F-022-client-delivery.md)** and the [delivery design](../docs/delivery/README.md) |
| Q7 | Legal/IP: ownership, licensing and liability for agent-written code | Phase 6, 7 (row 19) | **Answered in draft by [F-021](findings/F-021-compliance-and-legal.md)** and the [compliance design](../docs/compliance/README.md); counsel reviews before first use |
| Q8 | How does the factory run portably (laptop/VPS → cluster) and run agents and client apps in containers: isolated, stateful, idle-heavy workloads with fast start, no wasted compute and scale, on existing tools? | Phase 5 (row 6) | **Answered in draft by [F-011](findings/F-011-runtime.md)** and the [runtime design draft](../docs/runtime/README.md) |
| Q9 | How do autonomous development, autonomous maintenance (AMS) and human working hours (any employee, agent-first) share one factory? | Phase 2, 3, 5 (rows 7, 8, 11, 20) | **Answered in draft by [F-003](findings/F-003-three-lanes-one-factory.md)**; ideas I-007 to I-012 |
| Q10 | How do employees interact with the factory at each company size (solo 1–5, startup 5–30, SMB 50–150)? CLI first, then Slack, Teams and Telegram. What is the smallest already-standardized neutral surface (AGENTS.md, Agent Skills, MCP, git, OpenTelemetry) we can build on, so neutrality costs no code? | Phase 2, 4, 5 | **Answered in draft by [F-004](findings/F-004-one-server-thin-clients.md)**; ideas I-013 to I-018; [ADR-0003](../docs/adr/0003-doors-not-a-harness.md) accepted |
| Q11 | Which parts of our planned Factory Core will Claude Code, Cursor, Copilot and Devin ship natively within 12 months? | Everything (what we build at all) | **Answered (v1 decided) by [F-027](findings/F-027-business-first-proposal.md)** and the [business design](../docs/business/README.md); numbers calibrated in pilots |
| Q12 | Will solo founders, startups and SMBs pay for a governed factory, for what, and why not just buy agent seats? | Phase 1, 7 | **Answered (v1 decided) by [F-027](findings/F-027-business-first-proposal.md)** and the [business design](../docs/business/README.md); numbers calibrated in pilots |
| Q13 | What share of real tickets do agents finish to merge on small, weakly tested codebases, by task class? | Phase 3, 7 (autonomy ladder, SLOs) | **Answered (v1 decided) by [F-027](findings/F-027-business-first-proposal.md)** and the [business design](../docs/business/README.md); numbers calibrated in pilots |
| Q14 | What do model providers' terms allow for automated, multi-client, 24/7 use, and who should hold the model contract? | Phase 5, 7 | **Answered in draft by [F-025](findings/F-025-model-access.md)** and the [model-access design](../docs/model-access/README.md) |
| Q15 | How do we prove the factory beats the client's baseline, and what is the client's all-in monthly cost with its variance? | Phase 7 (value reporting, pricing) | **Answered in draft by [F-026](findings/F-026-proving-value.md)** and the [value design](../docs/value/README.md) |
| Q16 | Who answers at 3 a.m.? Human response model, production access and continuity for a solo operator | Phase 3, 6 | **Answered in draft by [F-020](findings/F-020-operator-model.md)** and the [operator model](../docs/operator-model/README.md) |
| Q17 | How are chat and ticket intake secured against prompt injection and unauthorized requesters? | Phase 5, 6 | **Answered in draft by [F-015](findings/F-015-security-and-isolation.md)** with [F-014](findings/F-014-customer-signals-and-traceability.md) |
| Q18 | What does client procurement require of a tiny vendor (SOC 2/ISO mapping, DPAs, EU AI Act, E&O insurance)? | Phase 6, 7 | **Answered in draft by [F-021](findings/F-021-compliance-and-legal.md)** and the [compliance design](../docs/compliance/README.md); counsel reviews before first use |
| Q19 | Is the client's review capacity the real throughput limit? | Phase 3, 7 | Advisor review · PR acceptance and review-latency data; S-013, S-021 |
| Q20 | Do installed factories (Line B) survive after the consultant leaves, and what does the client keep if we or a vendor disappear? | Phase 1, 7 | **Answered in draft by [F-022](findings/F-022-client-delivery.md)** and the [delivery design](../docs/delivery/README.md) |
| Q21 | How are model and harness updates absorbed without regressions across clients? | Phase 5 | **Answered in draft by [F-019](findings/F-019-agents-and-runners.md)** and the [agents design](../docs/agents/README.md) |
| Q22 | How does the factory ship autonomously: decide which changes need a human (and how much review), learn those criteria from managers and users, and keep review sustainable as volume grows? | Phase 3, 4, 6 | **Answered in draft by [F-006](findings/F-006-autonomous-shipping.md)**; ideas I-019 to I-021 |
| Q23 | How does the factory build its own QA gates per project (method, test cases, runtime: VM, browser, mobile device, CI) and attach visual evidence, without shipping these tools built in? | Phase 3, 4, 5 | **Answered in draft by [F-007](findings/F-007-self-built-qa-gates.md)**; ideas I-022 to I-024 |
| Q24 | How is the whole factory defined as code: versioned YAML manifests with templates, inheritance, references to prompts, skills and tools, installable packages, pinning and validation (inspired by Kubernetes, Helm, Compose)? | Phase 4, 5 | **Answered by [F-009](findings/F-009-factory-as-code.md)** and the [spec](../docs/factory-as-code/README.md); [ADR-0004](../docs/adr/0004-factory-as-code.md) accepted |
| Q25 | How do requests raised by factory agents (bugs, improvements, changes) enter the factory without flooding it: evidence, dedupe, priority, budgets, triage, routing? | Phase 3, 4 | **Answered in draft by [F-012](findings/F-012-agent-requests.md)** and the [agent requests design](../docs/agent-requests/README.md) |
| Q26 | Identity and access: how do agents get short-lived, scoped credentials to implement and test without waiting on humans, with attribution (agent vs human), on-behalf-of consent, and agent-to-agent trust? | Phase 5, 6 | **Answered in draft by [F-013](findings/F-013-identity-and-access.md)** and the [identity design](../docs/identity/README.md) |
| Q27 | Customer signals and traceability: how do customer signals (tickets, calls, feedback) enter the factory directly as requests, and how is every change traced from request to commit and back to the customer? | Phase 3, 4 | **Answered in draft by [F-014](findings/F-014-customer-signals-and-traceability.md)** and the [signals design](../docs/signals/README.md) |
| Q28 | Security and isolation: how do we limit blast radius when an agent is compromised (injection passed between agents, poisoned memory, unpatched kernels, browsers and runtimes), and how strongly must agents be isolated? | Phase 5, 6 | **Answered in draft by [F-015](findings/F-015-security-and-isolation.md)** and the [security design](../docs/security/README.md) |
| Q29 | Starting a new product: how does the factory take a founder's idea to a first deployed, tested app that its normal lanes can evolve (discovery, stack choice, scaffold, first deploy, security baseline, handover to onboarding)? | Phase 3, 4 | **Answered in draft by [F-017](findings/F-017-starting-a-new-product.md)** and the [new-product design](../docs/new-product/README.md) |
| Q30 | Code health: how does the factory keep agent-written code healthy over time (cleanup agents, duplication tripwires, health metrics, refactoring at scale)? | Phase 4, 6 | **Answered in draft by [F-023](findings/F-023-code-health.md)** and the [code-health design](../docs/code-health/README.md) |
| Q31 | Model routing: how are tasks routed to models and runners by class, cost and risk, with token budgets per change? | Phase 5, 7 | **Answered in draft by [F-024](findings/F-024-cost-and-routing.md)** and the [cost design](../docs/cost/README.md) (pricing stays yours) |
| Q32 | Team and operator model: who runs factories for clients, how many clients per operator, which roles and first hires? | Phase 2, 7 | **Answered in draft by [F-020](findings/F-020-operator-model.md)** and the [operator model](../docs/operator-model/README.md) |
| Q33 | Shadowing: how does the factory learn from a person's real work (videos, screen recordings, screenshots, documents, session transcripts) and turn it into a production line (skills, checks, a lane), safely and with consent? | Phase 3, 4 | **Answered in draft by [F-028](findings/F-028-shadowing.md)** and the [shadowing design](../docs/shadowing/README.md) |
| Q34 | Parallel sessions: how does one engineer run many agent sessions at once (local and factory) and still track them, see what needs them, avoid conflicting changes and hold every change to one quality bar? | Phase 2, 3, 5 | **Answered by [F-029](findings/F-029-attended-lane.md)** and the [attended lane design](../docs/attended-lane/README.md) |

---

## 3. Design decisions that depend on research

| Item | Status | Notes |
|---|---|---|
| Phase 0: research intake & synthesis | ✅ Complete, pending your review | This folder |
| Phase 1: vision & positioning | 🟡 Draft | 4 open questions in [01-vision §11](../docs/01-vision.md) |
| ADR-0001: two delivery models | ✅ Accepted | Line A reworded to one VM per client (2026-11-29); see the [decision log](../docs/decisions/README.md), round 2 |
| ADR-0002: vendor-neutral by design | ✅ Accepted | |
| ADR-0004: factory as code | ✅ Accepted | 2026-11-29, as written; see the [decision log](../docs/decisions/README.md) |
| D1: autonomy level / maturity ladder | ✅ Decided | Governed, and the ladder already exists: people levels (F-005) × app readiness 1–4 (F-010) × merge tier per change (F-006). Moving up is a human-merged Policy change. No new ladder |
| D3: harness build vs. adopt | ✅ Decided | Adopt runners, build no harness ([ADR-0003](../docs/adr/0003-doors-not-a-harness.md)) |
| D5: sandbox substrate | ✅ Decided | Closed in the [runtime design](../docs/runtime/README.md) by a separate review; its four owner questions are closed in the [decision log](../docs/decisions/README.md), round 2 |
| D6: observability stack | ✅ Decided | Emit OpenTelemetry; Langfuse is the default backend (your decision, 2026-11-29). A client may point the export at its own backend. Designed: [telemetry](../docs/telemetry/README.md), [F-016](findings/F-016-telemetry.md) |
| D7: control repo per client vs. shared core + overlays | ✅ Decided | One control repo per client (or `.factory/` in a single repo). The shared core ships as pinned packs. No overlays (ADR-0004) |
| D8: launch sequencing | 🟡 Proposed | [01-vision §8](../docs/01-vision.md), awaiting your confirmation |

---

## 4. What needs **you** (can't be researched)

The owner answered the open questions on 2026-11-30: [answers](../docs/decisions/owner-answers-2026-11-30.md), recorded in the [decision log](../docs/decisions/README.md#round-7-owner-answers-2026-11-30), Round 7. Launch order, solo at launch, proprietary Core and packs, prices and no per-unit price are decided. Still open:

1. **Liability cap** and any higher IP cap (C6): deferred at this early stage.
2. **Naming** for the framework and offers (P7): later, after a trademark check; placeholders stay.
3. **First hire** (T1): when, and which role. Undecided.
4. **Resale and "own work" on a seat** (K4a): skipped at this early stage; personal mode stays off and unbuilt.
5. **Contract wording and governing law** (K5): skipped at this early stage.
6. **Your delivery experience**: how you run discovery and specs with clients today. This is the main input for the missing front-of-line design (rows 13–17).
7. **Contract types your clients accept** (row 18).

## 5. Pending inputs

See [inbox.md](inbox.md).
