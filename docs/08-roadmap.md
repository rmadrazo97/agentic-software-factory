# Phase 8 — Roadmap: from the first version to the full design

> History: this is the original rung ladder. For the current plan, see [the roadmap](../ROADMAP.md).

> **Status: v1 — 2026-11-30, after reviews A–E · Slack door added 2026-11-30.** Proposal for the owner. It adds no design; it orders what the [design inventory](poc/inputs/design-inventory.md) and [vision](01-vision.md) §8 already hold. The first rung is specified in the [PoC plan](poc/plan.md).

## Summary

- **Nine rungs, one default order.** v0.1 to v0.7 are the proof of concept on the owner's own machine and repos (vision §8, step 1). v0.8 is launch-ready (step 2). v1.x is the full design (steps 3 to 5).
- **Each rung is usable alone.** From v0.1 the factory builds itself ("ring 0").
- **The attended lane comes first.** A minimal slice ships in v0.1. v0.2 is the rest of the lane and nothing else.
- **Nothing is rewritten.** A rung adds an adapter behind a seam, removes rules from v0.1's "subset" validation layer, or adds a door action.

## The ladder

| Rung | You can now | Route, sandbox |
|---|---|---|
| v0.1 Loop | Request a change and merge its pull request; start your own session on an item; see your own pull requests in one list; request and follow work from your Slack DM | `seat`, PoC VM |
| v0.2 Attended | Take over a run's branch safely; hand a session to the factory; keep reviews inside a budget | The same |
| v0.3 Full line | Run spec work; survive a crash; add a second repo; use the MCP door | The same |
| v0.4 Observation | See events, a digest and `explain` | The same |
| v0.5 Gates | Let agents raise requests; hold code health; see what would auto-merge | The same |
| v0.6 Sandbox and egress | Run untrusted worktrees in a microVM behind a proxy | `seat`, E2B Embed |
| v0.7 Key route | Cap spend in dollars; end personal mode | Anthropic API, E2B Embed |
| v0.8 Launch-ready | Install in a client's cloud account and prove value | Client's key |
| v1.x Full design | Add doors, packs, lines and adapters on a named need | Any designed |

## v0.1 Loop

- **Adds:**
  - The short path: `request`, triage, `accept`, one run in the PoC VM, a pull request with a review brief and a tier, a merge after the owner approves.
  - Fix steps, `retry`, kill switch, pause, the run log, a strict subset of `.factory/`.
  - The attended slice: `factory start <item> --agent claude`, and the owner's own `session` pull requests and branches in "Needs you", with overlap.
  - A minimal Slack door (owner request): Socket Mode, the owner's DM in one pinned workspace; `request`, `status`, `needs-you`, `pause`, `resume`, `kill`, and notifications. Accept is handed over to the CLI (decision 24).
- **Closes:** C1 to C3, C6 (subset), C7 (three skills), C9. Decisions 6, 23, 24; 54 in part. Security invariants 2, 3 and 5. Identity's CI credential check.
- **Exit check:**
  - Five real changes merged, each with a key, a run ID, a review brief and a tier.
  - One `factory start` session ends in a merged `session` pull request.
  - A step that edits `.claude/settings.json` opens no pull request.
  - `kill` leaves no process of the run user. A run past its timeout fails with its branch pushed.
  - No forge token is found in the VM, and the host's ports do not answer from it.
  - One change goes from a Slack `request` to its merge post with accept done on the CLI. A message from any other user or channel starts nothing.
- **Exceptions:** opens decision 47's row in practice, and proposed decisions 55, 56 and 57.

## v0.2 Attended

- **Adds, all from the [attended lane](attended-lane/README.md):**
  - The takeover check and `--reviewed <commit>`. `factory start` may now open a run's branch, as a new branch.
  - The `session` lane's `maxOpenPRs` applied at the review step, with the "waiting for a review slot" row.
  - Review briefs for ready `session` pull requests.
  - A run starts from the requester's open `session` pull request head.
- **Closes:** decisions 48 and 54 in full; decision 53 (the lane number is set at onboarding); attended invariants 1 and 2.
- **Exit check:**
  - The takeover check stops on an `AGENTS.md` written in the sandbox, and opens only the reviewed commit.
  - A ready `session` pull request beyond the lane number gets no review brief until one clears.
  - A run requested on an item with an open `session` pull request starts from that head.

## v0.3 Full line

- **Adds:**
  - The Spec route with parked questions. Waiting ends the sandbox; the run resumes from its branch.
  - Crash requeue from the last pushed commit.
  - The MCP door with OAuth, offering the same actions as the CLI. The launcher moves to it. The Slack door gains `retry`.
  - Core as a pinned pack: `install --frozen`, the lock, the resolve layer, policy combining.
  - `core:onboard` on a second repo. Spike PoC-2.
- **Closes:** runtime's run and crash rules; onboarding §1 and §4; the spec's Packs and lock; value 2 for two doors.
- **Exit check:** the second repo goes live only through merged onboarding pull requests. A run survives a restart. `--frozen` fails on a tampered pack. Every CLI action answers on the MCP door and the Slack door; on both, accept is a hand-over to `factory accept`.
- **Exceptions retired:** proposed decision 57.

## v0.4 Observation

- **Adds:** the OTLP sink with the allow-list filter (security events to the owner's Langfuse, fixed fields only); the weekly digest; `explain`; text expiry after 30 days.
- **Starts a clock:** hypothesis H5 (four weeks, one vendor, ten or more changes). It is recorded when it ends and is not this rung's exit.
- **Closes:** C11; decisions 13, 26 and 27; telemetry spikes 2 to 5.
- **Exit check:** Langfuse holds no text. The digest shows `unverified` only as a count. A text row older than 30 days is gone and its log row remains.

## v0.5 Gates

- **Adds:**
  - `raise`, with its caps and its evidence re-run.
  - `code-health` in `mergeTiers.*.require`.
  - The factory's own diff-coverage job, after a short design.
  - **Auto-merge in report-only mode.** The service records "would auto-merge" for `docs/**` under decision 44's coverage rule and merges nothing alone (security's Solo default).
