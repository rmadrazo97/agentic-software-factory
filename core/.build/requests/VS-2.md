# VS-2 requests (agentic defence wave B, Pack)

## 1. VS-6 (e2e owner): X-1 records the v0.8 stdin kinds only
`packs/core` now ships `kit/scan.md` and a `scan` stdin sentence (VS-2's composition rows), so
`corePack.stdin` gains `scan` and the X-1 snapshot's `stdin` gains one key. The test's own header
says it records "the core pack's text … for v0.8's step kinds", as its `kitText` line already does.
Diff (`core/e2e/src/x1-default-install.test.ts`, plus `type V08StepKind` in the api import), snapshot then unchanged:
```diff
-      stdin: Object.fromEntries(Object.entries(corePack.stdin).map(([k, v]) => [k, sha(v)])),
+      stdin: Object.fromEntries(
+        V08_STEP_KINDS.filter((k): k is Exclude<V08StepKind, 'triage'> => k !== 'triage').map((k) => [
+          k,
+          sha(corePack.stdin[k]),
+        ]),
+      ),
```

## 2. VS-6 (`run/executor.ts`): launching a `scan` step
- `CorePack.kitText`/`stdin` now have optional `scan` (`OptionalKitStepKind`). Replace the
  `isV08StepKind` gate: for `scan`, `kitText = addOnKitText(locked.pack.kitText.scan, addOn, run.agent)`
  (`@asf/spec`; core scan rules + the add-on agent card + its same-named skill) and
  `stdinText = locked.pack.stdin.scan`; either missing/null → `StartRefused('preflight', ['no-kit-text'])`.
  `addOn` = `loadAddOnPack('security', …)` of the lock's `security` entry (`readLock` now admits it).
- The raise tool of that step takes `AlertRaiseInputSchema`; the step publishes nothing
  (`STEP_WRITE_SCOPE.scan` is `[]`; inv-91).
- `ops/pages.ts`: `alertRaisePage` (`@asf/script-monitor`) takes an optional `dashboard`: pass the fired
  rule's `dashboard` from `.github/log-watch/rules.yaml` at the protected commit for a log-watch
  raise (never anything from the alert); `paged` = `PgStore.pagedKeys` (built). Ours gets
  `oursCountPages(pages)` (`{kind, count}` only).

## 3. VS-1 (`triggers/alert.ts`): the log-watch step input
`logAlertStepInput(lane, wake)` (`@asf/script-monitor`) builds the `scan` input of a log-watch lane
(agent `security:log-triage`): exactly `LOG_WATCH_ALERT_FIELDS`, `app` equal to the lane's app,
`window` ≥ 1; null → no run. `logAlertRaiseKey(input)` is the one key (`log:<app>#<rule>`).

## 4. VS-5 (`packs/kit/log-watch`): runbook thresholds
The `log-triage` skill judges a runbook condition only from `severity`, `count` and `window` (it never
reads a log). Conditions that need addresses, accounts or log lines cannot be met, so such an alert
is "unclear" (raised to the owner, never benign, never paged). Suggest the example and `SETUP.md` ask
each runbook for a numeric line, e.g. "Benign when: fewer than 50 in 300 seconds" and "Suspect an
attack when: more than 500 in 300 seconds, or severity critical", beside the human steps.

## 5. VS-0 / coordinator: edits outside the listed paths (applied, re-apply if lost)
- `spec/src/index.ts`: barrel exports `addOnKitText` from `./pack/addon.js`.
- Readers of the composition rows: `spec/src/pack/load.ts` (+ `load.test.ts`), `packs/core/src/{compose,sources,pack.test}.ts`.
- `api/src/pack.ts`: `OptionalKitStepKind`; `CorePack.kitText`/`stdin` gain optional `scan`.
- Proposed (not applied): move `dashboard?: string` onto api's `AlertRaisePage` (script-monitor's
  `AlertRaisePageOut` carries it meanwhile).
