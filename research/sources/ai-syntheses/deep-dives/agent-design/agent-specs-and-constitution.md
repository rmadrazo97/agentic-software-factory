# Agent Specs, Role Definitions, and Factory Soul: The Autonomous Engineering Constitution

> **Source card** · *Agent specs & constitution*
> - **ID:** S-051
> - **Type:** Deep dive (English)
> - **Covers:** AgentSpec schema, role templates (Triager/SRE, Implementer, Reviewer, FinOps), living constitution, graduation protocol
> - **Maps to:** Control plane
> - **Overlaps:** Living spec section duplicates the observability docs
> - **Reliability notes:** Model names illustrative (`claude-3-7-sonnet`); some cited URLs unverified
> - **Status:** verbatim content as provided; formatting normalized only

In an industrial software factory, AI agents are not generic chatbots or unconstrained LLM loops—they function as autonomous software engineers executing within a shared organizational architecture. In traditional human engineering teams, maintaining high software craftsmanship, velocity, and architectural integrity requires a company culture: an onboarding manual, shared engineering values, clear role boundaries, and explicit standards for what to do and what to avoid. 

When deploying autonomous agents across Day-1 development and Day-2 maintenance, organizations must codify this operational DNA into **Agent Specifications ("Agent Specs") and Behavioral Constitutions ("Agent Soul")**. Defined as code within a centralized Factory Control Plane, these specifications establish the values, responsibilities, runtime permissions, verification rituals, and living feedback loops that govern every automated employee in the factory fleet.

---

## 1. The Anatomy of an Agent Soul: Values, Personas, and Operational DNA

An agent's "soul" is not mystical prompt poetry; it is the **systematic encoding of engineering taste, behavioral posture, and decision-making heuristics**. It bridges the gap between raw model intelligence and company-specific engineering culture.

### Translating Human Onboarding into Agent Constitutions
When onboarding a human engineer, companies do not merely hand them a compiler. They communicate:
1. **Core Engineering Philosophy:** Do we value shipping minimal prototypes fast, or do we prioritize backwards compatibility, type safety, and zero-downtime migrations?
2. **Operational Posture:** Are we proactive or conservative? How do we handle ambiguity? When do we stop and ask rather than guess?
3. **Boundary Invariants ("Non-Negotiables"):** What actions require senior peer approval? What files must never be touched without an architectural review?
4. **Tool Etiquette:** How do we write commit messages, format diffs, and package pull requests so colleagues can review them effortlessly?

