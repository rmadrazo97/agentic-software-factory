# AU-17 `learn`: the factory learns (plan-autonomy §3, row AU-17; north star §1a)

Owner: "It should be smart and keep growing and learning about my interactions." Built on
`claude/upbeat-clarke-9lexc9` with AU-2, AU-8 and AU-11 merged in.

## Switch
`policy.spec.learn: true` in the factory's own (local) policy, merged by a person.
- Why the policy and not `DeployConfig` or `factory.yaml`: it is a rule about what the factory may
  do with the team's interactions, like `autoAccept` and `reviewAgent` (AU-1, AU-4), so it lives in
  the always-human `.factory/policy.yaml` (§4.1) and reaches the service through the applied config
  (no restart). A boolean rather than a block: nothing else needs configuring yet.
- Absent or `false`: off. No lesson is recorded (no store call), no lessons proposal, no suggestion,
  and `learnSuggestions` answers exactly as an unbound route. The effective config carries `learn`
  only when on, so the X-1 snapshot and every default config are unchanged.
- Present but not a boolean: refused by the schema, naming `learn`. A pack repo policy that sets it
  is refused (`checkSubset`); a listed pack policy's value is dropped by the combine floor; between
  local policies `false` wins. `factory explain policy.learn` shows it with its line.

## What is built
- **Lessons store** (`store/migrations/20261209000000011_learn.sql`, `store/src/lessons.ts`, api
  `learn.ts` port `LessonStore`, `PgStore.lessons`): `lessons` holds fixed fields only (source,
  category enum, area token `^[a-z0-9][a-z0-9._-]{0,39}$`, severity enum, route enum, item key,
  count, dedupe key, at, expires_at); no text column; one row per (app, dedupe); rows never change;
  `expires_at = at + 90 days`, deleted by the hourly retention sweep (plus a 12-month DB-clock
  backstop like the run log). `lesson_proposals` keys each `context/lessons.md` pull request by
  content (`les-<16 hex>`); `declined`/`merged` are final; no DELETE grant.
