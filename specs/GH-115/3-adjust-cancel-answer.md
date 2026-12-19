# Owner adjust, cancel and answer on the CLI and the console

Adds the owner's other decisions: adjust a brief (accept with changed answers, or send it back to triage with a note), cancel an item, and answer a parked run. They are offered on the CLI and the console, owner-only and audited.

## Goal

Besides accept, the owner decides three things about an item. These are the decisions the later MCP and chat changes also offer.
- **Adjust**: accept with answers that differ from the suggested ones, or send the brief back to triage with a note that triage re-drafts against.
- **Cancel**: kill the item's run, or close the item.
- **Answer**: reply to a run's parked questions.
On the CLI and console they are owner-only and the console needs console in the decision doors; answer on MCP and chat keeps today's rules whatever the setting. Every one, made or refused, is audited with its door and identity. On the console each needs the single-use decision nonce from change 2. Order: this is change 3 and comes after changes 1 and 2. Implement as specified in `specs/GH-115/3-adjust-cancel-answer.md`: read that file first and follow its Change, Decisions and Tests.

## Today

- There is no adjust action. A draft brief's `questions` are plain texts (`api/src/steps.ts`). Re-triage with the requester's answers exists for tracker items only: `retriageWithAnswer` in `service/src/intake/triage.ts` adds answered rounds under a fixed heading as data, through the redactor and the mask.
- `kill { key }` cancels an item's active run, on every door (`ACTIONS.kill`). `close { key, reason }` closes only undecided agent-raised items, with `PERSON_CLOSE_REASONS` (`wrong`, `not-worth-it`, `duplicate`, `later`), and blocks their key.
- `answer { key, answers }` answers every open question of a parked run (`service/src/intake/answer.ts`). It refuses with `not-requester` unless the caller's owner is both the item's `requesterId` and the configured owner (`answer.ts:39`), and runs on every door. Every person request stores the configured owner's forge ID as `requesterId` (`intake/request.ts:139`).
- `factory accept` refuses inside an agent session: `AGENT_ENV_MARKERS` (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`) in `cli/src/commands/accept.ts:27`, checked by `typedKeyRefusal`.
- Run-log actors name the door and the identity (`owner:<id>@<door>`, `person:<uuid>@<door>`).

## Change

- **`adjust` action** (`ACTIONS.adjust`, path `/v1/adjust`). Its input is one of two forms:
  - `{ key, mode: 'accept', confirmKey, version, sha256, answers: [{ n, text }], userToken, nonce?, signedInAt? }`. This is an accept, and it runs every accept check of that door, in that door's order: on the CLI as `handleAccept`, on the console as change 2 (door on, typed key, version/sha256/expiry, nonce, proof age, token, verified forge ID == owner). A refusal creates no run. Each `n` names one of the draft's questions, and `text` (masked, at most `STEP_LIMITS.answer`) is the owner's answer. Every question must be answered exactly once (`answers-incomplete` otherwise). The answers are stored with the accept. They reach the run's first step as settled answers through `get_step_input`, the same way parked answers do.
  - `{ key, mode: 'triage', version, note, nonce? }`. `note` is 1 to 2000 characters. The item must be `triaged` on draft `version`. The note goes through the redactor and the mask before it is stored or used, then triage runs again with the note added as one settled round (the draft's questions and the owner's note). That reuses `answersTail` and `runTriage`, and drops the tracker-only condition from `retriageWithAnswer`, reading the request text from the store when the item has no tracker. The output is the item with state `created` (triage running). The new draft is a new version, accepted as usual.
- **`cancel` action** (`ACTIONS.cancel`, path `/v1/cancel`), input `{ key, reason?, nonce? }`:
  - The item has an active run: the run is cancelled as `kill { key }` does it, and the item goes `cancelled`.
  - The item is undecided (`created` or `triaged`), whoever raised it: the item is closed, state `cancelled`, with `reason` (from `PERSON_CLOSE_REASONS`, default `not-worth-it`). Agent-raised items keep their key block. Person items get none.
  - The item is `failed` (its run or its triage failed; no run is active), added in #239: closed the same way, state `cancelled`, with `reason`, so it leaves `needsYou`. Its failed run stays `failed`. An agent item nobody accepted (its triage failed) keeps its key block, as `close` does; a person's item, or one a person accepted, gets none.
  - Anything else (merged, already cancelled): `conflict` with rule `already-decided`.
  - The output is `{ key, state: 'cancelled', runId? }`.
- **`answer`**: unchanged in shape. On the console it also takes `nonce`.
- **Door on.** `adjust`, `cancel` and `answer` on a decision door first check that the door is on (`decisionDoorOn`). A door not in `decisionDoors` is refused with rule `door-off` and nothing changes. `cli` is always on. In this change that applies to the CLI and console only: `answer` on MCP and Slack keeps today's rules whatever the setting, until changes 4 and 5.
- **Owner only.** Then the caller must be the configured owner:
  - CLI: the owner of the CLI API token, as `kill` is today. `adjust` in accept mode also needs the user token, as accept does.
  - Console: a verified owner `userToken` with `signedInAt` at most 8 hours old for every decision, in change 2's order.
  A non-owner is refused with rule `not-owner` and nothing changes. `answer` keeps its existing rules, `not-waiting`, `answers-incomplete` and `not-requester`.
- **Nonce on the console.** Console `adjust`, `cancel` and `answer` are refused with rule `bad-nonce` without a valid, unused nonce from `status { key }` on the console door (change 2). The nonce is bound to `(key, version, sha256, door)` of the latest draft when the item has one. For an item with no draft (a running or parked item), it is bound to `(key, null, null, door)`. Triage-mode adjust checks the nonce's version against `version`; cancel and answer check the key and door, and the version and hash when the nonce holds them.
- **Agent sessions on the CLI.** `factory adjust` (both modes) and `factory cancel` refuse inside an agent session, as `factory accept` does: any `AGENT_ENV_MARKERS` variable set refuses before any call. `factory adjust --answer` also needs a person at a TTY, as accept does.
- **Audit.** Every adjust, cancel and answer, made or refused, writes a run-log row whose actor names the door and the identity. Events:
  - `brief.accepted` for adjust in accept mode, with `answers: n`, the version and sha256, and on the console `signedInAt`.
  - `brief.adjusted { mode: 'triage', version, sha256 }`, with `signedInAt` on the console.
  - `item.cancelled { via: 'run' | 'close', reason? }`.
  - `decision.refused { action, check }` for every refused adjust (both modes), cancel and answer. Only `accept` itself writes `brief.refused`.
  - Answer keeps its `answer` row.
  Console refusals before the token check are recorded as actor `service` with `unverified: true` and the door in the data, as in change 2.
- **Doors.** `adjust` and `cancel` are held by `cli` and `console`. The console door also gains `answer`. MCP and chat get them in changes 4 and 5. The CLI gains `factory adjust <key> --note "<text>"`, `factory adjust <key> --answer <n>=<text>...` (shows the whole brief, asks for the typed key at a TTY as accept does; `--remember <n>[=<sentence>]` keeps that answer, or a sentence of the owner's, in the app's notes: each one, its file and who may read it are shown before the typed key; no other door has it) and `factory cancel <key> [--reason <r>]`.
- Likely files: `api/src/actions.ts`, `api/src/events.ts`, `api/src/client.ts`, `service/src/intake/{accept,triage,answer}.ts`, a new `service/src/intake/adjust.ts` and `service/src/items/cancel.ts`, `service/src/http.ts`, the store (an answers column or rows for the accept), `cli/src/commands/{adjust,cancel}.ts`, `cli/src/program.ts`.

## Decisions

- **Adjust-accept is an accept.** It needs the same typed key and proof, because it starts a run, and it logs as `brief.accepted`.
- **The note travels as a settled round, through the redactor and mask.** It reuses the re-triage path that already frames answers as data. The brief's shape, hash and accept binding stay the same.
- **Cancel picks kill or close from the item's state.** The owner names a single act, and the service works out which existing path applies. Person items get no key block: the block exists to stop agents from re-raising.
- **On the CLI, the API token stands for the owner for cancel, answer and the triage form of adjust.** That matches `kill` today. Asking for a GitHub sign-in to cancel would add friction without adding safety on the owner's own machine. The agent-session refusal keeps an agent in the owner's shell from using that token for these decisions. Assumption: the reviewer can ask for the user token here as well.
- **The owner may answer any parked run.** Under v0.8 the owner can already answer any parked run of a person request through the API token: every person request stores the configured owner as `requesterId` (`request.ts:139`), so `answer.ts:39` passes. An agent item's requester is set at its accept (`accept.ts:252`). The console adds answer with the owner's proof. The requester rule stays for doors that are not decision doors.
- **One refusal event for the new decisions.** `brief.refused` stays accept's own event, with its existing checks. `decision.refused` names the action, so a reader can tell an adjust refusal from a cancel refusal.

## Out of scope

- MCP and chat tools for these actions (changes 4 and 5).
- Partial answers, or re-opening a cancelled item.
- Editing the brief text directly (only answers and a note).

## Acceptance criteria

- Adjust with changed answers records them, each question answered exactly once. Adjust back to triage re-runs triage with the owner's note as input, and the note is redacted and masked before it is stored or used.
- Adjust in accept mode runs every accept check of its door, in that door's order, and creates no run on refusal.
- Cancel stops an active run or closes the item, and answer resumes a run that was parked on questions.
- On the console, with console not in decisionDoors, adjust, cancel and answer are refused door-off and change nothing. Answer on MCP and Slack keeps today's rules whatever the setting.
- On the CLI and console, a non-owner identity is refused not-owner for adjust, cancel and answer, and nothing changes.
- factory adjust (both modes) and factory cancel refuse inside an agent session, as accept does (AGENT_ENV_MARKERS, cli/src/commands/accept.ts:27), before any call to the service.
- Console adjust, cancel and answer are refused bad-nonce without a valid, unused nonce from status {key} on the console door.
- Every adjust, cancel and answer, made or refused, writes a run-log row naming the door and identity. Refusals write decision.refused {action, check}; accepted and adjusted rows carry version, sha256 and, on the console, signedInAt.

## Tests

- `adjust.test.ts`: accept mode stores the answers and the first step's input carries them. A wrong key, stale version, changed hash, missing nonce or stale console proof refuses and creates no run. A missing or repeated answer refuses `answers-incomplete`. Triage mode re-runs triage with the redacted and masked note in the request text, under the settled heading, and makes a new draft version.
- `cancel.test.ts`: a running item cancels the run and the item. A triaged person item closes with no key block. An agent item keeps its block. A merged item gets `already-decided`.
- `answer` tests: an owner answer resumes the parked run. A non-owner on the console is refused.
- Door-off tests: with `console` removed, console adjust, cancel and answer refuse `door-off` and change nothing.
- Each test asserts the run-log row's event, actor door and identity, for success and for refusal.
- CLI command tests with an injected `io` and `env`: each `AGENT_ENV_MARKERS` variable refuses adjust and cancel before any call; typed key at a TTY only, as for accept.

## Risks

- Storing answers with the accept touches `acceptBrief` and the step input. Check that the hash binding still covers the brief exactly as shown, and that the answers are masked.
- Generalising `retriageWithAnswer` beyond tracker items must not reopen the issue #69 backstop or the marker neutralising.
- Cancelling an item whose run is mid-publish depends on kill's existing semantics. Reviewers should read `RunControl`.
