// The action catalogue (C1/C2, ADR-0003, value 2): one Zod definition per action feeds the
// loopback HTTP API (service, WP-10), the CLI (WP-7), the Slack door (WP-17) and the MCP door
// (WP-9). There are no door-only actions; `doors` says which door holds which action in v0.1
// (proposed decision 57), and the service refuses an action called through another door.
//
// Wire: every HTTP action is `POST <path>` with a JSON body (the input) and
// `Authorization: Bearer <api token>` and `x-asf-door: <kind>`; 200 carries the output,
// anything else the `ApiErrorBody`. Outputs are already masked by the service.
import { z } from 'zod';
import { ConfigViewSchema } from './config.js';
import type { DoorKind } from './door.js';
import { RunLogEntryWireSchema } from './events.js';
import { GET_STEP_INPUT_TOOL } from './harness.js';
import {
  AppNameSchema,
  BranchNameSchema,
  Sha256HexSchema,
  ShaSchema,
  TimestampSchema,
  UuidSchema,
  WorkItemKeySchema,
} from './ids.js';
import {
  type HandoverCheck,
  ITEM_STATES,
  ROUTES,
  RUN_REASONS,
  RUN_START_FROM,
  RUN_STATES,
  STEP_STATES,
  TIER_REASONS,
  TIERS,
  WAIT_KINDS,
} from './states.js';
import { DraftBriefSchema, STEP_KINDS, STEP_LIMITS, StepInputSchema, VERDICTS } from './steps.js';

export interface ActionDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly name: string;
  readonly summary: string;
  readonly input: I;
  readonly output: O;
  /** Doors that hold this action in v0.1. */
  readonly doors: readonly DoorKind[];
  /** `POST` path on the loopback API; null when the action is served only as an MCP tool. */
  readonly path: `/v1/${string}` | null;
  /** MCP tool name, when served on the MCP door. */
  readonly mcpTool: string | null;
  /** Changes state (a door must not retry it blindly). */
  readonly mutates: boolean;
}

function action<I extends z.ZodType, O extends z.ZodType, P extends `/v1/${string}` | null>(
  d: ActionDef<I, O> & { path: P },
): ActionDef<I, O> & { readonly path: P } {
  return d;
}

const title = z.string().max(STEP_LIMITS.title);
const url = z.url();
const CheckViewSchema = z
  .object({
    status: z.enum(['ok', 'fail', 'unknown']),
    rule: z
      .string()
      .regex(/^[a-z0-9-]{1,64}$/)
      .optional(),
  })
  .strict();
export type CheckView = z.infer<typeof CheckViewSchema>;

// ---- shared views ----

/** The latest brief of an item. The CLI prints all of it; the Slack door posts only the summary fields. */
export const BriefViewSchema = DraftBriefSchema.extend({
  version: z.number().int().positive(),
  status: z.enum(['draft', 'accepted', 'superseded']),
  sha256: Sha256HexSchema,
  /** False for spec and program routes ("needs v0.3"). */
  acceptable: z.boolean(),
  expiresAt: TimestampSchema,
}).strict();
export type BriefView = z.infer<typeof BriefViewSchema>;

/** One open item, for `status` with no key (and the Slack door's state-change notices). */
export const OpenItemRowSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    state: z.enum(ITEM_STATES),
    reason: z.enum(RUN_REASONS).nullable(),
    /** The brief title, masked, ≤ 80; null before triage ends. */
    title: title.nullable(),
    runState: z.enum(RUN_STATES).nullable(),
    waitKind: z.enum(WAIT_KINDS).nullable(),
    tier: z.enum(TIERS).nullable(),
    prNumber: z.number().int().positive().nullable(),
    prUrl: url.nullable(),
    updatedAt: TimestampSchema,
  })
  .strict();
export type OpenItemRow = z.infer<typeof OpenItemRowSchema>;

/**
 * States of a `session-pr` row. v0.2: `waiting_slot`, a ready pull request beyond the `session`
 * lane's `maxOpenPRs` (§3.2): it gets no review brief until one ahead of it clears.
 */