- **Recording** (`service/src/learn/record.ts`), each a no-op unless on, never throws:
  - (a) `review/poller.ts`: the owner's `changes_requested` reviews (`review:<id>`; area = the PR's
    dominant area from `pr.files`) and a factory PR closed unmerged (`closed:<run>:<pr>`). The review
    body and PR title are never read.
  - (b) **`recordReviewFindings(d, run, findings)` for agent C (AU-4)**: `d` =
    `Pick<ServiceContext, 'store'|'factory'|'clock'|'log'>`, `run` = `{id, app, workItemId, headSha}`,
    `findings` = `{severity, file, line, category}[]` (other fields ignored). Category must be one of
    `correctness|tests|security|performance|style|docs|dependencies|check-weakening|scope|other`
    (else `other`), severity `high|medium|low|info` (else none), `file` becomes a coarse area,
    `line` is not kept. Grouped per category/area/severity and head: a retried step writes nothing
    twice. Call it once per review step after the verdict is checked.
  - (c) `items/follow-up.ts` (AU-2's `createFollowUp`): one lesson per follow-up made
    (`follow-up:<source>:<id>`), the parent's app, route and key only.
  - A private item (agent raise kept private) leaves no lesson.
- **Weekly curator proposal** (`learn/propose.ts`, `learn/lessons-md.ts`, hook in
  `context/curator.ts`): when the curator's own plan has nothing ready and no curator PR is open,
  the scheduled `core:context-review` run writes `context/lessons.md` at the app root (≤ 40 lines,
  the 5 most frequent first, fixed templates only, no generation date so content is deterministic)
  and opens it on `factory/context-review/les-<id>` (push with `expectHead: null`, never reused).
  Never auto-merged (`context/**` is never-auto-merge, the PR has no run so poller/auto-merge never
  see it). Never re-proposed once declined: the store row is `declined` (forge state read on the
  next run) and the ID is keyed by content, so deleting the branch does not bring it back (this
  also answers the v1.x "remember declined proposals beyond the branch" call for lessons). At most
  one per app per 7 days; none while a lessons proposal is open; inside the run's write scope.
- **Rule suggestions** (`learn/suggest.ts`, optional action `learnSuggestions` in api
  `OPTIONAL_ACTIONS`, doors cli and slack, `/v1/learn/suggestions`): items a person accepted in the
  last 30 days (`brief.accepted` with an acceptor and `via !== 'rule'`), now merged, with no
  `changes_requested` review on any run, grouped by app and route; ≥ 5 → "You accepted N <route>
  items on <app> in 30 days with no changes requested — add a standing rule?" plus the exact AU-1
  snippet `spec.autoAccept: [{app, routes: [route], requesters: [owner], expires: <+90 days>}]`.
  Never: `onboard`/`program` routes, private, gated, event or agent items, non-owner requesters,
  an app/route an unexpired `autoAccept` rule already covers (read defensively from the policy).
  Shown under `factory digest` and `factory needs-you` (text only; `--json` unchanged).
- **X-1**: the served `ACTIONS` catalogue, the digest and needs-you schemas are unchanged. The
  optional route is bound with the store's lessons port and gated per call by `learnOn()`
  (`HttpApiOptions.learnOn`); off, it answers before any check exactly as the not-found handler
  does. The CLI's extra call then gets `not-found` and prints nothing.

## Tests (each safety line its own)
- `store/src/lessons.test.ts` (pg): empty on install, no text-like column; one per dedupe key;
  free text refused by the store and by the table; never changed; expiry; declined is final.
- `service/src/learn/learn.test.ts`: off = no store call and no suggestion read; only the owner's
  change requests; canary review body / PR title / finding message / hostile path never reach a
  lesson; findings grouped and idempotent; follow-up keeps no comment; private item → none; store
  fault → warning; lessons.md ≤ 40 lines, top 5 first, deterministic, hostile area never in it;
  suggestions: threshold, change requests, rule and service accepts, never-rule routes, non-owner,
  private, gated, unmerged, agent, covered vs expired rule; exact AU-1 shape.
- `service/src/learn/curator-lessons.test.ts` (FakeForge): off = no proposal, store not read; the
  PR with the file from fixed fields; declined → never again for the same content, even with the
  branch deleted, a month later; new lessons → a new proposal; weekly spacing; curator's own
  proposal first; an open curator PR holds it; denied `context/` → nothing.
- `service/src/learn/learn.pg.test.ts` (pg, through the poller): off writes nothing; owner change
  request = one lesson without the body (another reviewer's ignored); closed PR = declined lesson;
  retention sweep deletes expired lessons.
- `service/src/learn/http.test.ts`: off = byte-equal to an unbound route for any body, no handler;
  on = served; the switch is read on every call.
- `cli/src/learn.test.ts`: off/failing/empty/absent add nothing; on prints the line and snippet.
- `spec/src/learn.test.ts`: true/absent/false; non-boolean refused naming `learn`; pack floor;
  pack repo refused; enforced row; combine (`false` wins); explain row.
- Updated (extended, not loosened): `api/src/v1x.test.ts` optional action list; the store migration
  count/list tests (+1 migration, +2 tables).

## Open calls (safe default built)
- Team reviewers: only the owner's change requests are lessons (only they act, `reviewAction`).
- Suggestions group by route; AU-16's `kind`/`risk` (not built) would make them finer.
- The Slack door's digest does not call `learnSuggestions` yet (the action allows `slack`).
- Numbers are ours: 90-day lesson TTL, 30-day window, 5 items, 90-day rule expiry, 7-day spacing.
- The lessons proposal rides on the CUR curator lane; without that lane, lessons are kept and
  suggestions shown, but no file is proposed.

## Gate
- `pnpm run check`: clean (tsc, Biome 1834 files, lint-sh, depcruise no violations, licence ok).
- Full vitest under dev-pg: 588 files, 10377 passed / 66 failed / 41 skipped on the shared machine
  (load average 27 on 4 cores, five other worktrees running vitest). Of the 66: two were mine
  (`store/src/full-line-migration.test.ts` migration count, now `+ 1` for AU-17, passes); the rest
  were `TestTimeoutError` at 5000 ms, `EADDRINUSE` on the fixed e2e ports 20500/21000 taken by
  other worktrees, and one aq-digest age (`oldest 1m05s`, the test's regex only normalises `\d+s`).
  Every failed file re-ran green (non-e2e 8 files 247 passed; e2e 29 files, retried where a port
  was taken; with `--testTimeout=60000` on the command line only, no test changed).
- Seat e2e (`ASF_E2E_ROUTE=seat`): 76 files, 189 passed / 17 failed / 2 skipped, all 17 EADDRINUSE
  or 5000 ms timeouts; the 15 files re-ran green (25 tests, two retried for a taken port).
- Kit: 118 passed, 2 skipped. AU-17's own tests: spec 10, cli 2, service 28 (pg), store 6 (pg).
