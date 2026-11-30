# Gas Town (steveyegge/gastown): multi-agent workspace manager — the Refinery merge queue, the Scheduler's `max_polecats` WIP cap, severity-routed escalation, watchdogs, and an OTel data model keyed by `run.id`

> **Source record**
> - **ID:** S-587
> - **Author / org:** Steve Yegge and contributors
> - **Type:** platform/repository (open-source CLI `gt`; README and design docs)
> - **Date:** living repo; last commit 2026-11-12
> - **URL:** https://github.com/steveyegge/gastown (README, LICENSE, docs/design/scheduler.md, docs/design/architecture.md §"Merge Queue: Batch-then-Bisect", docs/design/escalation.md, docs/otel-data-model.md)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: README (first ~120 of 842 lines), the scheduler quick start, the merge-queue section of architecture.md, the escalation overview, and the first part of the OTel data model were read; the rest of the large docs tree (molecules, convoys, Wasteland, witness, polecat lifecycle) was not.
> - **Cited in:** —
> - **Agenda:** Q34 (builds on S-477, which covers only Gas Town's model-access routing)
> - **Content policy:** notes only (MIT; paraphrased)

## Summary
Gas Town is an MIT-licensed orchestration system for running many coding agents (Claude Code, Copilot, Codex, Gemini and others) against several repos, claiming to scale "comfortably to 20-30 agents" where "4-10 agents become chaotic". Work state lives in **Beads**, a git-backed issue ledger, and agent work persists in git-worktree "hooks", so sessions can die and restart without losing context. It bundles nearly every mechanism this agenda asks about: a coordinator agent (the Mayor), ephemeral workers with persistent identity (Polecats), a per-repo **merge queue** (the Refinery, Bors-style batch-then-bisect), a **WIP cap** (`scheduler.max_polecats`), **severity-routed escalation** to a human (bead + mail + email + SMS for P0), three-tier watchdogs for stuck agents, session discovery ("Seance"), and an **OTel log data model** where every record carries a per-spawn `run.id`. The docs are inconsistent on maturity: the README describes the bisecting queue as working, while the architecture doc lists batch-then-bisect as "Blocked by Phase 1".

## Detailed notes

### Problem table (README)
- Agents lose context on restart → work persists in git-backed hooks. Manual coordination → built-in mailboxes, identities, handoffs. 4–10 agents chaotic → scale to 20–30. Work state lost in agent memory → stored in the Beads ledger.

### Roles and objects
- **Town** (`~/gt/`), **Rigs** (one per git repo), **Crew** (the human's own workspace in a rig), **Polecats** (worker agents: persistent identity, ephemeral sessions), **Hooks** (git-worktree persistent storage), **Convoys** (bundles of beads assigned to agents; `mountain` convoys get stall detection), **Molecules** (TOML workflow templates with tracked steps).
- **Mayor**: a Claude Code instance with full context of the workspace; the human starts there.
- **Monitoring**: Witness (per-rig lifecycle, detects stuck agents, triggers recovery), Deacon (continuous patrol across rigs), Dogs (maintenance workers). Polecats manage their own completion; the Witness observes but does not gate it, to avoid a bottleneck.

### Refinery (merge queue)
- When a polecat finishes (`gt done`), the Refinery batches merge requests, runs verification gates and merges to main with a Bors-style bisecting queue; failed MRs are isolated and fixed inline or re-dispatched (README).
- Architecture doc: rebase A..D as a stack on main, test the tip; pass → fast-forward all; fail → binary bisect. Gates (test, lint) are pluggable; the batching strategy is core. Phases: GatesParallel "In progress", batch-then-bisect "Blocked by Phase 1", pre-verification by polecats "Blocked by Phase 2".

### Scheduler (WIP cap)
- `scheduler.max_polecats`: `-1`/`0` = direct dispatch; `N > 0` = deferred dispatch, where `gt sling` creates a scheduled context bead and a daemon dispatches within capacity. Commands: `gt scheduler status|list|run [--dry-run]|pause|resume|clear`. Purpose stated: prevent API rate-limit exhaustion by batching dispatch under concurrency limits.

### Escalation
- `gt escalate -s <SEVERITY>`: CRITICAL (P0) → bead + mail + email + SMS; HIGH (P1) → bead + mail + email; MEDIUM (P2) → bead + mail to the Mayor. Tiered: Deacon resolves or forwards to Mayor, Mayor to Overseer (the human); chain tracked as bead comments; stale escalations re-escalate. Config in `~/gt/settings/escalation.json`.

### Telemetry (otel-data-model.md)
- All events are OTel **log records** over OTLP (`GT_OTEL_LOGS_URL`). Each agent spawn generates a UUID `run.id`, propagated via `GT_RUN`; records carry `instance`, `town_root`, `agent_type` (`claudecode`, `opencode`, `copilot`…), `role` (polecat, witness, mayor, refinery, crew, deacon, dog, boot), `agent_name`, `session_id` (tmux pane), `rig`. First event per spawn: `agent.instantiate`.

## Key quotes
1. "Scale comfortably to 20-30 agents" (README, problem table)
2. "The refinery processes MRs through a batch-then-bisect merge queue (Bors-style). This is a core capability, not a pluggable strategy." (architecture.md)
3. "Config-driven capacity governor for polecat dispatch." (README, Scheduler)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 cites Steve Yegge on orchestrating many agents | Gas Town implements a controller (Mayor), WIP cap, merge queue and escalation routing | ✅ consistent |
| Gas Town's merge queue bisects failing batches | README says so; architecture doc marks batch-then-bisect "Blocked by Phase 1" | ⚠️ docs disagree; treat as planned |

## Relevance to our framework
- **(a) Pattern:** the full control loop in one place — WIP cap on dispatch, a merge queue that owns landing (agents never merge), escalation with severity → channel routing, watchdogs for stuck runs, and one telemetry key (`run.id`) per agent spawn.
- **(b) Lightest adoption:** the factory needs none of Gas Town's vocabulary or its own ledger. Map: WIP cap = `maxOpenPRs` plus a run concurrency cap; Refinery = the forge's merge queue (GitHub merge queue, Mergify, Graphite; S-127–S-129); escalation = the "Needs you" digest with a severity field routed by the chat gateway; `run.id` = the factory's existing per-run trace ID.
- **(c) Values:** confirms *autonomy inside bounds* (caps, agents never merge) and *protect human attention* (severity routing). Its custom ledger (Beads/Dolt), roles and federation strain *thin by default* and *borrow proven parts*; borrow the mechanisms, not the system.
