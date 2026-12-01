# Review B: v0.8 security amendment, buildability

**Verdict: not parallel-buildable as written.** §3 reuses v1.x code that was never built. VS-0's deltas collide with existing `api` names and omit migration content. Shared files have no owner. Fix VS-0 first.

## Issues

1. **High. §3 reuses code that does not exist.**
   - On no branch: `service/src/triggers/{alert,hooks,verify,clock}.ts`.
   - Unbuilt: Postgres `TriggerStore`, `PagedKeys` (V1x-23 §4).
   - Still refusing alerts: webhooks config refuses `app`/`lane`; `REFUSED_APP_TRIGGERS` and `triggerAllowed` refuse `alert`; the executor refuses `scan` (`no-kit-text`).
   - Not wired: `loadAddOnPack` and `AlertRaiseInputSchema`.

   *Fix:* list these as new work. VS-1 takes `store/src/triggers.ts` and `service/src/triggers/**`. VS-2 takes `store/src/pages.ts` and the `scan` kit text. VS-6 takes apply, launch-context, the executor and `credentials/**` (no credential for alert runs). Run the watch as a `loop.ts` daily timer, not `clock.ts`.

2. **High. Migration `…002` is incomplete.**
   - Event items are `origin='person'`, and `work_items_person_plain` forces `occurrences = 1` and no `close_reason`. Watch occurrences and the closed-item blocking rule are impossible.
   - The `runs_auto_merge_blockers` array lacks `cooldown-exception`.
   - No first-seen or published time is stored.

   *Fix:* add all three.

3. **High. Name collisions.**
   - `ADVISORY_SEVERITIES` already exists (`tracker.ts`, 4 values): a duplicate export.
   - `ADVISORY_ECOSYSTEMS` (GitHub names) is in `sre.ts`. `ECOSYSTEMS` would be a third naming, beside OSV's.
   - The wake-up is `SreWakeupSchema` in `sre.ts`, not `steps.ts`. `SreDedupKeySchema` cannot hold `pkg@version`.
   - `START_CLASSES` already has `alert`: state how `security` relates.

   *Fix:* extend the existing lists (add `unknown`), one GitHub↔OSV↔purl map, a new `dep_key` shape.

4. **High. Claim order needs more than `runs.ts`.** Queued runs have a NULL `start_class` until they are held (`runs.ts:166`). `runs_meter_one_way` then forbids changing the class. *Fix:* write the class at insert (`acceptEventBrief`, `launch.ts`, accept, the alert insert) from `budget/start-class.ts`. Give VS-3 all of these.

5. **High. Ownership gaps.**
   - VS-0's new `Forge` methods break `forge-github/src/forge.ts` and the emulator.
   - VS-1 to VS-4 share `store/src/{queries,index}.ts` and `service/context.ts`.
   - Unowned files:
     - `events/poll.ts` and `release/src/sre.ts` (alias dedupe)
     - `tracker-github/mapping.ts` and `EventFields` (package names reverse v0.8's rule)
     - `spec/effective.ts` (alert lanes) and `spec/resolve/lock.ts`
     - the publish hook for the `security.fix` page
     - root files: dependency-cruiser, tsconfig, workspace, Dockerfile, licence gate, OWNERS
     - `LATER_MIGRATIONS`
   - inv-89 has no WP.

   *Fix:* VS-0 lands stubs, barrels and the root files. Assign the rest.

6. **Medium. Digest contract short.**
   - `DigestView.security` lacks "not checked", which (cc) asserts.
   - There is no `alerts: AlertWeekCounts`, which §1 promises.
   - `medianHoursToPr` has no start time.

   *Fix:* add `notChecked`, `alerts?` and `AdvisoryHit.published`. Measure from first seen to PR ready.

7. **Medium. Forge alerts cannot form the dedupe key.** Dependabot gives a version range, not the installed version, and v0.8 drops the package name. *Fix:* join to the latest SBOM row. Otherwise key by GHSA and record aliases.

8. **Medium. `dependencies(r, ref)`:** GitHub's SBOM endpoint takes no ref (default branch only). *Fix:* drop `ref`.

9. **Medium. The cooldown has no enforcement point.**
   - The harness's closed env (`KEY_ROUTE_ENV_KEYS`, seams `types.ts:309`) admits no `npm_config_*`.
   - Repo `.npmrc`, `pnpm-workspace.yaml`, `[tool.uv]` and CLI flags override user config.
   - pnpm and uv exclude per package, not per version. npm cannot exclude at all.

   *Fix:* write user-level files through the sandbox, plus a post-install fixed-code check that the resolved lockfile versions equal the named fixed versions. FL-1 should test config precedence.

10. **Medium. Scenario letters collide** with `e2e/src/cc-client-org.test.ts` and `cd-auto-merge-switch.test.ts`. *Fix:* renumber from (ce). (cd)'s "fails to install" cannot run on fakes: assert the config instead, with one real test behind FL-1. Others are fake-testable after 6 and 7.

11. **Medium. Token auth contradicts TRG-2**, which inv-89 says is kept. A token source has no timestamp, so its ledger key is `alert_id`. A per-monitor ID (Datadog `$ALERT_ID`?) would swallow re-fires as replays. *Fix:* amend TRG-2. LW-1 checks per-firing uniqueness.

12. **Low.**
    - After the rename, the v1x branches must delete their `trg`/`sec` copies (or tables are created twice).
    - "Unchanged" `trg.sql` brings in `schedules`.
    - HEAD already has `20261207000000003`.
    - The X-1 test exists only on `v1x-wave1`.
 
13. **Low. Exit 9:** an old pin's fix is old, so the exception never runs; "advisory hours" read as years. *Fix:* measure from first seen. Prove the exception on a fixture registry.

## Merge and build order

1. Tag v0.8; cherry-pick `x1-default-install` and record the baseline.
2. Spikes DW-1, FL-1 (with config precedence) and LW-1 (ID uniqueness).
3. **A2a (owner):** do **not** merge `v1x-wave23` (it carries ACC, ASK, CHT, CUR, MAP, PRS).
   - Check out `packages/webhooks`, `packages/script-monitor`, `packs/security` and `spec/pack/addon.ts` (security only).
   - Hand-port the TRG and SEC hunks: `triggers.ts`, `script-monitor.ts`, the `scan` rows, `alert.raise` and the hook-secret kinds.
   - Rename the migrations to `20261208…0` and `…1`.
4. **A2b (VS-0):** §4 with issues 2 to 8 fixed, plus stubs, barrels and migration `…002`.
5. **B2:** VS-1 to VS-5 in parallel.
6. **C2:** VS-6.
7. Rebase `v1x-wave1` → `wave23` → `chat`: drop the moved hunks and migrations, then fix `LATER_MIGRATIONS` and X-1.
