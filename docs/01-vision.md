# Phase 1 — Vision & Positioning

> Status: **framing accepted; aligned with the values on 2026-11-29**. The offers, pricing and §11 stay open for the owner · Builds on [F-001](../research/findings/F-001-factory-synthesis.md) and [F-002](../research/findings/F-002-primary-source-verification.md) · Decisions: [ADR-0001](adr/0001-two-delivery-models.md), [ADR-0002](adr/0002-vendor-neutral-by-design.md) · Later: ADR-0003 to ADR-0005, the [values](values/README.md) and the [decision log](decisions/README.md); where they differ from this document, they win

## Summary
We sell software delivery and maintenance run by a governed AI factory, in two lines: we run it for the client (Line A), or we install it at the client (Line B). The factory is one thin service that people reach from their own tools, plus packs of agents, skills and policies kept in the client's git. Agents work without stopping inside fixed bounds; a human-merged Policy decides what may merge alone, and by default nothing does. The client keeps the code, the factory definition and the knowledge, and can leave us or any vendor. We launch on existing codebases and maintenance first. Open for the owner: the first client, the team, the IP model and the name (§11).

## 1. Framing inputs (decided)

| Question | Answer |
|---|---|
| Client segments | Startups, SMBs, Enterprises |
| Work types | Greenfield products, existing codebases, maintenance/AMS, migrations/modernization |
| Delivery model | **Both**, as separate offers: managed delivery (we run the factory) and factory enablement (installed at the client) |
| Tooling stance | **Vendor-neutral from day one** across models, agent harnesses, sandboxes, VCS, and observability |

These answers make the scope wide. The design therefore follows one rule: **one core, many packs.** Everything segment-specific or work-type-specific is a pluggable pack on top of a single shared core. §7 covers how we avoid building everything at once.

---

## 2. Problem statement

**For clients**
- AI coding tools made *writing* code cheap but did not make *shipping and owning* software cheap. Teams adopting agents ad hoc get slop, comprehension debt, unpredictable token bills, and security exposure from agents running with developer credentials.
- Most software budget goes to keeping systems alive (70–80% of lifecycle cost), and that work is still ticket-by-ticket manual labor.
- Enterprises want the productivity numbers they see from Stripe, Ramp, and Spotify but lack the platform team to build a governed factory themselves.

**For the consultant (you)**
- Traditional consulting scales linearly with hours. Your attention is the bottleneck: research suggests roughly 10–15 actively maintained projects per person even with agents.
- Without a repeatable system, every engagement re-learns the same lessons. Nothing compounds.

---

## 3. Vision

> **A governed, vendor-neutral software factory that turns business intent into verified, understood, maintainable software, and gets cheaper and better with every engagement.**

Three properties set it apart from "a dev shop that uses AI":

1. **Governed.** Humans own intent, architecture and the rules for what merges. Agents own execution. Every change arrives with evidence from an executed run.
2. **Compounding.** Lessons from runs become reviewed context, skills and fixed checks, always through a human-merged change ([context](context/README.md)). Learning compounds within each client and, sanitized, across all clients.
3. **Owned by the client.** The client ends every engagement understanding their system (ADRs, docs, runbooks, `AGENTS.md`), never locked into us or into an AI vendor.

---

## 4. What the framework *is*

The framework is three assets. Only the first two are code.

| Asset | What it contains | Who benefits |
|---|---|---|
| **Factory Core** (platform) | One headless service: run table and queue in Postgres (no workflow engine), adapter interfaces (model, harness, sandbox, VCS, telemetry), merge-tier checks and gates, telemetry export, budgets/kill switch | Both delivery models; it is the same artifact on our infrastructure or the client's |
| **Packs** (content) | Versioned bundles of agents + skills + policies for a work type or stack (e.g. `pack-ams`, `pack-migration-java`, `pack-greenfield-web`) | Reused across clients; where most of the IP accumulates |
| **Method** (operating model) | Engagement playbooks, stage gates, roles, templates, client reporting, pricing | You and future team members; the client sees it as the "way we work" |

