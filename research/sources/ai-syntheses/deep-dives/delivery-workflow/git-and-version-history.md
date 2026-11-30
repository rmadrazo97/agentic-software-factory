# Git & Version History Management in Autonomous Software Factories

> **Source card** · *Git & version history*
> - **ID:** S-053
> - **Type:** Deep dive (English)
> - **Covers:** Dual-level commits/trailers, `.factory/` JSON state, branching & worktrees, PR audit dossier, git-lifecycle skill
> - **Maps to:** Execution & Verification planes
> - **Overlaps:** Skill packaging repeated in `skill-authoring-and-lifecycle.md`
> - **Reliability notes:** GitHub/`gh`-specific; needs VCS-neutral form (ADR-0002)
> - **Status:** verbatim content as provided; formatting normalized only

In an autonomous software factory, version control is the primary operational boundary between machine-speed code generation and human-governed production software. As coding agent throughput scales—reaching dozens of pull requests per engineer daily and up to 9,000 merged PRs weekly in organizations like Stripe—unmanaged Git interactions trigger severe organizational gridlock: branch proliferation, git log pollution, commit spam, and review paralysis.

To keep the core factory framework simple, maintainable, and adaptable, **Git and version history management is not implemented as complex proprietary engine code. Instead, it is authored and packaged as an installable, standardized Skill** (`skills/core/git-lifecycle/SKILL.md`). Packaging Git workflows as skills allows organizations to update branch lifecycles, commit conventions, and review templates declaratively without altering the factory's core orchestration harness.

---

## 1. The Core Tension: Human Readability vs. Agent Operability

The fundamental challenge in agentic version control is the asymmetric consumption of text:
* **The Human Need:** Engineers, auditors, and engineering leaders require clear, high-signal, concise summaries that articulate *why* a change occurred, *what* business or architectural impact it carries, and *visual proof* that it functions. Humans cannot parse 80-turn LLM reasoning traces embedded in a Git log.
* **The Agent Need:** Autonomous agents require rigorous, deterministic, machine-readable state. When an agent picks up a task, recovers from a context reset, or performs an adversarial review, it needs structured metadata, causal trace identifiers, execution transcripts, and machine-verifiable task status.

| Dimension | Human-Facing Git Record | Agent-Facing Git Record |
| :--- | :--- | :--- |
| **Commit Messages** | Conventional Commit summary (`feat:`, `fix:`) | Commit trailers (`X-Agent-ID`, `X-Trace-ID`, `X-Run-ID`) |
| **Context & State** | High-level architectural intent and rationale | Machine-readable JSON state (`.factory/tests.json`) |
| **Verification** | Attached visual artifacts (screenshots, videos) | Raw test outputs, exit codes, and coverage metrics |
| **Branch Log** | Clean, squashed main-branch commit history | Granular, un-squashed task branch checkpoint commits |

---

## 2. Dual-Level Git History Architecture

High-ROI software factories maintain a strict separation between human-oriented summaries and agent-oriented operational telemetry across every Git artifact:

### A. Dual-Level Commit Messages
Every commit authored by an agent in a task branch must adhere to a standardized dual format:
1. **Header & Body (Human Level):** Follows Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `chore:`). The body is limited to 2–4 concise bullet points explaining the architectural delta, avoided side effects, and dependencies.
2. **Commit Trailers (Agent Level):** Git native trailers placed at the bottom of the commit message provide structured, indexable metadata without polluting `git log --oneline`.

```text
feat(billing): enforce idempotent checkout webhook processing

- Adds Redis-backed deduplication key with 24h TTL on checkout session IDs.
- Prevents double-crediting customer balances during webhook retries.
- Passes all existing unit suites and introduces concurrent retry integration tests.

X-Agent-Framework: factory-core/v1.0
X-Agent-Role: implementer
X-Agent-Run-ID: run_98a7f1c34e
X-Trace-ID: tr_b4a8e91
X-Task-Spec: .factory/tasks/task-4021.json
X-Eval-Score-Delta: +0.04
```

### B. Machine-Readable State Files (`.factory/`)
Rather than forcing agents to parse freeform Markdown worklogs or relying solely on LLM context windows—which suffer from context decay and hallucinations on multi-hour tasks—the agent state is externalized into the repository:
* **`tests.json` / `prd.json`:** Anthropic’s harness engineering research established that agents overwrite and corrupt unstructured Markdown far more frequently than structured JSON. The factory uses explicit JSON task status:
  ```json
  {
    "task_id": "ISSUE-4021",
    "status": "in_progress",
    "iteration": 6,
    "current_phase": "verification",
    "checklist": [
      { "id": "reproduce_bug", "status": "passed", "trace_id": "tr_01" },
      { "id": "implement_redis_lock", "status": "passed", "trace_id": "tr_02" },
      { "id": "add_regression_test", "status": "in_progress", "trace_id": "tr_03" }
    ]
  }
  ```
