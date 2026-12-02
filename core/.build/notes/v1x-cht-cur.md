# v1x-cht-cur: wave 2 wiring of CHT (team chat door) and CUR (curator)

2026-12-02. Agent A, worktree branch `worktree-agent-a485adbe1bcdad737`, on main 748f3c4 (wave 1 in).
Brief: `v1x-w23-brief.md`. Plan: `docs/poc/plan-v1.x.md` §4 "CHT", "CUR". Decisions 64, 65, 71, 72, 73
(Round 11); correctness review 3; security reviews 3, 4, 9. Same pattern as `v1x-wave1.md`: off when the
switch is absent (nothing loaded, bound, listed or ticked), a present but wrong switch refuses the start
naming the module (X-4), and the optional packages are reached only by `wiring.ts`'s dynamic `import()`
(CUR: by the worker's dynamic import of `service/src/context/curator.ts`, only for a curator run).

## CHT: what is wired, and its switch

Switch: `DeployConfig.chat {kind: slack, workspace, install: {oauthClient, botToken, appToken}, channels?}`
(the `chat` start-up refusal is lifted in the service `DeploySchema`, api's strict `ChatDeployConfigSchema`).
Channel history is the factory's code, `factory.yaml` `chat: {history}` (decision 65), default off.

- **Service** (`wiring.chatServingFor`, dynamic `import('@asf/chat-team')`): `resolveChat` at start (X-4:
  `chat door: … (<rule>)` for no `accept`, a missing or wrong-kind registry entry, two names for one entry;
  the oauth client's secret file must be readable). One `ChatLinks` book: `personOf` = v0.8 opaque ID,
  `isMember` = a level now (`people.levelOf`; a forge outage is no member). `service/src/people/chat-link.ts`
  holds the ports (no optional import).
- **HTTP** (`http.ts`, fenced block): the `slack` door's optional actions `chatWhoami`, `chatLinkCode`,
  `chatUnlink`, and the four person-scoped team routes of api's new `TEAM_CHAT_ACTIONS`
  (`/v1/chat/{request,status,needs-you,ask}`, inputs `TEAM_CHAT_INPUTS`; `request.app` optional = the one
  app). Guards, in order: `slack` door token only; no user token; the person check must be wired (else
  `unavailable`: never the owner's call); `chatUser` → linked person or `forbidden`/`unlinked` before any
  handler (CHT-1 at the service); that person's level now (`authorizeCall`, `ownerToken: false`); the
  call runs as them (`person:<uuid>@slack`, the item's `requester`). `status`/`needsYou` show the person's
  own items only (another's key reads `not-found`): key, app, state, brief title. Absent `chat`: no route.
- **Accept page** (correctness review 3, security review 3): sessions now have a kind. `owner` (opened only
  for the owner) is the only kind that reads or accepts a brief; a **link session** (any forge identity,
  sign-in with `for=link`, no owner login hint) serves `/chat/link` only. `/chat/install` and its callback
  need the owner's session; the callback has no path key on a loopback origin (Slack's one redirect URL),
  so it reads the session cookie alone, safe because the install's single-use `state` and its own cookie
  bind it (`SessionStore.getIgnoringPathKey`, documented there). Chat routes exist only with the port.
- **Store**: `PgStore.chatLinks` (`store/src/chat-links.ts`) over `…06_cht` (unchanged); unique violations
  → `LinkConflict` naming the column. No new migration (`…08`, `…09` unused).
- **Slack door** (`packages/slack/src/team-{config,api,port,run,main}.ts`, export `@asf/slack/team`): the
  team process, separate from the pinned v0.1 DM door. `slack-team.yaml` (0600: workspace, origin, history,
  channels, the two token *files*), Socket Mode (`/factory`; `app_mention` only with history on), the
  chat-team door, the team API client over `TEAM_CHAT_ACTIONS`. dependency-cruiser: only `team-*.ts` may
  import chat-team (new rule `slack-team-imports-api-and-chat-team`).
- **Kit**: the two manifests moved to `packs/kit/slack/` (decision 71: the client's own app).
- **External status (CHT-4)**: stays off. It is served only to an external agent a person registered;
  v0.8 has no registry of external agents, so none is registered and `externalStatus` is not served.

## CUR: what is wired, and its switch

Switch (X-3, all human-merged): a `schedule` lane naming `core:context-review` in `factory.yaml`
(`maxOpenPRs: 1`), `schedule` in the app's triggers, and the lane's cron in `DeployConfig.schedules`.
`core:context-review` joins the spec's built-in core agents (so the lane validates); naming it alone
switches nothing on.

- The clock (TRG) treats `core:context-review` as runnable and queues one `schedule` run per due time
  (one live per app and lane, class `background`). The worker hands such a run to
  `service/src/context/curator.ts` (dynamic import), which: reads the context at the run's commit from the
  mirror (`context/stale.ts`: tracked paths, context files, last change, commits behind), counts
  (`context/counts.ts`: merged/rejected per context path from the app's ended items' pull requests, rounds
  = runs after the first; private items left out before anything is read, CUR-1), plans with
  `@asf/curator` (`curatorSwitch`, `planCuration`: empty counts → idle, an open curator PR → blocked, CUR-2),
  re-checks the proposal through the guard, materializes it, and opens **one** pull request on
  `factory/context-review/<id>` (service-opened, like the value PRs: people merge it; it never auto-merges
  and the service never merges it). The run ends `done`; no step, no model call, no item.
- `packs/core/skills/context-review/SKILL.md` (optional pack skill, carried in no kit; output shape is api
  `CandidateSchema`, linted) and `packs/core/scripts/staleness.sh` (a person's check; same numbers as
  `stale.ts`, tested; added to `lint-sh`).

## Scenarios (e2e on fakes)

| Scenario | File | Routes |
|---|---|---|
| E-CHT-a: install; two linked people and one stranger in one channel; a guest; CHT-1 at the service; CHT-3 (DMs only); own items only; history off drops mentions; a no-level forge login cannot link; a link session never shows a brief; off; X-4 | `e2e/src/cy-team-chat.test.ts` | key, seat, local |
| E-CUR-a: an orphan file gets one removal PR that waits for a person; CUR-2 (open PR blocks the next; empty counts propose nothing); off; | `e2e/src/cz-curator.test.ts` | key, seat, local |

Unit: `store/chat-links.test.ts`, `service/people/chat-link.test.ts` (route guards, own items, logins,
membership fails closed), `accept-screen/chat-pages.test.ts` (link session vs owner session, install),
`slack/team-config.test.ts`, `service/context/{stale,counts}.test.ts`.

## Open owner calls (built safe/off)

1. **Team `ask` needs the person's forge login**, which v0.8 never stores. The service remembers it in
   memory when the person signs in on the link page; after a restart a team `ask` answers
   `refused`/`sign-in-again` until they open the link page once. Alternatives: a forge seam call for the
   login by ID, or storing logins (against v0.8's opaque-ID rule).
2. **Starting the team door**: `factory up`/`poc.sh` do not render `slack-team.yaml` or start
   `team-main.js` yet (deploy side, not this wave's paths); the README documents the manual step.
3. **Owner's pinned DM door beside the team door** (request §9.2): both can run; owner-only commands stay
   on the pinned DM and the CLI (`OWNER_ONLY_COMMANDS`). Recommendation unchanged: drop the pinned door
   in team mode.
4. **Bot token entry before install**: it must exist with a placeholder file (the service reads every
   registry file at start); the install replaces the file whole.
5. **Service egress to slack.com** (install and the "now linked" DM): outbound only; decision 72 is about
   inbound. Recorded so the operator allows it where egress is restricted.
6. **External status registry** (CHT-4): not built; the view stays off until a registry of external agents
   exists (identity work).
7. **CUR skill-written proposals** (`needs-text`: refresh, rule) are held and logged
   (`curator.held needs-text`): the `context-review` model step (kit text, card, executor form) is not
   wired. Deterministic removals (orphan file, orphan lines, conflict losers) run. Call: wire the step, or
   keep the curator deterministic.
8. **CUR counts not yet recorded**: reverted, failed checks per path, and citations (`ask_log.paths`) read
   zero; a per-path recorder would take the reserved migrations `…08`/`…09`.
9. **CUR-3** (a raise naming a context path is checked only by a service-found quote): unchanged here;
   ASK's quote check covers ask raises only.
10. The curator reads app repos with app root `''`; monorepo app roots wait for MAP.

## Shared files touched (fenced, labelled CHT or CUR)
`service/src/{wiring,main,config,http}.ts`, `service/src/run/worker.ts`, `service/src/triggers/clock.ts`,
`api/src/actions.ts`, `store/src/store.ts`, `spec/src/{core-pack,pack/layout}.ts`,
`packs/core/src/{layout,sources,lint.test}.ts`, `.dependency-cruiser.cjs`, `scripts/lint-sh.sh`,
`e2e/src/support/repo.ts`, `packs/kit/test/kit.test.mjs`, the service/slack/e2e manifests and tsconfigs,
`pnpm-lock.yaml`. X-1 snapshots unchanged.

## Gate results
Node 24, Postgres 16 (`scripts/dev-pg.sh`). `pnpm install --offline` (manifests: service + chat-team,
curator; slack + chat-team; e2e + chat-team). Whole-tree `tsc -b` clean; Biome (core + packs) clean;
dependency-cruiser clean (1472 modules); licence gate ok; `lint-sh` ok (24 files); kit test
(`node --test packs/kit/test/kit.test.mjs`) 32 passed, 1 skipped.
- Full Vitest suite: 552 files, **9943 passed, 41 skipped, 4 failed** under load (load average ~8, other
  agents sharing the CPUs): `ask` handler cap race (14 of 20 admitted inside the timeout), `cn`, `cq` and
  service `replay` (5 s timeouts). None touches CHT or CUR code; run alone, `cn`, `cq` and `replay` pass
  (2, 1, 37); the `ask` cap test passed on the rerun of the four.
- Seat-route e2e (`ASF_E2E_ROUTE=seat`): 71 files, **183 passed, 2 skipped** (was 174: the new cy and cz
  cases, local mode included). cy, cz, cw, cv and x1 also green on the key route.
- inv-X-1: `x1-default-install` snapshots unchanged (both routes). X-2: dependency-cruiser (chat-team only
  from wiring and slack `team-*.ts`; curator only from wiring and `service/src/context/`). X-3: switches are
  `DeployConfig.chat`, `factory.yaml` (`chat.history`, the curator lane) and `DeployConfig.schedules`.
  X-4: `chat` without `accept` refuses the start naming `chat door` (cy); a bad cron refuses naming
  `schedules` (TRG, cv).