```
┌──────────────────────────────────────────────────────────────────┐
│ METHOD   playbooks · stage gates · roles · reporting · pricing   │
├──────────────────────────────────────────────────────────────────┤
│ PACKS    greenfield │ brownfield │ AMS │ migration │ stack packs │
│          (agents + skills + policies)                            │
├──────────────────────────────────────────────────────────────────┤
│ CORE     one service · run queue · gates and merge tiers ·       │
│          telemetry export · budgets                              │
├──────────────────────────────────────────────────────────────────┤
│ ADAPTERS models │ harnesses │ sandboxes │ VCS │ telemetry │ issue│
│          (Claude, OpenAI, OSS…) (Claude Agent SDK, Codex, …)     │
│          (E2B, Modal, Docker…) (GitHub, GitLab, ADO…)            │
└──────────────────────────────────────────────────────────────────┘
```

---

## 5. Service catalog (draft)

Two service lines share one entry offer.

### Entry offer (both lines): **Factory Readiness Assessment**
A fixed-scope, short engagement (proposed 1–2 weeks). It reviews the client's codebase(s), tests, CI, environments, and constraints, and delivers:
- a readiness level per app (fixed checks, no score; see [onboarding](onboarding/README.md) §4)
- an `AGENTS.md` bootstrap
- a test and verification gap list
- a sandbox feasibility check
- a recommended offer

It also de-risks every subsequent engagement and covers the "brownfield onboarding" gap from the research.

### Line A: **Managed Delivery** (we run the factory, client receives software)

| Offer | Work type | Shape | Fits best |
|---|---|---|---|
| **A1 Build** | Greenfield | Fixed time, variable scope, from spec to production | Startups, SMB new products |
| **A2 Evolve** | Existing codebases | Throughput subscription (features/fixes per month) | SMBs, startups post-MVP |
| **A3 Modernize** | Migrations | Fixed-scope program with per-repo or per-module pricing | Enterprises, SMBs on legacy |
| **A4 Operate** | Maintenance / AMS | Monthly retainer with SLOs (triage, RCA, fixes, deps, FinOps) | All; the recurring-revenue anchor |

### Line B: **Factory Enablement** (factory installed and operated at the client)

| Offer | Shape | Fits best |
|---|---|---|
| **B1 Install** | Deploy Factory Core plus relevant packs into the client's cloud and VCS; configure adapters, policies, and identities | Enterprises, regulated orgs |
| **B2 Calibrate** | Run the learning loop alongside the client team for N weeks: daily sweeps, rulings, graduation to evals and linters | Same |
| **B3 Factory Care** | Ongoing subscription for core and pack updates, new skills, model re-benchmarking, and advisory | Same; recurring |

### Segment × offer fit

| | A1 Build | A2 Evolve | A3 Modernize | A4 Operate | B Enablement |
|---|---|---|---|---|---|
| **Startups** | ●●● | ●●● | ● | ●● | — |
| **SMBs** | ●● | ●●● | ●● | ●●● | ● |
| **Enterprises** | ● | ●● | ●●● | ●● | ●●● |

---

## 6. Positioning

| Alternative | Their weakness | Our answer |
|---|---|---|
| Traditional dev shop / outsourcing | Linear cost, slow, knowledge leaves with people | Factory economics, compounding packs, documented ownership |
| SaaS agent platforms (Devin, Factory.ai, Warp, Copilot agents) | Tool, not outcome; vendor lock-in; client must build the governance and method | Outcome-based delivery, or vendor-neutral install with the method included |
| In-house devs + Copilot/Cursor | Ad hoc, ungoverned, no learning loop, no cost control | Governed pipeline, evidence-based PRs, traces, budgets |
| "Dark factory" vendors | Reward hacking, CI weakening, unaccountable output | Human-governed gates; deterministic verification; audit trail |

**One-liner (draft):** *"We deliver and maintain software with a governed AI factory. You get production-grade code with proof that it works, documentation you can own, and costs that go down over time, on your choice of models and infrastructure."*

---

## 7. Design implications of the framing answers

