# Owner decision commands in chat when the chat door is on

Offers accept, adjust, cancel and answer on the team chat door, only from the owner's linked chat account, only for items a person requested, and only when `chat` is in the decision doors. An accept posts the whole brief and needs the key and version repeated.

## Goal

The owner wants to decide from chat when they choose to. With `chat` in the decision doors and the team chat door configured, the chat account the link book resolves to the owner can accept, adjust and cancel items a person requested (originOf(item) is person and requestOrigin is owner or a level origin), and answer. Every other item (agent-raised, follow-up, other, owner-agent, no origin, gated or event items) gets the existing hand-over to the CLI or console, even for the owner. A non-owner's accept keeps today's hand-over to the accept page; their adjust, cancel and answer are refused. The decision routes are served only on the team chat door's own token, never on the pinned v0.1 Slack door's token. With `chat` off, adjust and cancel are not offered, accept stays the hand-over, and answer keeps today's requester-only behaviour. Order: this is change 5 and comes after changes 1 and 3. Implement as specified in `specs/GH-115/5-chat-decision-commands.md`: read that file first and follow its Change, Decisions and Tests.

## Today

- The pinned v0.1 Slack door (`core/packages/slack`) is pinned to one workspace, one user and the DM channel. Its door token is `api-token-slack` (`slackApiTokenPath`), and the service works out door `slack` from it. Its `accept` command is a hand-over only (`ACCEPT_HANDOVER_DOORS`), and `retry` is absent by type. It already has `answer` (`slack/src/door.ts:185`), which the service answers with today's requester rule (`intake/answer.ts:39`).
- The team chat door (v1.x CHT, `@asf/chat-team`, `service/src/people/chat-link.ts`) has its own token, `api-token-slack-team` (`slackTeamApiTokenPath`), which `http.ts:294` binds as door `slack` with `team: true`. Its routes (`TEAM_CHAT_ACTIONS`: request, status, needsYou, ask) are bound only while `DeployConfig.chat` is set. `runTeam` takes the team token only, resolves `chatUser` through the link book before any handler runs (`unlinked` is `forbidden`), and checks the person's level. The team door has no `answer` of its own: `chat-team/src/commands.ts` lists `answer` in `OWNER_ONLY_COMMANDS` and points the member to the owner's DM. Its `accept` hands over to the accept page.
- Items carry `origin` (`person` or `agent`). Every person request stores the configured owner as `requesterId` (`intake/request.ts:139`).

## Change

- **Where.** New chat decision routes, like `TEAM_CHAT_ACTIONS`, carry `chatUser` and are bound and served only on the team chat token with `DeployConfig.chat` set (`slackTeamApiTokenPath`, `team: true`). A call on the pinned v0.1 Slack token or the CLI token is refused with rule `door`. The pinned Slack door keeps its `answer` and its accept hand-over exactly as today.
- **Off.** The chat door asks the service whether `chat` is a decision door (`decisionDoorOn`). With `chat` off, the team door does not offer `adjust` or `cancel` (not in help, answered as unknown commands), `accept` stays the hand-over of today, and `answer` keeps today's behaviour: the pinned Slack door's answer with the requester rule, and the team door's owner-only pointer. Only the owner answering another person's run needs the door on.
- **On.** The commands `accept`, `adjust`, `cancel` and `answer` are offered on the team door, but only to a chat account that the link book resolves to the configured owner's person. A linked non-owner's `accept` keeps today's hand-over to the accept page; their `adjust`, `cancel` and `answer` are refused with rule `not-owner`. An unlinked account is refused `unlinked`. Nothing changes in either case. The service resolves the link and checks the owner before any handler runs. The proof is the link: no user token goes through chat.
- **Which items.** An item can be decided here only when `originOf(item)` (`review/verify.ts:134`) is `person` AND its `requestOrigin` is `owner` or `level:ship` / `level:build` / `level:propose`. Everything else gets the existing hand-over to the CLI or console, even for the owner, and decides nothing: `raised`, `follow-up`, `other`, `owner-agent`, a null origin, gated items (`requesterId` null) and event items (`eventKind` set). The rule covers `accept`, `adjust` and `cancel` only; `kill`, `close`, `pause` and `resume` stay on MCP and chat as today.
- **Accept in two messages.**
  - `accept <KEY>` posts the whole brief in the DM: route, title, intent, criteria, questions and version, escaped as chat text. The service records the sha256 of the version it posted, for that key and chat account.
  - `confirm <KEY> v<version>` accepts. The key must be repeated and equal (`key-mismatch`), the version must still be the draft (`stale-version`), and the brief must not have changed since it was posted: a sha256 that differs from the posted one is refused `sha-mismatch`.
