# v1.x waves 2-3 correctness review (748f3c4..b41e6b2)

Scope: `git diff 748f3c4..HEAD -- core packs` (CHT, CUR, MAP, NPR, SEC scheduled scan, SHD, PRS) against
plan-v1.x §3, §4 (cards), §6, the notes `v1x-cht-cur.md`, `v1x-map-npr.md`, `v1x-shd-prs.md` and the wave 1
review. Read-only; the only file written is this one.

Tests run on the merged tree (Node 22, Postgres 16 via `scripts/dev-pg.sh`): pack-core lint, service
`mounts`, `apply`, `people/chat-link`, `context/*`, `packs/*`, `intake/redactor`, `http`, `wiring`,
accept-screen `chat-pages`, slack `team-config`, cli `shadow`, spec `resolve/packs` and `subset-table`
(17 files, 376 passed); e2e `cy`, `cz`, `dm`, `dn`, `do`, `dp` (24 passed). All green.

**Summary.** Each module works alone, and the merge resolutions are clean. The problems are at the seams
the three agents left to each other. The curator's pull request takes a slot in the development lane's
open-PR count, comes back after a person closes it, and ignores MAP's app roots. A team member is told to
accept a brief that the accept page will not let them accept. No migration was added, so ordering is
unchanged.

## Findings

### 1. Medium: an open curator PR counts against the development lane's open-PR limit
- **Where:** `service/src/run/checks.ts:298-306` (`openLanePrs` counts every open PR whose head passes
  `isFactoryBranch`) and `service/src/context/curator.ts:95-114` (the curator opens
  `factory/context-review/<id>` on the app repo).
- **Scenario:** a fixture lane `development: { maxOpenPRs: 2 }` with one feature PR open. The curator
  opens its removal PR. The next queued request run is refused at the start check `lane-full`
  (`checks.ts:176`) and waits until a person merges or closes the curator PR. With `maxOpenPRs: 1`,
  every development run is blocked. CUR is meant to cost one curator PR per repo, not a development slot.
- **Fix:** in `openLanePrs`, leave out heads that start with `CURATOR_BRANCH_PREFIX`, or count only item
  branches. Add a test: a curator PR is open and a request run still starts.

### 2. Medium: the curator re-opens a proposal that a person closed
- **Where:** `service/src/context/curator.ts:73-114`. The plan has no record of declined proposals
  (`curator/src/plan.ts:242-247`), and `openOrUpdatePR` creates a new PR when none is open
  (`forge-github/src/forge.ts:287-291`).
- **Scenario:** the curator proposes removing `context/old.md`, and a person closes PR #12 as wrong. On the
  next cron tick the open count is 0 and the plan selects the same proposal. If the head has not moved,
  `proposalId` is the same: the branch still exists, the push is skipped, and PR #13 opens from the stale
  branch. If the head has moved, a new branch and PR open. This repeats on every tick, so the person's
  "no" is never kept. The card says a proposal "waits for a person"; it does not say it returns.
- **Fix:** before planning, read the repo's closed, unmerged PRs with the curator prefix (or store the
  declined path and kinds), and skip that path until its file changes or N days pass. Add an e2e step to
  `cz`: close the PR, tick again, expect no new PR.

### 3. Medium: MAP's app roots never reach the curator, and the MAP scope helper is dead code
- **Where:** `service/src/context/curator.ts:64-70` (`repo: run.app`, `appRoots: ['']`, the whole repo's
  `ls-tree`). `service/src/mounts.ts:156` `contextReviewScopeOf`, and api `outsideContextReviewScope`,
  have no caller. The CUR notes (item 10) and the MAP notes ("CUR's publish path should narrow with it")
  each left this to the other.
