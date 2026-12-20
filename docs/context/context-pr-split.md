# Context pull request split (spec)

Status: draft 2 for owner review, 2026-12-20, revised after two reviews. Nothing here is built.
Code was read at `origin/main` `4363be01` and checked again at `e1e409af` (#241, now merged). PR #242 is open at `b4510e34`, built on that main. Paths are under `core/packages/` unless they start with `docs/` or `packs/`. Line numbers into #242 are given only where they were read at `b4510e34`.
Decision this spec works out (as given in the task brief, 2026-12-20): "Split it out".

## 1. Problem

- A run's pull request carries its code and its context edits together:
  - the service's notes, `context/recent/<date>-<key>.md` and `context/decisions/<key>-<n>.md`, are added to the run's own tree at publish (`service/src/publish/memory.ts:350-431`, called from `publish/publisher.ts:563`);
  - an agent's own `AGENTS.md` or `context/**` edits ride along and are only named in the body (`publisher.ts:608-616`).
- `context/**` and `AGENTS.md` are never-auto-merge paths (`api/src/paths.ts:109-110`). The tier rule has no exception for the service's notes (`service/src/gates/tier.ts:63-69`, `:104`). So a run that learned one line is full review, whatever its code is.
- The next plan reads notes only from the head of the protected branch (`service/src/notes/index.ts:150-152`). A note in an open pull request is never read. Learned hints wait for a person and expire 30 days after the accept (`api/src/states.ts:436`, `memory.ts:413-415`).
- #242 lets the factory merge context pull requests alone, but only the curator's. Its body says: "Recent and decision notes still follow their run's merge".

## 2. Scope of v1, and the setting

**v1 splits only the service's own notes.** These are the reserved names (`isReservedNotePath`, `api/src/paths.ts:558-562`): the recent note and the numbered decision notes. An agent's own `AGENTS.md` and `context/**` edits stay in the code pull request, reviewed there as today. Reasons:
- a context pull request then holds only bytes the service wrote, masked and escaped, so the factory may merge it alone whenever a person decided the code merge (3.4);
- the owner keeps seeing an agent's rule edits while reviewing the code;
- no wider put-back is needed, and a later step of the run still sees the agent's earlier edits.

**The setting.** One switch (recommended, owner question 3): #241's `policy.spec.context.autoMerge` / `x-asf.policy.context.autoMerge`, read by `contextAutoMergeOn` (#242 `service/src/context/merge.ts:83`). No install can rely on a curator-only meaning yet, because the setting does nothing until #242 merges.

**An install that never turned it on** behaves exactly as today:
- the run's pull request has the same tree, commit, title and body, byte for byte. No second branch, no second pull request, no new log row;
- the split modules are loaded by a dynamic import, as the curator's is (`service/src/run/worker.ts:423-425`, inv-X-2). They load only when the setting is on, or when the store holds a run with an unfinished `context.held` row.

**Turned off after it was on:** no new run is split and the factory merges no context pull request. Branches already held still open as pull requests after their code merges, and a person merges them. No kept decision is left on a branch without a pull request.

## 3. Setting on

### 3.1 What is split

The split is decided **once per run, at its first publish**, and stored as a `context.split_decided` row `{split, reason}`. Every later publish of the run (fix, conflict fix) follows that row, whatever the setting, the app's `reviews` mark or the branch rules say by then. The rules read (`forge.branchRules`) can fail. A failed read means no split.

In a split run, at every publish:

| Goes to the context branch | Stays in the code pull request |
|---|---|
| The service's notes: the recent note, decision notes, and the removal of recent notes past 30 days (`memory.ts:384-417`) | Everything else, including an agent's own `AGENTS.md` and `context/**` edits |

- The put-back rule does not change. An agent's write to a reserved name is still discarded, never moved to the context branch (`mine`, `publisher.ts:430-436`: reserved, not denied, no `.git` segment, inside the run's app).
- The code tree gets no note. `withNotes` is not run on it.
- An undo or take-back publish is not split: it is exactly the tree its owner accepted (`publisher.ts:306`, `:424-425`).
- The code pull request's body keeps its "It will remember" section and changes in three ways:
  - it shows the **full text of each note** as it stands on the context branch, masked and fenced: the title, the Asked, Answer and Assumed lines of a private app's note, and the learned lines. Today the body shows only learned lines and kept decisions (`publish/message.ts:128-141`), and the rest is visible only in the diff;
  - "You asked to keep this when the change is merged" becomes "... in a second pull request after this one merges";
  - if the notes could not be held (3.2), the section is left out and nothing is promised.
