# Request ahead-v07-anthropic: contract deltas for `@asf/route-anthropic` (apply at v0.7 wave A, V7-0)

From: build-ahead agent `v07-anthropic`. Package: `core/packages/route-anthropic` (the Anthropic half of the plan's `packages/route-key`). It implements against `src/proposed-contract.ts`; once V7-0 lands the shapes below in seams/api, that file becomes a re-export and nothing else changes.

Most of this is plan v0.7 §5 verbatim. Additions beyond §5 are marked **(new)**, each with its reason.

## 1. `packages/seams/src/types.ts`

```diff
+export type MeterMode = 'count' | 'usage';               // or re-exported from api METER_MODES
+export type ModelRefusal = 'run-cap' | 'call-cap' | 'open-calls' | 'drift' | 'key-form' | 'price-modifier';
+export const MAX_OPEN_CALLS = 4;
+
+export interface ModelRule {
+  host: string; methods: ['POST'];
+  paths: string[];                 // exact match on the path before '?'; never a prefix; each is an admitted call
+  unmeteredPaths: string[];        // (new) exact paths that carry the key but are never admitted (count_tokens, only if KR-2 needs it)
+  header: 'x-api-key' | 'authorization'; valuePrefix: '' | 'Bearer ';
+  secretRef: string; strip: string[]; models: string[]; mode: MeterMode; maxOpenCalls: 4;
+}
+export interface UsageRecord { runId: string | null; stepId: string; seq: number; model: string | null; provider: string | null;
+  status: number; input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null }
+export interface Meter { admit(stepId: string): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }>;
+  record(r: UsageRecord): Promise<void>; close(stepId: string): Promise<void> }
+
+// (new) A route-specific reader of `usage`, handed to the proxy through the route, so `packages/proxy`
+// (which imports seams/api only) needs no provider format.
+export interface UsageReading { model: string | null; input: number | null; output: number | null;
+  cacheRead: number | null; cacheWrite: number | null; complete: boolean }
+export interface UsageReader { push(chunk: string | Uint8Array): void; finish(): UsageReading }
+export type RequestCheck = { ok: true; model: string } | { ok: false; reason: ModelRefusal; detail: string };
+export type AnswerClass = 'ok' | 'budget' | 'auth' | 'queue' | 'retryable' | 'refused';
+
 export interface ModelRoute {
-  readonly name: string;
-  readonly countsSpend: boolean;
-  prepare(run: { runId: string }): Promise<{ env: Record<string, string>; proxy?: ProxySpec }>;
+  readonly name: ModelRouteName;
+  readonly countsSpend: boolean;                                   // V7-11 removes
+  checkKey(value: string): Refusal | null;
+  prepare(run: { runId: string; modelId: string }): Promise<{ env: Record<string, string>; model: ModelRule }>;
+  checkAnswer(asked: string, r: UsageRecord): boolean;
+  checkRequest(body: unknown): RequestCheck;                       // (new) usage mode: the asked model, or a refusal
+  usageReader(contentType: string | undefined): UsageReader;       // (new)
+  classifyAnswer(status: number, body: unknown): AnswerClass;      // (new) plan 3.1 "Errors, never retried elsewhere"
 }
```

Until `seat` is removed, `prepare`'s seat form keeps `{ env, proxy? }`; the package's route also accepts `prepare({ runId })` (default model) so v0.1's `modelRouteContract` runs on it today.

## 2. `packages/api/src/states.ts`

```diff
-export const MODEL_ROUTES = ['seat'] as const;
+export const MODEL_ROUTES = ['seat', 'anthropic-api', 'openrouter'] as const;   // V7-11 drops 'seat'
+export const METER_MODES = ['count', 'usage'] as const;
+export const START_CLASSES = ['person-accepted', 'alert', 'background'] as const;
+export const MODEL_REFUSALS = ['run-cap', 'call-cap', 'open-calls', 'drift', 'key-form', 'price-modifier'] as const;
```

**(new) `price-modifier`.** The Messages API bills premiums the price row cannot hold: `speed: "fast"` (2x on Opus 5.5), a pinned `inference_geo`, and server-side `fallbacks` (the answer comes from, and bills at, another model; per-attempt usage lives in `usage.iterations`). Decision 42 keeps every multiplier out of `prices`, so such a call could only be under-counted. The route refuses it in usage mode (`fallbacks` as `drift`, the premiums as `price-modifier`), and in both modes the rule strips the `server-side-fallback-*`, `fallback-credit-*` and `fast-mode-*` values from `anthropic-beta` (no body read needed). If V7-0 prefers not to add a reason, map `price-modifier` to `drift`.

## 3. `packages/api/src/config.ts`

`PriceRow` strict `{ input, output, cacheRead, cacheWrite, maxCallUsd }`, each a positive number with **at most six decimal places** (**new** constraint: dollars are computed exactly in integers, picodollars rounded up to micro-dollars, matching `numeric(12,6)`). `prices` keys are concrete model IDs (no `-latest`, no wildcard) and the map has at least one row. The package's `PriceRowSchema` / `AnthropicPriceTableSchema` (zod) can move to api as is. `DeployConfig.modelAccount = { spendLimitUsd, tierUsd, checkedOn: 'YYYY-MM-DD', dedicated }`.

## 4. `packages/seams/src/contract/small.ts`

Add the key-route cases of plan §5 as `keyRouteContract(name, make)`; the suite is written: `packages/route-anthropic/src/testing/key-route-contract.ts` (no key-form value in `env` or the rule, one host, `POST`, exact paths, credential headers stripped, `maxOpenCalls` 4, each bad key form refused `key-form` without echoing it, forbidden model IDs refused, drift detected). Its env is `{ route, goodKey, badKeys, forbiddenModels, model }`; callers build credential-shaped fixtures by concatenation.

## 5. `packages/seams/src/fakes/`

`FakeMeter`: `packages/route-anthropic/src/testing/fake-meter.ts` is a working one (admit through the pure `admit`, dedupe on (stepId, seq), price once on record, `close` prices admitted-never-recorded calls at the highest `maxCallUsd`, `down` flag to prove fail-closed). It imports the package's `caps`/`price`; for seams it needs those two pure modules moved into seams or api (they import nothing but zod).

## 6. Workspace wiring (not a contract change)

- `core/tsconfig.json`: add `{ "path": "./packages/route-anthropic" }` to `references` (not edited by this agent; `tsc -b packages/route-anthropic` passes alone).
- `core/.dependency-cruiser.cjs`: `ADAPTERS` now includes `route-anthropic` (edited, per brief rule 2), so `adapters-import-only-seams` and `only-wiring-imports-adapters` bind it.
- If the plan's single `packages/route-key` is kept, rename this package and add `openrouter.ts` beside `anthropic.ts`; `key-form`, `rules`, `price`, `caps` are provider-neutral except the Anthropic key regex and model-ID regex.
