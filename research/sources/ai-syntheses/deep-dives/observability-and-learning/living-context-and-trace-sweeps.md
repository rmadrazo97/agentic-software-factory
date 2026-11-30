# Living Context & Scheduled Sweeps: The Evolving Quality Flywheel

> **Source card** · *Living context & scheduled sweeps*
> - **ID:** S-055
> - **Type:** Deep dive (English)
> - **Covers:** Living quality spec, sweep rules, context lifecycle (ingest → calibrate → graduate → crystallize → prune)
> - **Maps to:** Learning plane, Context layer
> - **Overlaps:** Overlaps `production-tracing.md`; unique part is the context lifecycle table (§3)
> - **Reliability notes:** —
> - **Status:** verbatim content as provided; formatting normalized only

In autonomous software factories, stateless coding agents repeatedly solve the same edge cases and make the same architectural mistakes. Static instruction files rot quickly and bloat context windows. To build an engineering system that systematically compounds capability, teams combine three interlocking primitives: a **written sense of "good"** (a tiny, repo-level living spec), a **scheduled sweep** (a daily routine auditing production traces against that spec), and an **adaptive documentation lifecycle** (context engineering and doc-gardening that converts human taste into deterministic guardrails).

---

## 1. A Written Sense of "Good": The Day-One Living Spec

Rather than conducting massive, painful quarterly error analyses or attempting to write an exhaustive policy manual upfront, define what "good" looks like in a short, version-controlled document (e.g., `docs/agent-quality.md`). 

* **Starts Tiny on Day One:** On launch, the document contains only foundational rules, known operational constraints, and hard telemetry boundaries. It is designed to be incomplete.
* **Grows from Daily Rulings:** When production edge cases emerge, engineers provide one-sentence judgments on concrete traces. The agent integrates these rulings directly into the document.
* **Separates Rules from False Alarms:** Explicitly documenting what *not* to flag stops the agent from re-raising resolved non-issues.

### Minimal Starter Template (`docs/agent-quality.md`)

```markdown
# Agent Quality Specification (Living Document)
> Updated daily from production trace reviews. Starts minimal; expands through real-world judgments.

## 1. What to Sweep (Last 24h)
- Telemetry Outliers: Exceptions, latency spikes (p95 > 12s), cost anomalies, recurring tool loops.
- Conversation Signals: User corrections, repeated clarification turns, explicit thumbs-down feedback.
- Open-Ended Sample: 10–20 randomly selected runs (including error-free executions) to spot silent logic flaws.

## 2. How to Handle Gray Areas
- When uncertain whether a behavior meets architectural standards, pull 2–3 concrete trace links for human review.
- After a human ruling, immediately update Section 3 (What Good Looks Like) or Section 4 (Known Non-Issues).

## 3. What Good Looks Like (Grown from Rulings)
- Verify repository architectural boundary rules before modifying cross-module interfaces.
- Prompt for clarification when user intent is ambiguous instead of guessing unstated requirements.
- Strip sensitive API credentials from subshell environments before invoking test runners.

## 4. Known Non-Issues (Do Not Flag Again)
- Transient connection resets on external sandbox package caches during off-peak maintenance windows.
- Schema validation warnings emitted by legacy v1 endpoints scheduled for deprecation.

## 5. PR & Guardrail Rules
- Open all agent modifications as draft pull requests linking directly to the underlying trace ID.
- Never open a pull request without explicit human confirmation on the sweep finding.
- Run regression evaluation scripts (`npm run eval:run`) before submission; record score deltas in the PR body.
```

---

## 2. The Scheduled Sweep: Daily Taste Calibration Loop

A scheduled sweep is an automated routine executed by an observer agent against production observability traces (such as Langfuse, Sentry, or session logs) over the preceding 24 hours.

