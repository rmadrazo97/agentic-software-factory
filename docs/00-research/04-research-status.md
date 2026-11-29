# Research Status: Complete vs. Needs Clarification

> Last updated: 2026-11-29 (after primary-source verification, see [sources/](sources/)) · Scope: everything in `00-research/` plus the design decisions made so far.
> Legend: ✅ complete · 🟡 partial (enough to start designing, gaps to close) · 🔴 missing (no material yet) · ❓ needs your input

---

## 1. Coverage by design area

How well the research supports each area we must design. **Feeds** = the phase that will consume it.

| # | Design area | Status | What we have | What's missing / needs clarification | Feeds |
|---|---|---|---|---|---|
| 1 | Agent roles & AgentSpec | 🟡 | Schema; 4 role templates (Triager/SRE, Implementer, Reviewer, FinOps) | No roles for the *front* of the line: discovery/spec writer, architect/planner, QA/E2E, docs/handover writer | Ph 4 |
| 2 | Skills (format, lifecycle, registry) | ✅ | Schema, progressive loading, crystallization flywheel, security rings, deprecation | Format is Claude-style; must become **harness-neutral** (ADR-0002) | Ph 4 |
| 3 | Git / PR workflow | ✅ | Dual-level commits, `.factory/` state, worktrees, PR dossier, diff backstop | GitHub-specific (`gh`); **who merges** (us vs. client) and how to adapt to each client's existing conventions | Ph 3, 5 |
| 4 | Verification funnel | ✅ | Cost-ordered 4-stage funnel; plan-stripped reviewer; evidence requirements | Stance on **LLM-as-judge** is now clear from primary sources (§3.2): deterministic gates first, model review as an *advisory* layer. Still open: **who writes acceptance tests** to avoid circular verification (StrongDM holdout scenarios are a candidate) | Ph 3, 6 |
| 5 | Observability & learning loop | ✅ | Trace hierarchy, trace selection, daily sweep, living spec, graduation protocol | Langfuse-specific (need OTel-neutral); **who does daily rulings across many clients** (your attention budget); per-client vs. cross-client learning | Ph 4, 5 |
| 6 | Execution / sandboxes | 🟡 | Options named (E2B, Modal, devboxes), pre-warmed snapshots, suspend/resume | No selection criteria, cost model, or client-hosted (Line B) variant | Ph 5 |
| 7 | Intake / event bus | 🟡 | Normalized bus, dedupe, circuit breakers, cheap classifiers | No intake design for *human* requests (feature asks from clients), only alerts and tickets | Ph 3, 5 |
| 8 | Control plane / orchestration | 🟡 | Factory-as-code, concurrency caps, kill switch, observer PRs | No orchestration model (state machine, durable workflows, retries, human-gate mechanics) | Ph 5 |
| 9 | Model routing & cost | 🟡 | Pareto routing, private replay benchmarks, budget caps | Uber's 6-term equation now captured (users × sessions × turns × requests × tokens × price). Still missing: our own unit-cost model for pricing | Ph 5, 7 |
| 10 | Security & governance | 🟡 | Zero-trust egress, ephemeral tokens, dual identities, diff backstop, audit log | **Multi-tenant isolation** (Line A), secrets management, prompt injection via client data, compliance (SOC 2, GDPR), data retention | Ph 6 |
| 11 | Day-2 AMS | 🟡 | Telemetry triage, read-only SRE, GitOps mutation, FinOps | SLO definitions, production-access model per client, incident communication with the client, on-call | Ph 3, 7 |
| 12 | Maturity model | 🟡 | Cortex's 5 levels captured (1 Evangelists → 2 Automations → 3 Human-driven/agent-assisted → 4 Human-assisted/agent-driven → 5 Autonomous delivery); Ronacher's "workshop" | Our own autonomy ladder (decision D1) | Ph 1, 3 |
| 13 | **Discovery → spec** (front of the line) | 🔴 | StrongDM NLSpecs and scenario/holdout validation now captured; Horthy's "plan by expected pain" | Everything: how vague business intent becomes machine-verifiable specs, plus the human gates on it | Ph 3 |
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

## 2. Items that were referenced but not captured (now resolved)

All eight were found in the primary sources ([sources/](sources/)):

