// v0.8 (plan-v0.8 §5): the launch-ready contracts that are not the tracker's, the heartbeat's or
// `sre`'s: people's levels, the kill scopes, pages, operator access, `patch.stale`, the restore
// check, the item gate and replay. Requests ahead-v08-operator 1 and 2, ahead-v08-release 2, 5 to 7
// moved the shapes in from the packages' `proposed-contract.ts`. Every log-data shape is strict and
// holds codes, counts, times and IDs only.
import { z } from 'zod';
import { DUMP_NAME_RE, RESTORE_CHECK_FAILURES } from './dump.js';
import { AppNameSchema, Sha256HexSchema, ShaSchema, TimestampSchema, UuidSchema, WorkItemKeySchema } from './ids.js';
import { ITEM_GATE_REASONS } from './tracker.js';

// ---- people (3.5) ----

/**
 * A person's level, from host teams (`Policy.levels.{ship,build,propose}` map team slugs), strongest
 * first. A person in no mapped team, a bot, or missing data is a non-member: no level (`null`).
 * `LEVELS` in `export.ts` is the observation level (`DEFAULT`/`WARNING`/`ERROR`), hence the name.
 */
export const PERSON_LEVELS = ['ship', 'build', 'propose'] as const;
export type PersonLevel = (typeof PERSON_LEVELS)[number];

/**
 * Why a person may not act (request ahead-v08-people 1; `ApiError('refused', …, rule)` and refusal
 * rows). `not-a-member`: in no team the levels name. `level-too-low`: a member below the action's
 * level. `level-unreadable`: the forge, the Policy or the roster could not be read (inv-78).
 */
export const PEOPLE_REFUSALS = ['not-a-member', 'level-too-low', 'level-unreadable'] as const;
export type PeopleRefusal = (typeof PEOPLE_REFUSALS)[number];

/** True when `held` is at least `needed` (`ship` > `build` > `propose`); `null` holds nothing. */
export function levelAtLeast(held: PersonLevel | null, needed: PersonLevel): boolean {
  return held !== null && PERSON_LEVELS.indexOf(held) <= PERSON_LEVELS.indexOf(needed);
}

// ---- the kill switch (3.1, inv-83) ----

/** v0.8: `kill --app <name>` joins run and factory (blocks the app's claims, stops its proxies and sandboxes). */
export const KILL_SCOPES = ['run', 'app', 'factory'] as const;
export type KillScope = (typeof KILL_SCOPES)[number];

// ---- pages (3.1, inv-83, inv-84) ----

/**
 * What pages: the three `ERROR` cases of v0.4's export and `patch.stale` (OP-2). v0.8 agentic
 * defence (plan-v0.8-security §4): `alert.raise`, a private raise admitted as a new item from an
 * `alert` run (`AlertRaisePage`), once per item key; `security.fix`, a watch item's fix pull request
 * ready for a person (`critical`, `high`, `MAL-`: call 4). Neither is sent while its module is off.
 */
export const PAGE_KINDS = [
  'isolation.unavailable',
  'tamper.signal',
  'export.failed',
  'patch.stale',
  'alert.raise',
  'security.fix',
] as const;
export type PageKind = (typeof PAGE_KINDS)[number];
/**
 * The page kinds `ours` gets as `{kind, count}` only (review A4: our webhook never learns which app,
 * item or package; the client's contact gets the full page). Unfurling is off for both.
 */
export const COUNT_ONLY_PAGE_KINDS = ['alert.raise', 'security.fix'] as const satisfies readonly PageKind[];
export type CountOnlyPageKind = (typeof COUNT_ONLY_PAGE_KINDS)[number];
/** What `ours` receives for a `COUNT_ONLY_PAGE_KINDS` page: the kind and how many, nothing else. */
export const OursCountPageSchema = z
  .object({ kind: z.enum(COUNT_ONLY_PAGE_KINDS), count: z.number().int().positive() })
  .strict();
export type OursCountPage = z.infer<typeof OursCountPageSchema>;
/** Every page goes to both: ours (one write-only webhook per client) and the client's contact. */
export const PAGE_DESTINATIONS = ['ours', 'client'] as const;
export type PageDestination = (typeof PAGE_DESTINATIONS)[number];

