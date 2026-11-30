# Phase 8 — Roadmap: from the first version to the full design

> 2026-11-30 · Proposal for the owner. Adds no design and no decision. It orders what the designs already hold, from the [design inventory](poc/inputs/design-inventory.md) (§3) and [vision](01-vision.md) §8. The first rung is specified in the [PoC plan](poc/plan.md).

## Summary

- **Seven rungs.** v0.1 to v0.5 are the proof of concept on the owner's own machine and repos (vision §8, step 1). v0.6 is launch-ready (step 2). v1.x is the full design (steps 3 to 5).
- **Each rung is usable on its own.** The owner keeps working on the factory while the next rung is built. From v0.1 on, the factory builds itself: its repo is "ring 0".
- **Two values exceptions carry the PoC.** Both end before the first client: OS-user isolation at v0.4 (proposed decision 55), personal mode at v0.5 (decision 47).
- **Nothing is rewritten.** Each rung adds an adapter behind a seam, removes rules from the v0.1 "subset" validation layer, or adds a door action.

## The ladder

| Rung | You can now | Route | Sandbox | Who it serves |
|---|---|---|---|---|
| v0.1 Loop | Request a change and merge its pull request | `seat` | VM or OS user | The owner |
| v0.2 Full line | Run spec work, take over by hand, add a second repo | `seat` | The same | The owner |
| v0.3 Gates and observation | Let low-risk work merge alone; see events and a digest | `seat` | The same | The owner |
| v0.4 Sandbox and egress | Run untrusted worktrees in a microVM behind a proxy | `seat` | E2B Embed, `vm` | The owner |
| v0.5 Key route | Cap spend in dollars; end personal mode | Anthropic API | E2B Embed | The owner; ready for a client's key |
| v0.6 Launch-ready | Install in a client's cloud account and prove value | Client's key | E2B Embed | First pilots |
| v1.x Full design | Add doors, packs, lines and adapters on a named need | Any designed | `docker`, `k8s` | Every offer |

## v0.1 Loop

- **Usable for:** the owner's day-to-day changes on their own repos, one run at a time.
- **Adds:** the whole short path: `request`, triage, `accept`, one run in the PoC sandbox, a pull request with a review brief, a merge tier, a merge after the owner approves. Kill switch. Run log. A strict subset of `.factory/`.
- **Closes:** C1 (CLI, brief tool), C2, C3, C6 (subset), C7 (three skills), C9 (GitHub App). Decisions 6, 23, 24, 47; security invariants 1 to 5; identity's CI credential check, applied before the first unattended run.
- **Exit check:** five real changes merged, each with a key, a run ID, a review brief and a tier. A branch that edits `.claude/settings.json` is refused. `kill` ends a run. No forge token is found where the agent runs. A run past its timeout fails with its branch pushed.
- **Exceptions:** opens decision 47's row in practice and proposed decision 55. Retires none.

## v0.2 Full line

- **Usable for:** larger changes that need questions answered, hand-over between the owner and the factory, and a second repo.
- **Adds:**
  - The Spec route with parked questions. Waiting ends the sandbox; the run resumes from its branch.
  - Crash requeue from the last pushed commit.
  - The attended lane: `factory start` with its takeover check, the owner's `session` pull requests in "Needs you", and the `session` lane's `maxOpenPRs`.
  - The MCP door with OAuth, offering the same actions as the CLI.
  - Core as a pinned pack: `install --frozen`, the lock, the resolve layer.
  - `core:onboard` on a second repo.
  - Spike PoC-2: can a run load hooks or settings it wrote mid-run?
- **Closes:** runtime's "The run" and "What survives a crash"; decisions 48 and 54; onboarding §1 and §4; the spec's Packs and lock; value 2 for the first two doors.
- **Exit check:** the second repo goes live only through merged onboarding pull requests. A run survives a service restart. The takeover check stops on an `AGENTS.md` written in the sandbox. `--frozen` fails on a tampered pack.
- **Exceptions:** none retired.

## v0.3 Gates and observation

- **Usable for:** letting documentation changes merge alone, and seeing what the factory did without reading the database.
- **Adds:**
  - `raise`, with its caps and its evidence re-run.
  - `code-health` in `mergeTiers.*.require`.
  - Auto-merge for `docs/**` at readiness level 4, with the coverage rule of decision 44. The factory's own diff-coverage job template lands here; it needs a short design first (inventory, unknown 7).
  - The OTLP sink: security events to the owner's Langfuse, fixed fields only.
  - The weekly digest. `explain`. Text expiry after 30 days.
  - Hypothesis H5, run for four weeks.
- **Closes:** C11; agent requests; code health (spike CH-1); decisions 13, 26, 27, 34, 44, 45, 46; telemetry spikes 2 to 5.
- **Exit check:** H5 is recorded: four weeks, one vendor, ten or more changes. A red `code-health` forces full review. Langfuse holds no text. The digest shows `unverified` only as a count. A change whose changed lines no test runs does not auto-merge.
- **Exceptions:** none retired. Auto-merge stays inside decision 47's scope.

## v0.4 Sandbox and egress

- **Usable for:** the same work, with a real kernel boundary and one way out.
- **Adds:**
  - The `docker` sandbox adapter with E2B Embed, delivering `vm`.
  - Containment candidate A: agent commands run through an MCP tool into the microVM, so they cannot read the login.
  - Envoy as the only exit. On `seat` it passes only the model and login hosts.
  - The egress conformance suite. v0.1's expected failures become required passes.
  - The reaper, and the service as one image.