* **Git Checkpoint Hooks:** The agent commits `.factory/tests.json` at each completed milestone. If a context reset occurs or a container restarts, a fresh agent instance inspects `git log -1` and the JSON state file to resume immediately without re-reading or re-editing completed files.

---

## 3. Branching, Worktree & Sandbox Isolation

To prevent merge collisions and protect repository integrity, factory agents operate under strict isolation rules.

```
main ───┬─────────────────────────────────────────────────────────────┬──► (Squash Merge)
        │                                                             ▲
        │  factory/implementer/4021-redis-lock                        │
        └─── [Init] ──► [Checkpoint 1] ──► [Checkpoint 2] ──► [Green CI]
```

### A. Standardized Branch Naming Taxonomy
Branches must be short-lived, single-purpose, and deterministically attributed:
* **Feature Implementation:** `factory/{role}/{ticket-id}-{short-slug}` (e.g., `factory/implementer/ISSUE-4021-redis-lock`)
* **Maintenance & Telemetry Fixes:** `factory/sre/{incident-id}-{short-slug}` (e.g., `factory/sre/INC-8812-oom-buffer-fix`)
* **Control Plane / Skill Upgrades:** `factory/observer/{skill-name}-v{version}` (e.g., `factory/observer/git-lifecycle-v2`)

### B. Sandboxes and Git Worktrees
* **Ephemeral Workspaces:** Agents never execute Git commands against an engineer’s local working directory. Agents operate inside pre-warmed, isolated microVMs or containers (E2B Firecracker, Modal, Stripe-style EC2 devboxes) with warm repository snapshots.
* **Git Worktrees for Multi-Agent Concurrency:** When multiple sub-agents (e.g., Triager, Implementer, QA Runner) operate concurrently on the same repository, each agent is provisioned an isolated `git worktree`. This ensures branch checkouts, lockfiles (`.git/index.lock`), and temporary files never collide.
* **Adversarial Review Checkout Isolation:** When an implementation branch passes CI, the factory checkouts the branch in a fresh sandbox and strips the implementer's planning transcripts before dispatching the Reviewer Agent. This prevents confirmation bias and forces the reviewer to evaluate the diff objectively against the repository specification.

---

## 4. Pull Request Standards & Templates

In an autonomous factory, a Pull Request is not a discussion forum; it is a **verified audit dossier**.

### The Factory Pull Request Rules
1. **Draft-by-Default:** All agent PRs are opened in `Draft` mode. A PR cannot be marked ready for review until all automated deterministic checks (static AST linters, unit tests, E2E tests) pass.
2. **Visual & Telemetry Proof:** As demonstrated by Cognition (Devin) and Ramp (Inspect), human reviewers should not need to clone the repo or open an IDE. PRs must attach concrete visual artifacts: Playwright screenshots, terminal execution traces, or brief screen recordings proving functionality.
3. **Trace Linkage:** Every PR description must contain direct links to the underlying Langfuse observability traces, allowing engineers to audit prompt versions, tool calls, and model outputs in one click.
4. **Bounded Diff Scope:** Enforce an out-of-band `git diff` backstop. If an agent modifies files outside its assigned role allowlist (e.g., editing `.github/workflows/` or factory control files), the PR is automatically flagged and blocked.

### Standardized PR Template
```markdown
## Summary
Enforces idempotent checkout webhook processing to eliminate duplicate balance credits.

## Evidence & Verification
- Test Command: `pnpm test --filter payments` (Passed: 42/42 tests)
- Trace Link: Langfuse Trace tr_b4a8e91
- Visual Artifact: Ephemeral preview trace attached (Playwright execution video)
- Benchmark Delta: `npm run eval:run` -> +0.04 score improvement

## Changed Components
- `packages/payments/src/webhooks/checkout.ts`: Added Redis mutex lock with 24h TTL.
- `packages/payments/test/webhooks.spec.ts`: Added concurrent webhook retry test cases.

## Agent Metadata
- Role: Implementer
- Model: claude-3-7-sonnet (via BYO Inference Gateway)
- Turns Consumed: 8 / 25 cap
- Inference Cost: $1.42

---
*Generated autonomously by Factory Core via `skills/core/git-lifecycle`.*
```

