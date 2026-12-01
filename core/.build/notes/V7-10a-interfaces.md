# V7-10a: interfaces for V7-10b (wiring, loop, e2e)

"landed" = typechecks and is tested. Updated as I go.

## seams (`@asf/seams`)
- landed: `LaunchInput.route?: KeyRouteLaunch` = `{ name: KeyRouteName; env: Record<string,string>; proxyUrl: string }`
  (only with `harnessHost: 'sandbox'`). The executor passes `route: { name, env: prep.env, proxyUrl: proxy.sandbox.url }`
  on a key route and no longer merges `route.env` into the plan (the harness builds the whole env).
  `FakeHarness` supports it (checks names exactly `KEY_ROUTE_ENV_KEYS[name]`, placeholder credential, proxy URL
  `http://<IPv4>:<port>`; adds `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` + proxy vars).
- landed: `Harness.sandboxHost?(sb: Sandbox, h: SandboxHandle): HarnessHost` (`ClaudeHarness` has it).
  Executor: the step's host is `ctx.harnessHosts.sandbox` when wired (tests' `InSandboxHost`), else
  `ctx.harness.sandboxHost(ctx.sandbox, handle)` right after `create`; neither: `harness-host-missing`.
  **So wiring need NOT put a `sandbox` entry in `harnessHosts`** for `ClaudeHarness`; the digest check stays in
  the executor (`deploy.harness.digests[pin]`, rules `digest-missing|digest-unreadable|digest-mismatch`).
- landed: `GenAttrs.seq?`, `.priced?`, `.costUsd?`; telemetry-otlp `GenerationInput = GenAttrs`.
- landed: contract `harnessKeyRouteContract(name, make)` (`@asf/seams/contract`), run on ClaudeHarness and FakeHarness.
- landed: `keyRouteContract` asserts `prepare().env` names == `KEY_ROUTE_ENV_KEYS[route.name]`.

## api (`@asf/api`, re-exported by seams)
- landed: `SandboxToolSink.serves?(tokenHash): boolean | Promise<boolean>`; seat-box `SandboxTools.serves` (bound tokens).
  mcp `StepBoundSink` is now an alias of `SandboxToolSink`.
- landed: `checkAnthropicKey`, `checkOpenRouterKey` → `KeyFormRefusal {rule:'key-form', message} | null`,
  `KEY_FORM_CHECKS[route]`, `KEY_ROUTE_ENV_KEYS`, `KEY_ROUTE_CREDENTIAL_ENV`, `KEY_PLACEHOLDER_RE`
  (route-key and harness-claude re-export them; cli imports from api; `cli/src/key-form.ts` deleted).
- landed: `ConfigView.budget.notices?: { period: 'YYYY-MM-DD'; kind: 'day'|'p80'|'p100' }[]` (max 64).
- landed: `ExportRunColumns.meterMode?: MeterMode | null`; `MODEL_CALLS_OF_MAX = 5000`.
- landed: `StoreQueries.noticesOf(month: 'YYYY-MM')`, `StoreQueries.modelCallsOf(stepId): Promise<ModelCall[]>`.

## service
- landed: `EgressPlanRequest.mcp?: { port; path } | null` (context.ts); `KeyEgressPlanRequest` is now an alias.
- landed: `Budget.view?(now?): ConfigView['budget']` (context.ts, optional; `LedgerBudget` has it).
  `buildConfigView` now fills `budget` = `ctx.budget.view(now)` + `notices` from `store.noticesOf(month)`
  (null when no view). `config.sandbox.containment` is `in-sandbox` when the applied map is a key route.
- landed: `intake/accept.ts` and `retry` (`run/actions.ts`) make runs on `routeOf(models.provider, models.plan)`
  via `newRunRoute(ctx, config)` (`run/key-route.ts`): `spendNote` only on `seat`; refuses `route-unknown`
  and `route-not-wired` (the selected route missing from `ctx.routes`). **Wiring must put the key route in
  `ServiceAdapters.routes`** or accept refuses.

## Planned (not landed yet)
- `Proxy.renew?(h, secrets)` (lease renewal reaches the proxy).
- proxy `NodeProxyOptions.mcpUpstream?: { address: string; port: number }`: where the MCP door rule forwards.
  Without it a plan with `mcp` stays refused (`bad-mcp-rule`).
- observe: per-call `generation`s from `model_calls` at the step's `step.ended` row (usage mode), harness-result
  generation without dollars then.
