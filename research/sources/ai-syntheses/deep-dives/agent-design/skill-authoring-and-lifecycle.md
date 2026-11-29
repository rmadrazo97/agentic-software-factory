# Skill Authoring & Lifecycle Architecture in Autonomous Software Factories

> **Source card** · *Skill authoring & lifecycle*
> - **ID:** S-052
> - **Type:** Deep dive (English)
> - **Covers:** SKILL.md schema, crystallization flywheel, progressive loading, security rings, registry governance
> - **Maps to:** Control plane, Context layer
> - **Overlaps:** Git-as-a-skill example duplicates `git-and-version-history.md`
> - **Reliability notes:** Skill format is Claude-style; must be made harness-neutral (ADR-0002)
> - **Status:** verbatim content as provided; formatting normalized only

In an autonomous software factory, **Skills** represent the standard operating procedures (SOPs), domain workflows, and tool execution recipes that agents use to perform specialized engineering work. Just as a company onboards human employees by training them on proven organizational processes, a software factory equips its agent fleet with standardized, versioned skills.

Rather than being a static library, the factory operates as an adaptive ecosystem: it installs curated external skills, detects repetitive operational patterns from production traces and manager feedback, and autonomously crystallizes proven workflows into standardized, secure, and token-efficient skill packages.

Crucially, **treating foundational cross-cutting concerns—such as Git branching, commit formatting, and PR management—as installable skills (`skills/core/git-lifecycle`) allows the core factory framework to remain extremely simple, lightweight, and modular.** The core platform avoids hardcoding proprietary version control logic; instead, agents execute standardized Git SOPs through the skill system.

---

## 1. The Skill Paradigm: From Ad-Hoc Prompts to Structured SOPs

A skill is not a loose prompt snippet. In the Four-Layer Agent Stack (Prompt, Context, Loop, Harness), a skill operates as a **packaged execution module**:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ SKILL PACKAGE: `skills/<namespace>/<skill-name>/`                           │
│ ┌─────────────────────────────────────────────────────────────────────────┐ │
│ │ SKILL.md (Metadata Manifest + Step-by-Step Behavioral Instructions)     │ │
│ ├─────────────────────────────────────────────────────────────────────────┤ │
│ │ scripts/ (Deterministic tools, AST linters, API CLI helpers)            │ │
│ ├─────────────────────────────────────────────────────────────────────────┤ │
│ │ eval/ (Golden test traces, verification assertions, input/output pairs) │ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

* **Standardized Knowledge Transfer:** Ensures agents perform tasks (e.g., database schema migrations, Git version history, Sentry triage, dependency updates) with consistent rigor and corporate conventions.
* **Separation of Concerns:** Models provide general reasoning; skills provide the company's verified business rules, security boundaries, and tool-chain mechanics.
* **Tool Grounding:** A skill binds a model's high-level intent to concrete, sandboxed execution commands (`scripts/`) rather than hallucinated API calls.

---

## 2. Standardized Skill Specification Schema (`SKILL.md`)

All skills—whether installed from enterprise registries or generated internally—must adhere to a strict, homogeneous structure.