/** `page.sent`: one row per destination tried. `ok` false: that destination failed (the other is still tried). */
export const PageSentDataSchema = z
  .object({ kind: z.enum(PAGE_KINDS), destination: z.enum(PAGE_DESTINATIONS), ok: z.boolean() })
  .strict();
export type PageSentData = z.infer<typeof PageSentDataSchema>;

// ---- operator access (3.1, inv-84; request ahead-v08-operator) ----

/** PAM services the session hook reports by name; any other is `other` (cron and the like are not hooked). */
export const HOOK_SERVICES = ['sshd', 'login', 'su', 'sudo', 'other'] as const;
export type HookService = (typeof HOOK_SERVICES)[number];

/**
 * The OS account, as a class (`account`; ahead-v08-operator's `user`, renamed: no digest key may
 * read as a person, inv-31): never a login name, so no person's name reaches the run log (3.5, opaque
 * IDs). `root`, or `other` for every other login. Decision 62: there is no OS user of ours (a pass
 * logs in as the host's own login user, as the client's people do), so no class says "ours"; the
 * grant's read or write is its cloud role, which the cloud audit log records.
 */
export const ACCESS_ACCOUNTS = ['root', 'other'] as const;
export type AccessAccount = (typeof ACCESS_ACCOUNTS)[number];

/** Linux `pid_max` ceiling (2^22). */
export const MAX_SESSION_PID = 4_194_304;

/**
 * `operator.access`: one row per hook report. `at` is when the hook ran (the row's own `at` is when
 * it was written). `session` is the PID of the sshd/login process that opened the session; open and
 * close share it, which is how the digest pairs them. `unreadable` keeps inv-84's "every host
 * session the hook sees is recorded" when a line does not parse or its time is off by more than
 * 120 s: the service still writes a row, with the receive time and nothing else. No remote host and
 * no TTY: personal data with no named use. Row columns: no item, run or step; actor `service`.
 */
export const OperatorAccessDataSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.enum(['open', 'close']),
      at: TimestampSchema,
      account: z.enum(ACCESS_ACCOUNTS),
      service: z.enum(HOOK_SERVICES),
      session: z.number().int().positive().max(MAX_SESSION_PID),
    })
    .strict(),
  z.object({ kind: z.literal('unreadable'), at: TimestampSchema }).strict(),
]);
export type OperatorAccessData = z.infer<typeof OperatorAccessDataSchema>;

/**
 * `DigestView.operatorSessions[]`: one line per host session (scenario (cb): two events, one line).
 * `openedAt` is null for a close whose open the service missed; `closedAt` null for a session still
 * open at digest time; `minutes` only when both ends are known.
 */
export const OperatorSessionRowSchema = z
  .object({
    account: z.enum(ACCESS_ACCOUNTS).nullable(),
    service: z.enum(HOOK_SERVICES).nullable(),
    openedAt: TimestampSchema.nullable(),
    closedAt: TimestampSchema.nullable(),
    minutes: z.number().int().nonnegative().nullable(),
    unreadable: z.boolean(),
  })
  .strict();
export type OperatorSessionRow = z.infer<typeof OperatorSessionRowSchema>;

// ---- rings and install (3.1, 3.6) ----

export const PATCH_COMPONENTS = ['image', 'pack'] as const;
export type PatchComponent = (typeof PATCH_COMPONENTS)[number];
/** `patch.stale` (telemetry: `component`, `age_days`), counted from the day a release was offered (OP-2). */
export const PatchStaleDataSchema = z
  .object({ component: z.enum(PATCH_COMPONENTS), ageDays: z.number().int().nonnegative() })
  .strict();
export type PatchStaleData = z.infer<typeof PatchStaleDataSchema>;

/**
 * `install.restore_checked` (3.1, inv-82; request ahead-v08-ops 4): what `factory-admin restore
 * --check` found. Codes and numbers only: the dump's name, how many tables were compared and how
 * many differed, and the failure. Never a key, a path, a row or a table's content. `ok` exactly
 * when `failure` is null.
 */