```
┌────────────────────────────────────────────────────────────────────────┐
│                      DAILY TRACE STREAM (Last 24h)                     │
│               [Langfuse Spans / Tool I/O / Telemetry]                  │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   SCHEDULED OBSERVER AGENT SWEEP                       │
│           Evaluates recent runs against docs/agent-quality.md          │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
           ┌────────────────────────┴────────────────────────┐
           ▼                                                 ▼
┌───────────────────────┐                         ┌──────────────────────┐
│  NO ISSUES IDENTIFIED │                         │   ANOMALIES DETECTED │
│  "All Clear" Exit     │                         │   Compact Digest     │
│  (Halts immediately;  │                         │   • Trending topics  │
│   zero alert fatigue) │                         │   • Max 3 clear bugs │
└───────────────────────┘                         │   • 2–3 gray areas   │
                                                  └──────────┬───────────┘
                                                             │
                                                             ▼
                                                  ┌──────────────────────┐
                                                  │ HUMAN TASTE JUDGMENT │
                                                  │ • False alarm?       │
                                                  │   Update non-issues  │
                                                  │ • Real defect?       │
                                                  │   Approve fix PR     │
                                                  └──────────────────────┘
```

### Operational Rules of the Sweep
1. **The "All Clear" Exit Ramp:** If runs adhere to quality expectations, the agent outputs "All clear" and terminates immediately. Forcing agents to emit findings on every run creates nitpicks and alert fatigue.
2. **Strict Output Ceilings:** Sweeps limit output to a high-signal digest:
   * **Trending Topics:** Emerging failure clusters or novel user interaction modes.
   * **Clear Issues (Max 3):** Confirmed violations with trace IDs, root-cause analyses, and proposed remediations.
   * **Gray Areas (2–3 Examples):** Ambiguous behaviors where human judgment is needed to define policy.
3. **Trace-Backed Proof:** Every finding must link to a raw production trace containing the complete prompt, retrieval context, and tool input/output payload.

---

## 3. Living Documentation: Adapting & Compounding Without Bloat

A software factory succeeds or fails on **context engineering**—curating the exact tokens an agent sees on each invocation. Static documentation inevitably rots, poisoning agent performance. Living documentation treats organizational memory as an evolving software system.

### The Lifecycle of Context Evolution

| Phase | Operational Mechanism | Context Engineering Impact |
| :--- | :--- | :--- |
| **Ingestion** | Daily trace sweeps identify novel failure modes and ambiguous edge cases. | Captures fresh behavioral data without requiring manual audits. |
| **Calibration** | Human engineers rule on 2–3 gray-area traces, adding rules to `docs/agent-quality.md`. | Directly injects human engineering taste into repo-level memory. |
| **Graduation** | Recurring prose rules are migrated into automated benchmark datasets (e.g., Langfuse Datasets). | Converts subjective guidance into reproducible offline integration tests. |
| **Crystallization** | Critical behavioral rules are codified into deterministic AST linters, type checks, and CI gates. | Retires token-heavy instructions; enforces rules at zero inference cost. |
| **Pruning** | Automated doc-gardening sweeps archive superseded records and apply temporal decay scores. | Prevents instruction bloat, context window saturation, and contradictory prompt rules. |

### Anchoring in the Four-Layer Agent Stack

Living documentation links directly across the four agent engineering layers:
* **Harness Layer:** The runtime triggers scheduled sweeps, enforces token and sandbox timeouts, and ensures fail-closed audit logging.
* **Loop Layer:** The sweep agent executes an autonomous evaluation workflow with machine-verifiable exit conditions (`Trigger → Filter Traces → Audit vs. Spec → Human Gate → Memory Commit`).
* **Context Layer:** Doc-gardening routines maintain a lean root index (`AGENTS.md`) pointing to modular documentation paths, preventing context window saturation and preserving semantic cache hits.
* **Prompt Layer:** Day-to-day prompts remain minimal and objective because behavioral rules, repository constraints, and operational context are managed externally in living repo files.

### Summary
By pairing a **tiny, living specification** with a **disciplined daily trace sweep** and an **automated graduation funnel**, engineering teams avoid the trap of static documentation and endless prompt tweaking. The factory transforms operational scars into permanent, deterministic engineering assets that compound efficiency with every run.
