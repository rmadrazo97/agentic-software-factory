# Build-ahead v07-anthropic: `@asf/route-anthropic` (plan v0.7, V7-3's Anthropic half, plus V7-5's pure rules)

State: `tsc -b packages/route-anthropic` passes; 188 tests green (8 files, stable over 5 runs); Biome clean; dependency-cruiser clean. Imports `@asf/seams` and zod only. Contract changes: `core/.build/requests/ahead-v07-anthropic.md`.

## What is in the package
- `proposed-contract.ts`: plan §5 types (`ModelRule`, `UsageRecord`, `Meter`, `PriceRow`, `MODEL_REFUSALS`, `START_CLASSES`, `METER_MODES`, `ModelAccount`) plus the additions listed in the request.
- `anthropic.ts`: `anthropicRoute({ secretRef, mode, defaultModel, baseUrl?, countTokens? })`. Holds no key. `prepare` returns env `{ ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY: <placeholder> }` and one `ModelRule`. Satisfies today's `ModelRoute` too (v0.1 `modelRouteContract` passes on it).
- `key-form.ts`: `checkAnthropicKey` accepts `sk-ant-apiNN-…` only; refuses OAuth access/refresh tokens, admin keys, session credentials, JWTs, `Bearer …`, whitespace/control characters, any other shape, as `key-form`, with fixed text (no value fragment).
- `rules.ts`: `anthropicRule`, `decide(rule, req, secret)`: key only on host + `POST` + exact `/v1/messages` (query ignored); credential headers stripped whatever their case; `anthropic-beta` fallback/fast-mode values stripped.
- `usage.ts`: incremental reader for JSON and SSE answers; `complete` only with the final usage; `toUsageRecord`.
- `price.ts`: strict zod price table; `priceCall` in integer picodollars, rounded up to micro-dollars; `highestRow`; `worstCaseMicros`.
- `caps.ts`: `admit`, `callCap`, `endsStep`, `monthLevel`, `mayStart`, `startClassOf`, `noticesDue`, `monthPeriod`/`dayPeriod`/`monthBounds` (UTC), `resumeOrder`, `budgetQueueExpired`, `preflight`.
- `answers.ts`: `classifyAnthropicAnswer` (spend limit → `budget`), `checkAnthropicRequest` (usage mode).
- `testing/`: `FakeAnthropicServer`, `RuleProxy` (a minimal NodeProxy stand-in applying the rule), `FakeMeter`, `keyRouteContract`, fixtures.

## Invariants covered (tests)
- inv-58: replayed record counts once; price is a stored value; status-0/cut/missing-usage/error-event/admitted-unrecorded → `maxCallUsd`; triage (null run) metered; count mode $0 on call rows; property test over 2,000 calls (never $0 with tokens, exact to the micro-dollar); sandbox-sent run/step headers ignored.
- inv-59: refused at the dollar cap (usage) and at 2 × maxTurns (count), with the step ended from outside; 6 parallel calls → 4 reach the fake, 2 get 429; meter down → every call 403; batch, count_tokens, trailing slash, `//`, `..`, percent-encoded, case variants, other methods and hosts → 403 with no key.
- inv-60 / inv-61 / inv-68: the 79.9 / 80 / 99.9 / 100% × class table for runs and steps; unpriced tier; notices once per period; resume order; 14-day expiry; preflight table in both modes.
- inv-62: canary key reaches the fake only on the bound path; sandbox `x-api-key`/`authorization` never arrive; key absent from answers and proxy events.
- inv-63: key shapes table (fixtures by concatenation); placeholder refused as a key and untouched by `mask`; OAuth token forced past the check gets 401 from the fake; no shipped file names a login path.
- inv-65 (request side): fallback beta stripped; `fallbacks`/fast/geo requests never reach the fake; other-model and fallback-served answers end as `drift` but are still priced.

## Choices (ours, one line each)
- Package named `route-anthropic` per the coordinator; the plan's `route-key` would hold it and `openrouter.ts` (request §6).
- Status 0 (forwarded, no answer) is charged like a cut stream, not $0: billing is unknown (fail closed). Only a real non-2xx answer with no usage is $0.
- "Highest row" for an unpriced helper model is the per-component maximum across rows (never below any row).
- Prices limited to six decimals so dollars are exact integers; `usd` columns get micro-dollars.
- Absent cache counts on a complete answer are 0 (the API omits them when unused); absent input/output make the call incomplete.
- SSE completeness needs `message_start`, a `message_delta` with usage and `message_stop`; an `error` event, malformed JSON, a second `message_start` or an 8 MiB line makes it incomplete.
- `usage.iterations` (server-side fallback) is summed and marks the answer as drift; the beta is stripped so it should not occur.
- `price-modifier` refusal (fast mode, pinned geography) and `fallbacks` as `drift`: see the request; decision 42 leaves no honest way to price them.
- 401 reads `auth`, 403/404 `queue`, 429-spend-limit/402/"credit balance too low" `budget`, other 429/408/5xx `retryable`.
- Day notice is "strictly over" the percentage; 80% and 100% are "at or over".
- `checkedOn` exactly 35 days old is still fresh; 36 is a Needs-you line. A malformed date refuses starts (`provider-check-date`).
- Placeholder `asf-placeholder-the-key-is-held-at-the-proxy` (spike KR-2 decides whether the harness accepts it).

## Sources for the fake (public docs, not recorded)
Anthropic API docs as bundled with the Claude API skill (2026-11): Messages and streaming event shapes (`message_start` with `message.usage`, cumulative `message_delta.usage`, `message_stop`, `error` events), error codes (401 `authentication_error`, 402 `billing_error`, 403, 404, 429 with `error.details.error_code: enforced_spend_limit_reached` for the spend cap, 529), Message Batches and token counting paths, server-side fallbacks and `usage.iterations`, fast mode and `inference_geo` premiums. Price fixtures: the list prices cached on 2026-11-03 (Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50; cache write at 1.25 × input); fixtures only.

## Open for wave B / spikes
- T-1: whether Envoy can feed `usageReader` chunk by chunk; the reader is pure and needs only bytes in order.
- KR-2: whether Claude Code runs on the placeholder key and calls `count_tokens` (then pass `countTokens: true`).
- The 400 "credit balance is too low" text match is from docs memory; S7's real-key run should confirm the spend-limit and billing shapes.
