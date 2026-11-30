# WP-9 MCP door: notes

Owned: `packages/mcp/src/**`. Exports `startMcpDoor(McpDoorOptions): Promise<McpDoor>` (wiring/WP-10 calls it with `ctx.stepInputs`), `authorize` (pure token check), `readStepInput({url, token})` (reference client on the official SDK; for tests/e2e), `checkRequest`/`bearerToken`/`MAX_BODY_BYTES`, `refusalText`, `MCP_SERVER_INFO`.
State: tsc passes; Biome passes; dependency-cruiser clean; 38 tests pass once request WP-9 #1 (vitest inline) is applied.

## Choices (one line each)
- Official SDK `McpServer` + `StreamableHTTPServerTransport` in stateless JSON mode, one server+transport per HTTP request, so the bearer token is bound to the request that carried it (no session state, nothing stored).
- Token refusals are MCP tool errors (`isError`, text `refused: <code>`), not HTTP 401: `initialize`/`tools/list` reveal nothing, and a 401 would make `claude` start an OAuth flow.
- The token is read only from `Authorization: Bearer`; the tool's input schema is the strict empty object of `ACTIONS.getStepInput`, so a token passed as an argument is refused.
- Run tokens: the door hands the source `hashRunToken(token)` only; "wrong", "other step" and "not running" all come back as null → `not-running` (the source owns the `running` check).
- Session tokens: `verifySessionToken` (constant time, ≤ 24 h) then `forSession(key)`; an answer whose key differs from the token's key is never served.
- The door re-validates every source answer with the api Zod shapes; a run token never serves a `session` input. Bad answers and thrown errors become `refused: unavailable` with no detail (no DB text leaks); see request #2.
- Bind: `host` must equal `LOOPBACK_HOST` (else throws before listening), and the bound address is re-checked after `listen`.
- HTTP guard: path must be `/mcp`; Host must be loopback (127.0.0.1/localhost/[::1], any port, since `ssh -R` may forward from another port) against DNS rebinding; a non-loopback `Origin` is refused; POST only (GET/DELETE 405: no standalone SSE stream, no sessions); JSON content type; body ≤ 64 KiB.
- Tokens longer than 256 characters are refused as `malformed` before any regex or hash.
- The door logs nothing (no logger in `McpDoorOptions`); token values never appear in any response.

## Not done
- The live path through `ssh -R` from the VM is S0 q4 / WP-3 territory; untested here.
