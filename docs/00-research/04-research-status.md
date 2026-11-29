# Research Status: Complete vs. Needs Clarification

> Last updated: 2026-11-29 · Scope: everything in `00-research/` plus the design decisions made so far.
> Legend: ✅ complete · 🟡 partial (enough to start designing, gaps to close) · 🔴 missing (no material yet) · ❓ needs your input

---

## 1. Coverage by design area

How well the research supports each area we must design. **Feeds** = the phase that will consume it.

| # | Design area | Status | What we have | What's missing / needs clarification | Feeds |
|---|---|---|---|---|---|
| 1 | Agent roles & AgentSpec | 🟡 | Schema; 4 role templates (Triager/SRE, Implementer, Reviewer, FinOps) | No roles for the *front* of the line: discovery/spec writer, architect/planner, QA/E2E, docs/handover writer | Ph 4 |
| 2 | Skills (format, lifecycle, registry) | ✅ | Schema, progressive loading, crystallization flywheel, security rings, deprecation | Format is Claude-style; must become **harness-neutral** (ADR-0002) | Ph 4 |
| 3 | Git / PR workflow | ✅ | Dual-level commits, `.factory/` state, worktrees, PR dossier, diff backstop | GitHub-specific (`gh`); **who merges** (us vs. client) and how to adapt to each client's existing conventions | Ph 3, 5 |
| 4 | Verification funnel | ✅ | Cost-ordered 4-stage funnel; plan-stripped reviewer; evidence requirements | ❓ Stance on **LLM-as-judge** (sources conflict, see §3); **who writes acceptance tests** to avoid circular verification | Ph 3, 6 |
| 5 | Observability & learning loop | ✅ | Trace hierarchy, trace selection, daily sweep, living spec, graduation protocol | Langfuse-specific (need OTel-neutral); **who does daily rulings across many clients** (your attention budget); per-client vs. cross-client learning | Ph 4, 5 |
| 6 | Execution / sandboxes | 🟡 | Options named (E2B, Modal, devboxes), pre-warmed snapshots, suspend/resume | No selection criteria, cost model, or client-hosted (Line B) variant | Ph 5 |
| 7 | Intake / event bus | 🟡 | Normalized bus, dedupe, circuit breakers, cheap classifiers | No intake design for *human* requests (feature asks from clients), only alerts and tickets | Ph 3, 5 |
| 8 | Control plane / orchestration | 🟡 | Factory-as-code, concurrency caps, kill switch, observer PRs | No orchestration model (state machine, durable workflows, retries, human-gate mechanics) | Ph 5 |
| 9 | Model routing & cost | 🟡 | Pareto routing, private replay benchmarks, budget caps | Uber's "6-term cost equation" named but not described; no unit-cost model for pricing | Ph 5, 7 |
| 10 | Security & governance | 🟡 | Zero-trust egress, ephemeral tokens, dual identities, diff backstop, audit log | **Multi-tenant isolation** (Line A), secrets management, prompt injection via client data, compliance (SOC 2, GDPR), data retention | Ph 6 |
| 11 | Day-2 AMS | 🟡 | Telemetry triage, read-only SRE, GitOps mutation, FinOps | SLO definitions, production-access model per client, incident communication with the client, on-call | Ph 3, 7 |
| 12 | Maturity model | 🟡 | Arize 5-level model and Ronacher's "workshop" stage mentioned | The levels themselves aren't captured; we need our own autonomy ladder (decision D1) | Ph 1, 3 |
| 13 | **Discovery → spec** (front of the line) | 🔴 | Only a mention of StrongDM NLSpecs | Everything: how vague business intent becomes machine-verifiable specs, plus the human gates on it | Ph 3 |
| 14 | **Brownfield onboarding / readiness** | 🔴 | — | Assessment method, readiness scoring, `AGENTS.md` bootstrap, test-gap handling | Ph 3 |
| 15 | **Greenfield bootstrapping** | 🔴 | — | Stack/architecture selection, scaffolding packs, first-deploy path | Ph 3, 4 |
| 16 | **Migration method** | 🔴 | Case metrics only (Spotify) | Fleet-wide change method, per-repo verification, rollout waves | Ph 3, 4 |
| 17 | **Handover & comprehension** | 🔴 | Problem is named (comprehension debt) | Which artifacts the client receives and how we verify they *understand* them | Ph 3, 6 |
| 18 | **Commercial model** | 🔴 | — | Pricing per offer, inference cost pass-through, sharing efficiency gains | Ph 7 |
| 19 | **Legal / IP / liability** | 🔴 | — | Code ownership, license hygiene of generated code, provider data terms, liability for defects | Ph 6, 7 |
| 20 | **Operator / team model** | 🟡 | Warp's product vs. factory engineers; Cognition's 2–3 person pods | ❓ Solo vs. team; clients per operator; first hire | Ph 2 |
| 21 | **Client value reporting** | 🔴 | Internal ROI scorecard only | Client-facing metrics and report format | Ph 7 |

**Summary:** the *engine room* (rows 2–5) is well researched. The *front of the line* and the *business wrapper* (rows 13–21) are mostly missing. Most of those gaps are **design work, not research**: we will fill them in Phases 2–7 from your experience and judgment, not from more reading.