export const SESSION_ROW_STATES = [
  'draft',
  'in_review',
  'changes_requested',
  'checks_red',
  'base_conflict',
  'approved',
  'waiting_slot',
] as const;
export type SessionRowState = (typeof SESSION_ROW_STATES)[number];

/**
 * A session pull request's place in the review queue (v0.2 §3.2). `max` is the lane number in
 * force (0 with no `attended` lane). `ahead` is how many pull requests must leave the count before
 * this one holds a slot: 0 when it holds one, 1 for the first one waiting, and so on.
 */
const SessionSlotSchema = z
  .object({ ahead: z.number().int().nonnegative(), max: z.number().int().nonnegative() })
  .strict();

/** A posted session review brief (v0.2 §3.3): its verdict and the pull request it is on. */
const SessionReviewBriefSchema = z.object({ verdict: z.enum(VERDICTS), url }).strict();

/** One app's `session` lane, for the launcher's count print (v0.2 §3.4). */
export const SessionLaneCountSchema = z
  .object({
    app: AppNameSchema,
    /** The lane number in force (0 with no `attended` lane: nothing is reviewed). */
    max: z.number().int().nonnegative(),
    /** Ready session pull requests holding a slot (at most `max`). */
    held: z.number().int().nonnegative(),
    /** Ready session pull requests waiting for a slot. */
    waiting: z.number().int().nonnegative(),
  })
  .strict();
export type SessionLaneCount = z.infer<typeof SessionLaneCountSchema>;

/**
 * A "Needs you" row. `id` is stable across calls while the row means the same thing, so a door
 * can diff two answers (Slack notifications): `brief:<key>:<version>`, `run-pr:<runId>:<tier>`,
 * `failed-run:<runId>`, `failed-triage:<key>`, `session-pr:<app>:<number>`,
 * `session-branch:<app>:<branch>`, `session-review:<app>:<number>`.
 *
 * v0.2: the Slack notifier posts nothing for `session-review` rows nor for a `session-pr` row
 * entering or leaving `waiting_slot` (attended lane, "pull, not push").
 */
export const NeedsYouRowSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('brief'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      title,
      route: z.enum(ROUTES),
      acceptable: z.boolean(),
      version: z.number().int().positive(),
      acceptanceCount: z.number().int().nonnegative(),
      questionCount: z.number().int().nonnegative(),
      expiresAt: TimestampSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('run-pr'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      title,
      prNumber: z.number().int().positive(),
      prUrl: url,
      tier: z.enum(TIERS),
      tierReasons: z.array(z.enum(TIER_REASONS)),
      state: z.enum(RUN_STATES),
      waitKind: z.enum(WAIT_KINDS).nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('failed-run'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      title,
      reason: z.enum(RUN_REASONS),
      branch: BranchNameSchema.nullable(),
      branchUrl: url.nullable(),
      prNumber: z.number().int().positive().nullable(),
      prUrl: url.nullable(),
    })
    .strict(),
  /** An item whose triage failed: no run and no brief exist, so only the key and the reason. */
  z
    .object({
      kind: z.literal('failed-triage'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      reason: z.enum(RUN_REASONS),
    })
    .strict(),
  z
    .object({
      kind: z.literal('session-pr'),
      id: z.string(),
      app: AppNameSchema,
      /** The item key parsed from `session/<key>`, when the branch follows the convention. */
      key: WorkItemKeySchema.nullable(),
      prNumber: z.number().int().positive(),
      prUrl: url,
      branch: BranchNameSchema,
      /** The pull request title, masked, ≤ 80. */
      title,
      states: z.array(z.enum(SESSION_ROW_STATES)),
      /** Overlap: files this PR shares with other open PRs on the app (a hint). */
      sharedFiles: z.array(z.object({ path: z.string(), prNumbers: z.array(z.number().int().positive()) }).strict()),
      /** v0.2: set on a ready pull request counted in the `session` lane; absent on a draft. */
      slot: SessionSlotSchema.optional(),
      /** v0.2: the review brief posted on the current head, when one exists. */
      reviewBrief: SessionReviewBriefSchema.optional(),
    })
    .strict(),
  /**
   * v0.2 (§3.4): the reviewer's row. Exists only for a session pull request of an item that holds
   * a slot and whose current head has a posted review brief.
   */
  z
    .object({
      kind: z.literal('session-review'),
      id: z.string(),
      app: AppNameSchema,
      key: WorkItemKeySchema,
      prNumber: z.number().int().positive(),
      prUrl: url,
      branch: BranchNameSchema,
      /** The pull request title, masked, ≤ 80. */
      title,
      /** The head the brief was posted on. */
      headSha: ShaSchema,
      reviewBrief: SessionReviewBriefSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('session-branch'),
      id: z.string(),
      app: AppNameSchema,
      key: WorkItemKeySchema.nullable(),
      branch: BranchNameSchema,
      branchUrl: url,
    })
    .strict(),
]);
export type NeedsYouRow = z.infer<typeof NeedsYouRowSchema>;

