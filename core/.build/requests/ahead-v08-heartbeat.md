# ahead-v08-heartbeat: requests for V8-0 (contracts) and wave A

Built ahead in `core/packages/heartbeat` (`@asf/heartbeat`). Its local stand-ins live in
`packages/heartbeat/src/proposed-contract.ts`; once V8-0 lands the starred types there, that file
re-exports them from `@asf/api` / `@asf/seams` and nothing else in the package changes.

## 1. Workspace wiring (root files; coordinator)
- `core/tsconfig.json` `references` gains `{ "path": "./packages/heartbeat" }` (after `./packages/seams`), so
  `pnpm build` builds it. Vitest and dependency-cruiser already pick the folder up.
- `.dependency-cruiser.cjs`, one rule (plan §8 wave B: "heartbeat imports only seams and api"; 3.4: no store, no
  model, no network). The package's own `purity.test.ts` enforces the same today without touching the config:
```js
{
  name: 'heartbeat-imports-only-api-seams',
  comment: 'The heartbeat is a fixed, pure script (plan-v0.8 3.4): api and seams only, no npm package.',
  severity: 'error',
  from: { path: '^packages/heartbeat/', pathNot: TEST_CODE },
  to: { pathNot: ['^packages/(heartbeat|api|seams)/'] },   // also refuses node built-ins and npm packages
},
```
- `packages/service/package.json` gains `"@asf/heartbeat": "workspace:*"` and its tsconfig a reference (V8-6 calls it
  from `observe/digest*.ts`, `value/**`, `gates/**`).

## 2. `packages/seams/src/types.ts` (as plan §5, unchanged)
`ItemFacts { key; trackerId; status: 'open'|'merged'|'completed'|'cancelled'; completedAt: Date|null; reopenedAt: Date[] }`.
The heartbeat reads it with the app from `work_items` (`HeartbeatItem = ItemFacts & { app }`).

Forge additions the heartbeat's inputs need (plan §5 names them; shapes proposed):
```ts
/** Raw CODEOWNERS text at `ref` (root, `.github/`, `docs/`, GitHub's order), or null if none. */
codeowners(repo: Repo, ref: string): Promise<string | null>;
/** Review events on one pull request by persons: forge user ID, kind, time. The service maps the ID to
 *  `person_ids.opaque_id` before anything reaches the heartbeat; no body text. */
reviewEvents(repo: Repo, pr: number): Promise<{ userId: number; kind: 'review' | 'comment'; at: Date }[]>;
```

## 3. `packages/api/src/states.ts`
```ts
// AUTO_MERGE_BLOCKERS (v0.5) gains:
'no-owner', 'non-member',
export const VERDICTS = ['better', 'no better', 'cannot tell'] as const;
export const HEARTBEAT_ROW_STATES = ['value', 'counts-only', 'no-release-data', 'not-measured', 'no-data'] as const;
export const HEARTBEAT_ROW_UNITS = ['changes', 'hours', 'percent', 'usd', 'minutes', 'trips'] as const;
export const HEARTBEAT_ROW_NOTES = ['early weeks', 'reverts and hotfixes, plus reopened items', 'harness-reported',
  'at list price, not a bill', 'forge-visible minutes, a floor', 'still inside 30 days'] as const;
export const OWNER_ACTIVE_WEEKS = 8;
```

## 4. `packages/api/src/actions.ts`: `DigestView` (plan §5 "heartbeat to eight rows, miss?, noOwner?")
Replaces v0.4's `heartbeat[]{n, label, value|null, count, note?}`. Strict, no person key, no title:
```ts
const HeartbeatRowSchema = z.object({
  n: z.number().int().min(1).max(8),
  label: z.string().max(60),
  state: z.enum(HEARTBEAT_ROW_STATES),
  unit: z.enum(HEARTBEAT_ROW_UNITS),
  value: z.number().nullable(),
  count: z.number().int().nonnegative(),
  totals: z.object({ numerator: z.number(), denominator: z.number() }).strict().nullable(),
  window: z.enum(['week', '4 weeks']),
  before: z.number().nullable(),            // only n ∈ {3,4,7}: refine
  notes: z.array(z.enum(HEARTBEAT_ROW_NOTES)),
}).strict();
const AppHeartbeatSchema = z.object({
  app: AppNameSchema,
  week: z.string().regex(/^\d{4}-W\d{2}$/),
  rows: z.array(HeartbeatRowSchema).max(8),
  miss: z.array(z.object({ n: z.union([z.literal(3), z.literal(4)]),
                           lever: z.enum(['maxOpenPRs', 'mergeTiers.autoMerge']) }).strict()).max(2),
}).strict();
// DigestView: heartbeat: z.array(AppHeartbeatSchema)   (one block per app the reader can read)
//             noOwner: z.object({ reason: z.enum(['nobody-named', 'inactive']) }).strict().optional()
```
(`miss?` in the plan is per app here: a miss names one app's number.)

## 5. `packages/api/src/events.ts`
- `owner.absent { reason: 'nobody-named' | 'inactive' }`: written when `ownerNotice(prev, next)` is `absent`.
- Proposed, not in the plan: `owner.returned {}` when it is `returned`, so the "one notice" has its pair in the log
  and the digest can say when the rule lifted. If declined, the service derives "lifted" from the next merge row.

## 6. `packages/api/src/store.ts`
`ownerActivity(since: Date): Promise<{ person: string /* opaque */; kind: 'merge' | 'brief-accept'; at: Date }[]>`:
merges by a person (`merge.decision` with a person actor) and `brief.accepted` rows. Bots and the service never appear.

## 7. `ServiceContext.heartbeat` (plan §5)
The package is pure, so the context can hold the module itself:
```ts
heartbeat: Pick<typeof import('@asf/heartbeat'),
  'weekHeartbeat' | 'series' | 'seriesToCsv' | 'seriesFromCsv' | 'renderHeartbeat' | 'visibleBlocks' |
  'parseCodeowners' | 'factoryOwners' | 'ownerStatus' | 'applyNoOwner' | 'ownerNotice' | 'verdict' | 'noteSchedule'>;
```
`applyNoOwner(report, status)` is called by `gates` after v0.5's `autoMergeReport`, at tier and at merge.

## 8. Open for V8-5 / VA-1 (not requests)
- `simulate` (d by 1,000 simulated series and placebo install dates) and the model fit are VA-1's package
  (plan call 6). `judge.ts` holds the fixed table and takes the model's interval and d as numbers.
