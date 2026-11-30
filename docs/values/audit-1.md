# Values audit 1

> 2026-11-29 · Auditor 1 · Scope: the closed designs, ADR-0001 to 0004 and 01-vision, against the [values](README.md) and [decision log](../decisions/README.md). Line numbers are after the fixes.

**Result:** 15 fixes, 9 open. No test fails in ADR-0001, ADR-0003 or ADR-0004.

| Value | File | Finding | Action |
|---|---|---|---|
| 1 Thin | factory-as-code:6 | Summary did not count its surface | fixed |
| 1 Thin | onboarding:6 | "A few Policy guardrails" is not a count | fixed: seven fields, named |
| 1 Thin | 01-vision:131 | Enterprise needs (SSO, residency, ZDR) set the Core's bar before such a client exists | open (owner) |
| 1 Thin | 01-vision:49 | Core lists an orchestrator and trace pipeline; runtime has no workflow engine and telemetry is an export | open: reword §4 |
| 3 Seams | factory-as-code:42 | `harness.type` names vendors in a manifest; the sandbox adapter is deployment config (runtime:13) | open: move to deployment config, or record an exception |
| 3 Seams | identity:41 | Core design named the Claude API | fixed: "a model provider's API" |
| 3 Seams | adr/0002:25 | "One or two adapters per seam" against "build one adapter" | fixed |
| 4 Borrow | runtime:19 | Default microVM `sbx` is free but not stated open source | open: decision 19 covers it (spike 1, licence check) |
| 5 Safe | runtime:169, factory-as-code:104, 130 | A pack policy that sets `ceilings.isolation` or `egress` where no local policy does loosens the built-in default; the spec says packs "can only tighten" | open: safety gap. Suggested: only a local policy may widen a built-in default |
| 6 Autonomy | 01-vision:153 | Human gate on production deploys "non-negotiable", against `autoMerge` plus "deploy is CI" (identity:60) | open (owner): which holds |
| 9 Client owns | factory-as-code:124, 137 | Official packs live in our org; the client holds only the lock, so `factory install` fails if we leave | open: say the client mirrors packs (one `packs.allow` line) |
| 9 Client owns | 01-vision:174 | Core and pack IP is undecided; a proprietary Core may fail the test | open (owner, business) |
| How to use 4 | 01-vision:3 | No two-minute summary; status still "draft for review" | open: rewrite at next change |
| Alignment | 01-vision:3 | Header listed ADR-0001 and 0002 only | fixed: later decisions win |
| Alignment | 01-vision:128, 130 | "Multi-tenant" and "packs overlays", superseded by decisions 16 and 14 | fixed (2 edits) |
| Alignment | 01-vision:77 | "Readiness score" against "the service scores nothing" (decision 2) | fixed: readiness level |
| Alignment | adr/0002:22 | "AgentSpecs"; the kind is `Agent` (ADR-0004) | fixed |
| Alignment | adr/0002:26 | Skill format "to be designed in Phase 4"; ADR-0004 chose `SKILL.md` | fixed |
| Alignment | adr/0002:5 | No pointer to decisions 8 (GitHub only) and 13 (Langfuse default) | fixed: one Note line |
| Alignment | identity:50, 84 | "Pause" is not a run state; runtime uses `waiting` | fixed (2 edits) |
| Alignment | identity:55 | "runtime §5" does not exist | fixed: link to "Service vs skill" |
| Alignment | runtime:132 | Spec delta read as pending; all six items are in the spec | fixed: marked applied |

**Passes.** Values 2, 7 and 8 fail nowhere. GitHub-only (decision 8) passes value 3 through "Seams vs thin".

**For the owner (flag only):** vision §11 questions 1 to 4 and the `asf.dev` / `asf-packs` placeholders.

## Resolution

> 2026-11-29 · Alignment Fixer 1 · Files touched: factory-as-code, identity, runtime, onboarding, ADR-0004, 01-vision.

| Item | Outcome |
|---|---|
| Pack policy loosens a built-in default (5 Safe) | Fixed: spec, Reuse and merging. Built-in defaults are a floor for packs; only a local policy moves one. Runtime's "not in this delta" line closed; ADR-0004 note |
| `harness.type` names vendors (3 Seams) | Fixed: the spec lists no harness; `type` is a name registered in the deployment. The name stays in the manifest so a runner change is a human-merged diff; recorded in the spec's decisions table. Owner may confirm the exception |
| Official packs only in our org (9 Owns) | Fixed: spec, Packs, "Mirrors": client mirror plus one `packs.allow` line |
| `sbx` not open source (4 Borrow) | Marked in runtime as an open licence check (base table and spike 1), an exception to values 4 and 9 until it passes. The check itself is left for the owner, before the first paid install |
| Vision §4: orchestrator, trace pipeline (1 Thin) | Fixed: Core row and diagram reworded; "AgentSpecs" and eval sets removed |
| Vision §7.5: enterprise sets the Core's bar (1 Thin) | Fixed: seams now, built on a named need |
| Vision §9: human gate on production deploys (6 Autonomy) | Fixed to the closed decisions (items 7 and 10): Policy bounds auto-merge, deploy is the client's CI. Owner may still overrule |
| Vision: no summary, "draft" status | Fixed: summary added, status updated; §3 "Compounding" aligned with context |
| Vision §11.3: Core and pack IP (9 Owns) | Left for the owner (business). One design constraint noted: the client keeps a running copy |
| Vision §11 questions 1, 2, 4; `asf.dev` / `asf-packs` names | Left for the owner (business) |

From [audit 2](audit-2.md) and the context and agents follow-ups, where they touch the same files:

| Item | Outcome |
|---|---|
| Mask omits card-like numbers | Fixed: spec |
| Never-auto-merge list copied without a pointer | Fixed: spec line is the norm and points to security |
| Four CI checks missing from identity and onboarding | Fixed: identity "CI is a credential path too"; onboarding level 3 |
| "Dumps are encrypted" only in security | Fixed: runtime, Postgres on one host |
| Context: `ask` in the spec, `factory ask`, onboarding §9 | Fixed: one invariant line, a door-actions note under CLI, a decisions row; "run lessons" left onboarding's deferred list |
| Agents: no harness session after green | Fixed: runtime now says session export is never used for that step. The spec already carried the agents line |
| Run log is the audit record but expires after 30 days | Fixed: runtime, Postgres on one host, per decision 27 (text 30 days; text-free audit rows 12 months; traces follow the backend, decision 28). Owner may veto the 12 |
| Acceptance gate wording (decision 23) | Fixed: "no run except triage" in the spec and identity (Agent to agent); triage is the only pre-accept reader and has no tools |
| Spec mask and never-auto-merge list against signals and security | Checked: both now match word for word |
| `sbx` values exception (decision 31) | Recorded in the decision log; runtime points to the licence check |
