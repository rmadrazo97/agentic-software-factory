# ahead-v1x-merge: consolidated contract requests for the v1.x waves

Merge prep of the eleven v1.x build-ahead modules onto the v0.8 merge-prep tree (branch `v1x-merge-prep`,
based on `worktree-agent-a0f596c8dfda5b7a1`). Each module's own request file stays the detailed source:
`ahead-v1x-accept.md` (ACC), `ahead-v1x-webhooks.md` (TRG), `ahead-v1x-campaigns.md` (CMP),
`ahead-v1x-ask.md` (ASK), `ahead-v1x-cht.md` (CHT), `ahead-v1x-curator.md` (CUR), `ahead-v1x-sec.md` (SEC),
`ahead-v1x-map.md` (MAP), `ahead-v1x-newproduct.md` (NPR), `ahead-v1x-shadowing.md` (SHD),
`ahead-v1x-presidio.md` (PRS). This file groups what is still open by plan-v1.x §5 wave, removes the
duplicates, and flags where two modules ask for incompatible things.

## Merge result

- All eleven patches apply with `git am -3`. Conflicts: `pnpm-lock.yaml` (ask, chat-team: took ours, then
  regenerated); `tsconfig.json` (SEC vs v0.8 references); NPR vs SEC on `.dependency-cruiser.cjs`,
  `package.json`, `pnpm-workspace.yaml`, `vitest.workspace.ts`, `tsconfig.json` (all resolved by union:
  `packs/(core|security|new-product)`).
- Already done here (the root-wiring items in the module requests are closed):
  - `core/tsconfig.json` `references` gained `script-monitor` (from the SEC patch), `accept-screen`, `ask`,
    `campaigns`, `chat-team`, `curator`, `multi-app`, `redactor-presidio`, `shadowing`, `webhooks`,
    `../packs/security`, `../packs/new-product`.
  - `pnpm-workspace.yaml`, `vitest.workspace.ts`, `lint`/`lint:fix`/`depcruise` scripts cover both packs.
  - `.dependency-cruiser.cjs`: `FIRST_PARTY` and the dist exclude match `packs/(core|security|new-product)`;
    SEC's two sensor rules; `ADAPTERS` gained `redactor-presidio` (PRS §4: imports seams and zod only;
    nothing but tests imports it, so no violation).
  - Lockfile regenerated (`pnpm install --no-frozen-lockfile`); `--frozen-lockfile` is clean. No new
    third-party package.
- No drift broke a module: root `tsc -b` is clean, no module source was changed. Tests per module
  (Postgres via `dev-pg.sh` for `ask`'s store test): accept-screen 68, ask 128, campaigns 117, chat-team 116,
  curator 119, multi-app 168, redactor-presidio 104 (+1 skipped: live Analyzer), script-monitor 117,
  shadowing 95, webhooks 183, pack-security 67, pack-new-product 75: **1357**. Biome, `lint:sh`,
  dependency-cruiser (1117 modules) and the licence gate are clean.
- Still open, all waves: `core/OWNERS` rows for every new package and both packs; the per-module optional
  dependency-cruiser rules (see "Cross-wave conflicts" 6).

## Cross-wave conflicts (decide before wave 1's contracts PR)

1. **Two `Redactor` contracts (SHD vs PRS).** SHD asks for `api/src/redactor.ts`:
   `Redactor { name; redact(text): Promise<string> }`, may throw, caller falls back to the mask. PRS asks for
   `seams/src/redactor.ts`: `Redactor { name; redact({field, text}, signal?): Promise<RedactResult> }`, never
   throws, `ok:false` carries the masked copy, plus `REDACT_FAILURES`, `maskRedactor`, `RedactorEvent` and a
   contract suite. Same name, incompatible shapes and homes. Plan §5 gives wave 3's contracts to PRS only.
   Recommendation: PRS's shape is the contract; put the types in `api` (SHD's reason: a local tool and doors
   import `api` only) with `seams` re-exporting them and holding the suite; SHD calls `redact({field:
   'shadow.transcript', text})` and uses `ok ? text : masked`.
