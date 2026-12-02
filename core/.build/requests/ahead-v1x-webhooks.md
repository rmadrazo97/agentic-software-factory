# ahead-v1x-webhooks: requests for the TRG wave A

Package built ahead: `core/packages/webhooks` = `@asf/webhooks` (deps: `@asf/seams` only; no npm package).
Everything below is defined today in `packages/webhooks/src/proposed-contract.ts`; the coordinator moves
it where it belongs at TRG wave A, and the package then imports it instead of defining it.

## 1. Workspace wiring (wave 0 files)

`core/tsconfig.json`, add after `./packages/slack`:
```json
    {
      "path": "./packages/webhooks"
    },
```
`core/OWNERS`:
```
packages/webhooks/**                            TRG     full
```
Vitest, Biome, dependency-cruiser and the licence gate pick the package up as is (no new npm dep;
`pnpm-lock.yaml` gains only the importer entry). Suggested dependency-cruiser rules (not added, since
no rule has to name the package today):
```js
{
  name: 'webhooks-imports-only-seams',
  comment: 'The webhook intake sits on seams only (TRG).',
  severity: 'error',
  from: { path: '^packages/webhooks/' },
  to: { path: FIRST_PARTY, pathNot: ['^packages/(webhooks|seams|api)/'] },
},
{
  name: 'only-triggers-import-webhooks',
  comment: 'Only the TRG module (and wiring) binds the intake: off unless DeployConfig.hooks is set.',
  severity: 'error',
  from: { path: '^packages/service/', pathNot: ['^packages/service/src/(triggers/hooks|wiring)\\.ts$', '\\.test\\.ts$'] },
  to: { path: '^packages/webhooks/' },
},
```
The service gains `"@asf/webhooks": "workspace:*"` and a tsconfig reference when TRG wires it.

## 2. `DeployConfig.hooks` (api config types)

Plan-v1.x TRG names `DeployConfig.hooks {listen, sources[{name, secret}]}`. Proposed, with `kind` added
*(ours: the signature scheme and the wake-up shape depend on it)* and optional per-source limits:
```ts
export interface HooksConfig {
  listen: { host: string; port: number };          // IP literal or "localhost"; no default
  sources: HookSourceConfig[];                       // absent or [] = off
}
export const HOOK_SOURCE_KINDS = ['github', 'alert'] as const;
export interface HookSourceConfig {
  name: string;                                      // ^[a-z][a-z0-9-]{0,31}$ ; URL is POST /v1/hooks/<name>
  kind: (typeof HOOK_SOURCE_KINDS)[number];
  secret: string;                                    // credential-registry name; one secret per source
  maxBodyBytes?: number;                             // 64..4 MiB; github 1 MiB, alert 8 KiB
  perHour?: number;                                  // 1..10000; github 600, alert 12 (TRG-6)
  fields?: Record<string, { kind: 'id' | 'hex' | 'number' | 'bool'; required?: boolean }>; // alert only, ≤ 32
  windowSeconds?: number;                            // alert only, 30..900, default 300
  replayRetentionHours?: number;                     // github only, 72..2160, default 168
}
```
`resolveHooksConfig` in the package validates this strictly (unknown keys, reserved field names,
duplicate names and duplicate secret names are refused). If the spec package validates `DeployConfig`
with a schema, mirror these bounds there.

**Credential registry.** A hook secret is a service-side secret, never a run credential: v0.8's
`DeployConfig.credentials[]` entries carry `host`, `methods`, `pathPrefixes`, `header` for injection.
Either allow entries with `use: 'hook'` and no injection fields, or give hook secrets their own
`DeployConfig.secrets[]` list. The package takes a `SecretResolver(name)` and refuses to start when a
name is missing, shorter than 32 bytes, or has the same value as another source's.

## 3. Store port: the replay ledger