- **Closes:** C4; C5 as the egress half; runtime invariants 1 to 10 and spike 1; model access spikes PoC-3 and PoC-4; decisions 18 and L3.
- **Exit check:** a hostile worktree cannot print the login, or the failure is written on the exception row. Escape tests are denied. On a host with no KVM, runs fail closed.
- **Exceptions retired:** **proposed decision 55.** The `local-user` adapter is deleted. No run starts below the Runner's `isolation`. Decision 47's row stays open, with "agent commands can read the login" struck if candidate A passes.

## v0.5 Key route

- **Usable for:** a month of the owner's own work on metered terms. This is the shape a client gets.
- **Adds:**
  - An Anthropic API key injected by Envoy, after the hostile-sandbox test of the alpha `credential_injector` (L4).
  - Count mode first, then usage mode. `maxBudgetUsd`, the monthly cap with its reserved fifth, `prices` in the model map.
  - The harness pinned by digest. The day-one harness question is settled: stay on the key with the current harness, or replay to OpenCode (spikes AG-1 to AG-3).
  - The end of personal mode: one pull request changes the route, the owner signs out, the PoC VM is deleted.
- **Closes:** C5 in full; C10; cost invariants 1 to 3; identity invariants 2 to 4 and 7; decisions 35 and 41; telemetry spike 1; the model access spike "a subscription token is rejected as a key".
- **Exit check:** one month of ring 0 on the key route. A run stops at its cap. At 80% of the monthly cap, scheduled work queues. Route `seat` is refused. A sandbox cannot exfiltrate the key.
- **Exceptions retired:** **decision 47, personal mode.** Its row in the decision log is marked ended. From here value 5 holds with no exception in the run path. The PoC, as vision §8 step 1, is complete.

## v0.6 Launch-ready

- **Usable for:** the first paid pilots: Assessment, A2 Evolve and A4 Operate on existing codebases (vision §8, step 2). At most two pilots, one onboarding at a time.
- **Adds:**
  - Install on a KVM VM in a client's cloud account, with the client's own GitHub App.
  - The credential registry and test credentials at the proxy.
  - The encrypted nightly dump with a tested restore. The health endpoint, pages, every kill-switch level, host grants.
  - Full onboarding with the value baseline. Levels and teams in Policy; more than one requester.
  - The tracker door and the release step. Items move from the service table to the client's tracker.
  - The heartbeat. The `sre` agent and lane B events (decision 50). `replay`. Release rings.
  - The compliance kit. Counsel and broker engaged (K1).
  - Node 24.
- **Closes:** C12; operator model; onboarding; delivery; value; compliance; signals' trace and close-the-loop; decisions 16, 18, 27, 36 to 38, 42 to 44, 49 to 52, K1; spikes COST-2, DEL-1, DEL-2, VAL-1, OPS, COMP.
- **Exit check:** a dry-run install in an account we own, from onboarding to the first merge. Restore and kill drills pass. One heartbeat and one value judgement match hand counts. Counsel and broker letters are on file.
- **Exceptions:** none retired. Two designed exceptions become live when a client needs them, each with its own end: a Line A host in our cloud account, and the Solo exit with one owner and a named backup.

## v1.x Full design

- **Usable for:** every offer in the vision, added one named need at a time.
- **Adds, each on a named client need:** the chat door (J3); `ask` and the curator; the security pack; shadowing; `core:new-product` and A1 Build (step 3); campaigns and `migrate` for A3 Modernize (step 4); OpenRouter and cloud routes; the `k8s` adapter and Line B Enablement (step 5); OpenBao, SPIRE and Presidio; multi-app factories; webhooks once a host has an inbound door.
- **Closes:** context; security's proactive defence; shadowing; new product; decisions 29, 30, 39, 40.
- **Exit check:** each item passes the nine tests of its own design's values check before it ships.
- **Exceptions retired:** the chat-accept exception, when the chat door carries a forge-authenticated session. The stack-reference exception, when a second reference exists.

## Values exceptions along the ladder

| Exception | Opens | Ends | How we know |
|---|---|---|---|
| OS-user or PoC-VM isolation (proposed decision 55) | v0.1 | v0.4 | The `local-user` adapter is gone; the conformance suite has no expected failure |
| Personal mode, route `seat` (decision 47) | v0.1 | v0.5, or at once on a "no" from Anthropic, or when the first client signs | The service refuses `seat`; the owner has signed out; the row is marked ended |
| Items in the service table (plan, D6) | v0.1 | v0.6 | Items live in the client's tracker; the table holds keys only |
| CLI and MCP doors differ (value 2) | v0.1 | v0.2 | One catalogue, two doors, the same actions |

## Order and triggers

- **v0.4 may come before v0.3.** It cuts the risk to the owner's account sooner. v0.3 gives H5 its four weeks sooner. The owner chooses after v0.2.
- **v0.5 turns urgent** on a "no" from Anthropic (K4a) or a client near signing. In that case v0.4 and v0.5 run together, and v0.3 waits.
- **No client work skips v0.5.** No paid install skips v0.6.
- **A rung is done** when its exit check passes on ring 0, not when its code merges.
- **The subset layer is the gauge.** v0.1 refuses every `.factory/` field it cannot enforce. Each rung removes rules from that list. When the list is empty, the spec is fully built.

## What stays open

| Item | Blocks | Owner |
|---|---|---|
| K4a: the written question to Anthropic | Nothing; a "no" reorders the ladder | The owner's choice |
| A short design for the factory's diff-coverage job | Auto-merge in v0.3 | Design, before v0.3 |
| Whether an always-on home desktop is "a server" | `schedule` lanes before v0.5 | The owner |
| Proposed decision 55 and the README status line | The start of the build | The owner |