- This changes a documented rule only for the service's notes. A corrected run's own lesson still lands "in the same pull request" (`docs/context/README.md:57-62`).

### 3.2 Where the notes wait

- Branch: `factory/context-run/<key>-<run id>`, one per run.
  - It is inside `factory/**`, the only space the App may push to (`api/src/paths.ts:729-730`, `seams/src/types.ts:528-532`).
  - It must not start with `factory/context-review/`. The curator counts every open pull request under that prefix as its own (`CURATOR_BRANCH_PREFIX`, #242 `service/src/context/branch.ts:6`).
- **The context tree.** The first commit's parent is the run's start commit (`run.appCommit`, `publisher.ts:548`). A later publish adds one fast-forward commit on the previous context head. So its diff against the default branch is notes only, even after the code is squash-merged.
- **The notes are placed against the context branch, not the code branch.** `withNotes` takes `classifyParent` of the context head (the start commit for the first publish) as its parent view, and `touched` and `place.start` read that branch (`memory.ts:326-333`, `:389-407`). This keeps today's rules: a note is written once, a later step adds its learned lines once, and nothing is rewritten on a fix. A path this step did not change keeps the earlier commit's bytes.
- **The same publish checks.** The context tree passes the publisher's `check()` against its own parent before its push: the hidden-text scan of added lines, the secrets scan, the deny list, the outside-app refusal and the file kinds (`publisher.ts:455-525`). A note a check refuses is left out and the others are tried again, as today (`publisher.ts:560-586`).
- **The body reads the context tree.** `kept`, `remembers`, `learned` and the stored `remember: {kept, lost}` are read from the context tree, not from `exp.tree` (`publisher.ts:590-619`). Otherwise every kept decision would be reported as lost.
- **Order of one publish:**
  1. build the code commit and the context commit locally;
  2. write the `context.held` row: `{branch, headSha, codeHeadSha}`;
  3. push the context branch (`expectHead`: the previous held head, or none);
  4. push the code branch and open or update its pull request.
  - A publish that changes no note still writes a `context.held` row with the same `headSha` and the new `codeHeadSha`.
  - A failed context push does not fail the code publish, as a note never stops its change today (`memory.ts:11-12`). The notes are left out, the body section is removed, and one `context.held_lost` row is written.
  - A context branch pushed before its code is inert: nothing opens it until the code merges.
- **Recovery.** A redone step reads the branch head:
  - absent, or equal to the held head before the latest row (a crash between the row and the push): it pushes again;
  - equal to the latest `context.held` row, with the same tree it would build: it adopts it;
  - anything else: it fails closed. One `context.held_lost` row, the factory never opens or merges that branch, and a person may. #242 needed the same kind of rule for recorded heads in recovery.
- `context.held_lost` ends the split for the whole run, including notes an earlier publish held. The body section is removed and the owner is told (3.7). It is not recovered piecemeal.
- The content is held in git, not in the store, so no migration is needed.

### 3.3 When the pull request opens: after the code pull request merges

| Option | For | Against |
|---|---|---|
| **A. After the code pull request merges (recommended)** | Context never lands for code that did not. One open pull request per run during review, as today | Hints reach the next plan only after the code merges |
| B. At publish, merged at once | Hints are read sooner | A learned line describes code that may never merge or may change in review |
| C. Opened at publish, merged after the code merges | The owner sees it early | Two open pull requests per run, CI runs twice, and it invites a merge in the wrong order |

Decision: **A**.

- **Candidates come from the store**, not from a branch listing: runs with a `context.held` row, no `context.split`, `context.split_ended` or `context.held_lost` row, ended in the last 30 days (after that the recent note has expired and the stored answers are gone, `states.ts:436`). The pass runs from the review module's tick at most once every 5 minutes and reads one branch head per candidate.
- **"The code merged" has two sources:**
  - the stored fact: the run is `done` with a merged item. Every merge by the service, and a hand merge of a waiting run, ends in `recordMerged` (`service/src/review/merge.ts:155`, `review/poller.ts:102-110`);
  - for a run that ended failed, expired or killed, one `closedPRs(repo, run.branch)` read, capped and cached as `service/src/intake/failed-pr-merged.ts` does. A person can merge such a pull request by hand, and today its notes land with that merge.
- **Open conditions, all of them:** the code is merged; the item is not taken back (`mergedUndos`, `service/src/run/history.ts:49`); the branch head equals the latest `context.held` `headSha`; the run has no context pull request yet, open or closed.
- Then it opens one (`openOrUpdatePR`) and writes a `context.split` row: `{branch, headSha, pr, codePr, notes}`. A failed open is tried again on a later tick.
- Nothing learned and nothing kept means no branch, so nothing opens.

### 3.4 Who merges it

**The rule (owner question 2).** The factory merges a run's context pull request alone only when a person decided the code merge:
- the run has **no merged `merge.auto` row**: the code was merged on a person's approval of the head, or by hand. A merge by the auto-merge switch ends in `recordMerged` too, with `basis.by === 'auto'` (`review/merge.ts:155-161`), and after 3.9 such a code pull request can be a candidate for the switch. Without this rule, an agent's learned lines could reach the next plan with no person ever seeing them;
- the merged head equals the latest `context.held` `codeHeadSha`. The poller records a merge before it compares heads (`review/poller.ts:102-110`, `:122`), so a hand merge at an older head must not release notes written for a later step;
- the item is not taken back.

If any of the three fails, the pull request stays open for a person, and the factory never merges it.

Then #242's guard applies, carried over unchanged (#242 `context/merge.ts`): open, from this repo and not a fork, onto the default branch; none of `.factory/**`, `.github/**` or `CODEOWNERS`; checks all finished and green; decision 75 and the branch rules (`:256`), no App bypass; mergeable; the head read again last; pause and kill read under the lock.

New work, because #242's guard is shaped for the curator:

| #242 as written | Needed for a run's context pull request |
|---|---|
| `publishedBy` wants a `schedule` run of `core:context-review` (`:165`) | Provenance is the run's own rows: the head equals its latest `context.held`, the number equals its `context.split` |
| Paths pass `contextRefusal`; one file, at most 20 changed lines (`:150`) | Every changed path is a reserved note. At most 6 added files and 80 added lines. Deletions only of whole recent notes past their 30 days |
| Reached only inside a curator run | Tried from the pass of 3.3 |
| `mergeContextPr` writes a `merge.auto` row with `workItemId: null` and `agent: core:context-review` (#242 `review/merge.ts:228-254`, `api/src/events.ts:916`) | A new event, `context.merged` (3.8). `merge-site.test.ts` gains the one new caller |

### 3.5 Review rules: must the repo be review-optional?

What GitHub allows (docs.github.com, read 2026-12-20, not checked against the owner's account):
- A ruleset's pull request rule has no "only for these paths" condition. A bypass covers a whole ruleset and cannot be limited to context paths. The factory refuses any App bypass (`service/src/gates/ci-check.ts:34`, `:179`).
- Rulesets on a private repository need a paid plan. On GitHub Free they exist only for public repositories.

So:
- **v1: a run is split only for an app marked `reviews: optional` whose rules hold (decision 75), as in #242.** On any other repo the run publishes one pull request as with the setting off, and the `context.split_decided` row says `split: false` with the reason. A split there would give the owner two pull requests to approve and merge nothing sooner.
- **A private repo on GitHub Free cannot hold decision 75's rules.** `relaxedRulesHold` needs a required pull request and at least one required check (`ci-check.ts:150-158`). Nothing merges alone there: not this, not #242, not the auto-merge switch. So a private repo needs a paid plan for as long as it is private. The account's plan could not be read from the API here.
- The split helps only apps marked `reviews: optional`. Which apps get that mark is owner question 1.
- On a review-optional repo GitHub does not hold the code pull request back. It waits because the service merges only on the owner's approval of the head (`review/merge.ts:1-2`, `:81-82`) or under the auto-merge switch.
- A narrower rule (code owners for everything except the notes) is out of scope and needs a spike first.

### 3.6 Code pull request closed, or taken back

- **Closed unmerged** (`review/poller.ts:116-119`): no context pull request opens. The branch stays and nothing reads it.
- **Taken back before the context pull request opened:** it never opens (3.3).
- **Taken back while it is open:** the service closes it (`closePR`, `seams/src/types.ts:577-583`) and writes `context.split_ended`, reason `taken-back`. `closePR` is optional on the seam. Without it the pull request stays open, the guard refuses it as `taken-back`, and a person closes it.
- **Taken back after the notes merged:** the notes stay. Today the take-back reverts them with the squash commit, so this is a behaviour change.
  - Decision notes are the owner's answers and do not depend on the code.
  - The recent note stays until its 30 days end, so a plan can read hints about reverted code. Removing it earlier is a follow-up: a take-back publish must stay exactly the accepted tree (`publisher.ts:306`).
- A go-back to an earlier version follows the same three rules wherever the store marks the item as undone.
- **The context pull request closed by a person:** it is declined, never reopened, and `context.split_ended` says so.

### 3.7 Caps, rate limits, and notes that wait

- One context branch and at most one context pull request per run. `openOrUpdatePR` updates an open one, so a retry does not duplicate it.
- Note names carry the item key, so two runs' notes do not collide.
- Per repo: at most 3 open run-context pull requests **that the factory may merge**. One that waits for a person (3.4) does not count, so it cannot block later notes. Those are not capped: there is at most one per merged run, and each gets the needs-you line below.
- Per app: at most one factory merge of a context pull request every 10 minutes.
- One merge attempt per pull request every 5 minutes at most. After 7 days of refusals the attempts stop and it waits for a person.
- **A context pull request open for more than 3 days gets one needs-you line**, and the digest lists it. So does a `context.held_lost` row. Today the owner's kept decisions merge with the code in one step, and after the split they must not wait unseen.
- Forge cost: one branch-head read per candidate, and about 7 reads and one merge per attempt.
- It takes no lane slot: `maxOpenPRs` counts running and waiting runs only (`run/checks.ts:164-171`, `:260-264`).
- Follow-up: delete merged and closed context branches. The forge seam has no branch delete. Because candidates come from the store, old branches cost nothing per tick.

### 3.8 Audit rows and status

| Row | When | Data |
|---|---|---|
| `context.split_decided` | The run's first publish | `split`, `reason` |
| `context.held` | Each publish of a split run | `branch`, `headSha`, `codeHeadSha` |
| `context.held_lost` | A failed context push, or a head recovery cannot adopt | `reason` |
| `context.split` | The context pull request is opened | `branch`, `headSha`, `pr`, `codePr`, `notes` |
| `context.merged` | The factory merged it | `pr`, `codePr`, `mergeSha`, `setting` |
| `context.split_ended` | Declined, taken back, expired after 7 days, or merged by a person | `reason` |

- **`context.merged` is a new event, not a `merge.auto` row.** A build run has a work item, and three readers take any `merge.auto` row with an item as the switch merging the code: the digest's auto-merge list (#242 `observe/digest-merge-auto.ts:31-39`), the effort count (`observe/digest-build.ts:321`, which would drop the owner's approval from a request they approved), and the handover (`items/updates.ts:532`). #242 is safe only because a curator run has no item.
- **Status.** `run/status.ts:314-327` says "remembered" as soon as the item is merged. For a split run it says so only after `context.merged` or a person's merge. Before that it says the notes are waiting (a new `REMEMBER_STATES` value, `api/src/notes.ts:114`), and after a decline, a take-back or a loss it says "not-merged".
- Refusals are service log lines by code only, as in #242. An install that never turned the setting on writes none of these rows.

### 3.9 Side effect on the code pull request's tier

Today a note in the diff forces full review (`tier.ts:104`). After the split the code pull request no longer has that reason. Where `mergeTiers.autoMerge` is switched on, a low-risk code pull request that waited only because of its note can now merge by that switch. Its notes then wait for a person (3.4), so nothing an agent wrote lands unseen. A run in which the agent edited `AGENTS.md` or `context/**` itself is still full review, because those edits stay in the code pull request (section 2). This is part of owner question 3.

## 4. The curator's schedule, as code

The curator runs only when a schedule automation exists. No install gets one by default: `factory init` writes only the `development` and `attended` automations (`cli/src/commands/init.ts:207-226`).

- **v1 changes no code here.** `factory init` gets no new question: a schedule does nothing unless the setting and a review-optional repo are also in place. The docs work package documents the one file.
- **OFS tree:** add `.factory/automations/context-review/automation.md` with a `schedule` / `cron_fired` trigger, `stage: context-review` and `x-asf: {lane: scan, maxOpenPRs: 1}` (`docs/factory-as-code/examples/startup/.factory/automations/context-review/automation.md:1-13`). Add `schedule` to the app's `triggers` (`docs/getting-started/07-optional-modules.md:356`).
- **Limits:** cron has 5 fields, UTC, at most once an hour, at most 16 enabled schedules (`docs/factory-as-code/README.md:430-435`).
- It is a `.factory/**` file, so a person merges it, and it takes effect after a restart.
- **Cadence:** #242 merges a curator pull request at the curator's next firing. Recommended with the setting on: daily, `41 4 * * *`.

## 5. X-1 and the OFS rule

- **X-1** (`e2e/src/x1-default-install.test.ts`) records the served actions, schemas, loop modules and pack text of a default install.
  - No new loop module, no new action, no new route.
  - New log events and one new status value add enum values to served output schemas. Which hashes move is not verified. The work package that adds them re-records the snapshot **in the same pull request**, for those outputs only, on the owner's yes (owner question 4). #241 did the same for the `config` output (merged as `e1e409af`: "Re-recorded for that output only, on the owner's yes (2026-12-20)").
- **OFS only.** `@asf/spec` "stays byte-for-byte unchanged" until WP9 (`docs/poc/plan-ofs.md:1566`). #241 changed 9 files under `spec/**` and is merged, so that exception is made. This spec changes no file under `spec/`. A later knob (the caps, the spacing) goes under `x-asf` in `factory/schemas/**` only.

## 6. Work packages

Each is one small pull request. "Full" and "standard" are the review levels in `core/OWNERS`. Nothing changes for an owner until WP5.

| WP | Change | Paths | Review |
|---|---|---|---|
| 0 | #242 merged (#241 is merged) | | |
| 1 | The six log events of 3.8, the new remember state, `CONTEXT_RUN_BRANCH_PREFIX`, the cap constants. Any served value the needs-you and digest lines of 3.7 need. The X-1 re-record for the moved output hashes, in this pull request, so X-1 moves once | `api/**`, `e2e/**` | full |
| 2 | Off-state baseline: a snapshot test on main that fixes the tree SHA, commit message, title, body and log rows of a fixture run with a recent note, a decision note and an agent's `AGENTS.md` edit | `service/src/publish/**` (test only) | full |
| 3 | `OWNERS` rows for `service/src/context/**`, `observe/**` and `recovery/**` (none has a row today), alone | `core/OWNERS` | full |
| 4 | Open after merge: the store-driven pass, the open, the 3-open cap, the take-back close, status, the needs-you and digest lines. A person merges. Inert until WP5 | `service/src/context/**`, `review/**`, `run/status.ts`, `observe/**` | full (`run/**`) |
| 5 | The split at publish: the per-run decision, the context commit and its checks, the push order and recovery, the body. This turns the split on | `service/src/publish/**`, `recovery/**` | full |
| 6 | The factory merge: the rule of 3.4, the guard, the caps and spacing, `context.merged` | `service/src/context/**`, `review/merge.ts`, `merge-site.test.ts` | standard, after WP3 |
| 7 | Docs (`docs/context/README.md:57-62`, `docs/factory-as-code/README.md`, `07-optional-modules.md` with the curator's schedule file) and an e2e for the whole loop | `docs/**`, `e2e/**` | standard |

No change to `seams/**`, `store/migrations/**`, any schema or `service/src/context.ts` is planned. If a work package needs a forge call that is missing, that becomes its own full-review pull request first.

## 7. Acceptance criteria

Time-based rules are tested with a fake clock.

1. Off: the fixture run of WP2 gives the recorded tree SHA, commit message, title, body and log rows.
2. Off, never turned on: a module-load spy sees no import of the split modules (inv-X-2), and the split pass makes no forge call.
3. On, review-optional repo: the code pull request's changed files include no reserved note. An agent's `AGENTS.md` edit is in the code pull request and the code pull request is full review.
4. On: an agent's write to a reserved name is discarded and is on neither branch.
5. On: a secret or hidden text in a note is refused by the checks on the context tree. That note is left out and the code publish goes on.
6. On: the code pull request's body shows the full note text, and `remember.kept` counts the decisions on the context branch.
7. Two publishes of one run (build, then fix): the context branch gains one fast-forward commit, the note is not rewritten, and a later step's learned lines are added once. A public app's note on the context branch is the cut one.
8. The split is decided once: a setting, `reviews` mark or rules change after the first publish does not change the run. A failed rules read gives one pull request and `split: false`.
9. Before the code merges: the context branch exists, no context pull request is open, and a plan for the same app receives none of the run's notes.
10. After the code merge: one context pull request is open from `factory/context-run/<key>-<run id>`, its diff holds reserved notes only, and a `context.split` row is stored. An open that fails once succeeds on a later tick.
11. A failed run whose pull request a person merges still opens its context pull request.
12. Code approved by a person, green checks, decision 75's rules: the factory merges the notes and writes one `context.merged` row. The next triage of the app receives the recent note. The digest's auto-merge list, the effort count and the handover are unchanged by that row.
13. **Code merged by the auto-merge switch: the context pull request opens and the factory does not merge it.**
14. Code merged by hand at a head other than `codeHeadSha`: the factory does not merge the notes.
15. One test per refusal: a fork, another base, a path that is not a reserved note, `.github/**`, `.factory/**`, `CODEOWNERS`, over 6 files, over 80 lines, red checks, no checks, a conflict, a moved head, a head that differs from the `context.held` row, a pause, App bypass, reviews required, taken back.
16. Reviews-required repo: one pull request, equal to the off baseline but for the `context.split_decided` row.
17. Code pull request closed unmerged: no context pull request opens.
18. Take-back before the open: none opens. Take-back while open: it is closed, or with no `closePR` it stays open and is refused. Take-back after the notes merged: the notes stay, as 3.6 states.
19. A context pull request closed by a person is never reopened.
20. A fourth factory-mergeable context pull request does not open while three are open. One that waits for a person does not count.
21. The 5-minute attempt limit, the 10-minute spacing per app and the 7-day stop each hold.
22. Status says waiting, then remembered, or not-merged, in the held, open, merged, declined and lost states.
23. A crash between the `context.held` row and the push, and between the two pushes: the redo adopts or fails closed with `context.held_lost`. The code publish still completes.
24. Setting turned off with a branch held: its pull request still opens after the code merge, and the factory does not merge it.
25. A context pull request open for more than 3 days gives one needs-you line.
26. X-1 passes with only the re-recorded output-schema hashes changed.

## 8. Risks

| Risk | Handling |
|---|---|
| An agent's learned lines reach the next plan with no person seeing them | The factory merges the notes alone only when a person decided the code merge (3.4). The body shows the full note text (3.1). Criterion 13 |
| An agent's instruction edits merge with no person | Not split in v1: they stay in the code pull request, full review (section 2) |
| A private repo loses its rulesets if the paid plan ends, and then nothing merges alone | The guard fails closed (`branch-rules`); the notes wait for a person and get the needs-you line |
| Context pull requests that wait for a person are not capped | At most one per merged run, each with a needs-you line (3.7) |
| No app is marked `reviews: optional`, so the split never runs | Owner question 1, before building |
| Code pull requests become eligible for the auto-merge switch (3.9) | Owner question 3; named in the release note |
| Kept decisions wait on a branch or an open pull request unseen | Held branches open even after a switch-off; the needs-you line after 3 days; `context.held_lost` is reported (3.7) |
| CI does not run on a Markdown-only pull request (path filters), so checks are never green | Documented; it waits for a person and gets the needs-you line. No bypass |
| The repo's required checks include a status only a run's head gets. Not verified here | WP6 reads `requiredChecks` first; such a pull request waits for a person |
| Every merged run adds one CI run and one commit on the default branch | The spacing and caps of 3.7 |
| A take-back leaves the recent note for up to 30 days | Stated in 3.6; follow-up |
| Context branches pile up | No cost per tick (3.3). Follow-up: a sweep, once the forge seam can delete a branch |
| `publish/**` is ring 0 and the publisher is large | WP5 is one pull request, after the baseline test of WP2 |
| #242 changes before it merges | WP1 starts only after WP0 |

## 9. Owner questions

1. **Which apps should get this?** The split runs only for an app marked `reviews: optional` with decision 75's rules, and a private repo keeps those rules only on a paid GitHub plan. Recommended: start with the apps already marked `reviews: optional`, keep the paid plan while any of them is private, and leave reviews-required apps on one pull request as today.
2. **May the factory merge a run's notes alone when the auto-merge switch merged the code?** Recommended: no. The factory merges notes alone only after a person approved or merged the code. Otherwise an agent's learned lines could reach the next plan with no person seeing them.
3. **One switch for the curator merge, the notes split and the tier change of 3.9, or a second switch for the split?** Recommended: one. Fewer settings, and nobody uses the setting yet. The cost: turning it on for the curator also lets a low-risk code pull request merge by the auto-merge switch, if you turned that on.
4. **X-1: yes to re-record the output hashes that the new log events move, in WP1's own pull request?** Recommended: yes, for those outputs only, as you did for #241.

## 10. Review findings not applied

| Finding | Why |
|---|---|
| Split an agent's own `AGENTS.md` and `context/**` edits too (draft 1) | Dropped for v1 (section 2). So the wider put-back, the mixed pull request and the `contextRefusal` split rule are gone |
| Owner question on #241's `@asf/spec` change | #241 is merged. The exception is made |
| Code push first, then the context push | Context first (3.2): a context branch with no code is inert, while code without its notes breaks the body's promise |
| Have the take-back delete the run's recent note | A take-back publish must be exactly the accepted tree. Stated as a behaviour change and a follow-up (3.6) |
| A `factory init` question for the curator's schedule | Dropped from v1 (section 4) |
| A first step that opens the notes pull request on any repo for a person to merge | On a reviews-required repo it doubles the approvals and merges nothing sooner. WP4 and WP5 give exactly this step on review-optional repos |

## Owner decisions (2026-12-20)

1. **Apps:** all of them. Every app is now `reviews: optional` (control-repo PR asf-gui#96), and the rulesets require 0 approvals. asf-gui keeps code-owner review, with CODEOWNERS limited to `.factory/`, `.github/` and `CODEOWNERS`. The account has GitHub Pro, so rulesets on private repos are enforced.
2. **Notes merge:** **yes, merge them too.** The factory merges a run's notes alone even when the auto-merge switch merged the code. This overrides the recommendation and the review's blocker on purpose. Keep every other guard: the head binding, not taken back, the checks and the scans.
3. **Switches:** one setting, `context.autoMerge`.
4. **X-1:** yes. WP1 re-records the output hashes its new log events move, in its own PR.