Plan-v1.x's migration has `alert_events (..., delivery_id unique, ...)`. That covers alerts only, and
for GitHub it is not enough: `X-GitHub-Delivery` is **not signed**, so a captured body re-sent under a
fresh delivery ID would pass a delivery-ID-only check. The intake therefore claims two keys for GitHub
(`id:<uuid>` and `body:<sha256 of raw body>`) and one for alerts (`id:<delivery>`, which is signed).
Proposed `Store` method and migration (same module migration as TRG's):
```ts
/** Records every key for `source` unless one is already present and unexpired. Atomic. */
claimHookDelivery(i: { source: string; keys: string[]; expiresAt: Date }): Promise<'new' | 'seen' | 'full'>;
```
```sql
CREATE TABLE hook_deliveries (
  source     text        NOT NULL,
  key        text        NOT NULL CHECK (key ~ '^(id:[A-Za-z0-9._:-]{1,128}|body:[0-9a-f]{64})$'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (source, key)
);
CREATE INDEX hook_deliveries_expiry ON hook_deliveries (expires_at);
```
Implementation: in one transaction, `DELETE ... WHERE source=$1 AND key = ANY($2) AND expires_at <= now()`,
then `INSERT ... ON CONFLICT DO NOTHING RETURNING key`; if fewer rows than keys came back, roll back
and return `seen`. A daily tick purges expired rows. `full` is for a store that caps rows; Postgres
may never return it. `alert_events` keeps only the accepted alert's fixed fields (TRG-1), as planned.
The package's `MemoryDeliveryLedger` is the single-process stand-in (it forgets on restart: an alert
replay is then still bounded by the signed 5-minute window; a GitHub replay costs one forge re-read).

## 4. Telemetry: `tamper.signal` attributes

A rejected delivery is the existing `tamper.signal` (plan-v1.x: not a new event), emitted as
`{ event: 'tamper.signal', decision: 'rejected' | 'duplicate', reason: <code>, extras: { signal: 'webhook_signature', source } }`.
The telemetry README lists only `signal` as an extra attribute. Proposed: allow `source` (a configured
source name, or `*` for an unknown one: request text is never used) and `reason` (fixed codes:
`REJECT_REASONS`) on `tamper.signal` when `signal = webhook_signature`. The intake throttles these
spans to 30 per source per hour; `counts()` carries every rejection for the digest.

## 5. Service glue (`packages/service/src/triggers/hooks.ts`, TRG wave B)

The plan's `triggers/{hooks,verify}.ts` shrink to glue; `verify.ts` is this package.
- At start: `createHookIntake({ config: deploy.hooks, secrets, ledger: storeLedger, onWake, onCapNotice, clock, telemetry })`.
  `null` → bind nothing (off). Else `listenHooks(intake)`; close it on shutdown.
- `onWake` must only enqueue:
  - `kind: 'forge'`: mark the rows whose repo (by `lookup.repositoryId`, else all of that source's
    repos) and PR or issue number match as "poll now"; the existing poller re-reads the facts (TRG-5).
    No field of the wake-up is stored.
  - `kind: 'alert'`: insert `alert_events (source, delivery_id, fields, received_at)` and queue an
    `alert` run, subject to TRG-3 and TRG-4. TRG-6's cap is applied in the intake before `onWake`.
- `onCapNotice` → the digest's "capped" line and one page (plan: "one notice is sent").
- The digest reads `intake.counts()` and then `resetCounts()`.

## 6. Exports that become contract

`WakeUp` (`ForgeWakeUp`, `AlertWakeUp`), `GITHUB_WAKE_EVENTS`, `CapNotice`, `REJECT_REASONS`,
`WEBHOOK_TAMPER_SIGNAL`, `DeliveryLedger`, `SecretResolver`, and the alert signing scheme
(`ALERT_HEADERS`, base string `asf-hook-v1\n<source>\n<unix seconds>\n<delivery id>\n` + raw body,
`x-asf-signature: v1=<hex HMAC-SHA256>`), which the onboarding kit documents for a client's sensor.
