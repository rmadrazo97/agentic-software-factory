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

## proxy
- landed: `NodeProxyOptions.mcpUpstream?: { address: string; port?: number }` (port defaults to the plan's
  door port). The MCP door: the harness's MCP URL `http://127.0.0.1:<door port>/mcp` (or `localhost`), sent
  through the sandbox listener as an absolute-form plain-HTTP request (HTTP_PROXY; `NO_PROXY` is empty). Only
  `POST` on the exact path, no query; forwarded with `Host: 127.0.0.1:<port>`, no Origin/cookie/proxy auth,
  nothing injected; the sandbox's `Authorization` (run token) passes. Without `mcpUpstream` a plan with `mcp`
  is refused `bad-mcp-rule`. **Wiring: `new NodeProxy({ ..., mcpUpstream: { address: '127.0.0.1' } })`** (or
  the MCP listener's address). EnvoyRunner/render still refuse `mcp` (key routes need T-1 there anyway).
  `HOST_CLASSES` gains `mcp` (access log class).
- landed: `proxyContract` env `mcp?: boolean` (MCP group, inv-69); NodeProxy runs it.
- landed: seams `Proxy.renew?(h, secrets)`; `NodeProxy.renew` swaps the held value; `FakeProxy.renew` records
  names (`renewals`). The executor's lease pushes each renewal (`LeaseRequest.onRenew`); a refused push ends
  the step (`LEASE_RULES.proxyRenew = 'proxy-renew'`).

## observe
- landed: per-call `generation`s (source `proxy`, `seq`, `priced`, `costUsd`, tokens; never provider/status/
  price_ref) are emitted at the step's `step.ended` row when the step is in usage mode (run: `runs.meter_mode`
  via `ExportRunColumns.meterMode`; run-less: the applied map's key route + `deploy.meter.usage[provider]`).
  The harness-result generation then has no `reportedCostUsd`. Count mode / seat: unchanged. No new cursor:
  the run-log cursor is the durable one (calls are all stored before `step.ended`: `Meter.close` runs first).

## V7-10b's requests applied here
- `requests/V7-10b.md` §1 (main.ts: `startBudget` before module start hooks; `StartOptions.budget` timer,
  `auto` follows the loop's), §2 (index.ts exports), §4 (config.ts `deploy.{modelKey, modelAccount, harness,
  meter, openrouter}`; `seatBox` not required with `modelKey`, refused beside it). `tsc -b` is clean again.

## Known limits (recorded, not fixed)
- A call whose ledger write failed at `Meter.close` is retried by `budget.sweep` after `step.ended`; the
  exporter has already passed that row, so that call gets no generation (its dollars are still in the ledger).
- Run-less steps take the meter mode of the map applied at export time, not at step time.
