# Request: ahead-v1x-sec (module SEC, security pack)

Built ahead in a worktree: `packs/security` (`@asf/pack-security`) and its runtime helper
`core/packages/script-monitor` (`@asf/script-monitor`). Everything SEC needs from shared files is
defined locally in `packages/script-monitor/src/proposed-contract.ts`; the coordinator moves it at
the SEC wave A (wave 2, after TRG), and the package then imports it instead.

## 1. Workspace wiring (applied on this branch; keep or reapply)
```diff
--- core/pnpm-workspace.yaml
   - ../packs/core
+  - ../packs/security
--- core/vitest.workspace.ts
   join(coreDir, '..', 'packs', 'core'),
+  join(coreDir, '..', 'packs', 'security'),
--- core/tsconfig.json (references)
+    { "path": "./packages/script-monitor" },   (after ./packages/raise)
+    { "path": "../packs/security" }            (after ../packs/core)
--- core/package.json
-    "lint": "biome check . ../packs/core && pnpm run lint:sh",
+    "lint": "biome check . ../packs/core ../packs/security && pnpm run lint:sh",
-    "lint:fix": "biome check --write . ../packs/core",
+    "lint:fix": "biome check --write . ../packs/core ../packs/security",
-    "depcruise": "depcruise --config .dependency-cruiser.cjs packages e2e ../packs/core",
+    "depcruise": "depcruise --config .dependency-cruiser.cjs packages e2e ../packs/core ../packs/security",
--- core/.dependency-cruiser.cjs
-const FIRST_PARTY = '^(packages/[^/]+|e2e|\\.\\./packs/core)/';
+const FIRST_PARTY = '^(packages/[^/]+|e2e|\\.\\./packs/(core|security))/';
   (same for options.exclude), plus two rules:
+  script-monitor-sensor-node-only: packages/script-monitor/src/sensor/ (non-test) imports only
+    Node built-ins and its own folder (it is bundled into one file a client commits).
+  only-the-security-pack-imports-the-sensor: outside the package, the pack and tests, nothing
+    imports packages/script-monitor/src/sensor/ (the service never runs the sensor).
```
Plus the two new importers in `core/pnpm-lock.yaml` (no new npm package). The NPR ahead branch
makes the same three edits for `packs/new-product`: merged, the pattern is
`packs/(core|new-product|security)`.

`core/OWNERS` (not edited):
```
packages/script-monitor/**                      SEC     full
../packs/security/**                            SEC     full
```
For a person (always-human path): `.github/workflows/core.yml` gains
`pnpm --filter @asf/pack-security lint:pack` beside the core pack's step.

