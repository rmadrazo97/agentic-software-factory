# F-001: Factory synthesis — a governed factory in six planes

> **Finding** · **ID:** F-001 · **Status:** stable (pending your review) · **Date:** 2026-11-29
> **Question:** What do the sources say a software factory that pays off looks like, and what is missing for a consultancy?
> **Sources:** all primary records (S-001 to S-044) and the AI syntheses (S-045 to S-056), corrected by [F-002](F-002-primary-source-verification.md) · **Feeds:** [01-vision](../../docs/01-vision.md), ADR-0001, ADR-0002

This document distills the research into (1) a single thesis, (2) the recurring building blocks, (3) the principles we are inclined to adopt, (4) the tensions we must decide, and (5) the gaps the research does **not** cover but a consulting framework needs.

---

## 1. The thesis in one paragraph

Code generation is now nearly free; **human attention, verification, and Day-2 maintenance are not.** A software factory that merely produces code faster creates *slop*, *comprehension debt*, and *Wildwuchs* (uncontrolled sprawl). A factory that pays off is a **governed production system**. A thin harness runs specialized agents in isolated sandboxes. The agents' work passes **cost-ordered, mostly deterministic verification**. Every run is **traced**, and those traces feed a **learning loop** that turns human judgment into specs, then eval datasets, then deterministic guardrails. As a result, the factory gets cheaper and more reliable with use. The largest economic upside is not Day-1 feature building but **Day-2 autonomous maintenance**, which accounts for 70–80% of lifecycle cost.

---

## 2. Concept map: the factory as six planes

The sources describe the same system from different angles. Organizing them as planes gives us a skeleton for the architecture phases:

```
                ┌─────────────────────────────────────────────────────────┐
 FORWARD        │ 1. INTAKE PLANE  (forward pressure)                     │
 PRESSURE ────► │   Issues, specs, Slack, Sentry/Datadog alerts, tickets  │
                │   → normalized event bus → triage/classify → dedupe     │
                └───────────────────────────┬─────────────────────────────┘
                                            ▼
                ┌─────────────────────────────────────────────────────────┐
                │ 2. CONTROL PLANE  (factory-as-code, Git-versioned)      │
                │   AgentSpecs · Skills registry · policies · budgets ·   │
                │   concurrency caps · kill switch · model routing        │
                └───────────────────────────┬─────────────────────────────┘
                                            ▼
                ┌─────────────────────────────────────────────────────────┐
                │ 3. EXECUTION PLANE  (harness + sandboxes)               │
                │   Ephemeral microVMs/containers · worktrees · scoped    │
                │   creds · .factory/ JSON state · checkpoint commits     │
                │   Roles: Triager/SRE · Implementer · Reviewer · FinOps  │
                └───────────────────────────┬─────────────────────────────┘
                                            ▼
 BACK           ┌─────────────────────────────────────────────────────────┐
 PRESSURE ────► │ 4. VERIFICATION PLANE  (cost-ordered funnel)            │
                │   Static/AST → CI tests → E2E/preview → LLM peer review │
                │   → Draft PR "audit dossier" → human gate               │
                └───────────────────────────┬─────────────────────────────┘
                                            ▼
                ┌─────────────────────────────────────────────────────────┐
                │ 5. OBSERVABILITY & LEARNING PLANE                       │
                │   Traces (Trace/Span/Generation/Event/Score) → daily    │
                │   sweep → human ruling → agent-quality.md → eval        │
                │   datasets → deterministic linters → prune              │
                └───────────────────────────┬─────────────────────────────┘
                                            │ improvement PRs
                                            └──────► back to CONTROL PLANE

                ┌─────────────────────────────────────────────────────────┐
 CROSS-CUTTING  │ 6. GOVERNANCE & SECURITY PLANE                          │
                │   Zero-trust egress · ephemeral tokens · dual Git       │
                │   identities · path allowlists / diff backstop ·        │
                │   immutable audit log · cost caps                       │
                └─────────────────────────────────────────────────────────┘
```

Two things run *through* the planes rather than sitting inside one:
- **Day-1 (build)** and **Day-2 (operate/AMS)** are two *workloads* sharing the same machinery. Day-2 adds telemetry ingestion, an SRE role, FinOps, and circuit breakers.
- **The four-layer agent stack** (Prompt → Context → Loop → Harness) is the *diagnostic lens* for any failure: fix it in the layer where it lives.

Mapping to the source's "7-layer architecture" ([S-049 §3](../sources/ai-syntheses/landscape/05-theory-risks-and-reference-architecture.md)): Ingestion = plane 1; Orchestrator/Factory-as-Code = plane 2; Zero-trust security = plane 6; Ephemeral execution and the external harness = planes 3–4; Model routing = plane 2; Telemetry & self-improvement = plane 5.

---

## 3. Recurring building blocks (glossary)

These artifacts appear across several sources. They are candidates for the framework's core vocabulary.