1. **One core, many packs.** Work types (greenfield, brownfield, AMS, migration) differ in *intake, roles, and verification*, not in machinery. They are packs, not separate systems.
2. **Portable deployment topology.** Both delivery models must run the *same* Core artifact. Line A runs it on a host we operate, in the client's cloud account by default ([operator model](operator-model/README.md)), one VM (or namespace set) per client; Line B runs it single-tenant in the client's. Every infrastructure dependency goes through an adapter, with no hardcoded SaaS.
3. **Five adapter seams (vendor neutrality; v1 builds one adapter per seam, GitHub first):** model gateway, agent harness, sandbox provider, VCS/CI provider, telemetry backend (OTel-native). Issue trackers and chat (Linear/Jira, Slack/Teams) are a sixth, intake-side seam. See ADR-0002.
4. **Tenancy is the deployment boundary for Line A.** One VM (or namespace set) per client isolates sandboxes, credentials, traces and budgets, so the Core needs no tenancy code and packs have no overlays ([decision log](decisions/README.md), items 14 and 16). Cross-client learning flows *only* through sanitized, generic pack improvements.
5. **Enterprise and regulated needs are seams, not builds.** The Core is self-hostable and keeps a run log from day one, because every size needs both. SSO, data residency and ZDR model routes are reached through existing seams (the client's IdP, the deployment's location, the model map) and are built only when a client names them (values, "Thin by default").
6. **Comprehension artifacts are deliverables.** Every offer produces ADRs, architecture docs, and runbooks as factory outputs with their own verification.

---

## 8. Scope risk and sequencing (recommendation)

Designing for everything is right; **launching** everything is not. The architecture covers all four work types and both lines. The go-to-market should sequence:

| Step | Launch | Why first |
|---|---|---|
| 1 | **Readiness Assessment + A2 Evolve + A4 Operate** on brownfield codebases | Existing code means existing tests and real tickets, so the verification funnel has something to grip. AMS gives recurring revenue and the strongest ROI story. Generates the traces that seed the learning loop. |
| 2 | **A1 Build** (greenfield) | Needs a mature spec stage (discovery → machine-verifiable spec). Built on lessons from step 1. |
| 3 | **A3 Modernize** | High value, but needs stack-specific packs and benchmarks proven on real repos. |
| 4 | **Line B Enablement** | Productize once Core and packs are battle-tested on our own infrastructure. Enterprises will ask for references from Line A. |

> Accepted by the owner on 2026-11-30 ([decision log](decisions/README.md#round-7-owner-answers-2026-11-30), Round 7).

---

## 9. Non-goals

- **No dark factory.** Humans own intent, architecture and factory changes: `.factory/**` is always human-merged, and no agent approves, merges or widens its own rights. What merges with no human is set by a human-merged Policy (`mergeTiers.autoMerge`; default: nothing). Production deploys are the client's CI with the client's own gates; runs hold no production credential ([decision log](decisions/README.md), items 7 and 10).
- **No new foundation model or new agent harness.** We configure existing runners behind a seam (ADR-0003); we build no competitor to them.
- **We don't make product decisions for the client.** We make their decisions executable and verifiable.
- **We don't sell "lines of code" or "PR counts"** as value metrics to clients.

---

## 10. Success criteria (to be quantified in Phase 7)

| For | Measure |
|---|---|
| Clients | Lead time from approved spec to production; escaped-defect rate; rollback rate ≤ human baseline; AMS SLO attainment; cost per delivered change trending down |
| The business | Revenue per hour of your attention; recurring share of revenue (A4 + B3); gross margin after inference cost; clients per operator |
| The framework | Cost per task down ≥30% per year per pack; % of recurring rules graduated to deterministic checks; incident recurrence ≈ 0 for crystallized guardrails |

---

## 11. Open questions

Business questions, for the owner. No design waits on them. Answered on 2026-11-30 ([decision log](decisions/README.md#round-7-owner-answers-2026-11-30), Round 7) except where marked open.

1. **Beachhead:** answered: the sequencing in §8 is accepted.
2. **Team:** answered: solo at launch. **Open:** when the first hire comes, factory engineer (platform) or delivery lead (client-facing)?
3. **Framework IP:** answered: Core and packs are proprietary; every client gets a perpetual licence to keep and run what it has. Design constraint whatever the answer (value 9): the client keeps a running copy, meaning its pack mirror and a self-hostable image.
4. **Brand/naming:** **open:** decided later, after a trademark check; the placeholder names stay (above, and `asf.dev` / `asf-packs` in the spec).
