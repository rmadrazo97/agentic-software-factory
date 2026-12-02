# v1x-wave1: review fixes and wave 1 wiring (ACC, TRG schedule, CMP skill half, ASK; ORT held)

2026-12-02. On `claude/upbeat-clarke-9lexc9` after the v1.x reviews (`core/.build/review/v1x-security.md`,
`v1x-correctness.md`). Plan: `docs/poc/plan-v1.x.md` §3 to §5. No commits (working tree only).

## Part 1: review findings, each with a regression test

| Finding | Fix | Test |
|---|---|---|
| Sec 1 / Corr 1 (High): MAP validates, nothing enforces | `apps.*.path`, `apps.*.environment`, `policy apps.*.readers` back to `refused` in `spec/subset-table.ts` (MAP's `MAP_SUBSET_ROWS` wait for MAP's mounts and `outside-app`, wave 2); the duplicate-root key is the repo alone again (`guardrails.ts`): one repo, two apps is `guardrail.app-repo-duplicate` | `spec` layers, subset-table, v08, examples tests (monorepo app pair refused, config null) |
| Sec 2 (Med): accept cookie reaches every localhost port | On a loopback origin (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`, any scheme) the session is two secrets: a port-named host-only cookie (`asf-accept-<port>`) and a per-session path key carried only in the origin's own URLs (`/s/<key>/accept/<item>`); the bare link always shows sign-in. Other origins keep `__Host-` cookies | `accept-screen` adversarial: a server with every cookie of the host, replaying with forged Host/Origin, reads no brief and accepts nothing; the path key alone is no session; the test browser now keeps cookies per host name (as browsers do) |
| Sec 3 (Med, latent): brief/accept check only that a session exists | `sessionOf` returns only owner sessions (defence in depth) | covered by the stranger cases (accept-screen, e2e cw) |
| Corr 3 (Med): ACC owner-only vs v0.8 levels and CHT linking | **Recorded for wave 2 (CHT):** the page stays owner-only (its sessions open for the owner only); the service's own `accept` already authorizes by level (inv-78). CHT's link page needs its own kind of session, not a relaxed `isOwner` (security review 3's fix) | — |
| Sec 4 / Corr 2 (Med): `chatUser` on served schemas | Removed from `request`, `status`, `needsYou` and `ask`; team inputs are `api` `TEAM_CHAT_INPUTS` (not served; CHT's wiring serves them on `slack` with person resolution). `http.ts`'s `chatUserDoor` guard removed (strict schemas refuse the key) | `api` v1x-wave23, `service` http test; X-1 schema snapshot (below) |
| Sec 5 (Med): ask raise may leak a private repo | The raise sink forces `private: true` on an `ask` run's raise (and only an `ask` step of an `ask` run raises there); the `answer` skill says so | `service` raise.test |
| Corr 4 (Med): migrations block earlier-dated main files | Renamed `20261208000000004_trg_schedule`, `…05_ask`, `…06_cht`, `…07_map` (right after main's last, `…03_dep_denied`); the test asserts "after main's last, same day", not a position | `store` v1x-migration, v1x-wave2-migration, defence-migration |
| Corr 5 (Med): `new-product` pin validates, loads nothing | `spec` `LOADED_ADD_ON_PACKS = ['security']`: a `packs.new-product` row is refused (`unsupported-in-v0.1`) and a lock pin of it is `resolve.lock-pack-unsupported` until NPR loads it (wave 3) | `spec` resolve/packs test |
| Corr 6 (Low): `schedule` validates, never runs | Wired (TRG below) | e2e cv |
| Sec 6 (Low): Presidio URL may be public | `isInternalRedactorHost`: loopback, private, link-local, ULA, one-label names, `.internal/.local/.localhost/.home.arpa` only | `api` v1x-wave23 |
| Sec 7 (Low): `context-review` scope too wide | `['AGENTS.md', '**/AGENTS.md', 'context/**/*.md']` (app roots join with MAP) | `api` v1x-wave23, full-line |
| Sec 8 (Low): `cleanTake` deletes listed paths | The record holds each raw file's real path, dev, inode and size; clean deletes only that very regular file (a link, another file, a changed one or an old bare path is refused and counted) | `shadowing` stage tests |
| Sec 9 (Info): `isMember` optional | Required on `ChatLinksOptions` | `chat-team` tests |
| Corr 7 (Low): X-2 start-up test | Not added (ESM has no module cache to list); the dependency-cruiser rules hold it, and every v1.x package is reached only by `wiring.ts`'s dynamic `import()` (accept-screen, ask) or not at all (campaigns: `gates/sweep.ts`, itself imported by nothing yet) | depcruise |
| Corr 8 (Low): X-1 honesty, image packs | Header records the changes; image deps read `packs/security`, `packs/new-product` | x1 |
| Corr 9 (Low): executor guard untested | `run/v1x-step-forms.test.ts`: `context-review`, `ask`, `scan` steps of an item run refused `preflight: no-kit-text`; the ask form refused `ask-form` | service |
| Found here | `worker.logRefusal` wrote `work_item_id ''` for an item-less run (alert, schedule), so a refused scan step left the run `running`; now `null` | e2e cv (local) |

## Part 2: what is wired, and its switch

Start-up refusals lifted only for `accept`, `schedules`, `ask` (service `DeploySchema`); `chat` and `redactor`
stay refused (`unrecognized_keys`). Each module: off when its key is absent (nothing loaded, bound, listed or
ticked), and a present but wrong key refuses the start naming it (X-4).

- **ACC** (`DeployConfig.accept {url, oauthClient, listen?}`). `wiring.startAcceptPage` dynamically imports
  `@asf/accept-screen`; `service/src/accept/` is the backend over the in-process invoker (`status` view +
  the app's credential names; `accept` on the `cli` door with `InvokeCaller.via: 'page'` → `brief.accepted.via`).
  The identity client is a `github-app`/`oauth-app` registry entry, its secret read from the 0600 file. MCP
  hand-over carries `url` (`McpDoorOptions.acceptLink`); Slack hand-overs link the page when `slack.yaml`
  has `acceptUrl` (the same origin; the door is another process). Local mode: loopback page, fine.
- **TRG schedule** (`DeployConfig.schedules {<lane>: cron}` + a `schedule` lane in `factory.yaml` +
  `schedule` in the app's triggers). `EffectiveConfig.scanLanes` (absent without one). `triggers/clock.ts`:
  `parseCron` (5 UTC fields, the minute one number: at most hourly), `lastDue`, `tickSchedules` on the
  defence timers (every minute) and `RunningService.schedules.tick()`. Caps: first sight records the due
  time only (no burst); one firing per due time (catch-up is one run); one live run per app and lane
  (`fireSchedule` → `live`); class `background` (TRG-3: held from 80% of the month on a key route).
  Store: `schedules.run_id` (added in place, unreleased file), `fireSchedule`, `scheduleOfRun`,
  `schedule.fired` event; a `schedule` run's one `scan` step takes the alert form (read only, no credential,
  model only; the seat listener allowed; local mode's open egress allowed), ends `done`. Runnable agents in
  wave 1: the pinned security pack's (`security:scanner` reads `security:scan`, `ADD_ON_AGENT_SKILLS`); any
  other agent is logged `schedule.no-agent` and fires nothing. `kit/scan.md` says "alert run or scheduled run".
- **CMP skill half.** `packs/core/skills/migrate/SKILL.md` (sample, tune, sweep; the cleanup rules), an
  optional pack skill (`CorePack.skills.migrate`), in no v0.8 kit. `service/src/gates/sweep.ts`: the one rule
  (several pull requests for one item only on a `migrate` step, each inside min(lane, ceiling) open PRs) with
  `SWEEP_MODE = 'one-pr-per-run'` because owner call 10 is open: campaign items go through the existing line,
  one run and one pull request per batch, decision 34 untouched. Nothing switches CMP on in wave 1 (no lane
  attaches a skill; scans are wave 2), so `sweep.ts` is imported by nothing yet.
- **ASK** (`DeployConfig.ask: {}` + the applied locked core pack's `core:answer`, read per call; the built-in
  fallback pack never counts). `wiring.askServingFor` dynamically imports `@asf/ask`; `service/src/ask/` gives
  it the asker (the verified person; the owner for a door token's own call), the runner (D3: an `ask` run
  opened `running` and claimed by the service, its one `ask` step through the executor's new ask form: the
  mount as worktree, no checkout, no credential, model only; ended `done`/`failed`) and `PgStore.asks`
  (`ask_log`, cap under a per-person lock, 30-day expiry timer). Doors: HTTP `/v1/ask` (optional route, bound
  only when on; off → `not-found`), MCP tool `ask` (listed only when on), CLI `factory ask` (hidden), Slack
  `ask <question>`. Core pack: `agents/answer.md`, `skills/answer/SKILL.md`, `kit/ask.md`, `ask:` stdin line;
  `run_steps` admits `ask` (added in place to `…05_ask.sql`).
- **ORT**: unchanged and off. `provider: openrouter` validates, but `route-key`'s `openRouterRoute` refuses
  until spike OR-1 (and T-1) are recorded in `deploy.openrouter` (`spike-or1: spike OR-1 has not passed: the
  drift check is unproven`); local mode refuses key routes. Nothing built.

Still off (waves 2 and 3): CHT, CUR, SEC's scheduled scan as a product (the clock can run it now), CMP scans
and the multi-PR mode (call 10), MAP (refused), NPR (pin refused), SHD, PRS. TMS, CLD, K8S, BAO, SPR held.

## Scenarios (e2e on fakes)

| Scenario | File | Routes |
|---|---|---|
| E-ACC-a: Slack request, link, accept on the page, merge; stranger; off; X-4 | `cw-accept-page.test.ts` | key, seat, local |
| E-TRG-a: a fake clock fires one scheduled run; off; X-4 | `cv-schedule.test.ts` | key, seat, local |
| E-ASK-a: two checked quotes; E-ASK-b: unreadable app gives nothing; MCP tool; off; X-4 | `cx-ask.test.ts` | key, seat, local |
| E-CMP-a | `campaigns/src/e-cmp-a.test.ts` (planner); the service half waits on call 10 and CMP scans | — |

## X-1 (changes)

- New snapshot: every served action's input and output JSON Schema and every MCP tool's listed schema
  (owner tools, hand-over, `raise`). Checked against main a2f8e9e: all inputs and tool schemas byte-equal;
  `digest`, `getStepInput`, `status` outputs differ only by enum values the static catalogue grew (step-input
  kinds `ask`/`context-review`, check codes, log events incl. `schedule.fired`).
- Image deps read the two add-on packs too (unchanged list). Core pack stdin snapshotted for v0.8's kinds and
  `scan` only (the `ask` sentence is loaded by no v0.8 step).

## Checks

Node 24, Postgres 16 (`scripts/dev-pg.sh`). `pnpm install --frozen-lockfile` clean (manifests changed:
`service` + `@asf/accept-screen`, `@asf/ask`, `@asf/campaigns`; `e2e` + `@asf/accept-screen`). Whole-tree
`tsc -b`, Biome (core + packs), dependency-cruiser (1454 modules), licence gate and `lint-sh` clean.

- Full suite: 542 files, **9905 passed, 41 skipped, 1 failed**: `(an)` export canaries found `1001` (the
  owner's forge ID as a substring of a random value) once under full load; it passes alone, three times out
  of three. (The new `accept`, `ask` unit tests landed as the run started; run alone: green.)
- Seat-route e2e (`ASF_E2E_ROUTE=seat`): 69 files, **174 passed, 2 skipped** (was 159: the 15 new cv/cw/cx
  cases, local mode included).
- inv-X-1 snapshot test green on both routes (one new snapshot; the rest unchanged); X-2 by depcruise; X-3:
  every switch is `DeployConfig` (accept, schedules, ask) or human-merged `factory.yaml`/Policy; X-4: one
  refusal test per module (cv, cw, cx).

## Open for the owner
- Call 10 (CMP's multi-PR rule): built as `SWEEP_MODE`, held at `one-pr-per-run`.
- Slack hand-over link needs `acceptUrl` in `slack.yaml` beside `DeployConfig.accept.url` (two files, one origin).
- An `ask` waits for the sandbox slot (a live build holds it): the reply can take minutes on a busy factory.
- The `scan` stdin sentence still reads "the alert's fixed fields" (X-1 pins it); the kit text covers the
  scheduled case.
