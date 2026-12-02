# ahead-v1x-presidio (plan v1.x PRS, wave 3): requests

Built ahead in `packages/redactor-presidio` (`@asf/redactor-presidio`). Everything below is for the
PRS contracts agent and the wave-3 wiring agent; nothing here was applied. The package compiles
against its local `src/proposed-contract.ts`; when #1 lands, that file shrinks to re-exports
(`export * from '@asf/seams'`-style) and its tests move nothing.

## 1. The `Redactor` seam (contracts agent: `packages/seams/**`)

New file `packages/seams/src/redactor.ts` = `redactor-presidio/src/proposed-contract.ts` minus the
config types (`RedactorFieldConfig`, `PresidioRedactorConfig`, `RedactorConfig`, which go to api, #3):

```ts
export const REDACT_FAILURES = ['unreachable', 'timeout', 'aborted', 'http-error', 'bad-response',
  'response-too-large', 'too-long', 'field-not-configured', 'anonymizer-mismatch', 'internal'] as const;
export type RedactFailure = (typeof REDACT_FAILURES)[number];
export interface RedactRequest { readonly field: string; readonly text: string }
export type RedactResult =
  | { readonly ok: true; readonly text: string; readonly found: Readonly<Record<string, number>> }
  | { readonly ok: false; readonly reason: RedactFailure; readonly masked: string };
export interface Redactor {
  readonly name: string;
  redact(req: RedactRequest, signal?: AbortSignal): Promise<RedactResult>;
}
export const maskRedactor: Redactor; // { ok: true, text: mask(text), found: {} }
export interface RedactorEvent { redactor: string; field: string; ok: boolean; reason?: RedactFailure; spans: number; ms: number }
```

`packages/seams/src/index.ts`: add `export * from './redactor.js';` (values `REDACT_FAILURES`,
`maskRedactor`; the rest are types).

Promises every implementation keeps (doc comments in the file): PRS-1 a success is a fixed point
of `mask`; PRS-2 failure returns `ok: false` and the mask-only copy, never raw text, and `redact`
never throws; PRS-3 (code half) reasons are fixed codes, events carry numbers and codes only.

## 2. Contract suite (contracts agent: `packages/seams/src/contract/redactor.ts`, plan §4 PRS "Paths")

Move `redactor-presidio/src/testing/redactor-contract.ts` there unchanged (imports become
`../redactor.js`), and in `packages/seams/src/contract/index.ts`:

```ts
export { CONTRACT_SECRETS, type RedactorContractEnv, redactorContract } from './redactor.js';
```

Add `packages/seams/src/contract/redactor.test.ts` running it on `maskRedactor`. The adapter's
`contract.test.ts` then imports `redactorContract` from `@asf/seams/contract`.

## 3. `DeployConfig.redactor` (contracts agent: `packages/api/**`, v0.8's `DeployConfig`)

Plan §4 gives `{kind: presidio, url}`; the invariants need the per-field allow-list and limits:

```ts
export interface RedactorFieldConfig {
  readonly entities: readonly string[];   // ^[A-Z][A-Z0-9_]{0,63}$, unique, 1..64
  readonly language?: string;             // default 'en'
  readonly scoreThreshold?: number;       // 0..1, sent as score_threshold
}
export interface PresidioRedactorConfig {
  readonly kind: 'presidio';
  readonly url: string;                   // Analyzer base URL; http(s), no credentials/query/fragment
  readonly anonymizerUrl?: string;        // optional cross-check; recommended off
  readonly timeoutMs?: number;            // 100..60000, default 5000
  readonly maxChars?: number;             // code points, default 20000
  readonly fields: Readonly<Record<string, RedactorFieldConfig>>; // field name ^[a-z][a-z0-9.-]{0,63}$, ≥ 1
}
// DeployConfig gains:
readonly redactor?: PresidioRedactorConfig;  // absent = built-in mask only
```

The Zod schema is `PresidioRedactorConfigSchema` in `redactor-presidio/src/config.ts`; move it into
api's `DeployConfig` schema (api already depends on zod) and keep `resolvePresidioConfig` in the
adapter. Field names the service uses (constant in api): `request.text` now; the tracker door's
`item.title` / `item.body` later.

## 4. Build rules (contracts agent)

- `.dependency-cruiser.cjs`: `const ADAPTERS = '(sandbox-poc|harness-claude|forge-github|redactor-presidio)';`
  (plan §3: optional adapters join the `only-wiring-imports-adapters` list). The package already
  imports only `@asf/seams` (and zod); checked with the current rules: no violations.
- `core/tsconfig.json`: add `{ "path": "./packages/redactor-presidio" }` to `references` so the root
  `tsc -b` builds it. Vitest picks the package up on its own (the workspace config lists `packages/*`).
- No new third-party dependency (zod is in the catalog); the licence gate passes.

## 5. Wiring (wave-3 wiring agent: `service/src/wiring.ts`, `context.ts`, `intake/**`)

- `ServiceContext.redactor: Redactor`, default `maskRedactor`. `wiring.ts`: only when
  `DeployConfig.redactor` is present, `await import('@asf/redactor-presidio')` and
  `new PresidioRedactor(config.redactor, { onEvent })` (X-2: a default start loads nothing).
- Start-up (X-4): call `redactor.check()`; `{ ok: false, service, reason, entity? }` refuses the
  start naming `redactor presidio` and the failing service (an allow-listed entity the Analyzer
  does not support is `unsupported-entity`). A bad config throws `RedactorConfigError` already
  naming itself.
- Intake (PRS-2): before triage, `r = await ctx.redactor.redact({ field: 'request.text', text })`.
  `ok` → triage reads `r.text` (and the store keeps it as the masked text). `!ok` → store
  `r.masked` as today, the item stays `created` with a reason (proposed run-log/needs-you reason
  `redactor-unavailable:<reason>`), and the intake tick retries. **Retry needs no raw text:** the
  adapter masks before it sends, and `mask` is idempotent, so `redact(r.masked)` gives exactly
  `redact(raw)` (test: `presidio.test.ts` "PRS-2 retry needs no raw text"). Raw text therefore
  never has to be kept past the request handler.
- Health endpoint and digest: count `RedactorEvent`s (ok/failed per reason); never their field text.

## 6. Compose overlay (PRS module agent or wiring agent: `deploy/compose.presidio.yaml`, PRS-3)

Not created here (outside this package). Proposed shape; the image digest must be pinned at the wave:

```yaml
services:
  presidio-analyzer:
    image: mcr.microsoft.com/presidio-analyzer@sha256:<pin at the wave>
    # no `ports:` — reachable only from the service on the internal network
    networks: [presidio]
    environment:
      LOG_LEVEL: CRITICAL  # app.py: logger.setLevel(os.environ.get("LOG_LEVEL", ...)); its ERROR lines print exception messages, which can echo input
    read_only: true
    tmpfs: [/tmp]
  service:
    networks: [default, presidio]
    # DeployConfig.redactor: { kind: presidio, url: http://presidio-analyzer:3000, fields: {...} }
networks:
  presidio:
    internal: true          # no egress
```

The Anonymizer is not needed: the adapter applies the Analyzer's spans itself (one fewer process
that sees text). `anonymizerUrl` exists only as an optional cross-check.

PRS-3's container half (no published port, internal network, no egress) is then an `inv-PRS-3`
test over the rendered Compose file; this package covers the code half.

## Status
- #1–#6 Open.
