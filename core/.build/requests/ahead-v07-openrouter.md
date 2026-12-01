# Requests from ahead-v07-openrouter (route `openrouter`, plan-v0.7 V7-3's OpenRouter half)

For V7-0 (wave A) unless marked. The package implements against `core/packages/route-openrouter/src/proposed-contract.ts`; once these land, that file is replaced by imports from `@asf/seams` and nothing else changes.

## 1. `packages/seams/src/types.ts`: plan §5's key-route types, plus three route methods
- What: add §5's `ModelRule`, `UsageRecord`, `Meter` and the new `ModelRoute` exactly as written in plan-v0.7 §5, and add to `ModelRoute`:
  ```ts
  export interface ModelRequest { method: string; path: string; headers: Readonly<Record<string, string>>; body: string }
  export type RequestRefusal = 'method' | 'path' | 'body' | 'drift';
  export type FilteredRequest =
    | { ok: true; headers: Record<string, string>; body: string }   // lower-case names, key not yet added, hop headers dropped
    | { ok: false; status: 400 | 403; reason: RequestRefusal };
  export interface Answer { model: string | null; provider: string | null; input: number | null; output: number | null;
                            cacheRead: number | null; cacheWrite: number | null; complete: boolean }
  export interface ErrorAction { outcome: 'budget' | 'queue' | 'fail' | 'wait'; retry: false }

  interface ModelRoute {
    // ... §5 as written ...
    /** Strips and pins a request before the proxy adds the key; refuses an unpinned model as `drift`. */
    filterRequest(req: ModelRequest): FilteredRequest;
    /** Reads model, provider and the four counts from a JSON or SSE answer. */
    readAnswer(a: { status: number; contentType: string; body: string }): Answer;
    /** How the service treats a non-2xx answer; never a retry elsewhere (security 6). */
    onError(status: number): ErrorAction;
  }
  ```
- Why: plan 3.1 has OpenRouter strip a `provider` object from the body and check the answering provider, and V7-4 (proxy) "imports only seams and api". Without these, the proxy needs OpenRouter knowledge (body fields, where the provider is named, error meanings). With them, each route owns its vendor rules and the proxy stays generic. The Anthropic route implements them trivially (`filterRequest`: path/method + strip headers; `readAnswer`: the shared reader of §5 below; `onError`: plan 3.1's table).
- Also: keep `prepare(run: { runId: string; modelId: string })` as §5 says. This package accepts `modelId?` (defaults to the pinned model) only so seams' v0.1 `modelRouteContract` runs; it is compatible either way.

## 2. `packages/seams/src/contract/small.ts`: the key-route contract suite
- What: move `core/packages/route-openrouter/src/test/key-route-contract.ts` (`keyRouteContract(name, make)`) into seams' contract, unchanged apart from imports; export it from `@asf/seams/contract`. `upstream: null` lets Anthropic's route run it (its answers name no provider).
- Why: plan §5 "`modelRouteContract` gains, for key routes: no key in `env`, one host, a refusal for each bad key form and forbidden slug". The suite covers those plus exact paths, `maxOpenCalls: 4`, drift and "never retried elsewhere". Green on route `openrouter` now.

## 3. `packages/api/src/mask.ts`: an OpenRouter key rule
- What: after `anthropic-key`, add
  ```ts
  { name: 'openrouter-key', pattern: /sk-or-v1-[A-Za-z0-9]{8,}/g, replace: '[openrouter-key]' },
  ```
  and a case in `mask.test.ts` (built by concatenation).
- Why: inv-62 ("the canary is in no … log row, span, error"). Today a bare OpenRouter key is masked only when it follows `authorization:` or `Bearer`.

## 4. `packages/api/src/config.ts`: where the route's config lives
- What: `DeployConfig.openrouter?: OpenRouterRouteConfig` with the shape in `route-openrouter/src/config.ts` (strict, every field required, no defaults), except `model`, which wiring (V7-10) fills from the model map's tier slug. Absent = route off. `models.provider: 'openrouter'` with no `DeployConfig.openrouter`, or one the route refuses, fails service start.
- Why: the BYOK switches and the account's training, logging and cache settings live in OpenRouter's console, not in git (model access); like `modelAccount` (plan 3.4) the deployment config records what a person read, and the route is off unless each reads safe. `spikes.or1` / `spikes.t1` encode plan 3.1's "off until T-1 and OR-1 pass".
- Alternatively (owner's call): put `spikes` beside `meter.usage` in `DeployConfig` and keep only the OpenRouter-specific fields here.

## 5. The shared usage and price rules (`route-openrouter/src/accounting.ts`)
- What: the file has no OpenRouter knowledge. Split it at wave A/B:
  - `readJsonAnswer`, `readSseAnswer`, `readMessagesAnswer`, `toUsageRecord` → `packages/seams/src/usage.ts` (both key routes are adapters and may not import each other; both speak Anthropic Messages). Or `route-key/src/rules.ts` if §6 folds this package into `route-key`.
  - `checkPriceTable`, `checkPriced`, `priceCall`, `highestMaxCallUsd` → `packages/service/src/budget/price.ts` (V7-5). `checkPriceTable`'s strictness should match V7-2's schema for `prices`.
- Why: the task asked for the Anthropic route's rules to be shared; no shared module exists yet, so they were defined here once, with tests (incl. a property test), for both owners to take as is.

## 6. Layout (coordinator)
- `core/tsconfig.json`: add `{ "path": "./packages/route-openrouter" }` to `references` (left untouched here: outside the package folder).
- `.dependency-cruiser.cjs`: `route-openrouter` added to `ADAPTERS` in this branch (one line).
- Plan §4 names one package `route-key` with `src/openrouter.ts`. Either keep `@asf/route-openrouter` as the second adapter (wiring imports both), or fold its `src/*.ts` into `route-key/src/` and `src/test/*` into `route-key/test/` at wave B; nothing in it depends on the package name.
- `core/OWNERS`: assign the folder to V7-3.

## 7. For V7-7 (harness), not V7-0
- The route's env adds `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` (fixed placeholder), `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`. `HARNESS_ENV_KEYS` and the preflight's clear list (which holds `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL`) must accept exactly the route's env on a key route (plan 3.5: "requires the route's exact environment").
