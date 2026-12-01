# Ahead v07-openrouter: route `openrouter` (plan-v0.7 3.1, V7-3's OpenRouter half)

Built ahead of V7-0 in its own worktree, on fakes only. **Off unless configured**, and off until spikes OR-1 and T-1 pass (plan 3.1, §12). No real key, account or network call in any test.

State: `tsc -b packages/route-openrouter` passes; 174 tests pass (`pnpm --filter @asf/route-openrouter test`); Biome passes over the whole tree; dependency-cruiser passes (checked against two planted violations). Contract changes needed: `core/.build/requests/ahead-v07-openrouter.md`.

## What is here (`core/packages/route-openrouter`, `@asf/route-openrouter`)
- `src/proposed-contract.ts`: plan §5's `ModelRule`, `UsageRecord`, `PriceRow`, `MODEL_REFUSALS`, `METER_MODES`, copied unchanged, plus the proposed `KeyModelRoute` (§5's `ModelRoute` + `filterRequest`, `readAnswer`, `onError`) and their types. Deleted once V7-0 lands them in seams.
- `src/openrouter.ts`: `openRouterRoute(raw, now)` (load + build, or `{ on: false, refusals }`), `createOpenRouterRoute(config, now)` (re-checks, throws `RouteRefused`: no caller can build a route that is off). Host `openrouter.ai`, `POST`, path `/api/v1/messages` exactly (query ignored), `Authorization: Bearer` from `secretRef`, usage mode only, `maxOpenCalls: 4`.
- `src/config.ts`: the route's config. Every field required, no defaults, unknown fields refused. Off when absent, `enabled !== true`, `spikes.or1`/`spikes.t1` not `passed`, any BYOK switch false (`exclusive`, `includeInKeyLimit`, `includeInWorkspaceBudget`), `training`/`promptLogging`/`responseCache` not `off`, `zdr` not stated, `secretRef` not a name (or shaped like a key), `checkedOn` bad or in the future. A console check older than 35 days is a `needsYou` line, not off (plan 3.4's rule).
- `src/key-form.ts`: `checkOpenRouterKey` (only `sk-or-v1-` + 64 lower-case hex; refuses subscription/OAuth `sk-ant-o…`, Anthropic API keys, JWTs, whitespace, other shapes; fixed text, never the value). `checkSlug` (refuses `~`, `@preset`, `openrouter/*`, any `:` variant, `[1m]`, upper case, lists, non-`author/model`).
- `src/accounting.ts`: **the usage and price rules shared with the Anthropic route, defined locally** because no shared module exists yet. No OpenRouter knowledge in it: reads Anthropic Messages answers (JSON and SSE), builds the `UsageRecord`, checks `prices` strictly, prices one call per plan 3.2. See "Shared rules" below.
- Test code (`src/test/`): `fake-openrouter-server.ts` (HTTP fake), `sim-proxy.ts` (a test-only stand-in for V7-4's proxy that applies a `ModelRule` over real HTTP), `key-route-contract.ts` (the proposed key-route contract suite), `fixtures.ts` (keys built by concatenation).

## Safety invariants covered
- **inv-62** (key only at the proxy): canary key seen by the fake only as the Bearer on `POST /api/v1/messages`; never in env, rule, records, or what the sandbox reads; the sandbox's own `authorization`/`x-api-key` never arrive; batch, chat-completions and count-tokens paths and `GET` → 403 with nothing forwarded.
- **inv-63** (API-key form only): table of 13 bad shapes, each `key-form` with text holding no 6-char fragment of the value; the placeholder fails `checkKey`; (bn) a subscription token forced past the check gets 401 from the fake and maps to `queue`.
- **inv-65** (model and host pinned, no fallback, no gateway cache, drift fails closed): request side strips `provider`, `models`, `fallbacks`, `preset`, `route`, `plugins`, `transforms` and sets the route's pin; strips credential, cookie, `x-openrouter-*` and attribution headers; refuses forbidden and unpinned slugs as `drift` before any key is added. Answer side: another provider, another model, a dated permaslug, or no provider named → drift (502 to the sandbox, still counted and priced). 402/403 → `budget`, 404/401/503 → `queue`, one request each, `retry: false` always.
- **inv-58 / inv-61** at the route: OpenRouter's `usage.cost: 0` changes nothing; JSON and full streams read to the last usage event; a cut stream and a 2xx with no usage are priced at the dearest `maxCallUsd`, `priced: false`; an error with no usage is $0 and still a call; an unpriced helper is priced at the row that makes the call dearest; prices round **up** to the micro-dollar, so no call with tokens is $0 (property test, 2000 cases); `prices` refuses any fee, markup or multiplier key, zero, negative, NaN, strings; an empty table throws rather than price at $0.
- Seams' current `modelRouteContract` (v0.1) and the proposed `keyRouteContract` both run green on the route.

## Choices (ours, one line each)
- Package `route-openrouter`, not `route-key`: the plan puts both routes in `route-key`; a separate folder avoids colliding with whoever builds the Anthropic half. Fold into `route-key/src/openrouter.ts` at wave B, or keep it (request §6).
- The pin: plan 3.1 says strip any `provider` object; this route strips it **and then sets its own** `{ only: [upstream], order: [upstream], allow_fallbacks: false, data_collection: 'deny', zdr }` (S-487's "where the proxy can edit bodies"). One line to drop if OR-1 shows a conflict with an exclusive BYOK key.
- Any concrete slug outside `model` + `helperModels` is refused at the request as `drift` (plan lists only `~`, `@preset/`, `openrouter/*`): "model pinned" read strictly. Also refused: `:` variants (`:floor`/`:nitro` re-sort hosts, `:free`/`:online` change host or add a plugin) and `[1m]`.
- Training and logging are console settings (model access), so the config records what a person read (`account.*`, like `DeployConfig.modelAccount`) and the route is off unless they read safe; the request also carries `data_collection: 'deny'`.
- Harness env: `ANTHROPIC_BASE_URL=https://openrouter.ai/api` (S-489: `/api`, not `/api/v1`), `ANTHROPIC_AUTH_TOKEN` = a fixed placeholder (KR-2), the pinned slug in `ANTHROPIC_MODEL`, the opus/sonnet slots and `CLAUDE_CODE_SUBAGENT_MODEL`, the haiku slot at `helperModels[0]` or the slug, and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (Claude Code sends some traffic straight to Anthropic, S-489). V7-7's preflight must accept these names.
- `prepare` takes `modelId?`: defaults to the pinned model (so seams' v0.1 suite, which passes only `runId`, runs) and refuses any other.
- Attribution headers (`http-referer`, `x-title`, `x-openrouter-title`) are stripped: they feed OpenRouter's public rankings (S-489).
- `onError`: 402 (zero credit, *unverified*) and 403 → `budget`; 401 → `queue` (scenario (bn)); 404 and 503 (no provider meets the pin) → `queue`; 408/429/502/529 → `wait` (the harness may retry the same pinned call); else `fail`. Never retried elsewhere.
- `checkAnswer` on an error answer: passes when it names nothing; whatever it names must still match.
- The route's config is deep-frozen in a private copy: changing the caller's object after build moves nothing (inv-67's spirit).

## Shared rules (accounting.ts): where they should live
Defined locally and marked so. Both routes speak Anthropic Messages, so `readMessagesAnswer`/`toUsageRecord` serve both; `priceCall`/`checkPriceTable`/`checkPriced` are plan 3.2's pricing. Adapters may not import each other, so the reading half should go to `seams` (or `route-key/src/rules.ts` if this package folds into `route-key`), and the pricing half to `service/src/budget/price.ts` (V7-5). Request §5.

## Spike-dependent (OR-1, T-1, KR-2), each one constant or one function
- Where an answer names its provider: read from the message's top-level `provider`, `message_start.message.provider` or `message_delta.provider`. Absent → drift (fails closed). OR-1 confirms the field.
- Model equality is exact: an answer naming the dated permaslug ends as drift. OR-1 shows which form comes back.
- 402 for zero credit and the exact 403 meanings are from OpenRouter's errors page as recalled, not re-read: *unverified*, OR-1.
- The placeholder credential and the env names: KR-2.

## Sources
- `research/sources/platforms/terms-or-coding-agents-on-openrouter-claude-code-gateway-and-subscription-passthrough.md` (S-489): `/api` base URL, `ANTHROPIC_AUTH_TOKEN` as Bearer, `/api/v1/messages`, attribution headers, background traffic.
- `research/sources/platforms/terms-or-openrouter-provider-routing-fallbacks-pinning-and-caching.md` (S-487): `provider` fields, `allow_fallbacks`, `models`/`fallbacks` on Messages, `~` aliases, presets, `X-OpenRouter-Cache`, `:floor`/`:nitro`, prices.
- `research/sources/platforms/terms-or-openrouter-byok-workspaces-budgets-key-limits-and-pricing.md` (S-488): BYOK `is_exclusive`, `include_byok_in_limit`, "Include BYOK spend", 403 at limits, 404 for an exclusive key with no endpoint.
- Anthropic Messages streaming event shapes (`message_start`, `message_delta` usage, `message_stop`, `error`): Anthropic's public API docs, as recalled.

## Not done / for the coordinator
- Root `core/tsconfig.json` does not reference the package (outside this folder); `pnpm build` skips it until added. Vitest finds it on its own.
- `.dependency-cruiser.cjs`: one line, `route-openrouter` added to `ADAPTERS` so `adapters-import-only-seams` and `only-wiring-imports-adapters` cover it.
- Not built here (other WPs): the meter, the proxy's Envoy rule, the lease, wiring, `validate` for `provider: openrouter`.