export const RestoreCheckedDataSchema = z
  .object({
    ok: z.boolean(),
    dump: z.string().regex(DUMP_NAME_RE).nullable(),
    tables: z.number().int().nonnegative(),
    mismatched: z.number().int().nonnegative(),
    failure: z.enum(RESTORE_CHECK_FAILURES).nullable(),
  })
  .strict()
  .refine((r) => r.mismatched <= r.tables && (!r.ok || r.mismatched === 0), { message: 'ok ⇒ no mismatch' })
  .refine((r) => r.ok === (r.failure === null), { message: 'ok exactly when there is no failure' });
export type RestoreCheckedData = z.infer<typeof RestoreCheckedDataSchema>;

/**
 * `dump.stored` (3.1, inv-82; v0.8 security review 4): the dump the service just stored, by name,
 * with the SHA-256 of its ciphertext as it left the host and its size. The restore check restores
 * only the dump `factory_state` names, and only when the bytes it reads back have this digest.
 */
export const DumpStoredDataSchema = z
  .object({
    name: z.string().regex(DUMP_NAME_RE),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().nonnegative(),
  })
  .strict();
export type DumpStoredData = z.infer<typeof DumpStoredDataSchema>;

/** `item.gated` (inv-71): a polled item no level-holder created; triage only, `non-member` for good. */
export const ItemGatedDataSchema = z.object({ reason: z.enum(ITEM_GATE_REASONS) }).strict();
export type ItemGatedData = z.infer<typeof ItemGatedDataSchema>;

// ---- replay (3.6, inv-80; request ahead-v08-release 6, 7) ----

/** The newest merged items of this many days form the set. */
export const REPLAY_WINDOW_DAYS = 30;
/** Each item runs this many times per runner. */
export const REPLAY_REPEATS = 3;
/** At most this many runs per set (items × repeats × 2 runners); a bigger request is refused, not trimmed. */
export const REPLAY_MAX_RUNS = 200;

/** A replay run's grade; `infra` is shown apart, never a fail (agents "Scoring: replay"). */
export const REPLAY_OUTCOMES = ['passed', 'failed', 'infra'] as const;
export type ReplayOutcome = (typeof REPLAY_OUTCOMES)[number];
/** Why a replay set ended. */
export const REPLAY_END_REASONS = ['scored', 'inputs-expired', 'set-changed', 'killed'] as const;
export type ReplayEndReason = (typeof REPLAY_END_REASONS)[number];
/** Why the next replay run has not started. */
export const REPLAY_WAITS = ['paused', 'live-work', 'budget', 'month-unknown', 'unpriced', 'runner-gone'] as const;
export type ReplayWait = (typeof REPLAY_WAITS)[number];

/** A runner's name as `runners.<name>` declares it. */
export const RunnerNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** One item of a fixed set: the stored brief, the start commit and the merged test files. */
export const ReplayItemSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    agent: z.enum(['implementer', 'sre']),
    briefId: UuidSchema,
    briefSha256: Sha256HexSchema,
    appCommit: ShaSchema,
    mergeCommit: ShaSchema,
    testFiles: z.array(z.string().min(1)).min(1),
    inputsExpireAt: TimestampSchema,
  })
  .strict();
export type ReplayItem = z.infer<typeof ReplayItemSchema>;

/**
 * One replay run: the replay form a `StepExecutor` takes (`ReplayStepRequest.run` in the service).
 * The literals are the read-only rule (inv-80): no work item, no publish, no `raise`, no branch; the
 * grader has no model and `egress: none`. A run that says otherwise does not parse.
 */
