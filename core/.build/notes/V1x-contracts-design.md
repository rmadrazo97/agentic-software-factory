# V1x contracts design: the one contract set for v1.x waves 1 to 3

For the wave 1 to 3 contracts agents (plan-v1.x §5). Sources: `requests/ahead-v1x-merge.md` (conflicts C1 to C10), the module requests in `ahead-patches/`, `V8-0.md`. Base: v0.8's tree. Where this file and a module request differ, this file wins. *(ours)* marks a choice no source made.

Every addition is absent by default: nothing bound, loaded, listed or ticked, no row written. Tags: **X1** served catalogue, routes, ticks, goldens unchanged, new tables empty; **X2** no optional package reachable from a default start; **X3** switch only in `DeployConfig`, human-merged Policy or `factory.yaml`; **X4** on and misconfigured fails at start, naming itself.

## 1. The four named conflicts, and the pack list

### D1. One `Redactor` (SHD vs PRS, C1)
**Decision.** PRS's shape, in `api/src/redactor.ts`; `seams` re-exports it and holds the suite (`contract/redactor.ts`); SHD drops its own.
**Reason.** Never throwing and returning the masked copy keeps PRS-2 in the seam, not in every caller. `api` because SHD's local tool imports `api` only, and `mask` lives there.

```ts
export const REDACT_FAILURES = ['unreachable','timeout','aborted','http-error','bad-response',
  'response-too-large','too-long','field-not-configured','anonymizer-mismatch','internal'] as const;
export type RedactFailure = (typeof REDACT_FAILURES)[number];
export const REDACT_FIELDS = ['request.text','item.title','item.body','shadow.text'] as const; // (ours: closed list)
export type RedactField = (typeof REDACT_FIELDS)[number];
export interface RedactRequest { readonly field: RedactField; readonly text: string }
export type RedactResult =
  | { readonly ok: true; readonly text: string; readonly found: Readonly<Record<string, number>> }
  | { readonly ok: false; readonly reason: RedactFailure; readonly masked: string };
export interface Redactor { readonly name: string; redact(req: RedactRequest, signal?: AbortSignal): Promise<RedactResult> }
export const maskRedactor: Redactor; // { ok: true, text: mask(text), found: {} }
export interface RedactorEvent { readonly redactor: string; readonly field: RedactField; readonly ok: boolean;
  readonly reason?: RedactFailure; readonly spans: number; readonly ms: number }
```

The closed field list makes an unknown field fail at parse (X4); `item.*` because v0.8 intake text comes from the tracker.

