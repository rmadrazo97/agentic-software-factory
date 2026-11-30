# Requests from WP-8 (launcher)

## 1. Where `factory start` gets the kit start text and the MCP port (WP-0b, then WP-10 and WP-7)
- What: the launcher writes `CorePack.sessionKitText` to `--append-system-prompt-file` and points the MCP config at the MCP door. dependency-cruiser lets `launcher` import only `api`, and `cli` only `api`, `spec`, `launcher`, so neither can import `@asf/pack-core`; and the MCP port can be overridden in `service.yaml`, which doors do not read.
- Now: `factoryStart(opts, deps)` takes `deps.kitText` (required) and `deps.mcpUrl` (default `http://127.0.0.1:7462/mcp`) from its caller. Nothing in the launcher needs to change when this lands.
- Ask (safest, forward-compatible: the service already holds the resolved pack, and from v0.3 the pinned pack): add a `session` block to the `config` action's view, filled by WP-10 from `ctx.pack.sessionKitText` and the configured MCP port. WP-7 then passes `kitText: config.session.kitText`, `mcpUrl: config.session.mcpUrl`.
- Diff (`packages/api/src/config.ts`, inside `ConfigViewSchema`, after `paused`):
```ts
    /** What `factory start` needs (plan §10): the fixed kit start text and the loopback MCP door. */
    session: z
      .object({ kitText: z.string().min(1).max(20_000), mcpUrl: z.url() })
      .strict(),
```
- Alternative if the coordinator prefers no API change: allow `cli` → `@asf/pack-core` in dependency-cruiser and the cli manifest (a manifest + lockfile change), and add `ASF_MCP_URL` beside `API_URL_ENV` in `api/src/local.ts`.

- Applied by wave-0 owner 2026-11-30: `ConfigView.session { kitText, mcpUrl }` (required). WP-7 follow-up done: `factory start` reads `config.session`; `loadSessionKit`, `ASF_SESSION_KIT` and `service-config.mcpUrl` removed. WP-10 must fill `session` from `ctx.pack.sessionKitText` and the configured MCP port.
