# Values audit 1

> 2026-11-29 · Auditor 1 · Scope: factory-as-code, onboarding, runtime, identity, ADR-0001 to ADR-0004, 01-vision, against the nine [values](README.md) and the [decision log](../decisions/README.md). Line numbers are after the fixes.

**Result:** 15 small fixes applied, 9 open items. No test fails in ADR-0001, ADR-0003 or ADR-0004.

| Value | File | Finding | Action |
|---|---|---|---|
| 1 Thin | factory-as-code:6 | Summary did not count its surface | fixed: four kinds, one reuse mechanism, one lockfile, three verbs |
| 1 Thin | onboarding:6 | "A few Policy guardrails" is not a count | fixed: seven fields, named |
| 1 Thin | 01-vision:131 | Enterprise needs (SSO, residency, ZDR) set the Core's bar before such a client exists: "a client we have not met" | open (owner) |
| 1 Thin | 01-vision:49 | Core lists a control plane, orchestrator and trace pipeline; runtime is one image plus Postgres with no workflow engine, and telemetry is an export | open: reword §4 |
| 3 Seams | factory-as-code:42 | `harness.type` names vendors (`claude-agent-sdk`, `codex-exec`…) in a manifest; the sandbox adapter is deployment config (runtime:13) | open: move the harness map to deployment config, or record an exception |
| 3 Seams | identity:41 | Core design named the Claude API | fixed: "a model provider's API" |
| 3 Seams | adr/0002:25 | "One or two adapters per seam" against "build one adapter" | fixed |
| 4 Borrow | runtime:19 | Default microVM `sbx` is free but not stated open source | open: recorded in decision 19 (spike 1, licence check); no value named there |
| 5 Safe | runtime:169, factory-as-code:104, 130 | A pack policy that sets `ceilings.isolation` or `ceilings.egress` where no local policy does loosens the built-in default; the spec says packs "can only tighten" | open: safety gap. Suggested rule: built-in defaults bound pack policies; only a local policy may go wider |
| 6 Autonomy | 01-vision:153 | "Human gates on production deploys are non-negotiable" against `mergeTiers.autoMerge` plus "deploy is CI" (identity:60) | open (owner): which holds |
| 9 Client owns | factory-as-code:124, 137 | Official packs are fetched from our org; the client holds only the lock. If we left, `factory install` fails | open: say the client mirrors packs (one `packs.allow` line) |
| 9 Client owns | 01-vision:174 | Core and pack IP is undecided; a proprietary Core decides whether the client "holds and understands everything that runs" | open (owner, business) |
| How to use 4 | 01-vision:3 | No two-minute summary; status still "draft for review" | open: rewrite at next change |
| Alignment | 01-vision:3 | Header listed ADR-0001 and 0002 only | fixed: later ADRs, values and decision log win |
| Alignment | 01-vision:128, 130 | "Multi-tenant" and "packs overlays", superseded by decisions 16 and 14 | fixed (2 edits) |
| Alignment | 01-vision:77 | "Readiness score" against "the service scores nothing" (decision 2) | fixed: readiness level |
| Alignment | adr/0002:22 | "AgentSpecs"; the kind is `Agent` (ADR-0004) | fixed |
| Alignment | adr/0002:26 | Skill format "to be designed in Phase 4"; ADR-0004 chose `SKILL.md` | fixed |
| Alignment | adr/0002:5 | No pointer to decisions 8 (GitHub only) and 13 (Langfuse default) | fixed: one Note line |
| Alignment | identity:50, 84 | "Pause" is not a run state; runtime uses `waiting` and destroys the sandbox | fixed (2 edits) |
| Alignment | identity:55 | "runtime §5" does not exist | fixed: link to "Service vs skill" |
| Alignment | runtime:132 | Spec delta read as pending; all six items are in the spec | fixed: marked applied |

**Passes worth noting.** Values 2, 7 and 8 fail nowhere in scope. GitHub-only (decision 8) and two sandbox adapters pass value 3 through "Seams vs thin". Runs that wait or fail closed (identity invariant 8, runtime invariant 4) pass value 6 through "Autonomy vs safe".

**For the owner (flag only):** vision §11 questions 1 to 4 (beachhead, team, IP, naming) and the `asf.dev` / `asf-packs` placeholders stay open.
