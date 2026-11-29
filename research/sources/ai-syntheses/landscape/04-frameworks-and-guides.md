# Frameworks and Practical Guides

> **Source card** · *Frameworks & practical guides*
> - **ID:** S-048
> - **Type:** Landscape (translated and restructured from the original source index)
> - **Covers:** Osmani (shipping with Claude Code), Schaefer/Langfuse (improver loop), beamnxw (four-layer agent stack)
> - **Maps to:** Verification, Learning; the four-layer stack is our diagnostic lens
> - **Overlaps:** The Langfuse loop is expanded in `02-deep-dives/observability-and-learning/`
> - **Reliability notes:** Contains synthesis artifacts (an image placeholder, "Grok Bot")
> - **Status:** Content preserved; translated to English and reformatted

---

## 1. Addy Osmani (Claude Code team) — "A practical guide to shipping with Claude Code"

**Main components of "Claude Ship"**
- **Code Review:** deep PR inspection through multiple analytical lenses with adversarial verification.
- **PR Steward:** an agent that keeps PRs green (fixes CI, resolves conflicts, applies review feedback) without being credited with approval or merge.
- **Claude Approvals:** an approval engine that applies declarative team policies defined in `.claude/approvals.yml`.

**Main CLI commands**
- `/code-review`: runs local or cloud reviews (`high`, `ultra`, `--fix`, `--comment`).
- `/ship`: consolidates pending changes, creates the branch, publishes the PR, runs the review and starts a watch session of up to 7 days.
- `/steward`: starts supervising and iterating on an existing PR to resolve CI failures or conflicts.

**Required configuration files**
- `CLAUDE.md`: general context instructions for local development.
- `REVIEW.md`: repository-specific code-review rules.
- `.claude/skills/steward/SKILL.md`: guidelines and rules for automated PR maintenance.
- `.claude/skills/verify/SKILL.md`: explicit commands to boot and verify the application.

**Escalation rule:** if a check fails repeatedly after 3 attempts, the agent stops retrying and escalates directly to the human author.

---

## 2. Annabell Schaefer (Langfuse) — "Build a simple 'agent software factory'"

1. **The "improver agent" loop:** a minimal system connecting a scheduled agent (e.g. "Grok Bot") to production traces recorded in Langfuse.
2. **Five base elements:**
   - *Complete production traces:* prompts, tool calls and tool I/O.
   - *A trace-selection mechanism:* filtering by telemetry anomalies (errors, latency, cost) and user-feedback signals.
   - *A written quality spec:* a living document at `docs/agent-quality.md`.
   - *A scheduled sweep:* a daily routine that inspects traces against the spec.
   - *A verification-and-action agent:* an agent with repository access that can run experiments via the SDK and open validated PRs.
3. **Daily gray-area calibration and graduation to datasets:** in ambiguous cases the agent shows the human 2–3 examples, and the human's answer updates `docs/agent-quality.md` directly. Over time these daily reviews graduate into structured Langfuse Datasets, which are used to run automated experiments via the SDK and validate changes before any PR is opened. *(The original refers to an accompanying diagram that was not included.)*

---

## 3. beamnxw (drawing on Karpathy, Cherny, Osmani) — "Context vs Prompt vs Loop vs Harness Engineering: The Four-Layer Agent Stack"

**The four-layer agent stack**

| Layer | Unit of work | Design elements | Typical artifacts | Dominant scenario |
|---|---|---|---|---|
| **1. Prompt engineering** | A single message | Wording, formatting, chain-of-thought, few-shot examples | System prompt, user templates | Single-turn tasks, early prototyping |
| **2. Context engineering** | The full package per LLM call | Content selection, ordering, token budget, caching | `CLAUDE.md`, RAG chunks, active tools, history trimming | Multi-turn agents, codebase queries, cost control |
| **3. Loop engineering** | The complete job execution | Triggers, goal definition, actions, verification, memory | `/goal` specs, scheduled tasks (cron), triage mirrors | Autonomous software development, unattended agents |
| **4. Harness engineering** | The execution environment and runtime | Sandbox isolation, retries, checkpoints, logs | Claude Code, LangGraph, proprietary orchestrators | Production reliability, safe tool execution |

**Diagnostic matrix for performance failures**

| Symptom | Failing layer | Fix |
|---|---|---|
| The agent misreads instructions | Prompt | Rewrite the system prompt; add few-shot examples |
| The agent lacks context or files | Context | Adjust RAG, the documentation map or `CLAUDE.md` |
| The agent stops early or loops forever | Loop | Define a verifiable goal; tune the self-verification step |
| Tool calls fail, writes are duplicated or processes hang | Harness | Add timeouts, stable checkpoints and idempotent tools |