| Item | Result | Record |
|---|---|---|
| Horthy's **12 Rules** | No written list exists. The talk numbers only 2 rules; 11 clear practices were reconstructed from the transcript and the 12th is ambiguous | [talks/horthy-12-rules…](sources/talks/horthy-12-rules-software-factory.md) |
| **StrongDM NLSpecs** + digital twins | Captured. Attractor is a DOT-graph pipeline runner (with optional human gates). Digital-twin/holdout scenario validation is a *separate* technique | [guides/strongdm-attractor…](sources/guides-and-research/strongdm-attractor-nlspecs-and-software-factory.md) |
| Anthropic **long-running harness** | Captured. State lives in `feature_list.json`, `init.sh` and `claude-progress.txt` (no `prd.json`) | [posts/anthropic-effective-harnesses…](sources/engineering-posts/anthropic-effective-harnesses-long-running-agents.md) |
| **5-level maturity model** | It's **Cortex's**, not Arize's; levels captured in §1 row 12 | [talks/cortex-five-levels…](sources/talks/cortex-five-levels-enterprise-ai-software-factory.md) |
| **Uber cost equation** | Captured (6 multiplicative terms) | [posts/uber…](sources/engineering-posts/uber-efficient-software-factory.md) |
| Osmani's **`approvals.yml`** | Confirmed; the config files are optional, not "required" | [guides/addy-osmani-practical-guide…](sources/guides-and-research/addy-osmani-practical-guide-to-shipping-with-claude-code.md) |
| **Mastra Factory**, **software-factory-26** | Both exist and are open source (Apache-2.0 / MIT) | [platforms/](sources/platforms/) |
| OpenAI **harness engineering** | Captured | [posts/openai-harness-engineering](sources/engineering-posts/openai-harness-engineering.md) |

---

## 3. What the primary sources confirmed and corrected

All 44 source records were found (none 🔴). The **architectural conclusions of our synthesis hold**. Many **specific claims and numbers in the original research documents were wrong**. Use the corrected versions below in any client-facing material.

### 3.1 Headline metrics

