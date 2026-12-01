# VS-1: Triggers (plan-v0.8-security §5)

Owned: `packages/webhooks/**`, `store/src/triggers.ts` (+ test), `service/src/triggers/**`,
`spec/src/effective.ts` (+ `effective-alert.test.ts`), `service/src/onboard/levels.ts`
(`triggerAllowed` only). Off by default: nothing is bound or read without `DeployConfig.hooks`.

## Built
- **webhooks `config.ts`**: alert sources must name `app` and `lane` (refusal lifted); `auth:
  hmac|token` (token: alert only, exactly `LOG_WATCH_ALERT_FIELDS` each required, filled in when
  absent, no window, ledger kept `ALERT_LEDGER_DAYS`); `caps` default `HOOK_ALERT_CAPS`, a source may
  lower a cap but never raise it (decision 78), `perRuleHour <= perHour <= perDay`; an alert body cap
  is at most `HOOK_BODY_MAX_BYTES` (8 KiB). GitHub sources keep their 1 MiB default (forge payloads;
  polling covers a refused one).
- **webhooks `intake.ts`**: token sources send only `Authorization: Bearer` and `Content-Type`; the
  token is compared in constant time (both SHA-256-hashed, no length leak) before the content type,
  the length or a byte of body; `alert_id` is the delivery and ledger key (`alert:<id>`, 7 days). A
  log-watch alert whose `app` field is not the source's is `bad_shape`. A bad secret (signature or
  token) gives one `tamper.signal` per source and hour; all are counted. `onWake` may return a
  `WakeVerdict` (`capped` → 429 + the hourly notice; `duplicate`; `ignored`; `{reject}`). POST only.
- **store `triggers.ts`**: Postgres `TriggerStore`. Per-source `pg_advisory_xact_lock('ASF\4',
  hashtext(source))`; ledger all-or-none, a key's own expired row reclaimable, `full` at 100k live
  rows per source (fail closed); `insertAlertRun` re-checks `(source, delivery)` and the caps (rule
  from `fields.rule`, `''` without one; sliding hour; UTC day) by the DB clock, then writes the run
  (`trigger alert`, `start_class security` at insert, no item/brief/branch/PR), its `alert_events`
  row (`run_id`) and `alert.received` (field count) in one transaction.
- **service `triggers/`**: `verify.ts` reads `.github/log-watch/rules.yaml` at the protected head
  (≤ 64 KiB, one plain-YAML document, no anchors/aliases/tags/duplicate keys, `LogRulesSchema`;
  anything else admits no rule); `alert.ts` `handleAlert`: both switches (`triggerAllowed` with the
  hooks), agent by field set (`security:log-triage` / `security:script-triage`, else nothing),
  killed app ignored, rule check, never route `seat`, `insertAlertRun` with the source's caps;
  `hooks.ts`: the durable ledger, purge, and `hooksIntakeOptions` for VS-6.
- **`triggerAllowed(config, app, trigger, hooks?)`**: `alert` needs the merged trigger and an alert
  source naming the app; no `hooks` → refused.
- **`effectiveAlertSources(config, hooks)`** in spec: the sources in force (both switches).

## Acceptance
- E-TRG-b: intake half `webhooks/src/intake-token.test.ts` (+ existing `intake-alert.test.ts`);
  service half `service/src/triggers/alert.test.ts` and `alert.pg.test.ts` (Postgres).
- inv-90: declared fields only, `app` = source's (intake), `rule` in `rules.yaml` at the protected
  commit (`verify.test.ts`, `alert.test.ts`). The run's no-credential, model-only egress is VS-6's launch.
- inv-92: off unless both switches (`alert.test.ts`, `effective-alert.test.ts`); token on alert
  sources only, ≥ 32 bytes (start check), constant time, before parsing; repeats and caps counted
  (`intake-token.test.ts`, `store/src/triggers.test.ts`).

## Checks
Whole-tree `tsc -b` clean; Biome clean on my files; dependency-cruiser: one error, not mine
(`service/src/local-mode.test.ts` → `sandbox-poc`). Tests: webhooks 233, store triggers 22 + service
triggers/onboard (Postgres) 186 combined, spec 145 (effective-alert, v08, subset-table).

## For VS-6
`createHookIntake(hooksIntakeOptions(ctx, {hooks: deploy.hooks, triggers: defence.triggers,
secrets, onCapNotice}))`, then `listenHooks`; `purgeHookLedger` on a loop timer. Requests in
`requests/VS-1.md` (service → webhooks dependency, spec barrel, README raise key, alert lanes vs
SETUP.md, `toRun` NULL → '').