2. **Credential registry entries that inject nothing.** ACC (`oauthClient`, kinds `github-app|oauth-app`),
   CHT (`slack-oauth-client`, `slack-bot-token`, `slack-app-token`) and TRG (hook secrets) all store
   service-side secrets in v0.8's registry, which is injection-shaped (`host`, `methods`, `pathPrefixes`,
   `header`). TRG offers either `use: 'hook'` entries or a separate `DeployConfig.secrets[]`. Pick one
   before wave 1; recommendation: one registry, entries discriminated by `kind`, injection fields only on
   run-credential kinds. `CredentialNameSchema` is asked by ACC and CHT with the same regex; take CHT's
   (also refuses `xoxb-`/`xapp-` look-alikes). Note: this tree's `DeployConfig` has no `credentials` yet
   (v0.8 V8-0 still open), so every one of these waits on it.
3. **Step kinds and step inputs grow from four modules at once.** ASK adds kind `ask` (+ `AnswerStepInput`,
   `STEP_TOOLS`, limits, `STEP_WRITE_SCOPE.ask = []`); CUR adds a `context-review` variant to
   `StepInputSchema`; SEC adds `ScriptAlertStepInput {kind:'script-alert'}`. Only ASK specifies the
   `STEP_KINDS`/`STEP_TOOLS`/`STEP_OUTPUT_SCHEMAS`/limits rows; CUR and SEC need the same rows (CUR's
   output is `CandidateSchema`, SEC's is the triage verdict). CUR's request lists the union as
   `[Build, Fix, Verify, Session, ContextReview]`, which drops today's `Spec` and `Onboard` inputs: append,
   do not replace.
4. **`RAISE_STEP_KINDS` and `RUN_TRIGGERS`.** ASK adds `ask` (run-less; one-per-run key = ask-log id).
   SEC wants raises from `alert` and `schedule` runs. Neither TRG's request nor any other defines the
   `alert`/`schedule` run triggers (v0.8 already adds `...EVENT_KINDS, 'replay'`); CUR's
   `CURATOR_TRIGGER = 'schedule'` and SEC's `trigger: 'alert'` assume them. TRG's contracts must add them.
5. **`DeployConfig.schedules` is referenced but nowhere requested.** CMP §3 reads TRG's
   `DeployConfig.schedules[<scan lane>]`; CUR's tick and SEC's schedules assume it too. The TRG request
   built here covers `DeployConfig.hooks` only. The clock half of TRG has no ahead contract.
6. **dependency-cruiser: no one rule fits the optional modules.** ASK proposes `OPTIONAL_MODULES` with
   "only `wiring.ts` imports it" and ACC asks to join it. But TRG lets `service/src/triggers/hooks.ts` import
   `webhooks`; CUR (`service/src/context/`) and MAP (`spec` and `service`) are imported statically; CHT is
   imported by the `slack` package; SHD only by `cli`; PRS is an adapter (done). Recommendation: per-module
   "imports only api (/seams)" rules (ACC, TRG, CUR, SHD, ASK, CHT) plus an explicit importer allow-list per
   module; `OPTIONAL_MODULES` = `(ask|accept-screen|chat-team)` for the wiring-only rule.
7. **Add-on packs.** SEC proposes `ADD_ON_PACKS = ['security']`, `LockedPack.alias` narrowed to
   `'core' | AddOnPack` and `loadAddOnPack` (refuses `policies/`, `triggers`, `routes`, …: inv-X-3). NPR says
   "no contract change" and switches on `lock.packs['new-product']` (the lock schema allows any alias today).
   If SEC's closed list lands as asked, NPR's pin is refused. Make it `['security', 'new-product']` and load
   NPR's agents/skills through the same `loadAddOnPack`. Owner call (NPR): plan's `packs/core/skills/
   new-product/` vs this separate pack.
8. **Pages and digest lines around alerts (TRG vs SEC).** TRG's `onCapNotice` sends one page and a digest
   "capped" line; SEC adds a fourth page `alert-raise` and `AlertWeekCounts.capped` = TRG-6 capped deliveries
   + `raise.cap_hit`. Both count the same capped deliveries: one digest line, owned by SEC's alert block when
   SEC is on, TRG's line otherwise. Page count: SEC's is "fourth" only if TRG's cap notice reuses an existing
   page kind.
9. **`alert_events` lacks what SEC's evidence check reads.** TRG plans `alert_events (source, delivery_id,
   fields, received_at)`; SEC's `alert` evidence matches "`delivery_id = alertId` for the raising run's
   **app** and hook source". Add `app` (or the run id) to `alert_events`, or have the check join through the
   run. TRG also asks for `hook_deliveries` (GitHub delivery IDs are unsigned): keep both tables in TRG's one
   migration.
10. **Door edits from ACC, ASK, CHT.** ACC wants the Slack `accept` command to carry `url`; CHT's team mode
    makes owner actions CLI-only (`OWNER_ONLY_COMMANDS`, CHT owner call 2), so ACC's Slack hand-over exists only
    in the v0.1 DM door. ASK's Slack `ask` replies by DM only; CHT adds `chatUser` to ASK's `AskInputSchema`
    (wave 2 edits a wave-1 schema). One wiring agent per wave owns all of it (plan §5).

## Wave 1: ACC, TRG, CMP (skill half), ASK, ORT

### `api`
- **ACC**: `AcceptHandoverSchema.url?` (key-only link, ACC-3); `DeployConfig.accept { url, oauthClient,
  listen? }` (`AcceptDeployConfigSchema`); `DEFAULT_PORTS.accept = 7463` (optional); `AcceptBriefViewSchema`
  (or `credentials` on the `status` item view); `brief.accepted.via?: 'page'`.
  Drift: ACC's proposed `Caller` diff shows `door: Exclude<DoorKind,'mcp'>`; today's `Caller`
  (`service/src/context.ts`) is `door: DoorKind` + `sessionUserId?`. Add only `via?: 'page'`.
- **TRG**: `DeployConfig.hooks { listen, sources[{ name, kind: github|alert, secret, maxBodyBytes?, perHour?,
  fields?, windowSeconds?, replayRetentionHours? }] }`, `HOOK_SOURCE_KINDS`; wake-up and intake exports
  (`WakeUp`, `GITHUB_WAKE_EVENTS`, `CapNotice`, `REJECT_REASONS`, `WEBHOOK_TAMPER_SIGNAL`, `DeliveryLedger`,
  `SecretResolver`, the `asf-hook-v1` alert signing scheme); `tamper.signal` extras `source`, `reason`.
  Plus the clock half (conflicts 4, 5): `RUN_TRIGGERS` += `alert`, `schedule`; `DeployConfig.schedules`.
- **ASK**: new `api/src/ask.ts` (`AskInputSchema`, `AskClaimSchema`, `ClaimScopeSchema`, `AskReplySchema`,
  `ASK_LIMITS`); `ACTIONS.ask` (`/v1/ask`, all doors, `mutates: true`); `ASK_REFUSALS` (7 codes);
  `DeployConfig.ask?: {}` (strict); step kind `ask` with tools/limits/`RAISE_STEP_KINDS`/`STEP_WRITE_SCOPE`;
  `LOG_EVENTS` `ask.answered`, `ask.refused`. Confirm: reply carries `scope` beside `path`.
- **CMP**: none (switch input built from existing facts, CMP §3).

### `seams`
- **ASK**: `Forge.canRead(repo, {login, id})` (spike ASK-S1), `FakeForge.allowRead`, four contract cases.
- **CMP**: `RecipeRunner` (+ `RecipeRef`, `RecipeRunRequest`, `RecipeChange`, `ResolvedModule`,
  `RecipeRunResult`), contract suite and `FakeRecipeRunner` moved from `campaigns/src/testing/`. Flag: plan
  card says "no service code beyond one rule" (decision 34); a seam plus a future `rewrite-openrewrite`
  adapter (`ADAPTERS`, always wrapped in `guardRecipeRunner`) goes beyond it. Owner call.

### `store` / migrations
- **ASK**: `ask_log` (move `packages/ask/migrations/20261210000000000_ask.sql` to `store/migrations/<merge
  date>_ask.sql`); `AskLogStore` + `ASK_LOCK {0x41534600, 3}`, recommended to stay in `@asf/ask`.
- **TRG**: `hook_deliveries (source, key, expires_at)` + `claimHookDelivery`; `alert_events` (see conflict 9).

### Wiring (wave-1 wiring agent)
- ACC: page server bound only when `accept` resolves; `AcceptBackend` (`brief`, `accept` via the registered
  handler); identity App callback URL + client secret in setup docs; MCP/Slack hand-over `url`.
- TRG: `service/src/triggers/hooks.ts` glue (`createHookIntake`, `onWake` enqueue only, `onCapNotice`,
  digest `counts()`/`resetCounts()`); `service` gains `@asf/webhooks`.
- ASK: `askSwitch` + dynamic import; `ACTION_OWNERS.ask`; `AnswerRunner`; doors (CLI `factory ask`, MCP,
  Slack DM-only); daily `expire()`; pack `answer.md`/`answer/SKILL.md` into `packs/core`; e2e `E-ASK-a/b`.
  Until CHT (wave 2) a Slack asker is `unlinked-chat`.
- CMP: `gates/sweep.ts` per owner call 10 (`several-prs-per-run` vs `one-pr-per-run`).

### ORT (no ahead module in this batch)
- `packages/route-openrouter` and `packages/route-anthropic` (v0.7 ahead) are **not** in root `tsconfig.json`
  references and do **not** compile against today's seams: their `proposed-contract.ts` `prepare()` returns
  `{ env, model }`, missing v0.6's `RoutePrep.passThroughHosts` and `harnessHost` (`tsc -b
  packages/route-openrouter packages/route-anthropic` fails in `openrouter.test.ts`,
  `contract.test.ts`, `proposed-contract.ts`). Not touched here (existing packages). ORT's contracts must
  first land `ahead-v07-openrouter.md` / `ahead-v07-anthropic.md` against the v0.6 `RoutePrep`, then add the
  references. Plan path `route-key/src/openrouter.ts` differs from the package's.

## Wave 2: CHT, CUR, SEC, CMP (scans), MAP

### `api`
- **CHT**: `DeployConfig.chat` (`ChatDeployConfigSchema`, needs `accept`), `CHAT_CREDENTIAL_KINDS`,
  `TEAM_BOT_SCOPES`, `TEAM_SLASH_COMMAND`, `CHAT_PATHS`; `SlackTeamChannelIdSchema`, `SlackDmChannelIdSchema`
  (alias today's `SlackChannelIdSchema`); `chatUser?` on `request`, `status`, `needsYou`, `ask`; actions
  `chatWhoami`, `chatLinkCode`, `chatUnlink` (slack door only); team views; `status view:'external'`;
  optional `chat.linked`/`chat.unlinked` events; `LOCAL_FILES.slackTeam`.
- **CUR**: `api/src/context-review.ts` (counts types, `CURATOR_*` constants); `ContextReviewInputSchema`
  appended to `StepInputSchema` (conflict 3).
- **SEC**: evidence kind `alert`; raise from alert/schedule runs (conflict 4); `ScriptAlertStepInput`;
  `SCRIPT_MONITOR_ALERT_FIELDS` on the hook source (fits TRG's `fields` kinds and ≤ 32 limit);
  `ALERT_RUN_WITHHELD`; `AlertRaisePage`; `AlertWeekCounts`. Add-on pack lock types (conflict 7).
- **MAP**: `START_CHECKS` += `reader-unavailable`, `environment-missing`, `cross-app-plan`; `PUBLISH_CHECKS`
  += `outside-app`; `BRIEF_REFUSAL_CHECKS` += `cross-app-plan`; `LOG_EVENTS` `crossapp.planned|leg|flagged`;
  `CROSS_APP_PHASES`, `LEG_STATES`, `CROSS_APP_FLAGS`, `MAX_CROSS_APP_LEGS = 6`;
  `DraftBriefSchema.crossApp?`; `EffectivePolicy.apps.*.readers?`, `EffectiveConfig.apps.*.{path,environment}`;
  store port `insertLegs`/`moveLeg`/`legs`, `Run.crossAppLeg`.

### `spec`
- **MAP**: `subset-table.ts` rows refused → enforced (`path`, `environment`, `readers`); `guardrails.ts`
  readers check + `appRootKey` + `guardrail.readers-widened`; `combine/table.ts` `"*"`-aware readers intersect;
  `effective.ts` copies the new fields (absent stays absent: X-1 snapshots byte-equal).
- **SEC**: `lock.schema.json` / `FactoryLock` add-on pack entry; `loadAddOnPack`.

### `seams`
- **MAP**: `STEP_DIRS.readers`, `READERS_DIR_FROM_CWD`, `READER_MOUNT_CAPS`; `putFiles(…, {readOnly})`;
  `SandboxSpec.environment?` (+ `SandboxRefused('environment-unsupported')`); Tracker `ItemFacts.crossApp`,
  `setCrossApp` (v0.8 Tracker, still no `complete()`).

### `store` / migrations
- **CHT**: `chat_links (chat_user pk, opaque_id unique, linked_at)`, `LinkStore`.
- **SEC**: `alert_pages (item_key pk, paged_at)` or `work_items.paged_at`: pick one (`PagedKeys.claim`).
- **MAP**: `cross_app_legs` (+ merged-is-final trigger, no DELETE grant); `runs.cross_app_leg` and
  `runs_one_live_per_item` dropped and recreated on `(work_item_id, coalesce(cross_app_leg,0))`. The only
  wave-2 migration that alters an existing v0.x table: run it after every v0.8 migration and re-check the
  X-1 snapshot.

### Wiring (wave-2 wiring agent)
- CHT: `slack` package `team-port.ts`/`team-run.ts`, `slack` depends on `@asf/chat-team` (cruiser rule
  `launcher-mcp-slack-import-only-api` gains `chat-team`); link and install pages on ACC's page server;
  `kit/slack/manifest.yaml`. Owner calls: `failed` → `declined`; owner pinned door vs team mode.
- CUR: `service/src/context/` I/O + schedule tick; `service` gains `@asf/curator`; skill text and
  `staleness.sh` (pack owner).
- SEC: `triggers/alert.ts` (`alertStepInput`, `alertRunMount`), `ops/pages.ts` (`alertRaisePage`),
  `digest/alerts.ts`; CI step `lint:pack` for the pack (human path). Owner choices: template path, triage
  table, log-only start.
- MAP: start-up `checkMultiApp`; checkout include; reader mounts; `outside-app`; `chooseAppTier`; accept
  path `checkCrossAppPlan` + `insertLegs`; `items/cross-app.ts`; release-mark mirror; comment dedupe
  (purpose `cross-app`).
- CMP (scans): scan schedule from TRG's `schedules` (conflict 5).

## Wave 3: NPR, SHD, PRS

- **PRS** (the wave's only contracts): `Redactor` seam (conflict 1), `REDACT_FAILURES`, `maskRedactor`,
  `RedactorEvent`, contract suite to `seams/src/contract/redactor.ts`; `DeployConfig.redactor`
  (`PresidioRedactorConfigSchema` into api, `resolvePresidioConfig` stays); field names `request.text`
  (later `item.title`/`item.body`). Wiring: dynamic import only when configured, `check()` at start (X-4),
  intake redacts before triage, retry from the masked copy, `redactor-unavailable:<reason>`, health/digest
  counts; `deploy/compose.presidio.yaml` (internal network, digest pinned at the wave). `ADAPTERS` entry
  done here.
- **SHD**: drop its own `Redactor` (conflict 1); cruiser rules `shadowing-imports-only-api` and
  `nothing-imports-shadowing-but-cli` (then `cli-imports-api-spec-launcher` allows `shadowing`); pack
  skill `shadow` + `prep.sh` / `factory shadow` entry (pack and CLI owners).
- **NPR**: no contract change of its own, but depends on conflict 7; CI `lint:pack` step (human path);
  owner call on placement.
