# PoC plan review D: buildability by parallel coding agents

> 2026-11-30 · Reviews the [plan](../plan.md) and [roadmap](../../08-roadmap.md). Checked here: `claude` 2.1.332, npm, Node 22.23.

**Verdict: ready with fixes.** Fix issues 1 to 3 before wave 0 starts.

## Checked
- **npm:** every version and licence in stack §1 is real.
- **`claude -p`:** one live call accepted `--output-format json --max-turns --model --append-system-prompt-file --mcp-config --strict-mcp-config --allowedTools`. The second and fourth are hidden from `--help`. Result fields: `subtype`, `is_error`, `num_turns`, `result`, `total_cost_usd`, `permission_denials`, `terminal_reason`.
- **Unverified:** tool behaviour under any permission mode (PoC-1); the auto-update switch; every GitHub claim.

## Issues

1. **Blocker. Step input and output are undefined for triage and verify.** Plan §6 has one tool, `get_brief`, returning the *accepted* brief; triage runs before one exists, and verify must return a review brief. `parseResult` returns free `text` (§3). Fix: replace with `get_step_input` (typed by step kind); pass `--json-schema` (exists in 2.1.332) per step kind; `parseResult` returns `structured`. Put both shapes in `api` in wave 0.

2. **Blocker. The export algorithm is wrong as stated.** §3 step 3 copies the app minus `dataBoundaries.deny`; step 6 builds the commit "from the tree". That commit deletes `.env*` and `secrets/**` on the branch. Uncommitted edits never reach the bundle, and nobody is named to `git init` the run folder. Fix: the wrapper inits and commits a base, and commits all after `claude` exits; the service applies the base-to-result diff onto `app_commit`.

3. **Blocker. Wave 0 does not fix the contracts.** §3 signatures leave `Handle`, `Refusal`, `preflight(input)`, `openOrUpdatePR(...)`, `pollEvents`, `Telemetry(a)` untyped. WP-0 ships contract-suite "skeletons", yet WP-3, 4, 5 and 7 must pass the same suites and cannot edit `packages/seams`. No JSON Schema exists yet. Fix: split WP-0. **0a:** scaffold every package's `package.json` with all dependencies, so the lockfile is frozen for wave 1 (`--frozen-lockfile` in CI). **0b:** full types, complete contract suites with in-memory reference fakes, a recorded `claude` result fixture. **0c:** schemas and migration.

4. **Major. Hidden wave-2 dependencies.** WP-12's triage and WP-14's fix and verify steps need WP-13's step executor; WP-11's `kill` needs WP-13's process group; `status <key>` has no owner; the CLI's device flow needs the App client ID, and no action returns it (§11). Fix: WP-0 adds `StepExecutor`, `RunControl` and a `config` action to `context.ts` and `api`; assign `status` to WP-13.

5. **Major. CI as written cannot run here.** No Docker daemon is up (no socket), so Compose and Testcontainers fail; no `sshd`, no `shellcheck`. Postgres 16 binaries, root and `useradd` exist. Fix: `scripts/dev-pg.sh` (local `initdb`) sets `DATABASE_URL`, tried before Testcontainers; e2e uses the `sudo` transport; the `ssh` contract and `shellcheck` run in a CI job that installs them.

6. **Major. Toolchain traps.** `license-checker-rseidelsohn` 5.0.1 needs Node 24 or later: pin 4.4.2 or run the gate on 24 only. `testcontainers` needs 22.22, `nock` 22.20: set `engines` to `>=22.22`. TypeScript 7 with dependency-cruiser is unverified, and the schema-to-type generator is unnamed: WP-0 names `json-schema-to-typescript` 16 and falls back to TypeScript 5.x on first failure.

7. **Major. Harness argv is not closed.** "Narrow list" (§3) is never listed; PoC-1 is "one constant" (§12). Fix: write the tool list in §9. PoC-1 tests `--permission-mode dontAsk --permission-prompts none` first (both accepted here). Add `--no-session-persistence` and `--setting-sources`; inv 12 needs them.

8. **Major. GitHub setup blocks the owner.** Ruleset 1 (§7) needs one approval with no bypass; the owner cannot approve their own `--init-repo` pull request (§1), nor any later hand-made one. Fix: repository-admin bypass on ruleset 1; the App stays without. *(verify)* in WP-5: the manifest flow cannot switch device flow on; rulesets on private personal repos need a paid plan. WP-16's "fresh Ubuntu container" test needs `--no-github`.

9. **Major. Attended lane placement (D10).** The attended-lane design calls `factory start` "a local CLI, not a service action"; only the brief needs the MCP door. Fix: add **WP-17** `packages/launcher` in wave 1 (own path, no overlap with WP-9): worktree, clear list, fixed kit text, `get_step_input` with an owner-scoped loopback token, live-run refusal. Takeover check and `session` rows stay v0.2. Make the MCP token kind (`run` or `owner`) a wave-0 type, or v0.2 reworks `api` and `runs`.

10. **Minor.** `exec` returns no `stderr`. Add it, capped and masked.