SHD calls `redact({ field: 'shadow.text', text })`; on `ok: false` it stops the step with `redactor-unavailable:<reason>` and the person reruns naming `maskRedactor` (not the merge note's `ok ? text : masked`). **Reason:** the masked copy "is NOT redacted"; a silent fallback gives less than the person chose, and a mask-only rerun still meets SHD-1. [X1, X4]

### D2. Service secrets in the credential registry (ACC, CHT, TRG; C2)
**Decision.** One registry, `DeployConfig.credentials`, discriminated by `kind`; injection fields only on `run` entries. No `secrets[]`, no `use: 'hook'`.
**Reason.** One list to audit and rotate; a run can never name a service secret (`Policy.apps.*.credentials` takes `run` entries only). Absent `kind` means `run`, so v0.8 files still parse (X1).

```ts
// api/src/deploy.ts: v0.8's regex kept (ACC/CHT's wider one would admit names v0.8 refuses), plus CHT's token refusal
export const CredentialNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
  .refine((s) => !/^(xox[a-z]|xapp|sk-ant|sk-or)-/.test(s), { message: 'a token, not a registry name' });
export const SERVICE_SECRET_KINDS = ['github-app','oauth-app','slack-oauth-client',
  'slack-bot-token','slack-app-token','hook-secret'] as const;
export type ServiceSecretKind = (typeof SERVICE_SECRET_KINDS)[number];
const base = { name: CredentialNameSchema, file: SecretFileSchema, owner: RoleSchema,
  rotatesOn: RotatesOnSchema, production: z.literal(false) };
export const RunCredentialSchema = z.object({ ...base, kind: z.literal('run').optional(),
  host: HostSchema, methods: MethodsSchema, pathPrefixes: PathPrefixesSchema, header: HeaderSchema }).strict();
export const ClientSecretSchema = z.object({ ...base,
  kind: z.enum(['github-app','oauth-app','slack-oauth-client']),
  clientId: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/) }).strict();
export const TokenSecretSchema = z.object({ ...base,
  kind: z.enum(['slack-bot-token','slack-app-token','hook-secret']) }).strict();
export const DeployCredentialSchema = z.union([RunCredentialSchema, ClientSecretSchema, TokenSecretSchema]);
export type DeployCredential = z.infer<typeof DeployCredentialSchema>;
export type RunCredential = z.infer<typeof RunCredentialSchema>;
export function isRunCredential(c: DeployCredential): c is RunCredential; // kind absent or 'run'
export type SecretResolver = (name: string, kind: ServiceSecretKind) => Promise<Uint8Array | undefined>;
```

Checks at start and `validate` (X4): the proxy injects `run` entries only, and a non-`run` name in `Policy.apps.*.credentials` is refused `credential-not-for-runs` [X3]; `accept.oauthClient` names `github-app`/`oauth-app`, `chat.install.*` the Slack kinds, `hooks.sources[].secret` a `hook-secret`; one entry serves one reference; hook secrets are ≥ 32 bytes and distinct; a missing `slack-bot-token` file stops the team door, not the service.

### D3. Step inputs, step kinds and raise kinds (ASK, CUR, SEC; C3)
**Decision.** Append (never replace) three kinds: `ask` (ASK, wave 1); `scan` (TRG, wave 1), the read-only kind of `schedule` and `alert` lanes, whose `alert` variant replaces SEC's script-alert input; `context-review` (CUR, wave 2).
**Reason.** Triage of an alert and a scheduled scan have the same rights (read, maybe raise, never write); TRG needs a step for E-TRG-a/b anyway.

```ts
export const STEP_KINDS = ['triage','build','fix','verify','spec','onboard','ask','scan','context-review'] as const;
export const AnswerStepInputSchema = z.object({ kind: z.literal('ask'), question: MaskedTextSchema,
  scopes: z.array(z.object({ scope: ClaimScopeSchema, commit: ShaSchema }).strict()).min(1) }).strict();
export const ScanInputSchema = z.object({ kind: z.literal('scan'), app: AppNameSchema, lane: LaneNameSchema,
  agent: AgentRefSchema, commit: ShaSchema, trigger: z.enum(['schedule','alert']),
  alert: z.object({ source: HookSourceNameSchema, alertId: DeliveryIdSchema,
    fields: z.record(z.string(), AlertFieldValueSchema) }).strict().nullable() }).strict(); // null iff schedule
export const SCAN_VERDICTS = ['benign','unclear','suspected'] as const;                      // (ours)
export const ScanOutputSchema = z.object({ verdict: z.enum(SCAN_VERDICTS), raiseKey: DedupeKeySchema.nullable() }).strict();
// StepInputSchema: [...v0.7 six, AnswerStepInputSchema, ScanInputSchema, ContextReviewInputSchema]
// STEP_OUTPUT_SCHEMAS: ask: AnswerOutputSchema, scan: ScanOutputSchema, 'context-review': CandidateSchema
// STEP_LIMITS += askTurns: 12, askTimeoutSeconds: 180, scanTurns: 30 (ours), contextReviewTurns: 20 (ours)
// STEP_TOOLS[ask|scan|context-review] = { tools: ['Read','Grep','Glob'],
//   allowedTools: ['Read','Grep','Glob', GET_STEP_INPUT_TOOL_ID], mcp: true, maxTurns: <limit> }
export const RAISE_STEP_KINDS = ['build','fix','ask','scan'] as const satisfies readonly StepKind[];
// STEP_WRITE_SCOPE += ask: [], scan: [], 'context-review': ['AGENTS.md','**/AGENTS.md','context/**','**/context/**']
```

- `RAISE_TOOL_ID` stays out of `STEP_TOOLS` (ASK put it in): v0.5 adds it per launch when the kind is in `RAISE_STEP_KINDS` and the agent's `tools` and `ceilings.tools` hold `raise`. One gate.
- SEC's output becomes `{verdict, raiseKey}`, its raise goes through the tool; SEC re-records its goldens.
- An empty write scope refuses every path: TRG-4 and ASK's "writes nothing".
- A run-less ask cannot raise: `work_items` requires `(origin = 'agent') = (raised_run_id IS NOT NULL)`. **Decision:** an ask runs under a `runs` row, trigger `ask`; `ask_log.run_id` unique. **Reason:** v0.5's one-raise-per-run backstop, metering and `kill` apply unchanged. [X1, X3]

### D4. `alert` and `schedule` triggers and `DeployConfig.schedules` are TRG's (C4, C5)
**Decision.** TRG's wave 1 contracts add the clock half too.

```ts
export const RUN_TRIGGERS = ['request','retry',...EVENT_KINDS,'replay','schedule','alert','ask'] as const; // TRG, then ASK
export const LANE_TRIGGERS = ['request','session','schedule','alert'] as const;
export const LaneNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export const CronSchema = z.string().max(100);            // 5 fields, UTC; parsed by parseCron at start (X4)
export const SCHEDULE_MIN_INTERVAL_MINUTES = 60;          // (ours)
export const DeploySchedulesSchema = z.record(LaneNameSchema, CronSchema)
  .refine((r) => Object.keys(r).length <= 16);
export type DeploySchedules = z.infer<typeof DeploySchedulesSchema>;
export interface HookSourceConfig { name: string; kind: HookSourceKind; secret: string; // a hook-secret name
  app?: string; lane?: string;  // (ours) required for kind 'alert': which app's alert lane runs
  maxBodyBytes?: number; perHour?: number; fields?: Record<string, AlertFieldSpec>;
  windowSeconds?: number; replayRetentionHours?: number }
export interface HooksConfig { listen: { host: string; port: number }; sources: HookSourceConfig[] }
// DeployLaunchFields += hooks?: HooksConfig; schedules?: DeploySchedules
```

- `subset-table.ts`: lane and Policy trigger narrowings admit `schedule` and `alert`, one trigger per lane. A `schedule` lane fires only with `schedules[lane]`; an `alert` lane only through a source naming it. [X3]
- `hooks.listen.host` passes v0.8's `checkListen` (loopback or private). [X4]
- `runs_trigger_check` admits both since the initial migration, but v0.8's `runs_replay_form` demands an item on every non-replay run: TRG's migration relaxes it (§6).
- Moved verbatim from `@asf/webhooks` into `api/src/triggers.ts`: `WakeUp` (+ `ForgeWakeUp`, `AlertWakeUp`), `GITHUB_WAKE_EVENTS`, `CapNotice`, `REJECT_REASONS`, `WEBHOOK_TAMPER_SIGNAL`, `ALERT_FIELD_KINDS`, `AlertFieldSpec`, `AlertFieldValue`, `DeliveryLedger`, `ALERT_HEADERS`, the `asf-hook-v1` base string. `SecretResolver` is D2's. CUR and CMP read these names.

### D5. Add-on packs (SEC vs NPR, C7)
**Decision.** `ADD_ON_PACKS = ['security', 'new-product']`, both through one `loadAddOnPack`. NPR placement stays an owner call; folding it into `core` deletes the entry.
**Reason.** A closed list refuses NPR's pin; a pin is human-merged, so the entry widens nothing.

```ts
export const ADD_ON_PACKS = ['security', 'new-product'] as const;
export type AddOnPack = (typeof ADD_ON_PACKS)[number];
export interface LockedPack { readonly alias: 'core' | AddOnPack; /* v0.3 fields unchanged */ }
export interface FactoryLock { readonly packs: { readonly core: LockedPack } & { readonly [K in AddOnPack]?: LockedPack } }
// spec: loadAddOnPack(alias: AddOnPack, files: PackFiles): AddOnPackContents   // throws `<alias> pack refused: …`
```

It reads only `pack.yaml`, `agents/*.md`, `skills/*/SKILL.md`; refuses `policies/` and any `triggers`, `routes`, `hooks`, `schedules`, `lanes`, `model` key; narrows agent tools to `raise`; names `<alias>:<name>`. [X1: no read without a pin; X3; X4]

## 2. The other conflicts

- **C6 (dependency-cruiser).** Per module, a "may import" rule and an importer allow-list; a static importer under `service/src/<module>/` is itself reached only by `wiring.ts`'s dynamic `import()` when switched on. [X2]

| Package | Imports only | Imported only by |
|---|---|---|
| accept-screen, ask | api (ask: + seams) | `service/src/wiring.ts` |
| webhooks | api, seams | `service/src/triggers/hooks.ts`, wiring |
| campaigns | api, seams | `service/src/gates/sweep.ts`, wiring |
| curator | api | `service/src/context/**`, wiring |
| multi-app | api | `spec`, `service/src/{mounts,items/cross-app}.ts` (absent fields: no-op) |
| chat-team | api | wiring, `packages/slack/src/team-*.ts` |
| script-monitor (`ops/`) | api | `service/src/{triggers/alert,ops/pages,digest/alerts}.ts`, packs/security |
| shadowing | api | `cli` |
| redactor-presidio | seams, zod | wiring (`ADAPTERS`, done) |

- **C8 (pages, digest).** TRG's cap notice uses the existing page kind `tamper.signal`. SEC adds `'alert.raise'` to `PAGE_KINDS` (the fifth; v0.8 has four; `AlertRaisePage.kind` takes the dotted form). One digest line, `interface AlertWeekCounts { alerts: number; capped: number; benign?: number; raised?: number }`: TRG defines it, SEC fills the optional two; `capped` = TRG-6's capped deliveries + `raise.cap_hit` from `alert` runs, counted once. [X1]
- **C9 (`alert_events`).** Add `app` and `run_id uuid UNIQUE REFERENCES runs`, set in the alert run's insert transaction. SEC's evidence check: `delivery_id = alertId` and `run_id` = the raising run. **Reason:** a run can cite only its own alert. `hook_deliveries` stays in TRG's migration.
- **C10 (doors).** The accept hand-over (`url`) is not an owner-only command: in team mode it goes to the requester's DM; accept completes only on the page or in `factory accept` (ACC-1). `chatUser` joins `AskInputSchema` in wave 2, optional. One wiring agent per wave owns door edits.
- **CHT link key.** `forge:<id>` becomes v0.8's person ID (`chat_links.person`). **Reason:** V8-14 drops `forge:` actors; forgetting a person must drop the link.
- **CMP `RecipeRunner`.** Seam, suite and fake only; no adapter, no `ADAPTERS` entry. `SweepMode` defaults to `'one-pr-per-run'` (no service rule) until owner call 10. [X1, X2]
- **ORT.** No contract. The stale `route-openrouter`/`route-anthropic` ahead packages are superseded by v0.7's `route-key`: no references. The refusal lift waits on spike OR-1.

## 3. Wave 1: ACC, TRG, CMP (skill), ASK, ORT

| Module | Contract (package) | Kept |
|---|---|---|
| ACC | **api:** `AcceptDeployConfigSchema {url, oauthClient: CredentialName, listen?: {host: '127.0.0.1'\|'::1', port}}` strict; `DeployLaunchFields.accept?`; `DEFAULT_ACCEPT_LISTEN`; `DEFAULT_PORTS.accept = 7463`; `AcceptHandoverSchema.url: z.url().optional()`; `AcceptBriefViewSchema {key, app, brief: BriefView \| null, credentials: CredentialName[] ≤ 32}` (a new view: `status`'s served output must not change); `brief.accepted.via?: 'page'`. **context.ts:** `Caller.via?: 'page'` only | X1, X3, X4 |
| TRG | D2, D4, `scan` (D3), C8, C9; `LOG_EVENTS['alert.received'] = {source, fields: int ≤ 32}`; `tamper.signal` extras `source`, `reason: RejectReason`; `EXPORT_MAP` null for every new event (all waves); store port below | X1 to X4 |
| ASK | **api/src/ask.ts**: ASK's schemas verbatim (`AskReplySchema` claims carry `scope`: confirmed), `ASK_LIMITS`, `ASK_REFUSALS` (7); `ACTIONS.ask` (`/v1/ask`, all doors, `mutates: true`); `DeployAskConfigSchema = z.object({}).strict()`, `DeployLaunchFields.ask?`; D3 rows; `LOG_EVENTS['ask.answered'] = {claims, dropped, repos}` and `['ask.refused'] = {rule}`. **seams:** `Forge.canRead(r: Repo, user: {login: string; id: number}): Promise<boolean>` (throws `ForgeError('unavailable')`, never cached), `FakeForge.allowRead`, four contract cases. `AskLogStore` stays in `@asf/ask` | X1, X2, X3, X4 |
| CMP | **seams:** CMP §2's types verbatim, `RecipeRunner { readonly name: string; run(r: RecipeRunRequest): Promise<RecipeRunResult> }`, its suite and fake | X1, X2 |
| ORT | none | — |

TRG store port, in `api/store.ts`:

```ts
claimHookDelivery(i: { source: string; keys: readonly string[]; expiresAt: Date }): Promise<'new' | 'seen' | 'full'>;
purgeHookDeliveries(now: Date): Promise<number>;
insertAlertRun(e: { source: string; deliveryId: string; app: string; lane: string;
  fields: Readonly<Record<string, AlertFieldValue>> }): Promise<{ runId: string } | 'seen'>;
alertOfRun(runId: string): Promise<{ deliveryId: string; source: string;
  fields: Readonly<Record<string, AlertFieldValue>> } | null>;
scheduleFired(app: string, lane: string): Promise<Date | null>;
markScheduleFired(app: string, lane: string, at: Date): Promise<void>;
```

## 4. Wave 2: CHT, CUR, SEC, CMP (scans), MAP

| Module | Contract | Kept |
|---|---|---|
| CHT | **api/src/chat.ts:** `ChatDeployConfigSchema {kind: 'slack', workspace, install: {oauthClient, botToken, appToken}: CredentialName, channels?: SlackTeamChannelId[] ≤ 50}` strict, which needs `accept`; `DeployLaunchFields.chat?`; CHT §1 constants; `SlackTeamChannelIdSchema`, `SlackDmChannelIdSchema = SlackChannelIdSchema`; `chatUser: ChatUserKeySchema.optional()` on `request`, `status`, `needsYou`, `ask`; actions `chatWhoami`, `chatLinkCode`, `chatUnlink` (slack only); team views; `status view: 'external'` (MCP only); `chat.linked`/`chat.unlinked` (`{}`); `LOCAL_FILES.slackTeam`; `LinkStore` keyed by `person: PersonId` | X1, X2, X3, X4 |
| CUR | **api/src/context-review.ts**: CUR §2 verbatim, plus `FindingSchema`, `ProposalKindSchema`, `CandidateSchema`; `ContextReviewInputSchema` appended; D3 rows | X1, X3 |
| SEC | **api:** `EVIDENCE_KINDS += 'alert'`; `EvidenceSchema += {kind: 'alert', alertId: DeliveryIdSchema}`; `SCRIPT_MONITOR_ALERT_FIELDS`; `ScriptAlertFieldsSchema` (derived; the `alert.fields` of a `scan` input on a script-monitor source); `scriptRaiseKey(script, newHash)`; `ALERT_RUN_WITHHELD`; `AlertRaisePage`; `PAGE_OWNERS_MAX = 10`; `PAGE_KINDS += 'alert.raise'`; D5 types. **spec:** `lock.schema.json`, `loadAddOnPack`. **store port:** `PagedKeys.claim(itemKey: string): Promise<boolean>` | X1, X3, X4; SEC-1 by `ALERT_RUN_WITHHELD` |
| CMP scans | none: reads `schedules[<scan lane>]`; the lane's step kind is `scan` | X3 |
| MAP | Its request §1 to §8 verbatim (no conflict): `START_CHECKS`/`PUBLISH_CHECKS`/`BRIEF_REFUSAL_CHECKS` codes, `crossapp.*` events, `DraftBriefSchema.crossApp?`, `EffectivePolicy.apps.*.readers?: string[]`, `EffectiveConfig.apps.*.{path?, environment?}: string \| null`, `Run.crossAppLeg: number \| null`, `insertLegs`/`moveLeg`/`legs`; seams `putFiles(h, tar, destRel, o?: {readOnly?: boolean})`, `SandboxSpec.environment?`, `Tracker.setCrossApp(key: string): Promise<void>`, `ItemFacts.crossApp: boolean` | X1 (snapshots byte-equal), X3, X4 |

## 5. Wave 3: PRS only (NPR and SHD change no contract)

- **PRS:**
  - D1's `api/src/redactor.ts` and the seams re-export.
  - `seams/src/contract/redactor.ts`: `redactorContract` and `RedactorContractEnv`, plus `CONTRACT_SECRETS`, run on `maskRedactor`.
  - `api`: `PresidioRedactorConfigSchema` with `fields: Partial<Record<RedactField, RedactorFieldConfig>>`, at least one entry; `DeployLaunchFields.redactor?: PresidioRedactorConfig`.
  - Absent means `maskRedactor`. [X1; X2: dynamic import; X4: `check()` at start]
- **SHD:** cruiser rules `shadowing-imports-only-api` and `nothing-imports-shadowing-but-cli`. [X2]
- **NPR:** its pin works through D5, which lands in wave 2. [X3]

## 6. Migrations (forward only; one per module; after `20261207000000001_items_out.sql`)

Dates are merge dates: rename if a wave merges later, keep the order.

| File | Content | Kept |
|---|---|---|
| `20261210000000000_trg.sql` | `schedules (app, lane, last_fired_at, PK (app, lane))`; `alert_events (id bigserial PK, source, delivery_id, app, fields jsonb, received_at, run_id uuid UNIQUE REFERENCES runs, UNIQUE (source, delivery_id))`; `hook_deliveries` (TRG §3); `runs_replay_form` → `runs_form`: replay as v0.8, `alert` no item/brief/branch/PR (TRG-4), `schedule` no item/brief, else as v0.8 | X1 |
| `20261210000000001_ask.sql` | `ask_log` as ASK's file, plus `run_id uuid NOT NULL UNIQUE REFERENCES runs` (D3). `runs_trigger_check += 'ask'`. `runs_form` gains `ask` (no item, brief, branch or PR) | X1 |
| `20261220000000000_cht.sql` | `chat_links (chat_user text PK CHECK, person uuid NOT NULL UNIQUE REFERENCES person_ids (opaque_id) ON DELETE CASCADE, linked_at)` | X1 |
| `20261220000000001_sec.sql` | `alert_pages (item_key text PK, paged_at timestamptz NOT NULL)`, insert-only; a table, not `work_items.paged_at`, so no v0.x table changes | X1 |
| `20261220000000002_map.sql` | MAP §8 verbatim; last, as it alters `runs` (item-less runs stay outside the unique index) | X1; re-check snapshots |

Wave 3 has no migration. Each store migration test's `LATER_MIGRATIONS` gains these.

## 7. Not contracts

Wiring per each module request; `core/OWNERS` rows; CI `lint:pack` steps (a person's path). Open owner calls: NPR placement, CMP call 10, CHT calls 1 to 4, SEC's template path, triage table, log-only start.