---

## 2. Referenced but not captured

The sources name these items but don't describe them. Worth a targeted deep dive only if we plan to rely on them.

| Item | Where mentioned | Value to us | Priority |
|---|---|---|---|
| Dex Horthy's actual **12 Rules** list | landscape/01 §1 | A ready-made checklist to compare our principles against | High |
| **StrongDM NLSpecs** format + digital-twin validation | landscape/05 §1 | Input for the missing discovery → spec stage (row 13) | High |
| Anthropic **long-running harness** details (initializer/worker, `tests.json`, progress file) | landscape/02 §6 | Basis for `.factory/` state design | High |
| **Arize 5-level maturity model** | landscape/01 §5 | Input for our autonomy ladder (D1) | Medium |
| **Uber 6-term cost equation** | landscape/02 §4 | Input for unit-cost and pricing model | Medium |
| **Osmani's `approvals.yml`** policy schema | landscape/04 §1 | Model for declarative human-gate policies | Medium |
| **Mastra Factory** and **software-factory-26** architectures | landscape/03 | Build-vs-adopt input (D3); OSS reference designs | Medium |
| OpenAI **harness engineering** doc structure | landscape/02 §5 | `AGENTS.md` + `docs/` layout for client repos | Low (pattern already clear) |

---

## 3. Source-quality issues

### 3.1 Contradictions between sources

| Topic | Source A | Source B | Our position needed |
|---|---|---|---|
| LLM-as-judge | Warp keeps LLM scorers as online evaluators (landscape/01 §3) | Spotify *removed* the LLM judge in favor of deterministic checks (deep-dives/economics §4) | Proposed: LLMs may *score and advise*, but never as the sole merge gate. Needs an ADR (Phase 6). |
| How Spotify's Honk verifies | "Replaced LLM judge with linters/ArchUnit" (economics) | "Decoupled agent runtime from CI verification" (landscape/02 §3) | Probably both are true; verify against the primary source |
| Who wrote the Anthropic harness work | Attributed to Boris Cherny (deep-dives/git) | Attributed to Anthropic research (agent-specs) | Cosmetic; matters only for citations |

### 3.2 Likely synthesis artifacts (don't quote these)
An image placeholder with no image (removed in translation, noted in landscape/04 §2); "Grok Bot" as the Langfuse improver agent; "Chef/Jeff" classifier names; stale model names (`claude-3-7-sonnet`, "GPT-5.5 at 15%").

### 3.3 Unverified headline metrics (check before any client-facing use)
Stripe 9,000 PRs/week · Cognition 40x PRs / 2.7x engineers · Warp −63% cost/PR · Uber >70% of PRs and 3,600 skills · OpenAI ~1M LOC by 3 engineers · Spotify 1,000 PRs / 10 days · StrongDM $1,000/day · Ramp 30–50% of PRs · arXiv "Instant Software Factories" (40 CI-modifying PRs, 7 weakening checks) · Ronacher's P90 2.5 → 14 min and 10–15 repo ceiling · FinOps 15–20% savings.

### 3.4 Duplication
The living quality spec and daily sweep appear in **three** documents (both observability deep dives and agent-specs). [03-synthesis.md](03-synthesis.md) is the de-duplicated view. The sources stay verbatim so nothing is lost.

---

## 4. Status of design work so far

| Item | Status | Notes |
|---|---|---|
| Phase 0: research intake & synthesis | ✅ Complete, pending your review | This folder |
| Phase 1: vision & positioning | 🟡 Draft | 4 open questions in [01-vision §11](../01-vision.md) |
| ADR-0001: two delivery models | ✅ Accepted | |
| ADR-0002: vendor-neutral by design | ✅ Accepted | |
| D1: autonomy level / maturity ladder | ❓ Open | Lean: governed, with a ladder. Needs row 12 input |
| D3: harness build vs. adopt | ❓ Open | Constrained by ADR-0002: adapters over existing harnesses |
| D5: sandbox substrate | ❓ Open | Phase 5 |
| D6: observability stack | ❓ Open | Must be OTel-native (ADR-0002) |
| D7: control repo per client vs. shared core + overlays | ❓ Open | Lean: shared core + per-client overlays |
| D8: launch sequencing | 🟡 Proposed | [01-vision §8](../01-vision.md), awaiting your confirmation |

---

## 5. What needs **you** (can't be researched)

1. **Launch sequencing / first client**: confirm or override 01-vision §8.
2. **Team**: solo at launch? First hire's role?
3. **Framework IP**: proprietary, open core, or licensed?
4. **Naming** for the framework and offers.
5. **Your delivery experience**: how you run discovery and specs with clients today. This is the main input for the missing front-of-line design (rows 13–17).
6. **Commercial realities**: typical rates, contract types your clients accept, and appetite for outcome-based pricing (row 18).

## 6. Recommended next research actions (optional, non-blocking)

| Action | Effort | When |
|---|---|---|
| **Phase 0b**: verify the headline metrics in §3.3 against primary sources | ~1 session of web research | Before any client-facing material |
| Deep dives on the three **High** items in §2 | ~1 session | Before Phase 3 (operating model) |
| Medium items in §2 | As needed | During Phases 4–7 |
