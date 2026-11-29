# Values audit 1

> 2026-11-29 · Auditor 1 · Scope: the closed designs, ADR-0001 to 0004 and 01-vision, against the [values](README.md) and [decision log](../decisions/README.md). Line numbers are after the fixes.

**Result:** 15 small fixes applied, 9 open items. No test fails in ADR-0001, ADR-0003 or ADR-0004.

| Value | File | Finding | Action |
|---|---|---|---|
| 1 Thin | factory-as-code:6 | Summary did not count its surface | fixed |
| 1 Thin | onboarding:6 | "A few Policy guardrails" is not a count | fixed: seven fields, named |
| 1 Thin | 01-vision:131 | Enterprise needs (SSO, residency, ZDR) set the Core's bar before such a client exists | open (owner) |
| 1 Thin | 01-vision:49 | Core lists an orchestrator and trace pipeline; runtime has no workflow engine and telemetry is an export | open: reword §4 |
| 3 Seams | factory-as-code:42 | `harness.type` names vendors (`claude-agent-sdk`, `codex-exec`…) in a manifest; the sandbox adapter is deployment config (runtime:13) | open: move the harness map to deployment config, or record an exception |
| 3 Seams | identity:41 | Core design named the Claude API | fixed: "a model provider's API" |
| 3 Seams | adr/0002:25 | "One or two adapters per seam" against "build one adapter" | fixed |
| 4 Borrow | runtime:19 | Default microVM `sbx` is free but not stated open source | open: decision 19 covers it (spike 1, licence check) |
| 5 Safe | runtime:169, factory-as-code:104, 130 | A pack policy that sets `ceilings.isolation` or `egress` where no local policy does loosens the built-in default; the spec says packs "can only tighten" | open: safety gap. Suggested rule: built-in defaults bound pack policies; only a local policy may go wider |
| 6 Autonomy | 01-vision:153 | "Human gates on production deploys are non-negotiable" against `mergeTiers.autoMerge` plus "deploy is CI" (identity:60) | open (owner): which holds |
| 9 Client owns | factory-as-code:124, 137 | Official packs are fetched from our org; the client holds only the lock. If we left, `factory install` fails | open: say the client mirrors packs (one `packs.allow` line) |
| 9 Client owns | 01-vision:174 | Core and pack IP is undecided; a proprietary Core may fail the test | open (owner, business) |
| How to use 4 | 01-vision:3 | No two-minute summary; status still "draft for review" | open: rewrite at next change |
| Alignment | 01-vision:3 | Header listed ADR-0001 and 0002 only | fixed: later decisions win |
| Alignment | 01-vision:128, 130 | "Multi-tenant" and "packs overlays", superseded by decisions 16 and 14 | fixed (2 edits) |
| Alignment | 01-vision:77 | "Readiness score" against "the service scores nothing" (decision 2) | fixed: readiness level |
| Alignment | adr/0002:22 | "AgentSpecs"; the kind is `Agent` (ADR-0004) | fixed |
| Alignment | adr/0002:26 | Skill format "to be designed in Phase 4"; ADR-0004 chose `SKILL.md` | fixed |
| Alignment | adr/0002:5 | No pointer to decisions 8 (GitHub only) and 13 (Langfuse default) | fixed: one Note line |
| Alignment | identity:50, 84 | "Pause" is not a run state; runtime uses `waiting` and destroys the sandbox | fixed (2 edits) |
| Alignment | identity:55 | "runtime §5" does not exist | fixed: link to "Service vs skill" |
| Alignment | runtime:132 | Spec delta read as pending; all six items are in the spec | fixed: marked applied |

**Passes.** Values 2, 7 and 8 fail nowhere. GitHub-only (decision 8) passes value 3 through "Seams vs thin"; runs that wait or fail closed pass value 6 through "Autonomy vs safe".

**For the owner (flag only):** vision §11 questions 1 to 4 and the `asf.dev` / `asf-packs` placeholders.
