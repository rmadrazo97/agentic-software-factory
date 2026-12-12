# Owner decision tools on MCP when the mcp door is on

Offers accept, adjust and cancel as MCP decision tools, only to the owner's verified OAuth session, only for items the owner requested, and only when `mcp` is in the decision doors. An accept shows the whole brief and needs the key, version and hash repeated. Answer keeps today's rules.

## Goal

The owner wants to decide from an MCP client (Claude, ChatGPT, Cursor) when they choose to. With `mcp` in the decision doors, the owner's verified OAuth session can accept, adjust and cancel items the owner requested. Items raised by an agent (origin 'agent') are never accepted or adjust-accepted over MCP: accept, adjust and cancel on them return the existing hand-over to the CLI or console. Every other identity keeps the hand-over for accept and is refused for adjust and cancel, and a run token never sees or reaches these tools. With `mcp` off, adjust and cancel are not offered, the accept tool stays the hand-over, and answer keeps today's requester-only behaviour. Order: this is change 4 and comes after changes 1 and 3. Implement as specified in `specs/GH-115/4-mcp-decision-tools.md`: read that file first and follow its Change, Decisions and Tests.

## Today

- The MCP door (`core/packages/mcp`) serves an owner principal that has a forge OAuth bearer. The bearer is checked with `Forge.verifyUserSession` and cached for 60 seconds (`src/authorize.ts`). A run token (`asfr_`) reaches only `get_step_input`. Bad bearers are remembered and forge checks are capped per minute, because code in a sandbox can reach the door. v0.8 can also serve any verified person (`anyPerson`), and the service then authorizes each call.
- The MCP tools come from the catalogue (`MCP_ACTION_NAMES`, `api/src/actions.ts`). The `accept` tool is the hand-over (`ACCEPT_HANDOVER_TOOL`, `AcceptHandoverInputSchema`): it returns a masked title, counts and the CLI command, and accepts nothing. `answer` and `kill` are MCP tools today.
- `answer` refuses `not-requester` unless the item's `requesterId` is the configured owner (`service/src/intake/answer.ts:39`). Every person request stores the owner there (`intake/request.ts:139`).
- `buildAcceptHandover` (`service/src/intake/accept.ts`) answers the hand-over. inv-41 shows agent-raised briefs on the CLI only. Items carry `origin` (`person` or `agent`, `ITEM_ORIGINS` in `api/src/states.ts`).

## Change

- **Off.** With `mcp` not in the decision doors, the tools `adjust` and `cancel` are not listed, and a call to them is refused as an unknown tool. The `accept` tool stays the hand-over of today, which decides nothing. `answer` stays listed and keeps today's requester-only behaviour (`answer.ts:39`, plus the v0.8 level check for a person session). Only the owner answering another person's run needs the door on.
- **On.** On every tools list and every call, the MCP door asks the service whether `mcp` is a decision door (`decisionDoorOn`, change 1). When it is, the decision tools are listed only for an owner principal whose verified forge ID is the configured owner's:
  - A run-token principal never lists or reaches them: the door refuses them before any service call, as it refuses every tool but `get_step_input` today.
  - A verified non-owner (an `anyPerson` session) keeps the hand-over: `accept` returns the hand-over, `answer` keeps today's rules, and a direct call to `adjust` or `cancel` is forwarded to the service, which refuses it with rule `not-owner`.
- **Agent-raised items.** The test is the item's `origin`: `person` items count as requested by the owner, `agent` items do not. For an item with origin `agent`, `accept`, `adjust` and `cancel` return the existing hand-over to the CLI or console, even for the owner, and decide nothing. Only items the owner requested can be decided over MCP.
- **Accept in two calls.**
  - `accept { key }` returns the whole brief (route, title, intent, criteria, questions, version, sha256, expiry) and accepts nothing.
  - `accept { key, confirmKey, version, sha256 }` accepts. `confirmKey` must equal `key` (rule `key-mismatch`), and the version and hash must be the latest draft's, the ones the first call returned (`stale-version`, `sha-mismatch`). The second call is refused unless both match.
  The owner proof is the verified OAuth bearer of that call, checked against the owner's forge ID. The service gets the verified user from the door, never a token. The handler is `handleAccept` with a door-specific proof: the bearer verified on that request, not a `userToken` in the input.