- **Scenario:** a monorepo with `web: {repo: acme/platform, path: apps/web}` and
  `api: {repo: acme/platform, path: apps/api}`, both with `schedule`.
  - (a) `apps/web/context/*.md` is refused as `not-context` by `targetRefusal` (`curator/src/targets.ts:101`),
    so app-root context is never curated.
  - (b) web's curator run reads all of `apps/api/**` and may open a PR that edits
    `apps/api/AGENTS.md`. That path is outside web's root, and web's own publish would refuse it as
    `outside-app` (MAP-1 scope: the run is web's).
  - (c) `proposalId` is keyed by the app name, so the two apps' runs make two branches for one file.
  - ASK has the same gap: its mount reads `context/` at the repo root only (`ask/src/paths.ts:47`;
    MAP notes, open item 5).
- **Fix:** build the snapshot with `appRoots` from `appsInRepo(config, repo)`. Filter `trackedPaths` and
  `files` through `appExclusion(config, repo, [run.app])`. Key the proposal by repo. Check the selected
  path with `outsideContextReviewScope`. Add a MAP case to `cz` or `dm`.

### 4. Medium: CHT tells a team member to accept a brief that only the owner can accept
- **Where:** `service/src/people/chat-link.ts:182` (team `needsYou` lists `what: 'accept'`),
  `chat-team/src/door.ts:113-114` (`accept <key>` replies with the accept page link), and
  `accept-screen/src/routes.ts:276` plus `sessionOf` (owner sessions only). This is wave 1 finding 3,
  still open and now reachable.
- **Scenario:** Alice is linked and sends `/factory request …`. Triage drafts the brief. `needs-you` shows
  her "a brief to accept", and `accept GH-1` sends her to `/accept/GH-1`. She signs in and gets 403
  `not-owner`. Her link session is refused too: `cy-team-chat.test.ts:337` asserts that half only. The
  item waits for the owner, and nothing tells the owner.
- **Fix:** authorize accept by level, as `intake/accept.ts` and v0.8 inv-78 do. Until then, team
  `needsYou` should not offer `accept`, and the reply should say "the owner accepts".

### 5. Low: a missing bot-token registry entry passes start, then fails the install after Slack's code exchange
- **Where:** `chat-team/src/config.ts:107-108` allows the `install.botToken` entry to be absent.
  `service/src/wiring.ts:1596` (`writeBotToken`) throws "no slack-bot-token entry" from
  `SlackInstall.finish` after the OAuth exchange (`chat-team/src/install.ts:177`).
- **Scenario:** the owner leaves out the entry. Start passes. They run the install, approve in Slack, and the
  token is exchanged and then dropped. The page says the install was refused. X-4 expects the start to
  refuse naming `chat door`, and the notes (item 4) already say the entry must exist.
- **Fix:** require the entry in `resolveChat` (its file may still be a placeholder).

### 6. Low: a reader-mount checkout overwrites the publisher's saved view and deny list
- **Where:** `service/src/run/executor.ts:1189` (`readerTars` → `checkoutEntries` with no apps) and
  `service/src/publish/publisher.ts:243-249`. Each checkout overwrites `denyUsed` and deletes `viewUsed`
  for `repo@commit`.
- **Scenario:** an `api` run checks out repo R2 at head C, which saves its view for R2@C. A `web` run
  whose readers mount `api` checks out R2@C and deletes that saved view. If the config changes before
  `api` publishes, the publish judges with today's view only, which invariant 10's saved view exists to
  prevent. The `outside-app` check stops any deletion, so the cost is a wrong refusal, not data loss.
- **Fix:** do not save memory for reader checkouts (pass a flag), or key the saved view by run.

### 7. Low: team `status` and `needsYou` miss a member's items once there are more than 500 open items
- **Where:** `service/src/people/chat-link.ts:166,174`. They read the newest 500 open items of everyone,
  then filter by requester.
- **Scenario:** a busy install (agent raises, polled tracker items) has more than 500 open items. Alice's
  older items are dropped from her `status` and `needsYou`, while `status <key>` still finds them.
- **Fix:** query by `requester` in the store, or page until the item limit is reached.

## Missing tests for stated invariants
- None of findings 1 to 4 has a test: the curator PR against the lane limit, a closed curator PR, the
  curator under MAP roots, and the team accept path end to end.
- X-4 has no start-up test for CUR. (SHD is a process gate, and MAP and NPR are refused at apply,
  which the tests cover.)
- E-MAP-a's two-repo half (one item, two PRs, each under its own tier) is not built. Cross-app briefs are
  refused at accept and `…07_map` stays empty, so plan §6.1 is not met for MAP. This is recorded as
  open in the notes.

## Wiring reachability (from `main.ts`)
- **Reached:** `redactorFor` (main.ts:537), `chatServingFor` (main.ts:686), `startAcceptPage` with the
  chat pages, the team routes and optional actions, the curator (worker.ts:274, through the clock's
  `scheduleAgentRunnable`), MAP's mounts in the checkout, publish, tier, review and executor, MAP and
  NPR at apply, NPR in the executor's `spec` step, and `TRIAGE_REDACT_FIELD` in triage.
- **Not reached:** `mounts.contextReviewScopeOf` and api `outsideContextReviewScope` (finding 3).
- **No shipped start path:** the team door process (`slack/src/team-main.ts`). `factory up` and `poc.sh`
  do not render `slack-team.yaml` or start it (CHT notes, open item 2), so §6.3 needs the manual step.

## Spec deviations already recorded as owner calls (checked, not re-reported)
- CHT-4: the external status view is off.
- A team `ask` needs a sign-in on the link page after each restart.
- CUR: text proposals are held (`needs-text`), and failed-check, revert and citation counts read zero.
- MAP: `environment` stays refused, reader mounts are not announced, and an app-root `context/` is not
  read by `ask`.
- NPR: shipped as the add-on pack `new-product:new-product`, switched on by a pin. The card says a
  `core:` skill with "Skill not invoked" as its switch (plan call 8).
- SEC: no digest line for scheduled scans.
- PRS: the start refuses while the Analyzer is down, and reaching the host bridge is a manual check.
- SHD: media is off by a code constant.
- X-2: `@asf/multi-app` is still imported statically, now by the service as well as spec (wave 1
  finding 7).

## Merge seams checked, no defect
- `service/src/config.ts`: `redactor` and `chat` both admitted, and the schema stays strict.
- `wiring.ts`: the PRS and CHT blocks are separate. `main.ts` merges `optional.ask` with the chat
  actions and passes `team` only when chat is on.
- `packs/core/src/{layout,sources}.ts`: both skills are present. `SHADOW_SCRIPT` is in
  `expectedReadFiles`. `packs/core/scripts/` is outside `PACK_READ_PATHS`, so `staleness.sh` is not an
  unknown pack file.
- `scripts/lint-sh.sh`: both new find lines are present.
- `e2e/src/support/repo.ts`: the `chat` block is appended after `apps` at spec indent, and the MAP and
  NPR options are independent.
- `service/tsconfig.json`: all four references are present.
- `.dependency-cruiser.cjs`: the CLI may import `shadowing`, and the slack `team-*` files have their own rule.

Redactor vs team intake: a team `request` goes to the tracker, and triage is the only path from it to a
model. With the redactor on, `triageTextOf` (capped at 8000 UTF-16 units) is always within
`maxChars ≥ 8000` code points, so `too-long` cannot strand an item. A team `ask` question is not sent to
Presidio, which matches the PRS card (triage only). `soleApp` with MAP: two apps make `request` need
`--app` (`app-needed`), as intended.

## Migrations
No migration is added in this range. `…06_cht` (chat_links, `ON DELETE CASCADE` from `person_ids`,
service grants S/I/D) is used as written. `…07_map`'s `cross_app_legs` has no writer. `…08` to `…13`
are unused. Wave 1 finding 4 (the date floor of 2026-12-20) is unchanged.
