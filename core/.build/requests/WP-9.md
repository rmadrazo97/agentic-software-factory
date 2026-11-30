# Requests from WP-9 (MCP door)

## 1. vitest.workspace.ts: inline the MCP SDK (blocking: `pnpm --filter @asf/mcp test` fails without it)
- Why: the workspace passes the `source` condition to Node (`ssr.resolve.conditions` becomes `--conditions source`). The SDK client imports `eventsource-parser/stream`, whose `exports` has `"source": "./src/stream.ts"`, so Node loads a .ts file under node_modules and fails ("Stripping types is currently unsupported for files under node_modules"). Inlining the SDK and that package lets Vite transform them. Shipped code (plain Node, no `source` condition) is unaffected: a smoke run of `dist/` works.
- Verified: with exactly this diff in a temporary copy, `@asf/mcp` 38/38 and `@asf/api` 107/107 pass.
- Diff:
```diff
   test: {
     // Empty packages exist until their work package lands; remove once every package has tests.
     passWithNoTests: true,
+    // The MCP SDK's client imports `eventsource-parser`, whose exports carry a `source` condition
+    // pointing at .ts files; Node cannot strip types under node_modules, so Vite transforms both.
+    server: { deps: { inline: [/@modelcontextprotocol\/sdk/, /eventsource-parser/] } },
     projects: packageDirs.map((dir) => ({
```

## 2. Optional (wave-0 api): name the door's fault code
- The door answers a source failure or a malformed source answer with the tool error `refused: unavailable`, which is not in `MCP_REFUSALS` (it is a fault, not the caller's fault). If you want it typed in `api`, add `export const MCP_FAULTS = ['unavailable'] as const;` to `packages/api/src/mcp.ts`; `@asf/mcp` would then import it. No behaviour change.
- Request 1 applied by coordinator 2026-11-30 (vitest inline). Request 2 deferred to wave-2 api touch.
- Request 2 Applied by wave-0 owner 2026-11-30: `MCP_FAULTS`/`McpFault` in `api/src/mcp.ts`; `@asf/mcp` (`authorize.ts`, `client.ts`) imports the type.
