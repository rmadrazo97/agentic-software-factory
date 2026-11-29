# Decider 1: simplicity and lightness first

> 2026-11-29 · Closes [open-items.md](open-items.md). Test for every item: fewer concepts, components and fields; defaults a solo founder can run.

## Items 1–14

| # | Decision | Why | File change |
|---|---|---|---|
| 1 | **Accept ADR-0004 as written**, including all three deferrals | 4 kinds, 1 reuse rule, 3 verbs is already the thinnest set (F-009); MCP pins, signing and deeper `extends` each add a concept nobody needs yet | ADR-0004 status → Accepted; STATUS Q24 |
| 2 | **Keep the four levels and criteria.** One clarification: a single root `CODEOWNERS` line satisfies level 3, and onboarding proposes it | Fixed checks, no scoring engine (F-010, I-035); otherwise a solo founder stalls at level 2 | Onboarding §4: add the sentence; delete the open question |
| 3 | **Keep `aggregates`** | Privacy-safe, model-free, and already the built-in default (F-010, spec defaults) | Onboarding: none |
| 4 | **Accept: agent-raised fixes never auto-merge** | One invariant replaces taint tracking, loop counters and a circuit breaker (F-012) | None; mark as decided |
| 5 | **The founder triages from day one.** Drop the "us for 30 days" timer | A handover clock is a business term and a second state to track; caps and a weekly digest keep it light (F-012, I-009) | Agent-requests Defaults: Triage (Solo) → "Founder (the operator under Line A)" |
| 6 | **Accept: forge access only in the service** | One rule closes four review findings and leaves nothing in the sandbox to steal (F-013) | Identity: move question 1 to decisions |
| 7 | **Accept: no production credentials for runs in v1** | It is what let the grant table, CIBA pause and renewals be cut (F-013); deploy is CI | Identity: move question 2 to decisions |
| 8 | **GitHub only in v1** | One forge adapter and one token model; GitLab/Bitbucket lifetimes are unverified (F-013) | Identity: move question 3 to decisions; STATUS row 3 note |
| 9 | **Accept plain Compose secrets for Solo**; no cloud secret manager required | "Nothing extra to operate" is the Solo rule (F-013); values never enter manifests, context or logs anyway | Identity: move question 4 to decisions |
| 10 | **D1: governed, and the ladder already exists. Add no new one.** Autonomy = people levels (Propose/Build/Ship) × app readiness (1–4) × merge tier per change. Moving up is a human-merged Policy change. | Three existing dials cover it (F-005, F-006, F-010); a fourth "maturity level" would be a concept with no enforcement point | STATUS §3: D1 → Decided, with this sentence; no schema change |
| 11 | **D3: closed by ADR-0003. Adopt runners, build no harness** | Already accepted; pluggable headless runners behind ADR-0002's seam (I-018) | STATUS §3: D3 → Decided (ADR-0003) |
| 12 | **D5: closed as "one sandbox interface, provider adapters, Docker by default"**; provider choice and rent-vs-run stay with the runtime review | F-011 answers the substrate question | STATUS §3: D5 → Decided (F-011), pointer to runtime |
| 13 | **D6: emit OpenTelemetry, bundle no stack.** The run log in Postgres is the default view; a client may point OTLP at Langfuse or anything else | ADR-0002 requires OTel; Postgres is already the only state (F-011); a bundled trace store is a component a solo founder must patch | STATUS §3: D6 → Decided; STATUS row 5 and F-001 D6: replace "Langfuse" with "OTel export, backend optional" |
| 14 | **D7: one control repo per client (or `.factory/` in the single repo). Shared core ships as packs. No overlays** | Overlays were cut in review (ADR-0004 §3, F-009); packs with a lock are the one reuse mechanism; reverses the STATUS lean | STATUS §3: D7 → Decided, lean text replaced |

## Item 15: idea verdicts

| ID | Verdict | Reason |
|---|---|---|
| I-001 | keep candidate | Skill content for F-007, not a design element yet |
| I-002 | reject | Duplicate; covered by two-axis triage (I-029) |
| I-003 | adopt | Core rule: service enforces, skills explain (ADR-0003, ADR-0004) |
| I-004 | reject | No separate layer; F-008's three skills are that stage |
| I-005 | reject | Duplicate; the reviewer brief (I-021) carries the summary |
| I-006 | reject | Duplicate; merged into shadow-then-promote (I-020) |
| I-007 | adopt | Lanes are a map in `factory.yaml` (F-003, ADR-0004) |
| I-008 | adopt | Used by agent requests and identity |
| I-009 | adopt | The digest is the only human queue (F-003, F-012) |
| I-010 | adopt | `maxOpenPRs` in the spec |
| I-011 | adopt | Merge tiers (F-003, F-006) |
| I-012 | adopt | Already adopted (F-005) |
| I-013 | adopt | As the headless service of ADR-0003 |
| I-014 | keep candidate | Chat door detail; decide when the gateway is designed |
| I-015 | reject | Superseded: runs act *for* the requester, not *as* them (F-013) |
| I-016 | adopt | As the defaults-per-size tables; no extra mechanism |
| I-017 | adopt | Processes are `SKILL.md` (ADR-0004 §2) |
| I-018 | adopt | ADR-0003 |
| I-019 | adopt | Fixed checks cap the lane (F-006) |
| I-020 | adopt | As a practice only; promotion is a human Policy PR, no schema fields (spec Deferred) |
| I-021 | adopt | Reviewer brief (F-006, F-007) |
| I-022 | adopt | `verify-<app>` skill (onboarding §1, F-007) |
| I-023 | adopt | Answers Q3 (F-007) |
| I-024 | adopt | Part of the verify method (F-007) |
| I-025 | adopt | Already adopted, advisory only |
| I-026 | adopt | Already adopted |
| I-027 | keep candidate | "Run lessons" are deferred (onboarding §9); revisit after a pilot |
| I-028 | adopt | Shadow result on factory-change proposals (F-006, F-012) |
| I-029 | adopt | Triage skill (F-008) |
| I-030 | adopt | Interview skill, ≤5 questions (F-008) |
| I-031 | adopt | `SPEC.md` deltas (F-008) |
| I-032 | adopt | The accepting human's level sets the lane (F-008, F-012) |
| I-033 | keep candidate | Optional pack, deferred (onboarding §9); nothing to build now |
| I-034 | adopt | Reduced to draft = open PR, certified = merged (onboarding §7); "learn" deferred |

File change: set these statuses in `research/ideas/README.md` and each card. I-027 moves back from "adopted (modified)" to candidate. I-035 to I-039 are outside this item.

## Net effect
No new kind, field, component or ladder. Removed: the 30-day triage timer and the Langfuse default. Added: one sentence (root `CODEOWNERS` line).