export const ReplayRunSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{16}:[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}:[a-z][a-z0-9-]{0,31}:[123]$/),
    setId: Sha256HexSchema,
    trigger: z.literal('replay'),
    key: WorkItemKeySchema,
    app: AppNameSchema,
    agent: z.enum(['implementer', 'sre']),
    runner: RunnerNameSchema,
    n: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    workItem: z.null(),
    publish: z.literal(false),
    raise: z.literal(false),
    branch: z.null(),
    start: z.object({ briefId: UuidSchema, briefSha256: Sha256HexSchema, appCommit: ShaSchema }).strict(),
    deny: z.array(z.string()),
    maxBudgetUsd: z.number().positive(),
    grade: z
      .object({
        model: z.null(),
        egress: z.literal('none'),
        fromCommit: ShaSchema,
        addFiles: z.array(z.string().min(1)).min(1),
      })
      .strict(),
    inputsExpireAt: TimestampSchema,
  })
  .strict();
export type ReplayRun = z.infer<typeof ReplayRunSchema>;

const usd = z.number().finite().nonnegative();
const RunnerColumnSchema = z
  .object({
    itemsPassed3of3: z.number().int().nonnegative(),
    /** Mean dollars per run over items passed 3 of 3. */
    usdPerPassedRun: usd.nullable(),
    usdOnFailedItems: usd,
    /** The highest single-run cost on a passed item: it sizes `maxBudgetUsd` (cost). */
    highestPassedRunUsd: usd.nullable(),
    infraFailures: z.number().int().nonnegative(),
  })
  .strict();

/** The scored table (`release`'s `scoreReplay`). Keys only, never a title. */
export const ReplayTableSchema = z
  .object({
    setId: Sha256HexSchema,
    runner: RunnerNameSchema,
    incumbent: RunnerNameSchema,
    itemsCompared: z.number().int().nonnegative(),
    columns: z.record(RunnerNameSchema, RunnerColumnSchema),
    /** Items the incumbent passed 3 of 3 and the candidate did not; a person reads each. */
    regressions: z.array(WorkItemKeySchema),
    /** Items left out of the comparison: a missing result or an infra failure on either side. */
    incomplete: z.array(WorkItemKeySchema),
    worstCaseUsd: usd,
    advisory: z.boolean(),
    /** "No regressions in N items still allows about 1 in M" (95% bound). */
    bound: z.string().max(200),
    /** The default rule; a person promotes by merging, never the table. */
    recommendation: z.enum(['promote', 'keep', 'read-regressions']),
  })
  .strict();
export type ReplayTable = z.infer<typeof ReplayTableSchema>;

/**
 * What `replay {runner, set?}` answers (request ahead-v08-replay 3): one shape for every phase.
 * `planned`: the set is fixed; the worst-case cost (every run at its runner's dollar limit) is the
 * first line a door prints; the runs wait behind live work. `running`, then `scored` (the table) or
 * `ended` early (`inputs-expired`, `set-changed`, `killed`; the table so far). Keys and counts only.
 */
export const ReplayViewSchema = z
  .object({
    phase: z.enum(['planned', 'running', 'scored', 'ended']),
    setId: Sha256HexSchema,
    runner: RunnerNameSchema,
    incumbent: RunnerNameSchema,
    fixedAt: TimestampSchema,
    items: z.number().int().nonnegative(),
    runs: z.number().int().nonnegative().max(REPLAY_MAX_RUNS),
    graded: z.number().int().nonnegative(),
    worstCaseUsd: usd,
    advisory: z.boolean(),
    tooFewItems: z.boolean(),
    /** Counts per exclusion reason (the planner's and the service's own, e.g. `unknown-app`). */
    excluded: z
      .array(z.object({ reason: z.string().regex(/^[a-z][a-z-]{0,39}$/), count: z.number().int().positive() }).strict())
      .max(32),
    waiting: z.enum(REPLAY_WAITS).nullable(),
    ended: z.enum(['inputs-expired', 'set-changed', 'killed']).nullable(),
    table: ReplayTableSchema.nullable(),
  })
  .strict()
  .refine((v) => v.graded <= v.runs, { message: 'graded ≤ runs' })
  .refine((v) => (v.phase === 'ended') === (v.ended !== null), { message: 'ended exactly in phase ended' })
  .refine((v) => v.phase !== 'scored' || v.table !== null, { message: 'a scored view has its table' });
export type ReplayView = z.infer<typeof ReplayViewSchema>;