```markdown
---
name: database-migration-safeguard
version: 1.2.0
description: Validates and applies zero-downtime relational database schema migrations.
category: database-engineering
maintainer: data-infra-team
tier: core # [core | domain | experimental]
allowed_tools:
  - bash
  - psql_dryrun
  - git
max_tokens_budget: 1500
egress_network: none
---

# Database Migration Safeguard

## 1. Intent & Scope
Use this skill when modifying relational schema files (`/migrations/*.sql`).
Do NOT use this skill for application-level query optimizations or NoSQL stores.

## 2. Prerequisites & Safety Checks
- Must be executed inside a read-only shadow database container.
- Network egress is disabled by default.

## 3. Step-by-Step Execution Protocol
1. **Analyze Lock Footprint:** Inspect table size and index locks via `scripts/check_locks.py`.
2. **Deterministic Dry Run:** Execute migration against the shadow Postgres instance.
3. **Backward Compatibility Check:** Verify that version N-1 application queries execute without failure.
4. **Draft PR Artifact:** Output execution telemetry into the pull request template.

## 4. Failure Modes & Circuit Breakers
- If table lock duration exceeds 500ms, halt immediately and suggest a multi-phase migration (expand/contract pattern).
- Never allow raw `DROP TABLE` or `DROP COLUMN` in automated runs.

## 5. Verification & Exit Criteria
- Migration passes deterministic dry run with zero syntax or constraint violations.
- Output artifact includes benchmark trace link.
```

---

## 3. Case Study: Git & Version History as an Installable Skill (`skills/core/git-lifecycle`)

To illustrate how the factory framework preserves simplicity while managing complex operations, Git lifecycle management is encapsulated as a standard skill:

```
skills/core/git-lifecycle/
├── SKILL.md                  # Conventional commits, trailer rules, branch taxonomy
├── scripts/
│   ├── git-branch-init.sh    # Isolated worktree provisioning and branch naming checks
│   ├── git-commit-format.py  # Formats dual-level commit messages with X-Agent trailers
│   ├── git-diff-backstop.py  # Out-of-band path allowlist verification
│   └── git-pr-create.sh      # Compiles evidence, traces, and opens Draft PR via gh CLI
└── eval/
    └── test_git_skill.py     # Offline benchmark evaluating agent adherence to Git rules
```

By delegating Git conventions to this skill:
* **The Core Harness Remains Minimal:** The orchestrator only manages sandbox lifecycle and task dispatch; it does not contain thousands of lines of Git parsing code.
* **Declarative Evolution:** If the team alters its branch naming strategy (e.g., migrating from `factory/{role}/{id}` to trunk-based short-lived branches), only `skills/core/git-lifecycle/SKILL.md` is updated.
* **Agent Self-Improvement:** If observer agents detect git lockfile collisions or uninformative commit messages in traces, they open a PR directly against `skills/core/git-lifecycle/`, upgrading the entire factory fleet at once.

---

## 4. The Autonomous Skill Crystallization Flywheel

A high-ROI software factory automatically turns operational repetition into codified organizational capability.

```
                  ┌─────────────────────────────────────────┐
                  │    Production Traces & Telemetry        │
                  │ (Langfuse, Terminal I/O, PR Reviews)    │
                  └────────────────────┬────────────────────┘
                                       │
                                       ▼
                  ┌─────────────────────────────────────────┐
                  │      Repetition & Pattern Detection     │
                  │  (Observer bot identifies 3+ similar   │
                  │   successful manual or agent workflows) │
                  └────────────────────┬────────────────────┘
                                       │
                                       ▼
                  ┌─────────────────────────────────────────┐
                  │    Autonomous Skill Authoring Agent     │
                  │  • Extracts repeatable steps & tools    │
                  │  • Drafts standardized `SKILL.md`       │
                  │  • Builds deterministic helper scripts  │
                  └────────────────────┬────────────────────┘
                                       │
                                       ▼
                  ┌─────────────────────────────────────────┐
                  │    Offline Evaluation & Safety Gate     │
                  │  • Replays historical traces against PR │
                  │  • Lints tokens, security, & isolation │
                  └────────────────────┬────────────────────┘
                                       │
                                       ▼
                  ┌─────────────────────────────────────────┐
                  │     Human Approval & Registry Commit    │
                  │  (Engineer signs off on the PR into     │
                  │   the Factory Control Repository)       │
                  └─────────────────────────────────────────┘
```

1. **Pattern Mining from Traces:** Observer agents audit trace archives (e.g., Langfuse sessions). When an agent or human repeatedly solves a recurring issue (e.g., triaging a recurring Redis cache invalidation bug) using similar tool sequences, the system flags a candidate skill.
2. **Manager & User Feedback Ingestion:** When engineers leave review comments on PRs or trace digests (*"Always verify Redis memory usage before flushing the key"*), the feedback extractor appends the rule to the draft skill.
3. **Skill Drafting:** The Authoring Agent packages the workflow into a candidate `SKILL.md`, replacing trial-and-error shell commands with deterministic Python or Bash helper scripts.
4. **Offline Evaluation Replay:** Before opening a PR, the candidate skill is tested against historical problem traces to verify that it improves success rate and reduces token consumption.
5. **Human-in-the-Loop Sign-off:** Candidate skills are submitted as draft pull requests against the factory's control repository. A human engineer approves the skill before it enters the production fleet.

---

## 5. Token Economics: Progressive Bootloader & Anti-Bloat Architecture

Injecting complete instructions for dozens of skills into every agent prompt causes catastrophic context bloat, degrades model attention, and inflates inference costs ($3–$8 per turn).

### The Two-Tier Progressive Bootloader
To maintain lean context windows, the factory uses a dynamic discovery and loading protocol:

| Tier | Payload Size | Injected When | Content |
| :--- | :--- | :--- | :--- |
| **Tier 1: Metadata Catalog** | ~30–50 tokens per skill | System Prompt / Startup | Concise mapping: `- name: When to invoke this skill.` (keeps base system prompt < 1,000 tokens across 50+ skills). |
| **Tier 2: Full Skill Body** | 500–1,500 tokens | On-Demand (`get_skill`) | Detailed step-by-step instructions, constraints, and tool requirements loaded only into the sub-agent that needs it. |

### Prompt Hygiene & Markdown Discipline
* **No Inline Code Dumps:** Large scripts belong in executable sandbox files (`scripts/`), not dumped inline within prompt markdown.
* **Token Budgets:** Every skill defines a strict `max_tokens_budget`. If an agent's skill-driven context exceeds its budget, the harness truncates redundant conversation history.

---

## 6. Security, Sandboxing & Credential Isolation

Installing external skills or allowing agents to synthesize new tools introduces code injection and supply-chain attack vectors. The factory enforces four security rings:

1. **Zero-Trust Network Egress:** Skills execute inside isolated microVM sandboxes (e.g., Firecracker / E2B). Outbound internet access is blocked unless explicitly authorized in the manifest.
2. **Credential Redaction:** Skills never receive raw secrets or cloud API keys. Authentication is managed out-of-band by the harness via short-lived, permission-scoped tokens.
3. **AST Static Analysis on Authoring:** When an agent authors scripts for a new skill, static analysis (AST scanners) validates that the code does not invoke forbidden primitives (`eval`, un-whitelisted network sockets, raw subshells).
4. **Adversarial Red-Teaming:** Candidate skills are scanned for prompt injection vulnerabilities (e.g., hidden instructions in fetched URLs or poisoned repository files designed to hijack the agent).

---

## 7. Registry Organization & Deduplication Governance

As the factory scales, an unmanaged registry develops overlapping, contradictory, or orphaned skills (*Wildwuchs*).

```
skills/
├── core/                  # Factory-wide immutable standards (git-lifecycle, linting, security audits)
├── services/              # Domain-specific microservice operational SOPs
│   ├── billing-api/
│   └── auth-service/
└── experimental/          # Newly synthesized candidate skills undergoing evaluation
```

### Single Source of Truth (SSOT) & Overlap Detection
* **Semantic Embeddings on Registry:** Before a new skill is created, its manifest embedding is compared against existing skills. If cosine similarity exceeds 0.85, the factory prevents duplicate authoring and prompts the agent to version or extend the existing skill.
* **Namespace Hierarchy:** Skills are strictly namespaced (`<domain>/<action>`). General tasks inherit from `core/`; repository-specific rules reside under `services/<repo-name>/`.

### Scheduled Hygiene & Deprecation Sweeps
* **Unused Skill Archival:** Skills uninvoked across 60 days of production traces are marked for deprecation.
* **Graduation into Deterministic Code:** If a skill consists of predictable steps with zero branching logic, the factory refactors it into a deterministic CI script or AST linter, retiring the LLM-dependent skill entirely to achieve zero token burn.
* **Contradiction Pruning:** When an operational incident reveals conflicting advice across two skills, the maintenance sweep halts deployment and opens a consolidation issue for human review.

---

## 8. Operational Checklist: Authoring & Installing a Skill

1. **Manifest Validation:** Ensure YAML frontmatter specifies `name`, `version`, `allowed_tools`, and `tier`.
2. **Progressive Index Entry:** Register a one-line summary in the Tier 1 discovery catalog.
3. **Harness Tool Isolation:** Confirm all helper tools live in `scripts/` with explicit argument validation.
4. **Offline Benchmark Gate:** Run the skill through historical eval traces to demonstrate measurable accuracy gains.
5. **Token Audit:** Verify full skill text is concise (<1,500 tokens) and avoids prose padding.
6. **PR Sign-Off:** Commit the skill to the factory control repo via human-reviewed pull request.