| Artifact | What it is | Plane | Sources |
|---|---|---|---|
| **Factory control repo** | Git repo holding all factory definitions: roles, skills, policies, routing. Changes go through PRs, including observer-authored ones | Control | Warp, agent-specs, skills |
| **AgentSpec** (`roles/*.yaml`) | Declarative role definition: identity/"soul", mandate, permitted paths, runtime limits, context package, exit criteria | Control | agent-specs, Warp |
| **Skill** (`skills/<ns>/<name>/SKILL.md` + `scripts/` + `eval/`) | Versioned SOP with deterministic helper scripts and its own eval set; loaded progressively (catalog → body) | Control/Exec | skills, git, Osmani, Uber |
| **`AGENTS.md` / `CLAUDE.md`** | Short (~100 lines) root map in each *product* repo pointing to `docs/` | Context | OpenAI, Anthropic |
| **`docs/agent-quality.md`** | Living spec of "what good looks like" plus "known non-issues"; grows from daily rulings | Learning | Langfuse/Annabell |
| **`.factory/` state** (`tests.json`, `prd.json`, progress log) | Machine-readable task state committed at checkpoints so agents can resume after resets | Execution | Anthropic, git |
| **Trace hierarchy** | Trace → Span (harness/loop/context) → Generation, plus Events and Scores | Learning | tracing |
| **PR audit dossier** | Draft PR with summary, test evidence, screenshots/video, trace links, cost, turns, eval delta | Verification | git, Cognition, Ramp |
| **Commit trailers** | `X-Agent-Role`, `X-Trace-ID`, `X-Run-ID` … for machine-readable history | Verification | git |
| **Eval / golden datasets** | Graduated traces used as regression gates for prompt/model/skill changes | Learning | tracing, Warp |
| **Private replay benchmark** | Replays historical tasks on candidate models to map cost vs. correctness | Learning/Control | Warp |
| **Diff backstop** | Out-of-band check that blocks edits outside a role's allowed paths (e.g. CI workflows) | Governance | git, arXiv study |

---

## 4. Principles we are inclined to adopt

Each principle states its rationale and source. Proposed default: **adopt unless you object.**