// ---- refusal rules (ApiError code `refused`; `API_ERROR_CODES` is unchanged) ----

/** v0.2 §3.5: `accept` or `retry` refused because the session head failed the hand-over check. */
export const SESSION_HEAD_REFUSAL_RULES = {
  'forbidden-path': 'session-head-forbidden-path',
  'hidden-text': 'session-head-hidden-text',
  unreadable: 'session-head-unreadable',
} as const satisfies Record<HandoverCheck, string>;
export type SessionHeadRefusalRule = (typeof SESSION_HEAD_REFUSAL_RULES)[HandoverCheck];

/** v0.2 §3.5: `retry` on an item with no accepted brief or no earlier run (a declined or expired draft). */
export const NO_ACCEPTED_BRIEF_RULE = 'no-accepted-brief';

// ---- the catalogue ----

export const ACTIONS = {
  /** Creates an item from the owner's text; triage starts. Text is untrusted, masked by the service. */
  request: action({
    name: 'request',
    summary: 'Create a work item; triage starts',
    input: z.object({ app: AppNameSchema, text: z.string().min(1).max(STEP_LIMITS.requestText) }).strict(),
    output: z.object({ key: WorkItemKeySchema, state: z.literal('created') }).strict(),
    doors: ['cli', 'slack'],
    path: '/v1/request',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * Accepts the latest draft brief (security 5, decision 24). v0.2 (§3.5): the run starts from the
   * requester's open `session/<key>` pull request head when there is one; a head that fails the
   * hand-over check refuses the accept with rule `session-head-*` and creates nothing. The service verifies `userToken`
   * with one `GET /user` (`Forge.verifyUserSession`), checks the login and ID are the owner's,
   * and never stores or logs the token. CLI only: Slack identity is never a forge identity.
   */
  accept: action({
    name: 'accept',
    summary: 'Accept a draft brief (forge session required)',
    input: z
      .object({
        key: WorkItemKeySchema,
        /** The key the person typed; must equal `key`. */
        confirmKey: WorkItemKeySchema,
        version: z.number().int().positive(),
        sha256: Sha256HexSchema,
        userToken: z.string().min(1).max(512),
      })
      .strict(),
    output: z.object({ key: WorkItemKeySchema, runId: UuidSchema, state: z.literal('queued') }).strict(),
    doors: ['cli'],
    path: '/v1/accept',
    mcpTool: null,
    mutates: true,
  }),
  /** Briefs to accept (at most three), run PRs by tier, failed runs, the owner's own session rows. */
  needsYou: action({
    name: 'needsYou',
    summary: 'What needs the owner',
    input: z.object({ app: AppNameSchema.optional() }).strict(),
    output: z
      .object({
        rows: z.array(NeedsYouRowSchema),
        /** All briefs waiting, of which at most three are rows. */
        briefsTotal: z.number().int().nonnegative(),
        /** Open session PRs across apps (the launcher warns from 2). */
        openSessionPrs: z.number().int().nonnegative(),
        /**
         * v0.2: each app's `session` lane, for the launcher's print ("your unreviewed session pull
         * requests: 2 · waiting for a slot: 1"). The v0.2 service always sends it (empty when the
         * forge could not be read, with `forgeUnavailable`); a door treats absent as unknown.
         */
        sessionLane: z.array(SessionLaneCountSchema).optional(),
        /** Session rows could not be read from the forge (rows are then missing, not empty). */
        forgeUnavailable: z.boolean(),
      })
      .strict(),
    doors: ['cli', 'slack'],
    path: '/v1/needs-you',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * With no key: health and every open item (key, state, reason code). With a key: that item's
   * state, brief, run, step, elapsed time and log events after `sinceLogId`.
   */
  status: action({
    name: 'status',
    summary: 'Factory health and open items, or one item',
    input: z
      .object({ key: WorkItemKeySchema.optional(), sinceLogId: z.number().int().nonnegative().optional() })
      .strict(),
    output: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('factory'),
          health: z
            .object({
              postgres: CheckViewSchema,
              vm: CheckViewSchema,
              harnessPin: CheckViewSchema.extend({
                pinned: z.string().nullable(),
                found: z.string().nullable(),
              }).strict(),
              config: CheckViewSchema.extend({
                appliedCommit: z.string().nullable(),
                lastFailedCommit: z.string().nullable(),
              }).strict(),
              ciCheck: z.array(
                CheckViewSchema.extend({
                  app: AppNameSchema,
                  failures: z.array(
                    z
                      .object({
                        file: z.string(),
                        line: z.number().int().nullable(),
                        rule: z.string(),
                        fix: z.string(),
                      })
                      .strict(),
                  ),
                }).strict(),
              ),
              extraUsageOffConfirmedAt: z.iso.date().nullable(),
            })
            .strict(),
          paused: z.boolean(),
          pauseReason: z.string().nullable(),
          dailyRuns: z.object({ used: z.number().int().nonnegative(), cap: z.number().int().nonnegative() }).strict(),
          liveStep: z
            .object({ key: WorkItemKeySchema, kind: z.enum(STEP_KINDS), startedAt: TimestampSchema })
            .strict()
            .nullable(),
          items: z.array(OpenItemRowSchema),
        })
        .strict(),
      z
        .object({
          kind: z.literal('item'),
          item: OpenItemRowSchema.extend({ route: z.enum(ROUTES).nullable(), createdAt: TimestampSchema }).strict(),
          brief: BriefViewSchema.nullable(),
          run: z
            .object({
              id: UuidSchema,
              state: z.enum(RUN_STATES),
              waitKind: z.enum(WAIT_KINDS).nullable(),
              reason: z.enum(RUN_REASONS).nullable(),
              branch: BranchNameSchema,
              prNumber: z.number().int().positive().nullable(),
              prUrl: url.nullable(),
              tier: z.enum(TIERS).nullable(),
              fixSteps: z.number().int().nonnegative(),
              turns: z.number().int().nonnegative(),
              harnessVersion: z.string(),
              modelId: z.string(),
              createdAt: TimestampSchema,
              /** Wall time used so far over the run's steps (the limit is `timeoutMinutes`). */
              elapsedMs: z.number().int().nonnegative(),
              /**
               * v0.2: `Run.headSha`, the commit the service last published on the run branch (null
               * before the first publish). The launcher's takeover opens only this commit unless
               * `--reviewed` names another (§3.6 step 2). Absent: treat as unknown (no takeover).
               */
              headSha: ShaSchema.nullable().optional(),
              /**
               * v0.2: where the run's `app_commit` came from, read from its `run.created` row
               * (`base` when the row predates v0.2). Absent: a service before v0.2.
               */
              startFrom: z.enum(RUN_START_FROM).optional(),
            })
            .strict()
            .nullable(),
          step: z
            .object({
              kind: z.enum(STEP_KINDS),
              seq: z.number().int().positive(),
              state: z.enum(STEP_STATES),
              startedAt: TimestampSchema,
              endedAt: TimestampSchema.nullable(),
            })
            .strict()
            .nullable(),
          events: z.array(RunLogEntryWireSchema),
          /** Pass back as `sinceLogId` to get only newer events. */
          lastLogId: z.number().int().nonnegative(),
        })
        .strict(),
    ]),
    doors: ['cli', 'slack'],
    path: '/v1/status',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * Run-level kill (`{ key }`): cancels the item's active run, ending its live step. Factory-level
   * (`{ all: true }`): pauses and ends the live step (`RunControl.pause(…, killLive: true)`).
   */
  kill: action({
    name: 'kill',
    summary: 'Kill one item’s run, or everything (kill --all)',
    input: z.union([z.object({ key: WorkItemKeySchema }).strict(), z.object({ all: z.literal(true) }).strict()]),
    output: z
      .object({
        cancelled: z.array(z.object({ key: WorkItemKeySchema, runId: UuidSchema }).strict()),
        paused: z.boolean(),
        killedLiveStep: z.boolean(),
      })
      .strict(),
    doors: ['cli', 'slack'],
    path: '/v1/kill',
    mcpTool: null,
    mutates: true,
  }),
  /** Blocks claims. The live step, if any, runs on. */
  pause: action({
    name: 'pause',
    summary: 'Stop starting runs',
    input: z.object({}).strict(),
    output: z.object({ paused: z.literal(true) }).strict(),
    doors: ['cli', 'slack'],
    path: '/v1/pause',
    mcpTool: null,
    mutates: true,
  }),
  resume: action({
    name: 'resume',
    summary: 'Start runs again',
    input: z.object({}).strict(),
    output: z.object({ paused: z.literal(false) }).strict(),
    doors: ['cli', 'slack'],
    path: '/v1/resume',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * A new run from the same accepted brief, same limits, on a `failed` or (v0.2) `cancelled` item
   * with no active run, an accepted brief and an earlier run; otherwise `refused` with rule
   * `no-accepted-brief` (a declined or expired draft stays terminal). v0.2 (§3.5): the run starts
   * from the requester's open `session/<key>` pull request head when there is one, and is refused
   * (rule `session-head-*`, `SESSION_HEAD_REFUSAL_RULES`) when that head fails the hand-over check.
   */
  retry: action({
    name: 'retry',
    summary: 'New run from the same accepted brief',
    input: z.object({ key: WorkItemKeySchema }).strict(),
    output: z.object({ key: WorkItemKeySchema, runId: UuidSchema, state: z.literal('queued') }).strict(),
    doors: ['cli'],
    path: '/v1/retry',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * The applied configuration. `refresh: true` asks the service to read the control repo's
   * protected head now (the same apply the tick loop runs); the answer reflects the result.
   */
  config: action({
    name: 'config',
    summary: 'Applied .factory configuration',
    input: z.object({ refresh: z.boolean().optional() }).strict(),
    output: ConfigViewSchema,
    doors: ['cli', 'slack'],
    path: '/v1/config',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * The current step's input (MCP door only). The caller's token decides everything: a `run`
   * token gives its step's input while that step is `running`; a `session` token gives the
   * item's accepted brief. Read-only.
   */
  getStepInput: action({
    name: 'getStepInput',
    summary: 'The step input for the presented token',
    input: z.object({}).strict(),
    output: StepInputSchema,
    doors: ['mcp'],
    path: null,
    mcpTool: GET_STEP_INPUT_TOOL,
    mutates: false,
  }),
} as const;

export type Actions = typeof ACTIONS;
export type ActionName = keyof Actions;
export type ActionInput<N extends ActionName> = z.infer<Actions[N]['input']>;
export type ActionOutput<N extends ActionName> = z.infer<Actions[N]['output']>;
/** Actions served on the loopback HTTP API. */
export type HttpActionName = { [N in ActionName]: Actions[N]['path'] extends null ? never : N }[ActionName];
export const ACTION_NAMES = Object.keys(ACTIONS) as ActionName[];
export const HTTP_ACTION_NAMES = ACTION_NAMES.filter((n) => ACTIONS[n].path !== null) as HttpActionName[];

export function doorHolds(door: DoorKind, name: ActionName): boolean {
  return (ACTIONS[name].doors as readonly DoorKind[]).includes(door);
}