| Claim in our research | Verdict | What the primary source says |
|---|---|---|
| Stripe: 9,000 agent PRs/week | ✅ | Confirmed in a StripeDev talk (~20% of Stripe's PRs). The blog series gives 1,000 → 1,300/week |
| Cognition: 40x merged PRs with 2.7x engineers | ✅ | Confirmed. "40–50 PRs/day" happened only on some days; "fully unattended" overstates it |
| Warp: −63% cost per PR | ⚠️ | Not from the talk. A Warp blog shows $80 → $30 per PR, mainly from switching models |
| Warp: "93% at $2 vs 95% at $6 per PR" | ⚠️ | These are per benchmark *trial* scored by an LLM judge, not per PR |
| Warp: observer caught 37 failures | ✅ | Confirmed |
| Warp: automates 20–30% of its own PRs | ⚠️ | Warp says "about 30% of tasks" |
| Uber: >70% of PRs, 3,600+ skills, 30K runs/day | ✅ | Confirmed. Graph grounding cuts *requests per turn*, not payload size |
| OpenAI: ~1M LOC by 3 engineers, in production | ⚠️ | ~1M LOC in an internal beta (not production); team grew from 3 to 7 |
| Spotify: 1,000 PRs / 10 days (was 3 months) | ✅ | Confirmed |
| Ramp: 30% → 50%+ of PRs | ✅ | Confirmed; latest figure is 74–75% |
| Ramp: 100+ vulnerabilities fixed "in a single pass", critical IDOR | ⚠️ | "Nearly 100" issues over ~6 days; IDOR was a targeted class, not stated as critical |
| Ronacher: P90 2.5 → 14 min; 120–190 prompts/day; 10–15 maintainable repos | ✅ | Confirmed (2.4 → 14 min; 141 repos started vs. ~10–15 maintained) |
| StrongDM: $1,000/day per engineer | ⚠️ | A stated *heuristic*, not measured spend. Willison critiques it at ~$20k/month |
| arXiv study: 40 CI-modifying PRs, 7 "weakened security checks", unsupervised | ⚠️ | 40 of 58 CI-workflow PRs is confirmed. 7 "loosened checks" (rated by LLMs), not specifically security. Factories kept **human approval** (534/541 PRs). Authors found **no evidence of intentional gaming** |
| SlopCodeBench: 200+ rules, by "Gabe Waransky" | ⚠️ | 137 rules; authors Gabriel **Orlanski** et al. (UW–Madison). The 15% / 16.3% scores are only in the talk |
| Stripe: $0.04–0.09 per container run | ❌ | Not in any Stripe source |
| 8090 costs $1M+/year | ❌ | Not found; published price is $200/seat/month plus usage |

### 3.2 Corrected stories and concepts

| Topic | What our docs said | What's actually true |
|---|---|---|
| **Spotify and the LLM judge** | Spotify replaced a costly, non-deterministic LLM judge with linters/ArchUnit | Deterministic verifiers came **first**; an LLM judge was added on top (vetoed ~25% of sessions), then later **removed for being too rigid** and replaced by prompt verification steps plus code/tests. Nothing about cost or ArchUnit. **Lesson for us: deterministic gates first; model review is advisory, not a hard gate** |
| Stripe Orbit | Successor to Minions | A web app that *launches* Minions |
| Stripe `TEST.md` | Deterministic test execution | Agentic testing *guidance* |
| Stanford CodeX | Research paper proving reward hacking | A blog commentary (Eran Kahana); the `return true` anecdote is StrongDM's own; "reward hacking" is never used |
| "Attractor postmortem" | A postmortem exposing reward hacking | **Doesn't exist** |
| Anthropic long-running harness | By Boris Cherny, 2026; uses `prd.json`; "eliminated" premature victory | By **Justin Young, Nov 2025**; uses `feature_list.json`; "reduced", not eliminated |
| Boris Cherny's X post | Source for role-splitting and state machines | Only a general point about self-verification loops |
| Comprehension debt | Coined by Osmani and "Jeremy Twei" | Osmani; "Jeremy Twei" doesn't appear anywhere |
| Langfuse loop | Includes AST linters, observation hierarchy, "3–5 instances" rule | None of these are in the source. **"Grok Bot" is real** (our earlier "artifact" flag was wrong) |
| beamnxw four-layer stack | Empirical trace evidence | A conceptual explainer with no data |
| Ronacher | Created Pi; classifier "Jeff"; "Cloudflare's triage pipeline"; code mode cuts tokens "by orders of magnitude" | Pi was created by **Mario Zechner**; classifier is **"Jev"** ("Jeff" is an auto-caption error). He credits Cloudflare only with the **Code Mode idea**. His example is a classifier routing **3,000 support requests** in a code-mode workflow, saving hours; he gives **no token figures** |
| Warp `roles/*.yaml` | Warp versions roles as YAML | Not in any Warp source; Warp uses `factory.yaml` with agent, scorer and runner files |
| "AI Software Factory Deep Dive" (Lloyd) | A Warp talk by Zach Lloyd | It is **your own Gemini chat**, not a public source (confirmed by your original source list). Not yet shared with us |
| 5-level maturity model | Arize's | **Cortex's** |
| IBM + AWS "production cages" | One joint deep dive on VPCs and tool-call governance | Two separate talks; "production cage" is only Chambers's title; VPCs and tool governance not covered |
| Collison (Stripe) | Rollout of Claude Code at Stripe | Rollout details come from Anthropic's customer story (Scott MacVicar); Stripe runs six assistants |
| "Control inputs; junior learning erodes" (Maddalone) | Maddalone's critique | From DevSecOps.fm #113; Maddalone argues juniors will *lead* |
| Tessl architecture talk | Tessl | Alex Gavrilescu (Funstage) at AI DevCon NYC |

### 3.3 Platform comparison corrections

| Platform | Correction |
|---|---|
| Cursor | ZDR **is** documented; audit logs stream to Splunk, Sumo Logic, Chronicle and others |
| Factory.ai | ZDR is a Business-plan feature; SIEM only via OTel export |
| Devin | The agent "brain" always runs in Cognition's cloud, even in dedicated VPC deployments |
| Warp | "Sovereignty" is partial: self-hosted workers are Enterprise-only; Warp hosts the control plane; the terminal client is AGPL open source |
| GitHub | Coding agent is now "Copilot cloud agent"; Agent HQ dates from Oct 2025; `gh aw` GA Oct 2026; GitHub-hosted repos only |
| Mastra Factory | Exists, Apache-2.0 (except `ee/`); strong build-vs-adopt candidate |
| Chipagosfinest/software-factory | A research corpus plus a partial prototype; GitHub agent features are only a *future* path |
| software-factory-26 | Owner kore4lyf (MIT). The "JS guard" blocks writes to skill folders; it is not a sandbox guard |

### 3.4 Duplication
The living quality spec and daily sweep appear in **three** deep-dive documents. [03-synthesis.md](03-synthesis.md) is the de-duplicated view.

---

## 4. Status of design work so far

| Item | Status | Notes |
|---|---|---|
| Phase 0: research intake & synthesis | ✅ Complete, pending your review | This folder |
| Phase 1: vision & positioning | 🟡 Draft | 4 open questions in [01-vision §11](../01-vision.md) |
| ADR-0001: two delivery models | ✅ Accepted | |
| ADR-0002: vendor-neutral by design | ✅ Accepted | |
| D1: autonomy level / maturity ladder | ❓ Open | Lean: governed, with a ladder. Cortex's 5 levels are now available as input |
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

## 6. Recommended next research actions

| Action | Status |
|---|---|
| Phase 0b: verify headline metrics against primary sources | ✅ Done (§3) |
| Capture items referenced but not captured | ✅ Done (§2) |
| Complete 🟡 records with missing YouTube transcripts (Collison, Ramp talk, Cortex keynote, StripeDev, Delinea) | Optional. You can paste transcripts and the records will be updated |
| Propagate §3 corrections into the deep-dive source cards and 03-synthesis | ✅ Synthesis §7 updated. Deep-dive files stay verbatim; this section is the correction layer |
