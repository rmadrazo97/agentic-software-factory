# Wave-1 delta (wave-0 owner, 2026-11-30)

Wave-1 requests applied before wave 2. Read this before you code against `api`, `seams`, or the migration.
State: `tsc -b` passes for every package except `sandbox-poc` (WP-3 is still building). Biome passes everywhere except WP-3's files. dependency-cruiser finds no violations.
Tests: api 107, seams 80, store 80 (was 78, plus 2 CHECK cases, on dev-pg), harness-claude 113 (+1), mcp 38, cli 60, launcher 45, spec 199.

## Migration (`store/migrations/20261130000000000_initial.sql`, fixed in place: v0.1 is unreleased)
- `run_log.actor` CHECK is api's `Actor` exactly: `service`, `owner:<id>@cli|slack`, `forge:<id>`. Ids are limited to 19 digits.
- `runs.trigger` also allows `retry`.
- `runs.spend_note` CHECK is `IN ('seat, uncounted')`.
- New CHECK: a run waiting on review has `expires_at` set. `expires_at` is the claim lease while the run is `queued` and the review deadline while it waits on review.
- A database migrated from the old file must be dropped and migrated again. Every test database is fresh, so tests are not affected.

## api
- `WorkItem.requestTextId: string | null`. It is null once the request text has expired.
- `SPEND_NOTES` / `SpendNote` (`'seat, uncounted'`). `Run.spendNote` and `NewRun.spendNote` use this type.
- `DRAFT_BRIEF_EXPIRY_DAYS = 14` and `REVIEW_WAIT_EXPIRY_DAYS = 14` (§8).
- `RunMove.expiresAt?: Date | null`. Every move writes `expires_at`; when you omit it, the move clears it. It is required when you move into `waiting` with `waitKind: 'review'`, and the store refuses the move with `StoreConflictError('state')` without it. WP-14: pass `now + REVIEW_WAIT_EXPIRY_DAYS`. To find expired waits, use `listRuns({ states: ['waiting'], waitKind: 'review' })` and filter on `expiresAt`.
- `EffectiveLane.name: string`. The spec layer still narrows it to `development` (WP-2 may drop that). `Run.lane` and `LANES` are unchanged: they hold the lane kind.
- `ConfigView.session: { kitText, mcpUrl }` is required. WP-10 fills it from `ctx.pack.sessionKitText` and `http://127.0.0.1:<ports.mcp>/mcp`.
- `MCP_FAULTS` / `McpFault` (`'unavailable'`).
- `CLAUDE_NEVER_PERMISSION_MODES` is now `bypassPermissions, auto, manual, plan, default`.

## seams
- New re-exports from api: `CLAUDE_AUTOUPDATE_ENV`, `CLAUDE_CLEAR_LIST`, `CLAUDE_HARNESS_TYPE`, `CLAUDE_NEVER_FLAGS`, `CLAUDE_NEVER_PERMISSION_MODES`, `CLAUDE_PERMISSION_MODE`, `CLAUDE_PERMISSION_PROMPTS`, `CLAUDE_STEP_OPTIONS`, `CLAUDE_STEP_SWITCHES`, `GET_STEP_INPUT_TOOL(_ID)`, `HARNESS_ENV_KEYS`, `MCP_PATH`, `MCP_SERVER_NAME`, `mcpConfigFor`, `parseClaudeVersion`, `START_CHECKS`, `STEP_KINDS`, `STEP_LIMITS`, `STEP_TOOLS`, `factoryBranch`, `isFactoryBranch` (WP-5's note).
- These are additive only. Nothing that seams exported before was changed.

## Follow-ups applied in owned packages
- store: the actor codec (`encodeActor`/`decodeActor`, also dropped from the package exports), the derived `retry` trigger and the spend-note stripping are removed. `moveRun` writes `expires_at`. Tests were updated to match.
- harness-claude: `constants.ts` re-exports the shared values from seams. The local copies of the clear list, never-flags, step table, version parser, never-modes and auto-update env are gone. `DEFAULT_PERMISSION_MODE` is typed against the allow-list, so an api default outside it fails to compile. `constants.test.ts` pins the values literally.
- mcp: `authorize.ts` and `client.ts` use `McpFault`.
- cli: `factory start` calls `config` and passes `session.kitText` and `session.mcpUrl`. Removed: `CliDeps.loadSessionKit`, `ASF_SESSION_KIT`, `service-config.mcpUrl` and the MCP port read. Test fixture `configView` now carries `session`.
- launcher: the test fixture `configView` gained `session`, because `ACTIONS.config.output.parse` requires it. No source change.

## Not applied
- WP-5 note (seams `isFactoryBranch`): the re-export was added, but `forge-github/src/names.ts` keeps its stricter copy. That is WP-5's choice.
- WP-6 and WP-9 #1 were already applied by the coordinator.
