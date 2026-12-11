# Owner decision tools on MCP when the mcp door is on

Offers accept, adjust, cancel and answer as MCP tools, only to the owner's verified OAuth session and only when `mcp` is in the decision doors. An accept shows the whole brief and needs the key repeated.

## Goal

The owner wants to decide from an MCP client (Claude, ChatGPT, Cursor) when they choose to. With `mcp` in the decision doors, the owner's OAuth session gets the four decision tools. Every other identity is refused. With `mcp` off, the tools are not offered at all.

## Today

- The MCP door (`core/packages/mcp`) serves an owner principal that has a forge OAuth bearer. The bearer is checked with `Forge.verifyUserSession` and cached for 60 seconds (`src/authorize.ts`). v0.8 can also serve any verified person (`anyPerson`), and the service then authorizes each call.
- The MCP tools come from the catalogue (`MCP_ACTION_NAMES`, `api/src/actions.ts`). The `accept` tool is the hand-over (`ACCEPT_HANDOVER_TOOL`, `AcceptHandoverInputSchema`): it returns a masked title, counts and the CLI command, and accepts nothing. `answer` and `kill` are MCP tools today.
- `buildAcceptHandover` (`service/src/intake/accept.ts`) answers the hand-over. inv-41 shows agent-raised briefs on the CLI only.

## Change

- **On or off.** On every tools list and every call, the MCP door asks the service whether `mcp` is a decision door (`decisionDoorOn`, change 1).
  - Off: the tools `adjust`, `cancel` and `answer` are not listed, and a call to them is refused as an unknown tool. The `accept` tool stays the hand-over of today, which decides nothing.
  - On: the four decision tools are listed, but only for an owner principal whose verified forge ID is the configured owner's. A run token, a session for another person (`anyPerson`) or any other identity does not see them, and a direct call is refused with rule `not-owner`.
- **Accept in two calls.**
  - `accept { key }` returns the whole brief (route, title, intent, criteria, questions, version, sha256, expiry) and accepts nothing.
  - `accept { key, confirmKey, version, sha256 }` accepts. `confirmKey` must equal `key` (rule `key-mismatch`), and version and hash must be the ones returned (`stale-version`, `sha-mismatch`).
  The owner proof is the verified OAuth bearer of that call, checked against the owner's forge ID. The service gets the verified user from the door, never a token. The handler is `handleAccept` with a door-specific proof: the bearer verified on that request, not a `userToken` in the input.
- **Adjust, cancel and answer.** The same inputs as change 3. `adjust` in accept mode returns the whole brief first and needs `confirmKey`, exactly as accept does.
- **Audit.** Every MCP decision, made or refused, writes a run-log row with actor `owner:<id>@mcp` (or `person:<uuid>@mcp` for a refused non-owner) and the action and check.
- Likely files: `mcp/src/tools.ts`, `mcp/src/server.ts`, `mcp/src/calls.ts`, `mcp/src/authorize.ts`, `api/src/actions.ts` (MCP accept input as a union of the two call shapes, tool lists), `service/src/intake/accept.ts`, and the service-side MCP invoker.

## Decisions

- **With mcp off, the hand-over stays.** It decides nothing, and removing it would break today's flow from MCP to the CLI or console. With mcp off, `answer` stops being offered on MCP. That is a change from today, because the brief makes answer an owner decision.
- **The OAuth bearer is the proof on MCP.** The brief names the owner's OAuth session as the proof. No 8-hour rule is added: the session is verified with the forge on each call, apart from the 60-second cache.
- **Owner only, by forge ID.** A v0.8 person session is refused even though it holds a level.
- **The whole brief over MCP, agent items included.** The brief asks for the whole brief to be returned. The text is masked, and the tool description frames it as data. This relaxes inv-41 for the owner's own MCP session only.

## Out of scope

- Chat (change 5). The console and CLI (changes 2 and 3).
- Exposing kill, close, pause or resume differently from today.

## Acceptance criteria

- When mcp is off, the MCP door offers no adjust, cancel or answer tool, and its accept tool accepts nothing.
- When mcp is on, a non-owner identity is refused for accept, adjust, cancel and answer over MCP.
- An accept over MCP returns the whole brief and fails unless the call repeats the matching key.
- Every MCP decision, accepted or refused, writes a run-log entry that names the mcp door and the identity.

## Tests

- `mcp/src/door.test.ts` and the tools tests: list tools with mcp off and on, for an owner, a person (`anyPerson`) and a run token.
- Two-call accept: the first call returns the whole brief and creates no run. The second call with a wrong `confirmKey`, an old version or a changed hash refuses. The right call accepts.
- Each decision tool called by a non-owner refuses with `not-owner` and writes a refusal row with an `@mcp` actor.

## Risks

- The MCP door is reachable from sandboxes, and an agent in the owner's MCP client can call these tools. That is the owner's explicit choice. The repeated key and the version and hash binding keep the accept tied to a brief that was shown. Reviewers should check that a run token can never reach these tools.
- The 60-second cache of verified users means a revoked OAuth session can still decide for up to a minute.