In an AI software factory, an **Agent Spec** formalizes these four elements across the [Four-Layer Agent Stack](https://x.com/beamnxw/status/2119806541821776215) (*Prompt, Context, Loop, Harness*):
* **At the Prompt Layer (Soul & Voice):** Sets the professional persona, communication style, reasoning posture, and cognitive heuristics.
* **At the Context Layer (Institutional Memory):** Curates project maps (`AGENTS.md`), enforceable Architectural Decision Records (ADRs), domain vocabularies, and dynamic skill libraries.
* **At the Loop Layer (Mission & Verification):** Defines unambiguous task completion criteria, maximum turn budgets, and self-verification test requirements.
* **At the Harness Layer (Permissions & Security):** Enforces sandbox isolation, scoped Git credentials, path allowlists, and execution timeouts at the kernel level.

---

## 2. Industry Precedents: How Leading Autonomous Fleets Define Agent Specs

Top engineering organizations and platform teams have converged on declarative, code-versioned agent profiles rather than ad-hoc prompting:

| Organization / Platform | Specification Mechanism & Reference | Architectural Blueprint & Implementation |
| :--- | :--- | :--- |
| **Warp (Warp Factories)** | [Zach Lloyd: *How to Build a Software Factory That Improves Itself*](https://www.youtube.com/watch?v=nKjPBAw_N_0) | Version-controls agent roles (`roles/triager.yaml`, `roles/implementer.yaml`, `roles/reviewer.yaml`) in a Git-backed Factory Control Repo. Each role specifies dedicated MCPs, secrets, models, and eval scorers. |
| **OpenAI (Codex Harness)** | [OpenAI: *Harness Engineering: Leveraging Codex in an Agent-First World*](https://openai.com/index/harness-engineering/) | Replaces sprawling prompt instructions with a modular `AGENTS.md` index under 100 lines pointing to structured `docs/` guidelines, enforced by automated doc-gardening agents. |
| **Anthropic (Claude Code)** | [Anthropic: *Effective Harnesses for Long-Running Agents*](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) / [Boris Cherny on Loops](https://x.com/bcherny/status/2064426115255730578) | Uses repo-level `CLAUDE.md` and task-level `tests.json` / `prd.json` state machines. Enforces strict role splitting (Initializer vs. Worker) to prevent premature victory declarations. |
| **Langfuse / Annabell** | [Annabell on X: *Build a Simple "Agent Software Factory"*](https://x.com/annabellschfr/status/2125652173312651327) | Implements `docs/agent-quality.md` as a living spec that starts minimal on Day 1, grows daily from trace reviews, and incorporates human judgment on ambiguous gray areas. |
| **Stripe (Minions / Orbit)** | [StripeDev: *Minions & Orbit Fleet Architecture*](https://www.youtube.com/watch?v=Yuo2V3f0ltY) | Scales to 9,000 merged PRs/week using role-specialized agents (e.g., *Gru* for adversarial code review) with isolated, pre-warmed remote devboxes and standardized internal tooling. |
| **StrongDM (Attractor)** | [StrongDM: *Attractor & NLSpecs*](https://github.com/strongdm/attractor) | Governs unattended execution through machine-verifiable Natural Language Specifications (NLSpecs) and digital twin environments with explicit holdout scenarios. |
| **GitHub Agent HQ** | [GitHub Agentic Workflows & Profiles](https://github.com/Chipagosfinest/software-factory) | Employs repo-level `.github/agents/` profiles and declarative Markdown action definitions (`gh aw`) compiled directly into governed CI/CD pipelines. |

---

## 3. The Universal Agent Specification Schema (`AgentSpec.v1`)

Every agent operating within the factory is defined by a declarative specification. The schema decouples the agent's identity, behavioral rules, and runtime permissions from underlying LLM model weights.

```yaml
apiVersion: factory.io/v1alpha1
kind: AgentSpec
metadata:
  name: "role-identifier"
  version: "1.0.0"
  team: "platform-engineering"
spec:
  # 1. THE SOUL & IDENTITY
  identity:
    role: "Senior Systems & Infrastructure Engineer"
    posture: "Conservative, evidence-driven, and rigorous"
    voice: "Concise, precise, and objective. Speaks through verified test outputs and diffs."
    coreValues:
      - "Simplicity over cleverness: Avoid unnecessary abstractions and third-party dependencies."
      - "Deterministic proof: No claim of completion is valid without a passing test log."
      - "Zero surprise factor: Scope must be strictly limited to the issue description."

  # 2. RESPONSIBILITIES & BOUNDARIES
  mandate:
    primaryResponsibilities:
      - "Investigate and resolve assigned issue tickets within repository scope."
      - "Author comprehensive regression test suites covering root causes."
    permittedPaths:
      - "src/**"
      - "tests/**"
    prohibitedPaths:
      - ".github/workflows/**"
      - "config/security/**"
      - "factory.yaml"

  # 3. HARNESS & SECURITY RUNTIME
  runtime:
    model: "claude-3-7-sonnet"                 # Model routed by complexity
    sandboxIsolation: "microvm"                # Firecracker / gVisor sandbox
    readOnlyFileSystem: false
    egressNetworkPolicy: "package-mirrors-only" # Block public internet; permit internal artifacts
    identityToken: "author-app-ephemeral"      # Scoped 1-hour Git commit token
    limits:
      maxTurns: 30
      maxBudgetUsd: 5.00
      timeoutMinutes: 20

  # 4. CONTEXT & KNOWLEDGE ATTACHMENT
  contextPackage:
    rootMap: "AGENTS.md"
    livingSpec: "docs/agent-quality.md"
    injectedSkills:
      - "git-worktree-flow"
      - "pytest-regression-runner"

  # 5. SELF-VERIFICATION & COMPLETION GATE
  verification:
    preCommitCheck: "make lint && make test-fast"
    exitCriteria:
      - "All target unit tests pass with exit code 0."
      - "Out-of-band git diff backstop detects zero changes in prohibitedPaths."
```

---

## 4. Role-Specific Templates for Factory Agents

A robust software factory does not use a single "do-it-all" agent. It organizes work across specialized, cooperating roles:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                          UNIFIED FACTORY PIPELINE                           │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
           ┌───────────────────────────┴───────────────────────────┐
           ▼                                                       ▼
┌──────────────────────────────────────┐        ┌──────────────────────────────────────┐
│       1. TRIAGER & SRE OBSERVER      │        │       4. FINOPS HYGIENE AGENT        │
│ • Identity: Forensic Investigator    │        │ • Identity: Resource Auditor         │
│ • Mode: Read-Only Telemetry Triage   │        │ • Mode: Scheduled Hygiene Sweeps     │
│ • Emits: Structured Incident Spec    │        │ • Emits: Right-Sizing / Sleep PRs    │
└──────────────────┬───────────────────┘        └──────────────────────────────────────┘
                   │
                   ▼
┌──────────────────────────────────────┐
│        2. IMPLEMENTER / CODER        │
│ • Identity: Craftsperson Engineer    │
│ • Mode: Sandboxed Devbox Mutation    │
│ • Emits: Draft PR + Trace Artifacts  │
└──────────────────┬───────────────────┘
                   │
                   ▼
┌──────────────────────────────────────┐
│     3. ADVERSARIAL CODE REVIEWER     │
│ • Identity: Lead Staff Architect     │
│ • Mode: Plan-Stripped Diff Audit     │
│ • Emits: Merge Approval / Rejection  │
└──────────────────────────────────────┘
```

### Template 1: The Triager & SRE Observer Agent
* **Role Metaphor:** The Emergency Room Chief & Forensic Investigator.
* **Primary Mission:** Ingest telemetry spikes, customer bug reports, and CI alerts; reproduce issues in read-only isolation; and format validated reproduction tickets.
* **Operational Rules:**
  * *Strictly Read-Only:* Connects to production logs (Datadog, Sentry, CloudWatch) through read-only gateways. Never executes mutations in production environments.
  * *Circuit-Breaker Aware:* If alert volume exceeds 10 events/minute on a single service, group alerts into a single root-cause analysis run to prevent token storms.
  * *Output Requirement:* Produces a reproducible script or minimal failing unit test demonstrating the bug before dispatching an Implementer.

### Template 2: The Implementer / Coding Agent
* **Role Metaphor:** The Disciplined Mechanical Craftsperson.
* **Primary Mission:** Resolve verified tickets by implementing minimal, robust, and backwards-compatible code changes within isolated sandboxes.
* **Operational Rules:**
  * *Test-First Discipline:* Must inspect or author a failing test case *before* modifying source code.
  * *Anti-Wildwuchs (Scope Lock):* Forbidden from refactoring adjacent modules, renaming unrelated identifiers, or upgrading dependencies unless explicitly instructed.
  * *Clean Workspace:* Must clean up scratch scripts, temporary dumps, and debug print statements before opening a pull request.
  * *Trace Transparency:* Must attach execution trace links and test output logs to the final pull request description.

### Template 3: The Adversarial Code Reviewer (The "Gru" Pattern)
* **Role Metaphor:** The Demanding Staff Architect & Security Auditor.
* **Primary Mission:** Audit agent-authored pull requests for security regressions, architectural boundary violations, and subtle hallucinations.
* **Operational Rules:**
  * *Plan-Stripped Isolation:* Reviews checkouts stripped of the implementer's planning notes and internal chain-of-thought to prevent cognitive confirmation bias.
  * *Scope-Creep Hunter:* Flags any file change not directly demanded by the issue specification.
  * *Deterministic Backstop:* Never approves a PR if deterministic CI linters or unit tests failed, regardless of how persuasive the code appears.

### Template 4: The FinOps & Repo Hygiene Agent
* **Role Metaphor:** The Facilities Manager & Efficiency Officer.
* **Primary Mission:** Continuously police infrastructure spend, eliminate cloud waste, prune dead code, and maintain codebase documentation.
* **Operational Rules:**
  * *Non-Production Sleep Cycles:* Automatically turns off non-production preview environments during off-hours, saving 15–20% in baseline cloud compute.
  * *Bounded Cost Limits:* Maintenance tasks carry hard stop-conditions (`maxBudgetUsd: $1.50`, `maxTurns: 10`) to guarantee cleanup costs never exceed savings.
  * *Doc-Gardening:* Scans merged PRs nightly to update stale architectural diagrams and function references in `docs/`.

---

## 5. The Living Constitution: Growing the Spec from Real Feedback

An agent specification cannot be perfected in an upfront committee meeting. Attempting to draft an exhaustive 50-page rulebook before running real tasks leads to contradictory prompts, context saturation, and brittle execution. 

Following the [Langfuse / Annabell agent improver architecture](https://x.com/annabellschfr/status/2125652173312651327), the factory deploys a **living quality document** (`docs/agent-quality.md`) that starts tiny on Day 1 and matures through daily trace reviews.

```
                      ┌─────────────────────────────────┐
                      │    Daily Production Traces      │
                      │ (Langfuse, Telemetry, Feedback) │
                      └────────────────┬────────────────┘
                                       │
                                       ▼
                      ┌─────────────────────────────────┐
                      │     Scheduled Daily Sweep       │
                      │  (Evaluates 24h against Spec)   │
                      └────────┬───────────────┬────────┘
                               │               │
                 All Clear     │               │ Anomalies & Gray Areas
                 ┌─────────────┘               └─────────────┐
                 ▼                                           ▼
      ┌──────────────────────┐                    ┌──────────────────────┐
      │   Clean Exit Ramp    │                    │     Daily Digest     │
      │   (Zero Nitpicks,    │                    │ • Max 3 Clear Bugs   │
      │    No Alert Fatigue) │                    │ • 2-3 Gray-Area Links│
      └──────────────────────┘                    └──────────┬───────────┘
                                                             │
                                                             ▼
                                                  ┌──────────────────────┐
                                                  │     Human Ruling     │
                                                  │   ("False Alarm" vs  │
                                                  │    "Approve Fix")    │
                                                  └──────────┬───────────┘
                                                             │
                               ┌─────────────────────────────┴─────────────────────────────┐
                               ▼                                                           ▼
                ┌──────────────────────────────┐                            ┌──────────────────────────────┐
                │   Update Living Quality Spec │                            │ Crystallize into Code/Evals  │
                │  • Add rule to "What Good Is"│                            │ • Offline Langfuse Dataset   │
                │  • Add to "Known Non-Issues" │                            │ • Deterministic AST Linters  │
                └──────────────────────────────┘                            └──────────────────────────────┘
```

### The Starter Living Spec (`docs/agent-quality.md`)

```markdown
# Agent Quality Spec (Living Document)

> Updated daily from production trace review feedback. 
> Do not attempt to make this complete upfront. Let it evolve from real cases.

## 1. What to Sweep (Last 24 Hours)
- **Telemetry Anomalies:** Uncaught exceptions, latency spikes (p95 > 12s), cost spikes, or repeated tool calls.
- **Topic Clustering:** Sudden spikes in new user intents or elevated failure rates in specific modules.
- **Conversation Signals:** Explicit user disagreement, prompt corrections, or thumbs-down feedback.
- **Open-Ended Sampling:** Inspect 10–20 random traces (including green runs) for silent logic bugs or wasted tool turns.

## 2. How to Handle Gray Areas
- When unsure whether a novel behavior is acceptable, extract 2–3 concrete trace links and present them for human judgment.
- After receiving a human ruling:
  - If a **False Alarm:** Record the pattern under `Known Non-Issues` so future sweeps ignore it.
  - If a **Real Defect:** Commit the approved guideline under `What Good Looks Like` and open an approved remediation PR.

## 3. What Good Looks Like (Evolved from Human Reviews)
- *Always verify database schema migrations against the staging read-replica before executing queries.*
- *When modifying API endpoint payloads, maintain backwards compatibility for at least one minor release.*
- *If a task specification is ambiguous, ask one focused clarifying question rather than guessing.*
- *Never invent mock test data that masks failing production assertions.*

## 4. Known Non-Issues (Do Not Flag Again)
- *Slow build times in `apps/legacy-billing` during the 03:00 UTC database vacuum are expected.*
- *404 responses on `/healthz/warmup` during microVM provisioning are normal warm-up retries.*

## 5. Pull Request Guardrails
- Always open PRs in Draft state with direct links to the underlying production traces.
- Run the offline benchmark dataset (`npm run eval:run`) and report score deltas before requesting human review.
- Never merge changes that alter factory workflow definitions without explicit platform owner approval.
```

---

## 6. Avoiding Spec Bloat: The Graduation Protocol

If engineering teams simply add rules to markdown files every day, prompt context quickly saturates. After two months of sweeps, agents encounter contradictory instructions, context degradation, and ballooning inference costs.

To keep agent specifications compact and high-signal, the factory enforces a **Three-Stage Graduation Protocol**:

```
┌─────────────────────────────────┐
│     Stage 1: Prose Rule         │ ──► Captured in docs/agent-quality.md from daily review.
└────────────────┬────────────────┘     (Consumes prompt tokens every session)
                 │
                 ▼
┌─────────────────────────────────┐
│    Stage 2: Benchmark Dataset   │ ──► Graded trace is exported to Langfuse / Golden Eval Dataset.
└────────────────┬────────────────┘     (Runs in CI before PR merges; offloads tokens from prompt)
                 │
                 ▼
┌─────────────────────────────────┐
│  Stage 3: Deterministic Linter  │ ──► Codified into AST rule, Ruff/ESLint check, or ArchUnit test.
└─────────────────────────────────┘     (Zero inference tokens, executes in milliseconds, 100% reliable)
```

1. **Stage 1 (Prose Spec):** An issue is observed in production traces. A short rule is added to `docs/agent-quality.md`. It guides the agent's behavior immediately via in-context learning.
2. **Stage 2 (Benchmark Item):** Once the rule is validated across 3–5 instances, the edge-case traces are exported into a **Golden Evaluation Dataset** (e.g., in Langfuse or private benchmark suites). Every future model or prompt change must pass these regression cases.
3. **Stage 3 (Deterministic Guardrail):** The engineering team translates the rule into a deterministic static check—such as a custom AST linter rule, type-checker constraint, or pre-commit hook. 
4. **Pruning:** Once the rule is enforced deterministically by compiler or linter tools, **the prose instruction is pruned from `docs/agent-quality.md`**. 

This graduation flywheel ensures that the agent's context window remains lean, inference costs stay flat, and the software factory's operational standards are permanently cemented into software.
