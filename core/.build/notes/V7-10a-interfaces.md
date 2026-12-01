# V7-10a: interfaces for V7-10b (wiring, loop, e2e)

Status: planned signatures; each line says "landed" once it typechecks. Updated as I go.

## seams (`@asf/seams`)
- `LaunchInput.route?: { name: KeyRouteName; env: Record<string, string>; proxyUrl: string }` (only with
  `harnessHost: 'sandbox'`). The run module passes it on a key route; it no longer merges `route.env`.
- `Harness.sandboxHost?(sb: Sandbox, h: SandboxHandle): HarnessHost`: the `sandbox` harness host for one
  microVM (with `digest`). `ClaudeHarness` has it. Executor: after `create`, the step's host is
  `ctx.harnessHosts.sandbox` when wired (tests' `InSandboxHost`), else `ctx.harness.sandboxHost(ctx.sandbox, handle)`.
  Neither: `harness-host-missing`. So wiring needs NOT put a `sandbox` entry in `harnessHosts`.
- `GenAttrs.seq?`, `GenAttrs.priced?`, `GenAttrs.costUsd?` (proxy generations).
- `Proxy.renew?(h: ProxyHandle, secrets: Record<string, string>): Promise<void>` (lease renewal reaches the proxy).

## api (`@asf/api`)
- `SandboxToolSink.serves?(tokenHash: string): boolean | Promise<boolean>`.
- `checkAnthropicKey(value)`, `checkOpenRouterKey(value)` → `{ rule: 'key-form'; message } | null`.
- `ConfigView.budget.notices?: { period: 'YYYY-MM-DD'; kind: 'day' | 'p80' | 'p100' }[]`.

## store
- `noticesOf(month: string /* YYYY-MM */): Promise<{ period: string; kind: BudgetNoticeKind }[]>`.
- `modelCallsAfter(cursor, limit)` for the observe feeder.

## proxy
- `NodeProxyOptions.mcpUpstream?: { address: string; port: number }`: where the MCP door rule forwards.
  Without it a plan with `mcp` is refused (`bad-mcp-rule`).

## service
- `EgressPlanRequest.mcp?: { port: number; path: string } | null` (context.ts).
- `intake/accept.ts`: runs on `routeOf(models.provider, models.plan)`.
