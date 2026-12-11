# Owner adjust, cancel and answer on the CLI and the console

Adds the owner's other decisions: adjust a brief (accept with changed answers, or send it back to triage with a note), cancel an item, and answer a parked run. They are offered on the CLI and the console, owner-only and audited.

## Goal

Besides accept, the owner decides three things about an item. These are the decisions the later MCP and chat changes also offer.
- **Adjust**: accept with answers that differ from the suggested ones, or send the brief back to triage with a note that triage re-drafts against.
- **Cancel**: kill the item's run, or close the item.
- **Answer**: reply to a run's parked questions.

## Today

- There is no adjust action. A draft brief's `questions` are plain texts (`api/src/steps.ts`). Re-triage with the requester's answers exists for tracker items only: `retriageWithAnswer` in `service/src/intake/triage.ts` adds answered rounds under a fixed heading as data, through the redactor and the mask.
- `kill { key }` cancels an item's active run, on every door (`ACTIONS.kill`). `close { key, reason }` closes only undecided agent-raised items, with `PERSON_CLOSE_REASONS` (`wrong`, `not-worth-it`, `duplicate`, `later`), and blocks their key.
- `answer { key, answers }` answers every open question of a parked run (`service/src/intake/answer.ts`). It is open to the requester only (`not-requester`) and runs on every door.
- Run-log actors name the door and the identity (`owner:<id>@<door>`, `person:<uuid>@<door>`).

## Change

- **`adjust` action** (`ACTIONS.adjust`, path `/v1/adjust`). Its input is one of two forms:
  - `{ key, mode: 'accept', confirmKey, version, sha256, answers: [{ n, text }], userToken, signedInAt? }`. This is an accept, with the same checks as `handleAccept` on that door: typed key, owner, version and hash, expiry, the user token, and on the console the 8-hour proof. Each `n` names one of the draft's questions, and `text` (masked, at most `STEP_LIMITS.answer`) is the owner's answer. Every question must be answered at most once (`answers-incomplete` otherwise). The answers are stored with the accept. They reach the run's first step as settled answers through `get_step_input`, the same way parked answers do, and the `brief.accepted` row records that answers were given and how many.
  - `{ key, mode: 'triage', version, note }`. `note` is 1 to 2000 characters. The item must be `triaged` on draft `version`. The note goes through the redactor and the mask, then triage runs again with the note added as one settled round (the draft's questions and the owner's note). That reuses `answersTail` and `runTriage`, and drops the tracker-only condition from `retriageWithAnswer`, reading the request text from the store when the item has no tracker. The output is the item with state `created` (triage running). The new draft is a new version, accepted as usual.
- **`cancel` action** (`ACTIONS.cancel`, path `/v1/cancel`), input `{ key, reason? }`:
  - The item has an active run: the run is cancelled as `kill { key }` does it, and the item goes `cancelled`.
  - The item is undecided (`created` or `triaged`), whoever raised it: the item is closed, state `cancelled`, with `reason` (from `PERSON_CLOSE_REASONS`, default `not-worth-it`). Agent-raised items keep their key block. Person items get none.
  - Anything else (merged, failed, already cancelled): `conflict` with rule `already-decided`.
  - The output is `{ key, state: 'cancelled', runId? }`.
- **`answer`**: unchanged in shape. On a decision door it also requires the owner (below).
- **Owner only, on enabled doors.** `adjust`, `cancel` and `answer` on the CLI and console doors are decisions. Each one first checks that the door is on (`decisionDoorOn`, rule `door-off`). Then it checks that the caller is the configured owner:
  - CLI: the owner of the CLI API token, as `kill` is today. `adjust` in accept mode also needs the user token, as accept does.
  - Console: a verified owner `userToken` with `signedInAt` at most 8 hours old for every decision.
  A non-owner is refused with rule `not-owner` and nothing changes. `answer` keeps its existing rules, `not-waiting` and `answers-incomplete`; the owner may answer any item's parked run.
- **Audit.** Every adjust, cancel and answer, made or refused, writes a run-log row whose actor names the door and the identity. Add events `brief.adjusted { mode, answers?: n }`, `item.cancelled { via: 'run' | 'close', reason? }` and `decision.refused { action, check }`, or extend the existing rows if a reviewer prefers. Answer keeps its `answer` row.
- **Doors.** `adjust` and `cancel` are held by `cli` and `console`. The console door also gains `answer`. MCP and chat get them in changes 4 and 5. The CLI gains `factory adjust <key> --note "<text>"`, `factory adjust <key> --answer <n>=<text>...` (shows the whole brief, asks for the typed key at a TTY as accept does) and `factory cancel <key> [--reason <r>]`.
- Likely files: `api/src/actions.ts`, `api/src/events.ts`, `api/src/client.ts`, `service/src/intake/{accept,triage,answer}.ts`, a new `service/src/intake/adjust.ts` and `service/src/items/cancel.ts`, `service/src/http.ts`, the store (an answers column or rows for the accept), `cli/src/commands/{adjust,cancel}.ts`, `cli/src/program.ts`.

## Decisions

- **Adjust-accept is an accept.** It needs the same typed key and proof, because it starts a run.
- **The note travels as a settled round, through the redactor and mask.** It reuses the re-triage path that already frames answers as data. The brief's shape, hash and accept binding stay the same.
- **Cancel picks kill or close from the item's state.** The owner names a single act, and the service works out which existing path applies. Person items get no key block: the block exists to stop agents from re-raising.
- **On the CLI, the API token stands for the owner for cancel, answer and the triage form of adjust.** That matches `kill` today. Asking for a GitHub sign-in to cancel would add friction without adding safety on the owner's own machine. Assumption: the reviewer can ask for the token here as well.
- **The owner may answer any parked run.** The brief makes answer an owner decision. The requester rule stays for doors that are not decision doors.

## Out of scope

- MCP and chat tools for these actions (changes 4 and 5).
- Partial answers, or re-opening a cancelled item.
- Editing the brief text directly (only answers and a note).

## Acceptance criteria

- Adjust with changed answers records those answers. Adjust back to triage re-runs triage with the owner's note as input.
- Cancel stops an active run or closes the item, and answer resumes a run that was parked on questions.
- On the CLI and console, a non-owner identity is refused for adjust, cancel and answer, and nothing changes.
- Every adjust, cancel and answer, accepted or refused, writes a run-log entry that names the door and the identity.

## Tests

- `adjust.test.ts`: accept mode stores the answers and the first step's input carries them. A wrong key, stale version, changed hash or stale console proof refuses and creates no run. Triage mode re-runs triage with the masked note in the request text, under the settled heading, and makes a new draft version.
- `cancel.test.ts`: a running item cancels the run and the item. A triaged person item closes with no key block. An agent item keeps its block. A merged item gets `already-decided`.
- `answer` tests: an owner answer resumes the parked run. A non-owner on the console is refused.
- Each test asserts the run-log row's actor door and identity, for success and for refusal.
- CLI command tests with an injected `io` (typed key at a TTY only, as for accept).

## Risks

- Storing answers with the accept touches `acceptBrief` and the step input. Check that the hash binding still covers the brief exactly as shown, and that the answers are masked.
- Generalising `retriageWithAnswer` beyond tracker items must not reopen the issue #69 backstop or the marker neutralising.
- Cancelling an item whose run is mid-publish depends on kill's existing semantics. Reviewers should read `RunControl`.