## 2. Packs: an add-on pack in the lock (api `pack.ts`, spec `lock.schema.json`, `loadPack`)
- `FactoryLock.packs` gains optional `security?: LockedPack`; `LockedPack.alias` widens to
  `'core' | AddOnPack` (`ADD_ON_PACKS = ['security']`). `core` stays required. `packs.allow`,
  fetch at `commit` and `treeHash` apply unchanged (a pack test hashes this pack's tree with
  `@asf/spec`'s `treeHash`: regular files, safe paths).
- `loadPack` is core-shaped (implementer card, kit, stdin). Proposed `loadAddOnPack(files)`: reads
  `pack.yaml`, `agents/*.md`, `skills/*/SKILL.md` as text only, with the same hidden-text, size and
  control-character rules; **refuses `policies/` and any `triggers`, `routes`, `hooks`, `schedules`,
  `lanes`, `model` key** (inv-X-3; the pack lint already refuses them); agent `spec.tools` narrowed
  to `raise`. Agents and skills are named `security:<name>`. `templates/` is never read by the
  service: the sensor template is for a person to commit.
- Off means absent (inv-X-1): `securityPackFor(lock)` returns null and reads no file unless the
  lock has an own `security` key. A malformed pin or refused files throw an error that starts
  `security pack refused:` (inv-X-4).

## 3. api / seams contract (from `proposed-contract.ts`)
1. **Evidence kind `alert`**: `{ kind: 'alert', alertId }` joins `EvidenceSchema`. The service's
   check: an `alert_events` row with `delivery_id = alertId` for the raising run's app and hook
   source, and the raise key equals `script:<fields.script>#<fields.new_hash>`
   (`scriptRaiseKey`). Without it an alert raise is `unverified` and no person sees it.
2. **Raise from alert and schedule runs**: `RaiseFacts.toolAllowed` / `RAISE_STEP_KINDS` admit the
   run kinds TRG and CUR define for `alert` and `schedule` lanes (today: build and fix only).
3. **Step input** `ScriptAlertStepInput {kind:'script-alert', app, source, alertId, fields}` for an
   alert lane whose agent is `security:script-triage`; built only by `alertStepInput(app, wake)`
   (returns null, so no run, for any wake-up that is not exactly the nine fields in SEC's shapes).
4. **Hook source fields**: the script-monitor source in `DeployConfig.hooks.sources[]` declares
   `fields: SCRIPT_MONITOR_ALERT_FIELDS` (nine, all required: `script` id, `old_hash`/`new_hash`
   hex, `sensor_run` id, `pr`/`old_bytes`/`new_bytes` number, `new_host`/`critical` bool). The
   sensor signs with TRG's alert scheme (ahead-v1x-webhooks §6), re-implemented in the sensor and
   checked against an openssl vector.
5. **Withheld mount** (SEC-1): `ALERT_RUN_WITHHELD = ['.github/script-monitor/copies/**']`,
   applied (case-folded) to every alert-run mount on top of `dataBoundaries.deny`
   (`alertRunMount`). The inventory and baseline records (IDs, owners, hashes) stay readable.
6. **Fourth page** `AlertRaisePage {kind:'alert-raise', app, itemKey, codeOwners, link, text}`:
   a private raise admitted as a **new** item from a run with trigger `alert`, once per item key.
   Store: one row per paged key (`alert_pages (item_key primary key, paged_at)` in SEC's one
   migration, or a `paged_at` column on `work_items`); `PagedKeys.claim` is its port.
7. **Digest** `AlertWeekCounts {alerts, benign, raised, capped}`: `capped` = TRG-6's capped
   deliveries + `raise.cap_hit` from alert runs; one line only in a week with alerts.

## 4. Service glue (SEC wave B; the wiring agent)
- `service/src/triggers/alert.ts` (TRG's): for a script-monitor source, `alertStepInput` then
  queue the run with `alertRunMount` as the mount filter. TRG-4 holds: the run publishes nothing.
- `service/src/ops/pages.ts`: after raise admission, `alertRaisePage(facts, {serviceUrl, paged})`
  and send `text` to operator chat. Code owners from `CODEOWNERS` at the protected head.
- `service/src/digest/alerts.ts`: `alertDigestLine(tallyAlertWeek({accepted, cappedDeliveries, runs}))`.
- Proposed home of the pure functions: keep them in `@asf/script-monitor` (`src/ops/`) and import
  from wiring, or move the three files into `service/src/{triggers,ops,digest}/` as the plan's
  paths say; they import only `@asf/api`.

## 5. Owner choices (ours, flagged)
- Template path: `packs/security/templates/ci/script-monitor/` (the core pack's
  `templates/ci/code-health/` precedent), not the plan's `kit/ci/script-monitor.{yml,mjs}`.
- The triage table and its 10% size line; `unclear` raises `private: false` (so it never pages;
  the design names "private" only for suspected); rule 1 (no or contradicting inventory entry →
  unclear) comes before rule 2 (new host → suspected).
- Log-only start: pull requests and issues open, alerts are not sent until `logOnlyUntil`.
- Security-header changes: a pull request recording the new values (issue only on appear or
  disappear, as the design lists); no alert for headers.
- A redirect is a fetch failure (an issue), never followed.