---

## 5. Implementation as an Installable Skill: `skills/core/git-lifecycle`

By packaging Git and version history management as an installable Skill, the entire protocol is codified in a standardized directory within the factory control plane:

```
skills/core/git-lifecycle/
├── SKILL.md                  # Comprehensive operating protocol & prompt instructions
├── scripts/
│   ├── git-branch-init.sh    # Deterministic worktree setup & naming validation
│   ├── git-commit-format.py  # Formats conventional messages with native trailers
│   ├── git-diff-backstop.py  # Out-of-band diff and path allowlist verification
│   └── git-pr-create.sh      # Compiles evidence, traces, and opens Draft PR via gh CLI
└── eval/
    └── test_git_skill.py     # Offline benchmark evaluating agent adherence to Git rules
```

### Standard `SKILL.md` Specification
```markdown
---
name: git-lifecycle
version: 1.0.0
description: Standardized Git version control workflows for autonomous agents.
tier: core
author: platform-engineering
allowed_tools: ["bash", "read_file"]
---

# Git Lifecycle & Version History Protocol

## Mandatory Execution Rules
1. Never commit directly to `main` or `master`. Always branch from latest origin/main.
2. Initialize branch via `scripts/git-branch-init.sh <ticket-id> <slug>`.
3. After completing each atomic subtask in `.factory/tests.json`, run local verification.
4. Format all commits using `scripts/git-commit-format.py`:
   - Header must be Conventional Commits format (<= 72 chars).
   - Inject required X-Agent trailers (Trace URL, Run ID, Eval Delta).
5. Before opening PR, execute `scripts/git-diff-backstop.py` to ensure zero out-of-scope edits.
6. Open Draft PR via `scripts/git-pr-create.sh` linking Langfuse trace and test artifacts.
```

---

## 6. Empirical References & Industry Precedents

| Organization / Project | Git & Version Control Architecture | Production Impact & Reference |
| :--- | :--- | :--- |
| **Cognition (Devin) / Walden Yan** | Evidence-based PRs; agents author PRs with embedded video proof and Slack integrations; VM snapshots rebuilt hourly. | Scaled to **40x merged PRs with 2.7x engineers**; engineers review PRs from Slack without opening IDEs. (*AI Engineer, 2026*) |
| **Factory.ai / Dex Horthy** | 12 Rules for Software Factories; fighting code slop; forward pressure (starting work automatically) vs. backpressure (agentic PR review and CI gates). | Highlights asymmetric review costs (zero cost to generate 1,000 lines, high cost to review). Proves why clean Git conventions and backpressure are vital. (*12 Rules for a Software Factory*) |
| **Stripe (Minions & Orbit)** | Dedicated devbox execution; dual Git identities (Author vs Reviewer); automated PR checkpoints; TEST.md-driven validation. | Shipped **9,000 merged PRs/week** across a 100M+ line Ruby monorepo. (*StripeDev, Nov 2026*) |
| **Spotify (Honk)** | Decoupled verification; containerized agent pushes branch to GitHub, handing off to abstracted CI runner. | Merges **1,000 PRs every 10 days** while maintaining monorepo architectural uniformity. (*Spotify Engineering, 2026*) |
| **Anthropic (Boris Cherny)** | Long-running harness engineering; externalized JSON state (`tests.json`); multi-turn Git checkpointing. | Eliminates premature task declarations and context rot across multi-day runs. (*Effective Harnesses for Long-Running Agents, 2026*) |
| **Warp (Zach Lloyd)** | Factory-as-Code repository; observer agents audit traces and open automated PRs against factory definitions. | Automated 20–30% of Warp’s own PRs; cut cost-per-PR by 63% via private replay benchmarks. (*How to Build a Software Factory That Improves Itself, 2026*) |

---

## 7. Summary Checklist for Factory Git Skills

1. **Package as a Skill:** Keep Git logic out of the core orchestrator engine; deploy it as `skills/core/git-lifecycle`.
2. **Dual-Level History:** Write clean conventional commit summaries for humans; append `X-Agent` Git trailers and JSON state files for bots.
3. **Isolate via Worktrees:** Never let concurrent agents share working directories or write locks.
4. **Enforce Evidence-Based PRs:** Require test command outputs, Langfuse trace links, and visual verification artifacts in every PR.
5. **Lock Down Scope:** Run deterministic diff backstop scripts to prevent agents from touching forbidden configuration paths.
