# Owner decision commands in chat when the chat door is on

Offers accept, adjust, cancel and answer in chat, only from the owner's linked chat account and only when `chat` is in the decision doors. An accept posts the whole brief and needs the key repeated.

## Goal

The owner wants to decide from chat when they choose to. With `chat` in the decision doors, the owner's linked chat account can accept, adjust, cancel and answer. Every other account is refused. With `chat` off, these commands are not offered.

## Today

- The Slack door (`core/packages/slack`) is pinned to one workspace, one user and the DM channel. Its `accept` command is a hand-over only (`ACCEPT_HANDOVER_DOORS`), and `retry` is absent by type. The door token is `api-token-slack`, and the service works out door `slack` from it.
- The team chat door (v1.x CHT, `service/src/people/chat-link.ts`, `@asf/chat-team`) links a chat account to a person's opaque ID. It only binds while `DeployConfig.chat` is set, and the service resolves `chatUser` before any handler runs (`unlinked` → `forbidden`).

## Change

- **On or off.** The chat door asks the service whether `chat` is a decision door (`decisionDoorOn`).
  - Off: the commands `adjust`, `cancel` and `answer` are not offered: not in help, and answered as unknown commands. `accept` stays the hand-over of today.
  - On: the four commands are offered, but only to a chat account that the link book resolves to the configured owner's person. Any other account, linked or not, is refused with rule `not-owner` (or `unlinked`), and nothing changes.
- **Accept in two messages.**
  - `accept <KEY>` posts the whole brief in the DM: route, title, intent, criteria, questions and version, escaped as chat text.
  - `confirm <KEY> v<version>` accepts. The key must be repeated and equal (`key-mismatch`), and the version must still be the draft (`stale-version`). The service binds the hash of the version it posted (`sha-mismatch` if it changed).
- **Adjust, cancel and answer.** The same service actions as change 3, as commands: `adjust <KEY> note <text>`, `adjust <KEY> answers` followed by `confirm <KEY> v<n>`, `cancel <KEY> [reason]`, and `answer <KEY> <n>: <text>...`.
- **Service routes.** New chat decision routes on the `slack` door carry `chatUser`, like `TEAM_CHAT_ACTIONS`. The service resolves the link and checks the owner before any handler runs. The proof is the link: no user token goes through chat.
- **Audit.** Every chat decision, made or refused, writes a run-log row with an actor `@slack` naming the resolved person (or the owner), plus the action and check. An unlinked refusal records the door and the rule, and never the chat user ID in clear.
- Likely files: `slack/src/door.ts`, `slack/src/templates.ts`, `chat-team/**`, `api/src/actions.ts` (the chat decision routes), `service/src/people/chat-link.ts`, `service/src/http.ts`, and the decision handlers from changes 2 to 4.

## Decisions

- **The owner's linked chat account is the one the CHT link book resolves to the owner's person.** The pinned user of the v0.1 Slack door alone is not a proof: a chat click proves no identity (Tensions row). Linking does go through a forge sign-in. Assumption: chat decisions therefore need `DeployConfig.chat` (the link book). Without it they are refused with rule `unlinked`.
- **The key and version are repeated in the confirm.** Chat has no typed-key prompt. A second message that repeats the key and names the version shown is the equivalent.
- **The setting name `chat` maps to door kind `slack`.** As in change 1.

## Out of scope

- Chat platforms other than the existing Slack door.
- Buttons or interactive messages (text commands only).
- MCP, the console and the CLI (earlier changes).

## Acceptance criteria

- When chat is off, the chat door offers no adjust, cancel or answer command, and its accept command accepts nothing.
- When chat is on, a non-owner or unlinked chat account is refused for accept, adjust, cancel and answer.
- An accept in chat posts the whole brief and fails unless the confirm repeats the matching key and the shown version.
- Every chat decision, accepted or refused, writes a run-log entry that names the chat door and the identity.

## Tests

- `slack` door tests: help and command handling with chat off and on.
- Service tests for the chat decision routes: the owner linked, another member linked, unlinked, and the door off. Accept with a wrong key in the confirm, an old version, and a brief changed between the post and the confirm.
- Each test asserts the run-log row's door and identity.

## Risks

- Chat messages are untrusted text, so the brief posted back must be escaped (mrkdwn `& < >`, links limited). Reuse the door's existing escaping.
- A compromised chat account linked to the owner can decide. That is the owner's opt-in, and it is recorded in the amended decision.