- **Closes:** agent requests; code health (spike CH-1); decisions 34, 44, 45 and 46.
- **Exit check:** a red `code-health` forces full review. A change whose changed lines no test runs is never reported as "would auto-merge". A raise past its cap is refused.
- **Rule:** real auto-merge is never on while route `seat` or the PoC VM is in use.

## v0.6 Sandbox and egress

- **Adds:**
  - The `docker` sandbox adapter with E2B Embed, delivering `vm`.
  - Containment candidate A: agent commands run in the microVM and cannot read the login.
  - Envoy as the only exit. On `seat` it passes only the model and login hosts.
  - The egress conformance suite, the reaper, the service as one image with Postgres in Compose.
- **Closes:** C4; C5's egress half; runtime invariants 1 to 10; security invariants 1 and 4; spikes RT-1, PoC-3, PoC-4; decisions 18 and L3.
- **Exit check:** a hostile worktree cannot print the login, or the failure is written on the exception row. Escape tests are denied. On a host with no KVM, runs fail closed.
- **Exceptions retired:** **proposed decision 55.** The `poc-vm` adapter is deleted.

## v0.7 Key route

- **Adds:**
  - An Anthropic API key injected by Envoy, after the hostile-sandbox test of the alpha `credential_injector` (L4).
  - Count mode first, then usage mode. `maxBudgetUsd`, the monthly cap with its reserved fifth, `prices` in the model map.
  - The harness pinned by digest; the day-one harness choice (spikes AG-1 to AG-3).
  - The end of personal mode: one pull request changes the route, the owner signs out, the PoC VM is deleted.
- **Starts a clock:** one month of ring 0 on the key route.
- **Closes:** C5 in full; C10; cost invariants 1 to 3; identity invariants 2 to 4 and 7; decisions 35 and 41; telemetry spike 1.
- **Exit check:** a run stops at its cap. At 80% of the monthly cap, scheduled work queues. Route `seat` is refused. A sandbox cannot exfiltrate the key. A subscription token is rejected as a key.
- **Exceptions retired:** **decision 47, personal mode.** The PoC is complete. Real auto-merge becomes the owner's merged Policy change.

## v0.8 Launch-ready

For the first paid pilots (vision §8, step 2): at most two, one onboarding at a time.

- **Adds:**
  - Install on a KVM VM in a client's cloud account, with the client's own GitHub App.
  - The credential registry, the encrypted dump with a tested restore, health endpoint, pages, every kill-switch level, host grants.
  - Full onboarding with the value baseline; levels and teams.
  - The tracker door, the release step, the heartbeat, the `sre` agent, `replay`, release rings.
  - The compliance kit; counsel and broker (K1). Node 24.
- **Closes:** C12; operator model, onboarding, delivery, value, compliance; decisions 16, 36 to 38, 42, 43, 49 to 52, K1.
- **Exit check:** a dry-run install in an account we own, to the first merge. Restore and kill drills pass. One heartbeat and one value judgement match hand counts. Counsel and broker letters are on file.
- **Exceptions retired:** proposed decision 56.

## v1.x Full design

- **Adds, each on a named client need:** the full chat door (other workspaces and users, Teams, OAuth install, the accept-screen link); `ask`, curator; security pack; shadowing; `core:new-product`; campaigns, `migrate`; OpenRouter, cloud routes; `k8s`, Line B; OpenBao, SPIRE, Presidio; multi-app; webhooks.
- **Closes:** context; security's proactive defence; shadowing; new product; decisions 29, 30, 39 and 40.
- **Exit check:** each item passes its own design's values check.

## Values exceptions along the ladder

| Exception | Opens | Ends | How we know |
|---|---|---|---|
| PoC VM isolation and open egress (proposed decision 55) | v0.1 | v0.6 | The `poc-vm` adapter is gone; the conformance suite has no expected failure |
| Personal mode, route `seat` (decision 47) | v0.1 | v0.7, or at once on a "no" from Anthropic, or when the first client signs | The service refuses `seat`; the owner has signed out |
| Items in the service table (proposed decision 56) | v0.1 | v0.8 | Items live in the client's tracker |
| CLI, MCP and Slack doors differ (proposed decision 57) | v0.1 | v0.3 | One catalogue, three doors, the same actions |

## Order and triggers

- **Default order:** as numbered, one rung at a time.
- **One allowed swap:** v0.6 may move ahead of v0.4 and v0.5, to cut the risk to the owner's account sooner. The owner chooses after v0.3.
- **v0.7 turns urgent** on a "no" from Anthropic (K4a) or a client near signing. Then v0.6 and v0.7 run next.
- **No client work skips v0.7.** No paid install skips v0.8.
- **A rung is done** when its exit check passes on ring 0. Clocks (H5, the key-route month) run beside the next rung.
- **The subset layer is the gauge.** Each rung moves `.factory/` fields from refused to enforced.

## What stays open

| Item | Blocks | Owner |
|---|---|---|
| Spike S0 (headless permission mode, Lima, rulesets) | Wave 0 of v0.1 | The owner, by hand |
| Proposed decisions 55 to 57 and the README status line | The start of the build | The owner |
| K4a: the written question to Anthropic | Nothing; a "no" reorders the ladder | The owner's choice |
| Diff-coverage job design; whether a home desktop is "a server" | v0.5; `schedule` lanes | Design; the owner |