- **Adjust, cancel and answer.** The same service actions as change 3, as commands:
  - `adjust <KEY> note <text>`: triage mode.
  - `adjust <KEY> answers <n>: <text>...` then `confirm <KEY> v<n>`: accept mode. The first message posts the whole brief with the given answers. The confirm accepts with the same checks as accept.
  - `cancel <KEY> [reason]`.
  - `answer <KEY> <n>: <text>...`.
- **Audit.** Every chat decision call whose chat account resolves to a person, made or refused (a linked non-owner's `not-owner` included), writes a run-log row with an actor `@slack` naming the resolved person (or the owner), plus the action and check. A refused `accept`, or the `confirm` that follows it, writes `brief.refused`; a refused adjust (its confirm included), cancel or answer writes `decision.refused`. Accepted and adjusted rows carry the version and sha256. As on MCP (change 4), a call refused before the chat account resolves to a person (`unlinked`, or the wrong token) writes no run-log row; it keeps the operator log line, which never holds the chat user ID in clear.
- Likely files: `chat-team/src/{commands,door,templates}.ts`, `api/src/actions.ts` (the chat decision routes), `service/src/people/chat-link.ts`, `service/src/http.ts` (`runTeam`), and the decision handlers from changes 2 to 4.

## Decisions

- **The decisions live on the team chat door, not the pinned DM door.** The owner's linked chat account is the one the CHT link book resolves to the owner's person, and linking goes through a forge sign-in. The pinned user of the v0.1 Slack door alone is not a proof: a chat click proves no identity (Tensions row). So chat decisions need `DeployConfig.chat` (the link book and the team token). Without it they are not bound.
- **Agent-raised and agent-sent items need the CLI or console (owner decision).** As on MCP, only items a person requested can be decided in chat, and `owner-agent` items get the hand-over.
- **Other people's requests (level origins) can be decided by the owner (owner decision).**
- **kill, close, pause and resume stay on MCP and chat as today; the new rule covers accept, adjust and cancel only.**
- **The key and version are repeated in the confirm.** Chat has no typed-key prompt. A second message that repeats the key and names the version shown is the equivalent, and the hash recorded at posting binds it to what was shown.
- **With chat off, answer is unchanged.** Today every person request has the owner as `requesterId`, so the pinned door's answer already serves the owner. If a later change stores the real requester, the owner answering another person's run will need the door on.
- **The setting name `chat` maps to door kind `slack`.** As in change 1.

## Out of scope

- Chat platforms other than the existing Slack door.
- Buttons or interactive messages (text commands only).
- MCP, the console and the CLI (earlier changes).
- Any change to the pinned v0.1 Slack door's commands.

## Acceptance criteria

- Chat decision routes are served only on the team chat token with DeployConfig.chat set (slackTeamApiTokenPath, team:true), never on the pinned v0.1 Slack token.
- When chat is off, the chat door offers no adjust or cancel command, its accept command accepts nothing, and answer keeps today's requester-only behaviour.
- When chat is on, a linked non-owner's accept keeps today's hand-over to the accept page, and their adjust, cancel and answer are refused not-owner; an unlinked account is refused. Nothing changes.
- Accept, adjust and cancel decide in chat only when originOf(item) is person and requestOrigin is owner or level:ship/build/propose. Every other item (raised, follow-up, other, owner-agent, null origin, gated, event) gets the hand-over, even for the owner.
- An accept in chat posts the whole brief and fails unless the confirm repeats the matching key and the shown version. Accepted and adjusted rows carry the version and sha256.
- A confirm is refused if the brief changed since it was posted.
- Every chat decision call from a linked account, non-owners included, writes a run-log row naming the chat door and identity; unlinked or wrong-token calls write none. Refused accept writes brief.refused, others (adjust confirm too) decision.refused.

## Tests

- `chat-team` door tests: help and command handling with chat off and on, including the `adjust <KEY> answers` and `confirm` syntax.
- Service tests for the chat decision routes: the owner linked, another member linked, unlinked, the door off, and a call on the pinned Slack token (refused `door`). Accept with a wrong key in the confirm, an old version, and a brief changed between the post and the confirm.
- Item eligibility: for each of `raised`, `follow-up`, `other`, `owner-agent`, a null origin, a gated item and an event item, the owner's accept, adjust and cancel get the hand-over and change nothing; `owner` and each level origin can be decided.
- A linked non-owner's accept gets the accept-page hand-over.
- Answer with chat off: the pinned Slack door's answer behaves as today.
- Each test asserts the run-log row's event, door and identity, and that unlinked refusals write no row.

## Risks

- Chat messages are untrusted text, so the brief posted back must be escaped (mrkdwn `& < >`, links limited). Reuse the door's existing escaping.
- A compromised chat account linked to the owner can decide items a person requested. That is the owner's opt-in, and it is recorded in the amended decision.
