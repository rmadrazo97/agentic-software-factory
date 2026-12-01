# Requests from ahead-v06-seatbox (`packages/seat-box`, v0.6 V6-6 and the tool half of V6-7)

Everything below is defined today in `packages/seat-box/src/proposed-contract.ts` and implemented
against. At V6-0 the coordinator moves it; `seat-box` then imports the names from `@asf/seams` /
`@asf/api` and `proposed-contract.ts` is deleted. No name or shape changes in the move.

## 1. seams (`packages/seams/src/types.ts`, `rules.ts`): `HarnessHost`, `SeatListener`, create rules
```diff
+/** Where the harness runs (v0.6 §3.4). Only `seat-box` exists in v0.6. `exec` writes `plan.files`
+ *  to the step's harness folder, runs argv in the (empty) worktree folder; `kill` ends every
+ *  process of the step and removes its folders; idempotent; also the normal end of a step. */
+export interface HarnessHost {
+  readonly name: 'sandbox' | 'seat-box';
+  readonly holdsLogin: boolean;
+  exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes>;
+  kill(runId: string, stepId: string): Promise<void>;
+}
+export interface SeatListener { host: string; port: number }
```
```diff
 export const SANDBOX_CREATE_RULES = {
   ...
+  proxyRequired: 'proxy-required',
+  /** `opts.proxy` is on the seat listener's port (inv-48). */
+  seatListener: 'seat-listener',
+  /** `opts.proxy.url` is not http(s)://host:port, explicit port, no credentials. */
+  badProxy: 'bad-proxy',
 } as const;
```
(`seat-box` names them `SEAT_CREATE_RULES`; `proxyRequired` is the plan's own §5 entry.)
`Harness.version(host: HarnessHost, runId, stepId)` stays as the plan's §5 has it; not used here.

## 2. api (`packages/api/src/mcp.ts`): the four tools and their sink
Move verbatim from `proposed-contract.ts`: `SANDBOX_TOOLS`, `SandboxToolName`, `SANDBOX_TOOL_IDS`
(`mcp__factory__{sh,read,write,edit}`), `SANDBOX_TOOLS_BY_KIND` (build/fix: all four; verify:
`read`; triage: none), `SH_TIMEOUT_MAX_S = 600`, `SH_TIMEOUT_DEFAULT_S = 120`,
`FILE_MAX_BYTES = 256 KiB`, `SH_STDOUT_MAX_BYTES = 256 KiB`, `SH_STDERR_MAX_BYTES = 64 KiB`,
`SH_ARGV_MAX_WORDS = 256`, `SH_ARGV_MAX_BYTES = 64 KiB`, `TOOL_PATH_MAX_BYTES = 1024`, the zod
input schemas (`ShInputSchema` has **no** `env` and **no** command-string field: argv only),
the output types, `SANDBOX_TOOL_REFUSALS`, `ToolResult<T>` and:
```ts
export interface SandboxToolSink {      // plan §5: SandboxToolSink.{sh, read, write, edit}(tokenHash, input)
  sh(tokenHash: string, input: unknown): Promise<ToolResult<ShOutput>>;
  read(tokenHash: string, input: unknown): Promise<ToolResult<ReadOutput>>;
  write(tokenHash: string, input: unknown): Promise<ToolResult<WriteOutput>>;
  edit(tokenHash: string, input: unknown): Promise<ToolResult<EditOutput>>;
}
```
Choices for V6-0 to confirm: `input` is `unknown` (the sink validates again, the door may too);
the sink never throws; refusals are codes only (the door answers `refused: <code>` as for
`get_step_input`). `api/src/harness.ts`'s step table then lists `SANDBOX_TOOL_IDS` per kind under
`allowedTools` with `tools: []` (plan §5, V6-0's change, not this package's).

## 3. V6-7 (`mcp`): register the four tools
`McpDoorOptions.tools?: SandboxToolSink`; for a run token, the door hashes it (`hashRunToken`)
and calls the sink; a session token gets `refused: not-running` from the sink (its hash is never
bound). `createSeatBox(...).tools` is the sink to pass in wiring.

## 4. Root config (coordinator, when the package is merged)
- `core/tsconfig.json`: add `{ "path": "./packages/seat-box" }` to `references` (so `pnpm build`
  builds it; `tsc -b packages/seat-box` works without it).
- `.dependency-cruiser.cjs`: add `seat-box` to `ADAPTERS` (`'(sandbox-poc|harness-claude|forge-github|seat-box)'`)
  so only `service/src/wiring.ts` may import it. Its own imports are `@asf/api`, `@asf/seams` and
  `zod`; note `adapters-import-only-seams` would then refuse the `@asf/api` import (it uses
  `hashRunToken` and `pathSegments`, which seams does not re-export). Either re-export those two
  from seams (preferred: one line in `seams/src/index.ts`) or allow `api` for this adapter.
- `core/OWNERS`: `packages/seat-box/**` → V6-6.

## 5. For V6-9 (run) and V6-11 (wiring), not a contract change
- Wiring: `createSeatBox({ microVm: <E2bSandbox>, seatBox: <PocVmSandbox over the existing
  asf-runner>, seat: { host, port: deploy.proxy.seatPort }, harnessBinary })`. The service must use
  `seatBox.sandbox` (the guarded microVM), never the raw E2B adapter, on the `seat` route.
- Step: `create` (with the sandbox listener's `ProxySpec`) → `putFiles` → `startStep({ runToken,
  handle, kind, env })` → `host.exec` → `getFiles` → `end()` → `host.kill` → destroy → stop proxy.
  Kill switch / timeout / proxy loss: stop proxy → `host.kill` → destroy (plan §3.5).
- The PoC VM's asf-runner `PROBE` list must not include the seat port (the harness must reach it).