1. **Governed, not dark.** Humans approve plans, architecture, and changes to the factory itself. *Why:* agent-written tests can be gamed (StrongDM's own `return true` anecdote), circular verification is a real risk (Stanford CodeX commentary), and factories that modify CI do loosen checks even *with* human approval (arXiv *Instant Software Factories*: 7 of 40 CI-workflow PRs). A consulting client also needs an accountable human. Observer agents **propose** changes to the factory; they never apply them on their own (S-165).
2. **Thin core, fat skills.** The orchestrator only dispatches tasks, manages sandboxes, enforces budgets, and traces. Everything procedural (Git, PRs, migrations, triage) is a skill. *Why:* SOPs evolve declaratively and observers can improve them via PR.
3. **Deterministic first.** Never use an LLM for something a linter, type check, or test can decide. Recurring LLM judgments graduate into code. *Why:* reliability. Spotify put deterministic verifiers first and later **removed** its LLM judge for being too rigid. Model review stays an *advisory* layer on top, never a hard merge gate. **The model decides, plain code dispatches:** agents state what evidence they need and judge it; the orchestrator runs tests, CI and compute jobs (I-026).
4. **Cost-ordered verification.** Run cheap gates first and invoke expensive models last, only on candidates that pass everything before them.
5. **Trace everything from day one.** Without traces there is no learning loop, no cost control, no audit trail, and no evidence for the client.
6. **Specs start tiny and grow from real cases.** No 50-page constitution upfront. Use the graduation protocol: prose rule → eval item → deterministic guardrail → prune the prose. Prune before promoting: run traces are the per-attempt records, every rule and skill has a usage counter, and unused lessons are deleted instead of becoming standing rules (I-027).
7. **Isolation by default.** Use ephemeral sandboxes, worktrees, scoped short-lived credentials, no egress unless declared, and an author identity separate from the reviewer identity.
8. **Plan-stripped adversarial review.** The reviewer never sees the implementer's reasoning.
9. **Evidence over assertion.** No "done" without test output, and for UI changes, visual proof.
10. **Bounded loops.** Every run has `maxTurns`, `maxBudgetUsd`, and a timeout, plus a no-progress detector and an escalate-after-3-failures rule (Osmani).
11. **Protect human attention.** Bounded digests (max 3 issues and 2–3 gray areas), an "All clear" exit, and small PRs. *Why:* attention is the true bottleneck (Ronacher: 10–15 maintainable projects per person).
12. **Workshop before factory.** Make the tools excellent for the human operator first, then scale autonomy (Ronacher).

---

## 5. Tensions and decisions to make (feed into ADRs)

| # | Decision | Options | Initial lean | Why it matters for you |
|---|---|---|---|---|
| D1 | **Autonomy level** | Dark factory ↔ governed factory ↔ assistive workshop | Governed, with a maturity ladder (L1 workshop → L3 governed autonomy) | Sets client risk, pricing, and liability |
| D2 | **Delivery model** | (a) You run the factory and deliver software; (b) you install a factory at the client; (c) hybrid | ✅ **Decided: both** ([ADR-0001](../../docs/adr/0001-two-delivery-models.md)) | Changes multi-tenancy, security, and the commercial model |
| D3 | **Harness: build vs. adopt** (✅ decided by ADR-0003: no harness of our own) | Claude Agent SDK / Claude Code headless; Mastra Factory (OSS); Warp/Factory.ai/Devin (SaaS); custom | Adopt an existing harness and own the control plane, skills, and learning loop | Ronacher: harnesses are stable and models improve underneath. Your IP is the *method*, not the runtime |
| D4 | **Model strategy** | Single vendor vs. gateway with routing | ✅ **Decided: vendor-neutral from day one** ([ADR-0002](../../docs/adr/0002-vendor-neutral-by-design.md)) | Avoids premature complexity while staying sovereign-ready |
| D5 | **Sandbox substrate** | E2B (Firecracker), Modal (gVisor), Docker on own VMs, cloud dev envs | TBD by client constraints | Cost, data residency, client security reviews |
| D6 | **Observability stack** | Langfuse (self-host/cloud), Arize, OTel-native | Langfuse self-hostable or OTel | Client data sovereignty; it is also the learning-loop substrate |
| D7 | **Where control lives** | One factory control repo per client vs. shared core + client overlays | Shared `core/` + per-client overlay (`clients/<x>/`) | Lets learning compound *across* clients without leaking client data |
| D8 | **Day-1 vs. Day-2 focus** | Greenfield builds, AMS/maintenance, or migrations first | All four in scope; launch sequencing proposed in [01-vision §8](../../docs/01-vision.md) | AMS is recurring revenue and where the research puts the ROI |

---

## 6. Gaps: what the research doesn't cover (but a consulting framework must)

The research is strong on the **engine room** (harness, verification, traces, skills) and on **large internal platform teams** (Stripe, Spotify, Uber). It is thin on what a **consultant serving external clients** needs:

1. **The front of the line: discovery → spec.** Nearly every source starts from an existing ticket or alert. For clients, the hard part is turning vague business needs into machine-verifiable specs (StrongDM's NLSpecs only hint at this). We need a *Specification stage* with its own artifacts and human gates.
2. **Brownfield onboarding.** How does a client's existing codebase become factory-ready? This needs an assessment, an `AGENTS.md` bootstrap, test harness gaps, a verify skill, and sandbox images. That onboarding is likely a sellable engagement in its own right.
3. **Multi-client isolation.** All case studies are single-tenant. You need per-client sandboxes, credentials, traces, and data retention, and a rule for what learning can be shared across clients.
4. **Comprehension debt as a client risk.** The client must still *own and understand* the software after the engagement. Handover artifacts (ADRs, architecture docs, runbooks) should be first-class factory outputs, not an afterthought.
5. **Commercial model.** Fixed price vs. per-outcome (per merged PR or ticket) vs. AMS retainer. Also how factory efficiency gains are shared between you and the client.
6. **Legal / IP / compliance.** Code ownership, license hygiene of generated code, model-provider data terms (ZDR), audit obligations, and liability for agent-authored defects.
7. **Your own operating model.** Roles when it is you plus agents (product engineer vs. factory engineer, per Warp), attention budget per client, and how many clients one person can run (the 10–15 project ceiling applies to you).
8. **Client-facing value reporting.** The ROI scorecard is internal (cost/PR, rollback rate). Clients need lead time, defect rates, uptime, and cost saved.

---

## 7. Source reliability note

**Verified 2026-11-29.** Every cited source was located and recorded in [sources/](../sources/). The architectural conclusions above hold. Many specific numbers and attributions in the original research documents were wrong or overstated, so the corrected versions are listed in [F-002](F-002-primary-source-verification.md). Rules:

- Quote numbers to clients **only from primary source records or [F-002](F-002-primary-source-verification.md)**, never from the `ai-syntheses/` documents.
- Model names in the deep dives (`claude-3-7-sonnet`, etc.) are placeholders.

---

## 8. Open questions

> **Answered 2026-11-29:** clients = startups, SMBs and enterprises; work = all four types; delivery = both lines; tooling = vendor-neutral. Items 5–6 are still open and are tracked in [01-vision §11](../../docs/01-vision.md).

1. **Clients:** startups, SMBs, or enterprises? Regulated industries?
2. **Work type first:** greenfield products, feature work on existing codebases, maintenance/AMS, or large migrations?
3. **Delivery model (D2):** do you run the factory and deliver software, install it at the client, or both?
4. **Tooling constraints:** Claude-first (Agent SDK / Claude Code) or vendor-neutral from day one? GitHub only, or GitLab/Azure DevOps too? Any preferred cloud?
5. **Team:** solo at first? When would you add people, and in what role (factory engineer vs. delivery lead)?
6. **Ambition for the framework itself:** an internal method only, or eventually a product you license or open-source?

## Changelog
- 2026-11-29: principles 1, 3 and 6 extended after three independent Fable reviews, 2026-11-29 of S-165.