- **Adjust and cancel.** The same inputs as change 3, without the console nonce. `adjust` in accept mode returns the whole brief first and needs `confirmKey`, version and sha256, exactly as accept does.
- **Audit.** Every MCP decision call that reaches the service, made or refused, writes a run-log row with actor `owner:<id>@mcp`, or `person:<uuid>@mcp` for a refused non-owner, and the action and check. A refused `accept` writes `brief.refused`; a refused adjust, cancel or answer writes `decision.refused`. Accepted and adjusted rows carry the version and sha256. Choice: refusals at the MCP authorize step (no bearer, a bearer the forge refused, a run token, a retired session token, over the cap) write no run-log row. They keep the door's refusal code and the operator log line. Those callers have no verified identity, and the door is reachable from sandboxes, so a row per made-up bearer would let sandbox code flood the run log.
- Likely files: `mcp/src/tools.ts`, `mcp/src/server.ts`, `mcp/src/calls.ts`, `mcp/src/authorize.ts`, `api/src/actions.ts` (MCP accept input as a union of the two call shapes, tool lists), `service/src/intake/accept.ts`, and the service-side MCP invoker.

## Decisions

- **With mcp off, the hand-over stays and answer is unchanged.** The hand-over decides nothing, and removing it would break today's flow from MCP to the CLI or console. Answer stays as today so turning the door off takes nothing away. Today every person request has the owner as `requesterId`, so the door adds nothing for answer yet. If a later change stores the real requester, the owner answering another person's run will need the door on.
- **Agent-raised items need the CLI or console (owner decision).** An agent in the owner's MCP client could otherwise accept work another agent raised, with no person in the loop. Over MCP, only items the owner requested can be decided. The amended record (change 1) says so.
- **The OAuth bearer is the proof on MCP.** The brief names the owner's OAuth session as the proof. No 8-hour rule is added: the session is verified with the forge on each call, apart from the 60-second cache.
- **Owner only, by forge ID.** A v0.8 person session keeps the hand-over even though it holds a level.
- **The whole brief over MCP, owner-requested items only.** The brief asks for the whole brief to be returned. The text is masked, and the tool description frames it as data. Agent-raised briefs stay on the CLI and console, so inv-41 is not relaxed for them.
- **Audit stops at the service.** See the choice under Audit. The criterion is narrowed to calls that reach the service.

## Out of scope

- Chat (change 5). The console and CLI (changes 2 and 3).
- Exposing kill, close, pause or resume differently from today.
- A console nonce on MCP: the bearer is verified on each call and the version and hash bind the accept.

## Acceptance criteria

- When mcp is off, the MCP door offers no adjust or cancel tool, its accept tool accepts nothing, and answer keeps today's requester-only behaviour.
- A run-token principal never lists or reaches the decision tools.
- When mcp is on, only the configured owner's verified OAuth session can accept, adjust or cancel. Non-owners keep the hand-over for accept and are refused not-owner for adjust and cancel.
- Items raised by an agent (origin agent) are never accepted or adjust-accepted over MCP: accept, adjust and cancel on them return the existing hand-over to the CLI or console.
- An accept over MCP returns the whole brief first; the second accept call is refused unless confirmKey equals the key and version and sha256 match the brief returned.
- Every MCP decision call that reaches the service writes a run-log row naming the mcp door and the identity. Refused accept writes brief.refused, other refusals decision.refused; authorize-step refusals write no row.
- Accepted and adjusted rows over MCP carry the version and sha256.

## Tests

- `mcp/src/door.test.ts` and the tools tests: list tools with mcp off and on, for an owner, a person (`anyPerson`) and a run token. A run token calling `accept`, `adjust` or `cancel` is refused at the door and no service call is made.
- Two-call accept: the first call returns the whole brief and creates no run. The second call with a wrong `confirmKey`, an old version or a changed hash refuses. The right call accepts.
- Agent-raised item: the owner's `accept`, `adjust` and `cancel` return the hand-over and change nothing.
- A person session: `accept` returns the hand-over; `adjust` and `cancel` refuse `not-owner` with a `decision.refused` row and a `person:<uuid>@mcp` actor.
- Answer with mcp off and on: the same result as today for the owner's request and for a person session.
- A bad bearer writes no run-log row.

## Risks

- Open point for the owner: under v0.8 a request from another person also has origin `person` (and the owner as `requesterId`), so it counts as one the owner requested here. If only the owner's own requests should be decidable over MCP, the test needs the stored requester's opaque ID.

- The MCP door is reachable from sandboxes, and an agent in the owner's MCP client can call these tools. That is the owner's explicit choice, limited to items the owner requested. The repeated key and the version and hash binding keep the accept tied to a brief that was shown. Reviewers should check that a run token can never reach these tools.
- The 60-second cache of verified users means a revoked OAuth session can still decide for up to a minute.
