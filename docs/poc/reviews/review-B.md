# PoC plan review B: thinness and increments

> 2026-11-30 · Reviews the [plan](../plan.md) and [roadmap](../../08-roadmap.md).

**Verdict: ready with fixes.** The v0.1 loop is the right first slice and its safety rows should stay. It carries two empty packages and a second transport, its spike order cannot run as written, and the next rung is seven things with the owner's key problem buried inside.

## Issues

**1. Major: the attended lane is bundled into v0.2 behind work it does not need.**
- Evidence: plan §17 D10 says `factory start` "needs the MCP door with OAuth". Roadmap v0.2 lists seven additions. The attended-lane design says the launcher is "a local CLI, not a service action" and its rows are "built on read from the forge".
- On loopback with one owner, the launcher can write a session-scoped token into an `--mcp-config` file, exactly as D7 does for runs. OAuth is not a prerequisite.
- v0.1 also has no exit from a failed run: no requeue, "never retried" (§8). The owner will check out the branch by hand, without the takeover check.
- Fix: make v0.2 "Attended" alone: `factory start` with the D7 token, the takeover check, `session` rows in `needs-you`, the `session` lane's `maxOpenPRs`. Move the Spec route, requeue, OAuth door, packs and lock, and `core:onboard` to the next rung. Rewrite D10.

**2. Major: wave 0S cannot run where the plan puts it.**
- Evidence: §12 runs PoC-1 and the setup dry run "beside wave 1" with scripts from WP-4 (wave 1) and WP-16 (wave 3, needs 3, 5, 11). §16 says a PoC-1 failure means "stop".
- Ten agents would build while the one stop-the-project question is open.
- Fix: PoC-1, the auto-update switch and the macOS login check become a hand-written script the owner runs **before wave 0**. No package is needed. The ruleset shape stays in WP-5.

**3. Major: `telemetry` and `route-seat` are packages with nothing in them.**
- Evidence: §3, §10, WP-6. The inventory defers C11 to v0.3. §4 already writes the `run_log` row in the state-change transaction, so the run-log sink is a second path to the same table. `ModelRoute` is `name: 'seat'`, `proxy?: never`: a constant and a tier lookup.
- Fix: keep both interfaces as types in `seams`. Drop WP-6 and both packages. `modelId` moves to `harness-claude`. The allow-list filter arrives with the OTLP sink.

**4. Major: two sandbox transports in a throwaway adapter.**
- Evidence: §3 "Two transports, one adapter"; WP-3 runs the contract suite on both; §16 says OS-user mode fails on a Mac; D8.
- Fix: build `ssh` only. OS-user mode is `ssh asf-run@localhost`, which WP-3's test already uses. The sudoers line, one setup branch and half the suite go.

**5. Minor: smaller cuts in v0.1.**
- Policy combine table (WP-2): §5 allows one Policy and refuses `extends`. Refuse a second entry in `policies`; build combining when levels arrive.
- GitHub App manifest flow (WP-16): it needs a callback server for a one-off. Print the permission table and a link.
- Fix steps (§8): `failed (checks)` plus the takeover of issue 1 covers it. Move to the Spec rung.
- The empty `credentials` table (§4), Node 24 in CI (§14; roadmap: v0.6), `accept --edit`: drop.
- Result: 11 packages, 16 work packages; WP-2, WP-3, WP-14 and WP-16 shrink.

**6. Major: v0.3 is two rungs with a four-week exit check.**
- Evidence: roadmap v0.3 adds `raise`, `code-health`, auto-merge and an undesigned coverage job, and also OTLP, digest, `explain`, expiry. Its exit needs "H5: four weeks". "A rung is done when its exit check passes" then blocks v0.4, yet "v0.4 may come before v0.3".
- Fix: split into "Observation" and "Gates". Start H5 as a clock when observation lands and record it when it ends; it is not a rung exit. v0.5's "one month of ring 0" needs the same treatment. State one default order.

**7. Minor: day-one use only works from `asf/core`.**
- Evidence: §1, every command is `pnpm factory …`.
- Fix: setup links a `factory` binary onto the owner's path.

## Resulting ladder

v0.1 Loop → v0.2 Attended → v0.3 Full line → v0.4 Observation → v0.5 Gates → sandbox → key route.
