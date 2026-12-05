# AU-2: per-app trackers, status comments, comment follow-ups (agent B, tag `tracker`)

Plan: `docs/poc/plan-autonomy.md` §3, §4.5, §4.6, §6; proposed decision 87 (decision 84's `app:<name>` label accepted).
Coordinator addition (from the owner, 2026-12-05): triage's open questions are posted on the issue, and an answer comment re-triages the item. Status comments lead with plain words and put the technical detail in `<details>`.

## Switches (absent = today's behaviour, X-1)

| Switch | Where | Off | Invalid |
|---|---|---|---|
| `apps.<app>.tracker: issues` | `factory.yaml` | No app tracker. Every call goes to the control tracker unchanged, and the cursor keeps its own format. | Schema enum. `tracker-key-prefix` refuses an app with no usable prefix (or the reserved `ASF`) and two apps on one prefix. |
| `tracker.updates: brief\|detailed` | `service.yaml` `deploy.tracker` | No comment is posted or read, and no answer is read. | Zod enum, so the start is refused. |

Follow-ups are on for an app while either switch covers it.

## Built

- **`items/app-trackers.ts` `routedTracker`.** Routes per key by prefix (`<APP>-n`, from `appTrackerKeyPrefix`).
  - `create`: an app's request goes to its own tracker. Event items always stay in the control tracker. Other requests get `app:<name>` while AU-2 is on.
  - One cursor `at1|<control>|<PREFIX>=<cursor>` (at most 512 characters).
  - A failing app tracker keeps its cursor and never stops the control poll.
  - An app tracker is polled only while its app takes requests.
  - Fails closed: two apps on one prefix, or an app on the control repo, get no app tracker.
  - Wired in `main.ts` and `wiring.ts` (`appTrackerFromDeploy`).
- **Seams.**
  - `Tracker.comment?` / `comments?`, implemented in the GitHub adapter (`createComment` / `listComments`, authors judged by `judgeAuthor`, so any App, ours included, counts as no person).
  - `Forge.prComments?`.
  - Fakes for all three.
- **`items/updates.ts` `postTrackerUpdates`.** Status comments, swept from the log (24 h window).
  - The comments are picked up (including each re-triage), accepted (owner, member, or AU-1's rule index and commit, read loosely), PR opened, needs you, and failed (a fixed line per reason).
  - Each comment leads with the brief's title in plain words. `plainWords` escapes Markdown, breaks `@` mentions and `#` references, and drops links.
  - Details go in a `<details>` block. `detailed` adds the intent and acceptance criteria there.
  - "Picked up" lists triage's open questions.
  - At most once: claimed in `tracker_updates` before the post, and released only on a failed post.
  - Never on gated, event or private items.
- **`items/answers.ts` `pollTriageAnswers`.** For a `triaged` item whose latest draft has questions:
  - It reads the issue's comments since the draft. Only the owner, or the item's requester while a registered member, acts.
  - The answer is claimed once per comment (`tracker_updates` kind `answer`). The item is re-triaged by `intake/triage.ts` `retriageWithAnswer`, with the masked answer appended to the request as data.
  - The claim is released if the step does not start.
- **`items/follow-up.ts`.**
  - `pollFollowUps`: once a PR exists, an owner comment on the issue or PR conversation becomes a follow-up. `createFollowUp` is exported for AU-3.
  - `follow-up-start.ts` `withFollowUpStarts`: the follow-up's run starts from the parent's open PR head (session-head pattern, `scanSessionDiff`), or from the default branch once the parent is merged.
- **Store.**
  - `…02_tracker_updates.sql` and `…03_follow_ups.sql`. A follow-up that has its item is kept, its item is set once, and an item cannot be its own parent.
  - `PgStore.trackerUpdates` port.
- **No new log event.** A follow-up's audit record is its `item_follow_ups` row. A new `LOG_EVENTS` entry would change the `status` output schema, and with it the X-1 snapshot.
- The polls run in `intake/index.ts` `pollsDue` (fenced AU-2).

## Tests (each §4 exclusion is one test)

- `service/src/items/updates.test.ts`:
  - `mayComment`: no issue, gated, event, private.
  - Rendering: plain lead, details block, brief vs detailed, questions.
  - `plainWords`.
  - `actsAsFollowUp`: member, bot, App, App on the owner's behalf, `/` command, empty.
- `service/src/items/app-trackers.test.ts`: 14 tests covering off/X-1, routing, cursor, failure isolation, gating and refs.
- `service/src/items/au2.pg.test.ts` (Postgres):
  - The §6 tracker half end to end: owner issue on the app repo, poll, triage, accept, PR, comments, owner comment, follow-up, start from the PR head, then from the default branch after merge.
  - Comments that do not act: a member's, a bot's, an App's, `/accept`, and one from before the PR.
  - A PR-conversation follow-up.
  - Gated item, retry after a failed post, `request --app`, detailed mode with the control-repo label.
  - Questions and answers: nobody else's comment re-triages; a deferred step gives the answer back; the owner's answer acts.
  - X-1: nothing read or posted, cursor format kept.
- `service/src/items/privacy.test.ts`: a comment is refused on a public tracker beside a private app.
- `store/src/tracker-updates.test.ts` (6 tests).
- `spec/src/app-tracker.test.ts` (5 tests).
- `tracker-github/src/mapping.test.ts`: comments parsing and authorship.
- The store migration-list tests were extended additively.

## Open owner calls (safe default built)

1. **Questions on public repos.** §4.6 posts the brief's body only in `detailed`. The owner's addition posts triage's open questions in both modes, so non-engineers can answer them. Default built: questions are posted. Say if `brief` should hide them.
2. **Who may answer.** The owner, or the item's requester while a registered member. Matched by forge ID, not login, the same as every other author check. Another member cannot answer someone else's item.
3. **A re-triage that fails.** The item stays `triaged` with its earlier draft, and the answer's claim is kept (it is not retried).
4. **Plain-words lead.** It comes from the brief's title. The intent is longer and stays in the Details block, `detailed` only.
5. **App tracker key prefix.** It is derived from the app name, with no `keyPrefix` override.
6. **"Needs you" for a review wait.** This may be noise when auto-merge follows (AU-1/AU-4).
7. **First switch-on.** Status comments are posted for the last 24 h of events.
8. **The App needs the Issues permission on app repos.** Inline review-thread comments are not read.
9. **A follow-up's PR includes the parent's commits** while the parent PR is open (the hand-over pattern).
10. **AU-1 integration.**
    - Set `origin: follow-up` when `trackerUpdates.followUpOf(id)` is non-null.
    - A rule-accept path that bypasses `ctx.handover` must call `followUpStart`.
    - `/` comments are left to AU-1.
11. **A follow-up log event.** Showing a follow-up's parent in `factory status` needs one, and adding one changes the X-1 snapshot. That is the owner's call; it is held for now.
12. **inv-72.** The routing tracker forwards `rawText` with `.call` (a pure forward, like `privateTracker`'s `bind`). `items/text.ts` stays the only reader.

## Gate

The machine is shared with the other AU agents. The load average was about 30, and their e2e worlds use the same fixed ports (20500 and up).

| Step | Result |
|---|---|
| `pnpm run check` (build, Biome, lint-sh, depcruise, licence) | Green |
| Kit, `node --test '../packs/kit/test/*.test.mjs'` | 118 pass, 2 skipped, 0 fail |
| Store (dev-pg) | 31 files, 503 tests, all pass |
| Service `src/items/` + `src/intake/` + `wiring.test.ts` (dev-pg) | 17 files, 256 tests, all pass |
| Spec `app-tracker.test.ts` | 5 pass |
| tracker-github `mapping.test.ts` | 15 pass |
| Full suite (dev-pg), first run | 10193 passed, 76 failed, 41 skipped |
| Seat e2e (`ASF_E2E_ROUTE=seat`, project `@asf/e2e`) | 165 passed, 41 failed, 2 skipped |
| Seat e2e, its 28 failed files rerun with one worker | 43 passed, 20 failed |

**Full suite, first run.** 12 failures were mine, and all are fixed:
- 5 store migration-count tests (`LATER_MIGRATIONS`, now `+ 2`, additive);
- the X-1 snapshot (the `item.follow_up` log event changed `status`'s output schema, so it was removed);
- `wiring.test.ts` (the hand-over is now wrapped only when `deploy.tracker` is set).

**Every remaining failure** in the full suite and in the seat e2e is `TestTimeoutError` (5000 ms) or `EADDRINUSE` on the shared e2e ports, or one digest age line that ticked a minute. They are in files AU-2 does not touch (seat-box, proxy, replay, ask, schedule, fast lane, alerts, Presidio). The set changes from run to run. `x1-default-install` passes.

**Not confirmed green here.** The full suite and the seat e2e. Rerun them on an idle machine before merge.
