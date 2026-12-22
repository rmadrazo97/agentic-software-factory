// The action catalogue (C1/C2, ADR-0003, value 2): one Zod definition per action feeds the
// loopback HTTP API (service, WP-10), the CLI (WP-7), the Slack door (WP-17) and the MCP door
// (WP-9). There are no door-only actions; `doors` says which door holds which action (decision
// 57), and the service refuses an action called through another door.
//
// v0.3 (plan-v0.3 §3.6 to §3.8, invariant 28): one catalogue, three doors. Every action but
// `accept` is held by `cli`, `slack` and `mcp` and has an MCP tool. `accept` stays `cli` only:
// the MCP `accept` tool and the Slack `accept` command return `AcceptHandover` and call nothing.
//
// Wire: every HTTP action is `POST <path>` with a JSON body (the input) and
// `Authorization: Bearer <api token>` and `x-asf-door: <kind>`; 200 carries the output,
// anything else the `ApiErrorBody`. Outputs are already masked by the service.
import { z } from 'zod';
import {
  AccessChecksInputSchema,
  AccessChecksOutputSchema,
  AccessDecisionsInputSchema,
  AccessDecisionsOutputSchema,
  AccessPeopleInputSchema,
  AccessPeopleOutputSchema,
} from './access-view.js';
import { AgentsInputSchema, AgentsOutputSchema } from './agents.js';
import { AppOnboardDisplaySchema, AppRelatedSchema } from './app-display.js';
import { AskInputSchema, AskReplySchema } from './ask.js';
import {
  ChatLinkCodeInputSchema,
  ChatLinkCodeOutputSchema,
  ChatUnlinkInputSchema,
  ChatUnlinkOutputSchema,
  ChatWhoamiInputSchema,
  ChatWhoamiOutputSchema,
  ExternalStatusInputSchema,
  ExternalStatusViewSchema,
  TeamNeedsYouSchema,
  TeamStatusSchema,
} from './chat.js';
import { ConfigViewSchema } from './config.js';
import {
  ContextFileInputSchema,
  ContextFileOutputSchema,
  ContextFilesInputSchema,
  ContextFilesOutputSchema,
} from './context-files.js';
import { CONTEXT_PR_NEEDS_YOU_STATES } from './context-split.js';
import { DecisionDoorSchema } from './decision-doors.js';
import { LocalModeViewSchema } from './deploy.js';
import { DeployCheckSchema } from './deploy-check.js';
import { ChatUserKeySchema, type DoorKind } from './door.js';
import { ApiError, type ApiErrorCode } from './errors.js';
import {
  BRIEF_REFUSAL_CHECKS,
  HARNESS_ERROR_CODES,
  PUBLISH_CHECKS,
  REQUEST_REFUSAL_CHECKS,
  RunLogEntryWireSchema,
  START_CHECKS,
} from './events.js';
import { GitHubRoleSchema } from './github-roles.js';
import { GET_STEP_INPUT_TOOL } from './harness.js';
import { AppHeartbeatSchema, DigestValueNoteSchema, NoOwnerSchema } from './heartbeat.js';
import {
  AppNameSchema,
  BranchNameSchema,
  RepoSchema,
  Sha256HexSchema,
  ShaSchema,
  TimestampSchema,
  UuidSchema,
  WORK_ITEM_KEY_SOURCE,
  WorkItemKeySchema,
} from './ids.js';
import { OperatorSessionRowSchema, PERSON_LEVELS, ReplayViewSchema, RunnerNameSchema } from './launch.js';
// AU-17: the rule suggestions' optional action.
import { LearnSuggestionsInputSchema, LearnSuggestionsOutputSchema } from './learn.js';
import { MachinesInputSchema, MachinesOutputSchema } from './machines.js';
import { NotesKnewSchema, RemembersSchema } from './notes.js';
import { PACK_REFUSALS } from './pack.js';
import { PipelineInputSchema, PipelineOutputSchema } from './pipeline.js';
import { PLAIN_TEXT_MAX, PlainStatusFields } from './plain.js';
import { EVIDENCE_STATES, PERSON_CLOSE_REASONS } from './raise.js';
import {
  ApproveInputSchema,
  RequestChangesInputSchema,
  ReviewCardInputSchema,
  ReviewCardOutputSchema,
  ReviewSubmitOutputSchema,
} from './review-actions.js';
import { SettingsProposeInputSchema, SettingsProposeOutputSchema } from './settings.js';
import { SkillsCatalogueInputSchema, SkillsCatalogueOutputSchema } from './skills-catalogue.js';
import {
  APP_REVIEWS,
  AUTO_MERGE_BLOCKERS,
  AUTO_MERGE_MODES,
  AUTO_MERGE_REFUSALS,
  BUDGET_NOTICE_KINDS,
  CONTAINMENT,
  DELIVERED_ISOLATION,
  DIGEST_NEEDS_YOU_MAX,
  EGRESS_ORDER,
  HANDOVER_CHECKS,
  type HandoverCheck,
  ITEM_ORIGINS,
  ITEM_ROUTES,
  ITEM_STATES,
  MAX_ATTEMPTS,
  METER_MODES,
  MODEL_CALL_MODEL_RE,
  MODEL_ROUTES,
  NO_CHANGE_NEXT,
  RUN_REASONS,
  RUN_START_FROM,
  RUN_STATES,
  STEP_BLOCKER_KINDS,
  STEP_STATES,
  TIER_REASONS,
  TIERS,
  VERIFY_INCOMPLETE_CAUSES,
  WAIT_KINDS,
} from './states.js';
import { BriefBodySchema, RememberSchema, RUN_STEP_KINDS, STEP_LIMITS, StepInputSchema, VERDICTS } from './steps.js';
// AU-7: the optional `vmToolchains` action (the PoC VM's toolchains, wanted against found).
import { SLOT_LOGIN_STATES, VmToolchainsViewSchema } from './toolchains.js';
import { APP_TRACKER_LABEL_STATES } from './tracker.js';
import { AlertWeekCountsSchema } from './triggers.js';
import { UndoInputSchema, UndoOutputSchema } from './undo.js';
import { DesignSchema } from './visuals.js'; // NP-D1
import { IsoWeekSchema } from './week.js';

export interface ActionDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly name: string;
  readonly summary: string;
  readonly input: I;
  readonly output: O;
  /** Doors that hold this action. */
  readonly doors: readonly DoorKind[];
  /** `POST` path on the loopback API; null when the action is served only as an MCP tool. */
  readonly path: `/v1/${string}` | null;
  /** MCP tool name, when served on the MCP door. */
  readonly mcpTool: string | null;
  /** Changes state (a door must not retry it blindly). */
  readonly mutates: boolean;
  /**
   * GH-115 part 3: the input the `console` door's call is parsed with, when it carries console-only
   * fields (the decision nonce and the owner's GitHub proof). Every other door, and the MCP tool's
   * listed schema, use `input`, which holds none of them: `.strict()` refuses them there
   * (`invalid-input`, rule `schema`). Read it through `actionInputSchema`.
   */
  readonly consoleInput?: z.ZodType;
}

function action<
  I extends z.ZodType,
  O extends z.ZodType,
  P extends `/v1/${string}` | null,
  C extends z.ZodType | undefined = undefined,
>(
  d: ActionDef<I, O> & { path: P; consoleInput?: C },
): ActionDef<I, O> & { readonly path: P } & (C extends z.ZodType ? { readonly consoleInput: C } : unknown) {
  return d as ActionDef<I, O> & { readonly path: P } & (C extends z.ZodType ? { readonly consoleInput: C } : unknown);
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

/**
 * The latest brief of an item. The CLI prints all of it; the Slack door posts only the summary
 * fields. v0.3: `route` may be `onboard` (the service's fixed-template estimate, §3.4).
 */
export const BriefViewSchema = BriefBodySchema.extend({
  version: z.number().int().positive(),
  status: z.enum(['draft', 'accepted', 'superseded']),
  sha256: Sha256HexSchema,
  /** `isAcceptableRoute(route)`: true for every route in v0.3 (before v0.3, false for spec and program). */
  acceptable: z.boolean(),
  expiresAt: TimestampSchema,
}).strict();
export type BriefView = z.infer<typeof BriefViewSchema>;

/**
 * v0.5 §5: an agent's name as the service stamps it on a raise (`work_items.raised_by`): the
 * raiser's run's `agent` (`core:implementer`), never input. The `runs.agent` column's pattern.
 */
export const AgentNameSchema = z
  .string()
  .regex(/^(?:[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?:)?[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/);

/** v0.5 3.6: the auto-merge report's blockers, each once, in `AUTO_MERGE_BLOCKERS` order. */
const AutoMergeBlockersSchema = z.array(z.enum(AUTO_MERGE_BLOCKERS)).max(AUTO_MERGE_BLOCKERS.length);

/**
 * v0.5 §5: the fields `status` rows gain. Each optional only so an older service's answer parses;
 * every v0.5 producer sets them. `wouldAutoMerge` and `autoMergeBlockers` are the latest
 * `automerge.report` of the item's run (null before its tier was chosen; report only, inv-43);
 * `origin`, `evidence` and `occurrences` describe the item (`evidence` null: a person's item, or
 * an agent item whose check has not run). Never the raised title, text or dedupe key.
 */
const V05StatusFields = {
  origin: z.enum(ITEM_ORIGINS).optional(),
  evidence: z.enum(EVIDENCE_STATES).nullable().optional(),
  occurrences: z.number().int().positive().optional(),
  wouldAutoMerge: z.boolean().nullable().optional(),
  autoMergeBlockers: AutoMergeBlockersSchema.nullable().optional(),
} as const;

/**
 * v0.6 §5: the sandbox fields `status` rows gain, from the item's run (null with no run).
 * `isolation` and `egress` are what the run was delivered (`runs.isolation_delivered`,
 * `egress_delivered`); `containment` null for a run before v0.6; `deniedEgress` the run's count of
 * denied requests (`runs.egress_denied`). Never a denied host name. Optional only so an older
 * service's answer parses; every v0.6 producer sets them.
 */
const V06StatusFields = {
  isolation: z.enum(DELIVERED_ISOLATION).nullable().optional(),
  egress: z.enum(EGRESS_ORDER).nullable().optional(),
  containment: z.enum(CONTAINMENT).nullable().optional(),
  deniedEgress: z.number().int().nonnegative().nullable().optional(),
} as const;

/**
 * v0.7 §5: the spend fields `status` rows gain, from the item's run (null with no run).
 * `modelRoute` the run's route; `meterMode` null on `seat` (printed "seat, uncounted" until V7-11);
 * `spendUsd` the stored sum of the run's priced calls (`runs.spend_usd`); `reportedUsd` the
 * harness-reported figure in count mode, evidence only, never part of `spendUsd`; `budgetUsd` the
 * run's `maxBudgetUsd`; `calls` and `callCap` the admitted calls and count mode's cap. Optional
 * only so an older service's answer parses; every v0.7 producer sets them.
 */
const V07StatusFields = {
  modelRoute: z.enum(MODEL_ROUTES).nullable().optional(),
  meterMode: z.enum(METER_MODES).nullable().optional(),
  spendUsd: z.number().nonnegative().nullable().optional(),
  reportedUsd: z.number().nonnegative().nullable().optional(),
  budgetUsd: z.number().nonnegative().nullable().optional(),
  calls: z.number().int().nonnegative().nullable().optional(),
  callCap: z.number().int().positive().nullable().optional(),
} as const;

/**
 * GH-104: why the item's run's verify did not finish (`max-turns` or `time-limit`), set while the
 * run is parked in full review; null otherwise or with no run. Optional only so an older service's
 * answer parses; every producer sets it.
 */
const VerifyIncompleteStatusField = {
  verifyIncomplete: z.enum(VERIFY_INCOMPLETE_CAUSES).nullable().optional(),
} as const;

/**
 * The item's harness-reported step cost (`step.ended.reportedCostUsd`, list price, not a bill),
 * summed over all its steps, triage included; null when no step reported one. Set on every meter
 * route, `seat` included (where `spendUsd` and `reportedUsd` stay null). Optional only so an older
 * service's answer parses; every producer sets it.
 */
const ReportedCostField = {
  reportedCostUsd: z.number().nonnegative().nullable().optional(),
} as const;

/** V1 plan: the newest merged requests factory `status` lists beside the open ones. */
export const STATUS_MERGED_MAX = 20;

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
    ...V05StatusFields,
    ...V06StatusFields,
    ...V07StatusFields,
    ...VerifyIncompleteStatusField,
    ...ReportedCostField,
    ...PlainStatusFields,
    /**
     * How many questions the draft that waits for its first accept leaves open (0: none): with some, it is
     * accepted with their answers (`adjust`). Absent: no such draft, one this door does not show, or an
     * older service.
     */
    questionCount: z.number().int().nonnegative().optional(),
    /**
     * The request whose merged undo took this merged request's change out again; `plain.text` then says
     * so ("Taken back by GH-5"), `state` stays `merged` and there is no `progress`. Absent: the change is
     * live, or an older service.
     */
    takenBackBy: WorkItemKeySchema.optional(),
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
 * v0.3 §3.4: an onboarding run's second pull request, in the control repo (`controlBranch`).
 * The run's own `prNumber` is the app-repo pull request.
 */
const ControlPrSchema = z.object({ number: z.number().int().positive(), url }).strict();

/**
 * V1 plan, item 4: the hand-over of a change the factory has finished with. `ready`: only the
 * approval is left; `decision`: something is open that a person decides. `reason` is the fixed
 * sentence that says what (never an agent's words). Absent: not handed over, or an older service.
 */
export const HAND_OVER_STATES = ['ready', 'decision'] as const;
export type HandOverState = (typeof HAND_OVER_STATES)[number];
const HandOverSchema = z
  .object({ state: z.enum(HAND_OVER_STATES), reason: z.string().min(1).max(PLAIN_TEXT_MAX) })
  .strict();
export type HandOver = z.infer<typeof HandOverSchema>;

/**
 * A "Needs you" row. `id` is stable across calls while the row means the same thing, so a door
 * can diff two answers (Slack notifications): `brief:<key>:<version>`, `run-pr:<runId>:<tier>`,
 * `failed-run:<runId>`, `failed-triage:<key>`, `session-pr:<app>:<number>`,
 * `session-branch:<app>:<branch>`, `session-review:<app>:<number>`, (v0.3)
 * `question:<runId>:<count>`, `blocked:<runId>`, `level-wait:<runId>`, `context-pr:<runId>:<state>`.
 *
 * v0.2: the Slack notifier posts nothing for `session-review` rows nor for a `session-pr` row
 * entering or leaving `waiting_slot` (attended lane, "pull, not push").
 * v0.3: a `brief` row also stands for a changed-criteria version of a waiting run (§3.1 step 6),
 * an onboarding estimate and each Program child. A `question` row never carries question text:
 * the key, the count and the expiry; the Slack door posts the key, the count and the command.
 */
export const NeedsYouRowSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('brief'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      title,
      route: z.enum(ITEM_ROUTES),
      acceptable: z.boolean(),
      version: z.number().int().positive(),
      acceptanceCount: z.number().int().nonnegative(),
      questionCount: z.number().int().nonnegative(),
      /** How many assumptions the draft lists. Absent: none, or an older service. */
      assumptionCount: z.number().int().positive().optional(),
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
      /** v0.3: an onboarding run's control-repo pull request (opened first; both need the owner's merge). */
      controlPr: ControlPrSchema.optional(),
      /** AU-12: the pull request conflicts with its base and the service handed it to a person. */
      needs: z.literal('conflict').optional(),
      handOver: HandOverSchema.optional(),
      /** When the run's wait ends unless someone acts. Absent: no expiry, or an older service. */
      expiresAt: TimestampSchema.optional(),
    })
    .strict()
    .refine((r) => r.needs !== 'conflict' || r.handOver?.state !== 'ready', {
      message: 'a conflict a person must solve is never ready',
    }),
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
      /**
       * The run's pull request was merged on the forge all the same, so the row is likely done
       * with. The service sends only true. Absent: not merged, not looked up yet (the service looks
       * up a few rows per answer), or an older service.
       */
      prMerged: z.boolean().optional(),
      /** v0.3: an onboarding run's control-repo pull request, when one was opened. */
      controlPr: ControlPrSchema.optional(),
      /**
       * GH-105: a run that failed `no-change` or `blocked-prerequisite`: the step's masked reason
       * (null: the step gave none, shown as missing) and the one suggested next action.
       */
      noChange: z
        .object({
          reason: z.string().min(1).max(STEP_LIMITS.noChangeReason).nullable(),
          next: z.enum(NO_CHANGE_NEXT),
        })
        .strict()
        .optional(),
      /** V1 plan: always `decision` here: a failed run is never ready. */
      handOver: HandOverSchema.extend({ state: z.literal('decision') }).optional(),
    })
    .strict(),
  /**
   * v0.3 §3.1: a run parked on `answer`. Never the question text (`status` with the key shows it
   * in the CLI): the key, how many questions, and when the run expires. The item's title is
   * optional, so a list needs no `status` call per row (absent: an older service, or a private or
   * unaccepted agent item off the CLI and the console, as `status` shows it).
   */
  z
    .object({
      kind: z.literal('question'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      title: title.optional(),
      count: z.number().int().min(1).max(STEP_LIMITS.questionsMax),
      expiresAt: TimestampSchema,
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
  /**
   * v0.5 §5: an agent-raised item to decide (`raised:<key>`): checked evidence, undecided, not
   * private. At most `NEEDS_YOU_RAISED_MAX` rows; the rest, unverified, pending and private items
   * are counts on the answer (`raisedTotal`, `raisedUnverified`, `raisedPending`, `raisedPrivate`).
   * Never its text. Its brief's title only on the console, whose Inbox lists it (`status` shows it
   * there too, review F4); no other door gets a title here (inv-41: the CLI reads it on the accept
   * screen, by choice, and an agent never). `expiresAt`: when the daily sweep closes it
   * (`RAISED_EXPIRY_DAYS` after it was raised). Both absent from an older service.
   */
  z
    .object({
      kind: z.literal('raised'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      raisedBy: AgentNameSchema,
      evidence: z.literal('checked'),
      occurrences: z.number().int().positive(),
      title: title.optional(),
      expiresAt: TimestampSchema.optional(),
    })
    .strict(),
  /**
   * A run a build or fix step stopped (GH-143, wait `blocked`): nothing was published, and it waits
   * for the owner to kill it, or for its expiry. `blocker.reason` is the step's masked reason, on the
   * doors that show open questions (never Slack). `title` follows `status`'s rule: a private or
   * unaccepted agent item's only on the CLI and the console.
   */
  z
    .object({
      kind: z.literal('blocked'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      title: title.optional(),
      blocker: z
        .object({
          kind: z.enum(STEP_BLOCKER_KINDS),
          reason: z.string().max(STEP_LIMITS.blockerReason).optional(),
        })
        .strict(),
      expiresAt: TimestampSchema,
    })
    .strict(),
  /**
   * A run whose accountable person no longer holds the level its next step needs (v0.8 3.5, wait
   * `level`): it waits for that level back, or for its expiry. `title` as on a `blocked` row.
   */
  z
    .object({
      kind: z.literal('level-wait'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      title: title.optional(),
      levelNeeded: z.enum(PERSON_LEVELS),
      expiresAt: TimestampSchema,
    })
    .strict(),
  /**
   * Context pull request split (docs/context/context-pr-split.md 3.7; `context-pr:<runId>:<state>`):
   * a split run's own notes wait for a person. `open`: its code merged and its context pull request
   * `prNumber` has been open longer than `CONTEXT_SPLIT_NEEDS_YOU_DAYS`; `lost`: its notes could not
   * be held (a `context.held_lost` row, at any publish), so no pull request may exist. `codePrNumber`: the run's code pull
   * request. `since`: when it opened, or when the notes were lost. `title` as on a `blocked` row.
   * Never a note's text or path.
   */
  z
    .object({
      kind: z.literal('context-pr'),
      id: z.string(),
      key: WorkItemKeySchema,
      app: AppNameSchema,
      runId: UuidSchema,
      title: title.optional(),
      state: z.enum(CONTEXT_PR_NEEDS_YOU_STATES),
      prNumber: z.number().int().positive().nullable(),
      prUrl: url.nullable(),
      codePrNumber: z.number().int().positive().nullable(),
      since: TimestampSchema,
    })
    .strict()
    .refine((r) => r.state !== 'open' || (r.prNumber !== null && r.prUrl !== null), {
      message: 'an open context pull request has its number and link',
    }),
]);
export type NeedsYouRow = z.infer<typeof NeedsYouRowSchema>;

// ---- Inbox reads: `whoami` and `history` ----

/**
 * GitHub sign-in F1 (decision github-signin §5.5): the caller's GitHub roles, so a door can show
 * what a person may do before they try. Present exactly while `access.fromGitHub` is on.
 * - `factory`: the role on the control repository (factory-wide actions); null: none.
 * - `apps`: the apps on whose repository the person holds a role, with that role. An app the person
 *   holds nothing on is left out, so a signed-in stranger learns no app's name.
 * - `unreadable`: GitHub could not answer for at least one repository just now. A role it could not
 *   read is shown as none (fail closed); every action still reads the role for itself.
 * A call with no verified person (a door's token alone, or nobody signed in on the console) holds
 * nothing: `factory` null and no apps. Roles read for this view may be up to 60 s old (§5.6).
 */
export const WhoamiRolesSchema = z
  .object({
    factory: GitHubRoleSchema.nullable(),
    apps: z.array(z.object({ app: AppNameSchema, role: GitHubRoleSchema }).strict()).max(200),
    unreadable: z.literal(true).optional(),
  })
  .strict();
export type WhoamiRoles = z.infer<typeof WhoamiRolesSchema>;

/** `whoami`'s answer (see the action). */
export const WhoamiViewSchema = z
  .object({
    login: z.string().min(1).max(100).nullable(),
    level: z.enum(PERSON_LEVELS).nullable(),
    owner: z.boolean(),
    canDecide: z.boolean(),
    canAct: z.boolean(),
    /** Retiring (plan item 14): the end of the 8-hour console proof window. Dropped in plan item 15. */
    signInFreshUntil: TimestampSchema.optional(),
    decisionDoors: z.array(DecisionDoorSchema),
    /** GitHub sign-in F1: the caller's GitHub roles (`WhoamiRolesSchema`). Absent: `access.fromGitHub` is off, or an older service. */
    roles: WhoamiRolesSchema.optional(),
  })
  .strict();
export type WhoamiView = z.infer<typeof WhoamiViewSchema>;

/**
 * How a finished request ended. `expired`: cancelled because nobody accepted it in time;
 * `taken-back`: merged, then an undo took the change out again.
 */
export const HISTORY_STATES = ['merged', 'taken-back', 'cancelled', 'expired', 'failed'] as const;
export type HistoryState = (typeof HISTORY_STATES)[number];
/** The most rows one `history` page holds, and how many when `limit` is absent. */
export const HISTORY_LIMIT_MAX = 100;
export const HISTORY_LIMIT_DEFAULT = 50;
/**
 * A page's place: opaque to a door, which sends back the `next` it got. The number is at most 16
 * digits (microseconds up to the year 2286), so a longer one is refused `invalid-input`.
 */
export const HistoryCursorSchema = z.string().regex(/^[0-9]{1,16}_[0-9a-f-]{36}$/);

export const HistoryRowSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    /** The brief title, masked; null with no brief, a redacted one, or one this door does not show. */
    title: title.nullable(),
    state: z.enum(HISTORY_STATES),
    reason: z.enum(RUN_REASONS).nullable(),
    /** Who moved it last (`service`, `owner:<id>@<door>` or `person:<opaque id>@<door>`); null: unknown. */
    actor: z.string().min(1).max(200).nullable(),
    /** When it finished. */
    at: TimestampSchema,
    prUrl: url.nullable(),
    /** The request whose undo took this change back (`taken-back` only). */
    takenBackBy: WorkItemKeySchema.optional(),
    /*
     * The three below are optional only so an older service's answer parses; every producer sets them.
     */
    /** The item's latest run; null: no run was ever created (an expired draft, a request cancelled before accept). */
    runId: UuidSchema.nullable().optional(),
    /** Who asked: a person or an agent (as `status` rows' `origin`). */
    origin: z.enum(ITEM_ORIGINS).optional(),
    ...ReportedCostField,
  })
  .strict();
export type HistoryRow = z.infer<typeof HistoryRowSchema>;

export const HistoryViewSchema = z
  .object({
    items: z.array(HistoryRowSchema).max(HISTORY_LIMIT_MAX),
    /** Send it as `before` for the next page; null: no more. */
    next: HistoryCursorSchema.nullable(),
  })
  .strict();
export type HistoryView = z.infer<typeof HistoryViewSchema>;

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

/**
 * v0.3 §5: refusal rules of the new actions, each with the `ApiError` code it is thrown with
 * (`new ApiError(V03_ACTION_ERRORS[rule], <fixed text>, rule)`).
 * - `not-waiting`: `answer` on an item whose run is not waiting on `answer`.
 * - `answers-incomplete`: `answer` that does not take every open question exactly once.
 * - `not-requester`: `answer` from anyone but the item's requester.
 * - `repo-not-installed`: `onboard` on a repo the App is not installed on, or not the owner's.
 * - `app-exists`: `onboard` with a name `factory.yaml` already lists (or an open item uses).
 */
/**
 * v0.5 §5: refusal rules of `close`, each with the `ApiError` code it is thrown with
 * (`new ApiError(V05_ACTION_ERRORS[rule], <fixed text>, rule)`).
 * - `not-agent-raised`: the item is a person's (`origin` `person`).
 * - `already-decided`: the item is not undecided (accepted, closed, expired, merged, failed, ...).
 * An unknown key is `not-found`. `expired` is not a reason a person can pass (the schema refuses it).
 */
export const V05_ACTION_ERRORS = {
  'not-agent-raised': 'refused',
  'already-decided': 'conflict',
} as const satisfies Record<string, ApiErrorCode>;
export type V05ActionErrorRule = keyof typeof V05_ACTION_ERRORS;

export const V03_ACTION_ERRORS = {
  'not-waiting': 'conflict',
  'answers-incomplete': 'invalid-input',
  'not-requester': 'forbidden',
  'repo-not-installed': 'refused',
  'app-exists': 'conflict',
} as const satisfies Record<string, ApiErrorCode>;
export type V03ActionErrorRule = keyof typeof V03_ACTION_ERRORS;

// ---- accept hand-over (v0.3 §3.8; security 5, decision 24) ----

/**
 * Doors whose `accept` returns the hand-over and calls nothing: the MCP `accept` tool and the
 * Slack `accept` command. `accept` itself stays `cli` only (`ACTIONS.accept.doors`).
 */
export const ACCEPT_HANDOVER_DOORS = ['mcp', 'slack'] as const satisfies readonly DoorKind[];
/** The MCP tool name of the hand-over. Its input is `{ key }` only (`AcceptHandoverInputSchema`). */
export const ACCEPT_HANDOVER_TOOL = 'accept';
export const AcceptHandoverInputSchema = z.object({ key: WorkItemKeySchema }).strict();

/** The command the person types in their own terminal to accept (the accept step, §3.8). */
export function acceptCommand(key: string): string {
  return `factory accept ${WorkItemKeySchema.parse(key)}`;
}

/**
 * What the MCP and Slack doors answer to `accept` (§3.8): the brief's summary and the CLI command.
 * Covers a first accept, a changed-criteria accept, an onboarding accept and each Program child.
 * `title` is masked (≤ 80); `criteria` and `questions` are counts; `command` is `acceptCommand(key)`.
 */
export const AcceptHandoverSchema = z
  .object({
    key: WorkItemKeySchema,
    title,
    route: z.enum(ITEM_ROUTES),
    criteria: z.number().int().nonnegative(),
    questions: z.number().int().nonnegative(),
    command: z.string().regex(new RegExp(`^factory accept ${WORK_ITEM_KEY_SOURCE}$`)),
    /**
     * v1.x ACC: the accept page's link, set only when `DeployConfig.accept` is present. It holds
     * the item key only: no token and no brief text (ACC-3). Absent: v0.3's hand-over, unchanged.
     */
    url: z.url().optional(),
  })
  .strict();
export type AcceptHandover = z.infer<typeof AcceptHandoverSchema>;

/** One answer of `answer`: the text, or the step's recommended answer for that question. */
export const AnswerItemSchema = z.union([
  z
    .object({
      n: z.number().int().min(1).max(STEP_LIMITS.questionsMax),
      text: z.string().min(1).max(STEP_LIMITS.answer),
    })
    .strict(),
  z.object({ n: z.number().int().min(1).max(STEP_LIMITS.questionsMax), recommended: z.literal(true) }).strict(),
]);
export type AnswerItem = z.infer<typeof AnswerItemSchema>;

/** A parked question as `status` shows it to the requester (masked; CLI and MCP only, never Slack). */
const QuestionViewSchema = z
  .object({
    n: z.number().int().min(1).max(STEP_LIMITS.questionsMax),
    text: z.string().max(STEP_LIMITS.question),
    recommended: z.string().max(STEP_LIMITS.question),
  })
  .strict();

/** `onboard`'s repo: `https://github.com/<owner>/<name>` (no `.git`, query, fragment or credentials). */
export const OnboardRepoUrlSchema = z
  .string()
  .max(200)
  .regex(/^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/)
  .refine((u) => !u.endsWith('.git'), 'no .git suffix');

/** The repo of an `onboard` URL (`OnboardRepoUrlSchema`), or null. */
export function repoOfOnboardUrl(u: string): z.infer<typeof RepoSchema> | null {
  if (!OnboardRepoUrlSchema.safeParse(u).success) return null;
  const [owner, name] = u.slice('https://github.com/'.length).split('/') as [string, string];
  const r = RepoSchema.safeParse({ owner, name });
  return r.success ? r.data : null;
}

// ---- v0.4 (plan-v0.4 §3.2, §5): the digest ----

/**
 * The heartbeat numbers (delivery "The heartbeat"): each `n` with its fixed label and unit. Ring 0
 * shows 1, 2, 3, 5, 6 and 8; numbers 4 and 7 need three reviewers and are hidden (never a row).
 * Units: `count`, `hours` (a median), `ratio` (0 to 1), `usd` (harness-reported, at list price).
 */
export const HEARTBEAT_NUMBERS = {
  1: { label: 'changes released', unit: 'count' },
  2: { label: 'lead time, median', unit: 'hours' },
  3: { label: 'change fail rate', unit: 'ratio' },
  4: { label: 'review wait, median', unit: 'hours' },
  5: { label: 'merge rate', unit: 'ratio' },
  6: { label: 'model cost per accepted change', unit: 'usd' },
  7: { label: 'review minutes per accepted change', unit: 'count' },
  8: { label: 'health-gate trips', unit: 'count' },
} as const;
export type HeartbeatNumber = keyof typeof HEARTBEAT_NUMBERS;
/** The numbers ring 0 renders, in order (3.2: 1 and 2 with 3, 5 beside 3). */
export const RING0_HEARTBEAT: readonly HeartbeatNumber[] = [1, 2, 3, 5, 6, 8];
/**
 * A number's fixed note (3.2, *ours* for the PoC inputs). `merged, not released`: 1 and 2 (no
 * release step); `reverts only`: 3 (no hotfix rule, §13 call 9); `harness-reported, at list price,
 * not a bill`: 6 on route `seat`; `not measured`: 8 (no code-health job). v0.5 3.4 step 5
 * (request V5-9): `includes merges over red`: 8 counts a pull request merged while `code-health`
 * failed (the owner's bypass) as a trip, "marked as such" (code health §4).
 */
export const HEARTBEAT_NOTES = [
  'merged, not released',
  'reverts only',
  'harness-reported, at list price, not a bill',
  'not measured',
  'includes merges over red',
] as const;
/** Every digest's footer, rendered by each door (delivery: no self-reported time saved). */
export const DIGEST_FOOTER = 'measured from events; not a with-and-without-AI comparison';
/** Under this many events in the week the window is four weeks; under it there too, counts only. */
export const DIGEST_SMALL_COUNT = 10;

export const HeartbeatRowSchema = z
  .object({
    n: z.literal([1, 2, 3, 4, 5, 6, 7, 8]),
    label: z.enum(Object.values(HEARTBEAT_NUMBERS).map((h) => h.label)),
    /** In the number's unit (`HEARTBEAT_NUMBERS[n].unit`); null: not measured, or counts only. */
    value: z.number().finite().nonnegative().nullable(),
    /** The events the number is computed from (every number shows its count). */
    count: z.number().int().nonnegative(),
    note: z.enum(HEARTBEAT_NOTES).optional(),
  })
  .strict()
  .refine((r) => r.label === HEARTBEAT_NUMBERS[r.n].label, { message: 'the label is the number’s own' });
export type HeartbeatRow = z.infer<typeof HeartbeatRowSchema>;

/** Every refusal code the digest counts (`DigestView.refusals`), each from its run-log row's `check`. */
export const DIGEST_REFUSAL_CHECKS = [
  ...new Set([
    ...REQUEST_REFUSAL_CHECKS,
    ...BRIEF_REFUSAL_CHECKS,
    ...START_CHECKS,
    ...PUBLISH_CHECKS,
    ...HANDOVER_CHECKS,
    ...PACK_REFUSALS,
    'door-auth',
  ] as const),
];

/**
 * The weekly digest (3.2). Fixed fields only: no title, no text, and no requester, reviewer or
 * actor field (invariant 31, no per-person number). `.strict()` everywhere, so a person or text
 * field added by mistake is refused, not passed on.
 */
/** Decision 75: the most `merge.auto` rows one digest lists; the rest are counted (`more`). */
export const DIGEST_MERGE_AUTO_MAX = 200;

/**
 * Decisions 68 and 75: the auto-merge switch as the applied Policy holds it, and per listed app
 * whether its repo is marked review-optional (`apps.<name>.reviews`). Codes and names only. The
 * factory `status` and the digest show it.
 */
/** P-H1: the review agent's kit in the locked core pack, as factory `status` reports it. */
export const REVIEW_KIT_STATES = ['ok', 'missing'] as const;
export type ReviewKitState = (typeof REVIEW_KIT_STATES)[number];

export const AutoMergeSwitchViewSchema = z
  .object({
    mode: z.enum(AUTO_MERGE_MODES),
    apps: z.array(z.object({ app: AppNameSchema, reviews: z.enum(APP_REVIEWS) }).strict()).max(200),
  })
  .strict();
export type AutoMergeSwitchView = z.infer<typeof AutoMergeSwitchViewSchema>;

/**
 * Decision 75: one `merge.auto` row of the window, as the digest lists it: the item, merged or
 * not, and the refusal codes (`reviews-required` alone on a repo not marked review-optional).
 */
export const MergeAutoRowSchema = z
  .object({
    key: WorkItemKeySchema,
    app: AppNameSchema,
    at: TimestampSchema,
    merged: z.boolean(),
    refusals: z.array(z.enum(AUTO_MERGE_REFUSALS)).max(AUTO_MERGE_REFUSALS.length),
  })
  .strict();
export type MergeAutoRow = z.infer<typeof MergeAutoRowSchema>;

/** v0.8 agentic defence: `DigestView.security`. Counts and one median only. */
export const DigestSecuritySchema = z
  .object({
    advisories: z.number().int().nonnegative(),
    medianHoursToPr: z.number().nonnegative().nullable(),
    notWatched: z.number().int().nonnegative(),
    notChecked: z.number().int().nonnegative(),
    waiting: z.number().int().nonnegative(),
  })
  .strict();
export type DigestSecurity = z.infer<typeof DigestSecuritySchema>;

/** VS-6: the doors' one line for `DigestView.security` (counts and the median only). */
export function securityDigestLine(s: DigestSecurity): string {
  const hours =
    s.medianHoursToPr === null ? 'no fix pull request yet' : `${s.medianHoursToPr} h median from first seen to fix PR`;
  return `Security watch: ${s.advisories} opened; ${hours}; not watched: ${s.notWatched}; not checked: ${s.notChecked}; waiting: ${s.waiting}`;
}

/** VS-6: the doors' one line for `DigestView.alerts` (SEC-2: a benign verdict is a count only). */
export function alertsDigestLine(a: z.infer<typeof AlertWeekCountsSchema>): string {
  return `Alerts: ${a.alerts}; judged benign by a model, not reviewed: ${a.benign ?? 0}; raised: ${a.raised ?? 0}; capped: ${a.capped}`;
}

/**
 * Dashboard PRD 8.1: how one request's last ending move of the week is classed in `DigestView.ended`
 * (`expired`: that move's reason is `expired`, carved out of `cancelled` and `failed`).
 */
export const DIGEST_ENDED_STATES = ['merged', 'cancelled', 'expired', 'failed'] as const;
export type DigestEndedState = (typeof DIGEST_ENDED_STATES)[number];
/**
 * Dashboard PRD 8.1: the most rows one of the digest's per-app dashboard lists holds. Apps are not
 * bounded, so a large install can produce more (`steps` is (apps + 1) x step kinds, `byReason` apps x
 * reasons, `spend` apps x models x step kinds). The producer must check each list against this cap
 * and omit the whole part when it is over, like a part that throws: one list over the cap would
 * otherwise fail the output check of the whole digest.
 */
export const DIGEST_DASHBOARD_ROWS_MAX = 2000;

const dashboardCount = z.number().int().nonnegative();

export const DigestViewSchema = z
  .object({
    window: z
      .object({
        /** The reported ISO week; `start` inclusive, `end` exclusive (Monday 00:00 UTC). */
        week: IsoWeekSchema,
        start: TimestampSchema,
        end: TimestampSchema,
        /** The heartbeat's window in weeks: 4 when the week had under `DIGEST_SMALL_COUNT` events. */
        weeks: z.union([z.literal(1), z.literal(4)]),
        /** Under `DIGEST_SMALL_COUNT` events in the four weeks too: the block shows counts only. */
        countsOnly: z.boolean(),
        /** The first four weeks after install: "early weeks", never a baseline. */
        early: z.boolean(),
        /**
         * Dashboard PRD 8.1: the changes merged in the strict ISO week (the in-week count
         * `heartbeatWindow` computes), even when `weeks` is 4. Absent: an older factory, or the part failed.
         */
        mergedInWeek: z.number().int().nonnegative().optional(),
      })
      .strict(),
    heartbeat: z.array(HeartbeatRowSchema).max(8),
    /** At most `DIGEST_NEEDS_YOU_MAX` rows: key, app, kind and age; never a title. */
    needsYou: z
      .array(
        z
          .object({
            /** Null for a session row whose branch names no item. */
            key: WorkItemKeySchema.nullable(),
            app: AppNameSchema,
            kind: z.enum([
              'brief',
              'run-pr',
              'failed-run',
              'question',
              'failed-triage',
              'session-pr',
              'session-review',
              'session-branch',
              // v0.5: a checked, undecided, public agent item.
              'raised',
              // A blocked run, and a run waiting for its person's level.
              'blocked',
              'level-wait',
              // Context pull request split: a merged run's notes that wait for a person.
              'context-pr',
            ]),
            ageDays: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .max(DIGEST_NEEDS_YOU_MAX),
    /** Rows beyond the first `DIGEST_NEEDS_YOU_MAX` ("1 more"). */
    needsYouMore: z.number().int().nonnegative(),
    /** Runs that failed at a limit (reason `limit`) in the week, with their branch. */
    limitFailures: z
      .array(z.object({ key: WorkItemKeySchema, app: AppNameSchema, branch: BranchNameSchema.nullable() }).strict())
      .max(50),
    refusals: z
      .array(z.object({ check: z.enum(DIGEST_REFUSAL_CHECKS), count: z.number().int().positive() }).strict())
      .max(DIGEST_REFUSAL_CHECKS.length),
    /**
     * Unverified findings: a count, never a row (0 until v0.5). v0.5 (3.2): undecided public agent
     * items whose evidence check said `unverified` (never a needs-you or digest row).
     */
    unverified: z.number().int().nonnegative(),
    /** The export backlog (3.1): rows after the cursor, and the oldest one's age; null with none. */
    export: z
      .object({
        on: z.boolean(),
        backlog: z.number().int().nonnegative(),
        oldestAgeSeconds: z.number().int().nonnegative().nullable(),
      })
      .strict(),
    /**
     * v0.5 §5: agent requests per agent in the window (agent requests, "Owner controls"): raised
     * (occurrences are not raises), of those private (counted, never listed) and accepted; closed
     * per person reason, expired; undecided now. Codes and counts only. Optional only so an older
     * service's answer parses; every v0.5 producer sets it.
     */
    raised: z
      .array(
        z
          .object({
            raisedBy: AgentNameSchema,
            raised: z.number().int().nonnegative(),
            private: z.number().int().nonnegative(),
            accepted: z.number().int().nonnegative(),
            closed: z
              .object(
                Object.fromEntries(PERSON_CLOSE_REASONS.map((r) => [r, z.number().int().nonnegative()])) as Record<
                  (typeof PERSON_CLOSE_REASONS)[number],
                  z.ZodNumber
                >,
              )
              .strict(),
            expired: z.number().int().nonnegative(),
            undecided: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    /**
     * v0.5 3.6: the auto-merge report over the window's run pull requests (the latest report per
     * run): `would` of `total`, the count per blocker (most first), and how many `would` changes
     * later got "changes requested", a fix step or a revert (decision 46's calibration input).
     * Report only: nothing merged by it. Optional only so an older service's answer parses.
     */
    autoMerge: z
      .object({
        would: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
        byBlocker: z
          .array(z.object({ blocker: z.enum(AUTO_MERGE_BLOCKERS), count: z.number().int().positive() }).strict())
          .max(AUTO_MERGE_BLOCKERS.length),
        laterChanged: z.number().int().nonnegative(),
      })
      .strict()
      .refine((a) => a.would <= a.total && a.laterChanged <= a.would, {
        message: 'would ≤ total, laterChanged ≤ would',
      })
      .optional(),
    /**
     * v0.6 §5: denied egress in the window (`store.deniedDigestRows`): requests refused, of those
     * to an internal address, and the runs that had any. Counts only: never a host (Slack posts
     * it). Optional only so an older service's answer parses.
     */
    deniedEgress: z
      .object({
        total: z.number().int().nonnegative(),
        internal: z.number().int().nonnegative(),
        runs: z.number().int().nonnegative(),
      })
      .strict()
      .refine((d) => d.internal <= d.total && d.runs <= d.total, { message: 'internal ≤ total, runs ≤ total' })
      .optional(),
    /**
     * v0.7 §5 (3.3): the month at digest time. `monthCounted` false in count mode ("reported, not
     * counted"); `queued` runs waiting in the budget queue; `expired` those cancelled `budget` in
     * the window; `notices` the kinds sent in the window. Null on `seat`. Optional only so an
     * older service's answer parses.
     */
    budget: z
      .object({
        monthlyBudgetUsd: z.number().nonnegative(),
        monthSpentUsd: z.number().nonnegative(),
        monthCounted: z.boolean(),
        queued: z.number().int().nonnegative(),
        expired: z.number().int().nonnegative(),
        notices: z.array(z.enum(BUDGET_NOTICE_KINDS)).max(64),
      })
      .strict()
      .nullable()
      .optional(),
    /**
     * v0.8 §5 (3.4, inv-74): one heartbeat block per app the reader can read on the forge, eight
     * rows at most, each with its count, and the miss line. Replaces v0.4's `heartbeat` once V8-6
     * fills it and V8-13 renders it (V8-14 then drops `heartbeat`). Optional only so an older
     * service's answer parses.
     */
    heartbeats: z.array(AppHeartbeatSchema).max(50).optional(),
    /** v0.8 (3.4, inv-75): the no-owner rule holds: every merge decision is approve-merge. */
    noOwner: NoOwnerSchema.optional(),
    /** v0.8 (3.4, value §4): the newest value note's one line. */
    valueNote: DigestValueNoteSchema.optional(),
    /** v0.8 (3.1, inv-84): host sessions the hook saw in the window, one line each. Optional as above. */
    operatorSessions: z.array(OperatorSessionRowSchema).max(200).optional(),
    /** Decision 80: present only in local mode (`deploy.mode: local`), what it sets aside. */
    localMode: LocalModeViewSchema.optional(),
    /**
     * Decisions 68 and 75: the switch and the review-optional repos now, and every `merge.auto`
     * row in the window, oldest first (at most `DIGEST_MERGE_AUTO_MAX`; `more` counts the rest).
     * Optional only so an older service's answer parses.
     */
    mergeAuto: z
      .object({
        switch: AutoMergeSwitchViewSchema,
        rows: z.array(MergeAutoRowSchema).max(DIGEST_MERGE_AUTO_MAX),
        more: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    /**
     * v0.8 agentic defence (plan-v0.8-security §4, review B6): the watch's line. `advisories`: items
     * it opened in the window; `medianHoursToPr`: hours from first seen to the fix pull request ready
     * (null: none yet); `notWatched`: lockfiles not covered or rows rejected; `notChecked`: packages
     * the advisory source could not check; `waiting`: watch items past the per-app run cap. Absent
     * while the watch is off (an older service's answer parses too).
     */
    security: DigestSecuritySchema.optional(),
    /** v0.8 agentic defence: the alert line (`AlertWeekCounts`). Absent while no hook source exists. */
    alerts: AlertWeekCountsSchema.optional(),
    /**
     * V1 plan, item 9: the three numbers of the Results page, over the `merged` requests of the
     * heartbeat's window. `timesNeeded`: how often somebody had to act per merged request (the
     * mean); `hoursToLive`: from the request to its merge (the median); `waitingShare`: the part of
     * that time spent waiting for somebody (0 to 1). `merged` is heartbeat number 1's count;
     * `hoursToLive` is not its number 2, which starts at the accept and so leaves out the wait for it.
     * Factory totals, never per person. Null: not known, or hidden by the heartbeat's rules (every
     * number when the window is `countsOnly`; `timesNeeded` and `waitingShare`, as numbers 4 and 7,
     * under three reviewers, inv-74, except for the owner at Solo). Never shown as zero. Optional only so an older service's answer
     * parses.
     */
    results: z
      .object({
        merged: z.number().int().nonnegative(),
        timesNeeded: z.number().nonnegative().nullable(),
        hoursToLive: z.number().nonnegative().nullable(),
        waitingShare: z.number().min(0).max(1).nullable(),
      })
      .strict()
      .refine((r) => r.merged > 0 || (r.timesNeeded === null && r.hoursToLive === null && r.waitingShare === null), {
        message: 'no merged request: every number is null',
      })
      .optional(),
    /*
     * Dashboard PRD 8.1: the console Dashboard's raw counts and sums. Each is the strict ISO week
     * (never the heartbeat's 4-week window), per app, never per person, and served under
     * `countsOnly` too (they are not the ratios the small-count rule protects). Each is optional:
     * absent means "not reported by this factory" (an older factory, that part failed, or it was
     * over `DIGEST_DASHBOARD_ROWS_MAX` rows).
     */
    /**
     * Requests that ended in the week, one per distinct item, classed by its last ending move in the
     * week. Agent-raised findings that expired are left out. A failed item cancelled or closed later
     * is no new ending: it stays `failed`, once. Summed over weeks: endings, not requests.
     */
    ended: z
      .array(z.object({ app: AppNameSchema, state: z.enum(DIGEST_ENDED_STATES), count: dashboardCount }).strict())
      .max(DIGEST_DASHBOARD_ROWS_MAX)
      .optional(),
    /** The week's merged items that are taken back as of now (an undo of an undo can change it later). */
    takenBack: z
      .array(z.object({ app: AppNameSchema, count: dashboardCount }).strict())
      .max(DIGEST_DASHBOARD_ROWS_MAX)
      .optional(),
    /**
     * Harness-reported step cost (`step.ended.reportedCostUsd`, list price, not a bill) summed in the
     * week, per app, model and step kind. `model`: the run's configured model at its start; null for
     * a run-less step (triage, session review).
     */
    spend: z
      .array(
        z
          .object({
            app: AppNameSchema,
            model: z.string().max(128).regex(MODEL_CALL_MODEL_RE).nullable(),
            stepKind: z.enum(RUN_STEP_KINDS),
            usd: z.number().nonnegative(),
          })
          .strict(),
      )
      .max(DIGEST_DASHBOARD_ROWS_MAX)
      .optional(),
    /**
     * Steps that ended in the week, per app and kind: `count` over every end state, `medianMinutes`
     * over the steps that ended ok (null: none did). One `app: null` row per kind is computed from the
     * raw values for all apps (medians do not combine).
     */
    steps: z
      .array(
        z
          .object({
            app: AppNameSchema.nullable(),
            kind: z.enum(RUN_STEP_KINDS),
            count: dashboardCount,
            medianMinutes: z.number().nonnegative().nullable(),
          })
          .strict(),
      )
      .max(DIGEST_DASHBOARD_ROWS_MAX)
      .optional(),
    /**
     * Runs that moved to failed in the week (each retry is a new run and counts again), and per app
     * and reason. Triage failures (no run) and cancelled runs are left out.
     */
    failedRuns: z
      .object({
        total: z.number().int().nonnegative(),
        byReason: z
          .array(z.object({ app: AppNameSchema, reason: z.enum(RUN_REASONS), count: dashboardCount }).strict())
          .max(DIGEST_DASHBOARD_ROWS_MAX),
      })
      .strict()
      .optional(),
  })
  .strict();
export type DigestView = z.infer<typeof DigestViewSchema>;

/** The export line of `status` health (3.1 step 8): `on` false with no endpoint configured. */
export const ExportHealthSchema = DigestViewSchema.shape.export;
export type ExportHealth = z.infer<typeof ExportHealthSchema>;

/**
 * v0.4 §5: refusal rules of `digest` and the expired-text readers, each with its `ApiError` code
 * (`new ApiError(V04_ACTION_ERRORS[rule], <fixed text>, rule)`).
 * - `text-expired`: `brief`, `get_step_input` and `retry` reach a text row or brief body that the
 *   expiry sweep deleted or redacted (3.4 step 3). Readers fail closed; `status` still answers.
 * - `bad-week`: `digest { week }` names a week that does not exist (e.g. W53 of a 52-week year).
 * `claimPost` from any door but Slack is `forbidden` with rule `door`, like `assertDoorHolds`.
 */
export const V04_ACTION_ERRORS = {
  'text-expired': 'refused',
  'bad-week': 'invalid-input',
} as const satisfies Record<string, ApiErrorCode>;
export type V04ActionErrorRule = keyof typeof V04_ACTION_ERRORS;
/** The one door `digest { claimPost: true }` is served on (3.2: the Slack door posts the week once). */
export const DIGEST_CLAIM_DOOR = 'slack' as const satisfies DoorKind;

const ALL_DOORS = ['cli', 'slack', 'mcp'] as const satisfies readonly DoorKind[];
/**
 * GH-115 part 2: the doors of the actions the console door holds (`CONSOLE_ACTIONS`): every door
 * plus `console`. The console door (2026-12-16) also holds the reads `config` and `digest`, the run
 * control actions and `onboard`.
 */
const ALL_DOORS_AND_CONSOLE = ['cli', 'slack', 'mcp', 'console'] as const satisfies readonly DoorKind[];

/**
 * GH-115 part 2 (specs/GH-115/2-console-accept-door.md): how long a decision nonce from
 * `status { key }` on the console door is valid.
 *
 * GitHub sign-in §5.1 (plan item 14): the nonce names the person. The console may ask `status { key }`
 * with the signed-in person's GitHub token (`ConsoleApiClient.status`). From plan item 15 the service
 * binds the nonce it issues to that person as well as to the plan (key, version, sha256, door), and a
 * decision presenting it must come from the same person (another person's nonce is `bad-nonce`).
 * Today the service binds it to the plan only. A nonce asked for without a person's token is bound
 * to no person, as before.
 */
export const DECISION_NONCE_TTL_MS = 10 * 60 * 1000;
/**
 * GH-115 part 2: the longest a console decision's GitHub sign-in (`signedInAt`) may be old.
 *
 * @deprecated GitHub sign-in §5.1 (plan item 14): the sign-in age is retiring. The console's session
 * is bound to the browser, and the decision proof becomes that live session plus a nonce bound to the
 * person and the plan. The service stops checking it in plan item 15; until then it still refuses
 * an old or missing one (`stale-proof`), so a console keeps sending `signedInAt` until then.
 */
export const CONSOLE_PROOF_MAX_AGE_MS = 8 * 60 * 60 * 1000;
/** A decision nonce: 32 random bytes, base64url. */
export const DecisionNonceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/**
 * GH-115 part 3: the console door's proof on `adjust` (triage), `cancel` and `answer`: the decision
 * nonce from `status { key }` (bound to the person who asked for it from plan item 15), the person's
 * GitHub user token (one `GET /user` through the identity-only client) and when the console's sign-in
 * finished (retiring in plan item 15). Each is required on the console until then (each missing one
 * refuses with its rule); no other door carries them (`consoleInput`).
 */
// Console only: an action lists these in its `consoleInput`, never in `input` (the other doors'
// and the MCP tool's), so no other door's call can carry them.
const ConsoleDecisionProof = {
  nonce: DecisionNonceSchema.optional(),
  userToken: z.string().min(1).max(512).optional(),
  /**
   * Retiring (GitHub sign-in §5.1, plan item 14): when the console's GitHub sign-in finished. The
   * service checks it until plan item 15, then stops reading it; it stays accepted so an older
   * console's call parses.
   */
  signedInAt: TimestampSchema.optional(),
};
/** GH-115 part 3: the doors that hold `adjust` and `cancel` (MCP and chat come in parts 4 and 5). */
const DECISION_ACTION_DOORS = ['cli', 'console'] as const satisfies readonly DoorKind[];
/** GH-115 part 3: the longest owner's note `adjust { mode: 'triage' }` takes. */
export const ADJUST_NOTE_MAX = 2000;
/** GH-115 part 3: the reason `cancel` closes an undecided item with when none is given. */
export const CANCEL_DEFAULT_REASON = 'not-worth-it' as const;
/** GH-115 part 3: one owner's answer of `adjust { mode: 'accept' }`: the draft's question `n`, the text. */
export const AdjustAnswerSchema = z
  .object({
    n: z.number().int().min(1).max(STEP_LIMITS.questionsMax),
    text: z.string().min(1).max(STEP_LIMITS.answer),
  })
  .strict();
export type AdjustAnswer = z.infer<typeof AdjustAnswerSchema>;
/** One answer on the CLI door: the only one that may also ask to remember it. */
export const CliAdjustAnswerSchema = AdjustAnswerSchema.extend({ remember: RememberSchema.optional() }).strict();
export type CliAdjustAnswer = z.infer<typeof CliAdjustAnswerSchema>;
/** GH-115 part 3: `adjust { mode: 'accept' }`'s fields on every door (the CLI and the console add their own). */
const AdjustAcceptFields = z.object({
  key: WorkItemKeySchema,
  mode: z.literal('accept'),
  /** The key the person typed; must equal `key`. */
  confirmKey: WorkItemKeySchema,
  version: z.number().int().positive(),
  sha256: Sha256HexSchema,
  answers: z.array(AdjustAnswerSchema).min(1).max(STEP_LIMITS.questionsMax),
  userToken: z.string().min(1).max(512),
});
/** GH-115 part 3: `adjust { mode: 'triage' }`'s fields on every door. */
const AdjustTriageFields = z.object({
  key: WorkItemKeySchema,
  mode: z.literal('triage'),
  version: z.number().int().positive(),
  note: z.string().min(1).max(ADJUST_NOTE_MAX),
});
/** GH-115 part 3: `cancel`'s fields on every door. */
const CancelFields = z.object({ key: WorkItemKeySchema, reason: z.enum(PERSON_CLOSE_REASONS).optional() });

// ---- the catalogue ----

export const ACTIONS = {
  /**
   * Creates an item from the owner's text; triage starts. Text is untrusted, masked by the service.
   * NP-D1: an optional `design` (`DesignSchema`), the person's own static HTML mock, untrusted like
   * the text. A design that breaks a rule refuses the whole request and creates nothing
   * (`designProblem`, `designActionError`); with no `visual` pack pinned it is refused
   * `design-unavailable`. Stored as the item's visual `design`; never written to the tracker or a repo.
   */
  request: action({
    name: 'request',
    summary: 'Create a work item; triage starts',
    input: z
      .object({
        app: AppNameSchema,
        text: z.string().min(1).max(STEP_LIMITS.requestText),
        design: DesignSchema.optional(),
      })
      .strict(),
    /**
     * v0.8 (3.2): `key` is the tracker's key (`<prefix>-<n>`), and `url` the tracker item's link
     * (`Tracker.url`), absent while no tracker is wired. Never a title.
     */
    output: z.object({ key: WorkItemKeySchema, state: z.literal('created'), url: url.optional() }).strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/request',
    mcpTool: 'request',
    mutates: true,
  }),
  /**
   * Accepts the latest draft brief (security 5, decision 24). v0.2 (§3.5): the run starts from the
   * requester's open `session/<key>` pull request head when there is one; a head that fails the
   * hand-over check refuses the accept with rule `session-head-*` and creates nothing. The service verifies `userToken`
   * with one `GET /user` (`Forge.verifyUserSession`), checks the login and ID are the owner's,
   * and never stores or logs the token. CLI only: Slack identity is never a forge identity.
   *
   * v0.3 (§3.8): still CLI only, for door `cli` with a valid `userToken`, `confirmKey`, version
   * and hash; the service refuses every other door (`forbidden`), token kind or cached session.
   * It takes routes `direct`, `brief`, `spec`, `program` (`ACCEPTABLE_ROUTES`) and `onboard`
   * (queues the onboarding run; no hand-over, its base is the new repo's protected head), and a
   * waiting run's new draft version (§3.1 step 6: supersedes the old version, sets the run's brief
   * and queues the same run; `runId` is that run). MCP and Slack answer `AcceptHandover` instead.
   *
   * GH-115 (decision 24a, amending 24; security 5 as amended 2026-12-12): accept is a human owner
   * decision with proof, made on the doors the owner turned on in `decisionDoors`
   * (`decision-doors.ts`; the CLI always). GH-115 part 2: the `console` door holds it too, while
   * `decisionDoorOn(config, 'console')` (else refused, rule `door-off`). On the console it also
   * needs `nonce` (from `status { key }` on the console, single use, bound to the key, version,
   * sha256 and door) and `signedInAt` (when the console's browser session finished the GitHub
   * sign-in, at most 8 hours ago). The CLI ignores both: its order and rules are unchanged.
   *
   * GitHub sign-in §5.1 (plan item 14): from plan item 15 the nonce is also bound to the person whose
   * token asked `status { key }`, and only that person's accept may present it. `signedInAt` is
   * retiring: checked until plan item 15, then no longer; it stays accepted so an older console's
   * call parses.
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
        /** GH-115 part 2, console door only: the decision nonce `status { key }` returned. */
        nonce: DecisionNonceSchema.optional(),
        /**
         * GH-115 part 2, console door only: when the console's GitHub sign-in finished. Retiring
         * (plan item 14): checked until plan item 15, then no longer; still accepted after that.
         */
        signedInAt: TimestampSchema.optional(),
      })
      .strict(),
    output: z.object({ key: WorkItemKeySchema, runId: UuidSchema, state: z.literal('queued') }).strict(),
    doors: ['cli', 'console'],
    path: '/v1/accept',
    mcpTool: null,
    mutates: true,
  }),
  /** Briefs to accept (all of them), run PRs by tier, failed runs, the owner's own session rows. */
  needsYou: action({
    name: 'needsYou',
    summary: 'What needs the owner',
    input: z.object({ app: AppNameSchema.optional() }).strict(),
    output: z
      .object({
        rows: z.array(NeedsYouRowSchema),
        /**
         * All briefs waiting. Issue #65: the service sends each as a row, so this equals the brief
         * rows; an older service sent at most three, so a door still reads it for "N more".
         */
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
        /**
         * v0.5 §5: undecided public agent items with checked evidence (`raised` rows plus those
         * over `NEEDS_YOU_RAISED_MAX`), with unverified evidence, still waiting for their check,
         * and private ones (whatever their evidence: one count). Optional only so an older
         * service's answer parses; every v0.5 producer sets all four.
         */
        raisedTotal: z.number().int().nonnegative().optional(),
        raisedUnverified: z.number().int().nonnegative().optional(),
        raisedPending: z.number().int().nonnegative().optional(),
        raisedPrivate: z.number().int().nonnegative().optional(),
        /**
         * v0.7 review fix C10 (plan 3.4): the provider check's "Needs you" lines (the provider
         * limit and tier were last checked more than 35 days ago; a key route the service could
         * not wire). Fixed text the service writes; absent from an older service.
         */
        budget: z.array(z.string().min(1).max(300)).max(8).optional(),
      })
      .strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/needs-you',
    mcpTool: 'needs_you',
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
      .object({
        key: WorkItemKeySchema.optional(),
        sinceLogId: z.number().int().nonnegative().optional(),
      })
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
              /**
               * v0.4 §3.1 step 8: `export: on|off`, backlog rows and the oldest unsent row's age.
               * Optional only so an older service's answer parses; every v0.4 producer sets it.
               */
              export: ExportHealthSchema.optional(),
              /** Decision 80: present only in local mode (`deploy.mode: local`), what it sets aside. */
              localMode: LocalModeViewSchema.optional(),
            })
            .strict(),
          paused: z.boolean(),
          pauseReason: z.string().nullable(),
          dailyRuns: z.object({ used: z.number().int().nonnegative(), cap: z.number().int().nonnegative() }).strict(),
          liveStep: z
            .object({ key: WorkItemKeySchema, kind: z.enum(RUN_STEP_KINDS), startedAt: TimestampSchema })
            .strict()
            .nullable(),
          items: z.array(OpenItemRowSchema),
          /**
           * V1 plan: the last merged requests, newest first (`items` holds open ones only). Optional
           * only so an older service's answer parses.
           */
          merged: z.array(OpenItemRowSchema).max(STATUS_MERGED_MAX).optional(),
          /**
           * Decisions 68 and 75: the switch and which repos are review-optional. Absent: no
           * applied config, or an older service's answer.
           */
          autoMerge: AutoMergeSwitchViewSchema.optional(),
          /**
           * P-H1: whether the review agent can run, present only while the applied Policy turns it
           * on (`reviewAgent`, or the autopilot preset). `missing`: the locked core pack has no
           * `core:review` kit (pinned before AU-4), so every agent review is refused and
           * agent-reviewed auto-merge merges nothing. Absent: the agent is off, the pack could not
           * be loaded (its own refusal says so), or an older service.
           */
          reviewAgent: z
            .object({ kit: z.enum(REVIEW_KIT_STATES) })
            .strict()
            .optional(),
          /**
           * Issue #35: each app tracker's poll label (`apps.<app>.tracker: issues`) on the app's
           * repo, which the factory creates through its App when missing. `missing`: the App may not
           * create it (no Issues write on that repo), so a person cannot label an issue there yet;
           * `unknown`: not checked yet or the check failed. Absent: no app tracker, or an older service.
           */
          appTrackers: z
            .array(
              z
                .object({
                  app: AppNameSchema,
                  repo: RepoSchema,
                  label: z.string().min(1),
                  state: z.enum(APP_TRACKER_LABEL_STATES),
                })
                .strict(),
            )
            .optional(),
          /**
           * GH-115 part 1: the effective decision doors (`policy.decisionDoors`), in the order of
           * `DECISION_DOORS`; always includes `cli`. Optional only so an older service's answer
           * parses.
           */
          decisionDoors: z.array(DecisionDoorSchema).optional(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('item'),
          item: OpenItemRowSchema.extend({
            route: z.enum(ITEM_ROUTES).nullable(),
            createdAt: TimestampSchema,
            /** v0.3 §3.2: the Program item a child was made from. Absent: no parent (or before v0.3). */
            parentKey: WorkItemKeySchema.nullable().optional(),
          }).strict(),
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
              ...VerifyIncompleteStatusField,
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
              /**
               * v0.3 §3.3: crash requeues so far (0 to `MAX_ATTEMPTS`). Optional only so an older
               * service's answer parses; every v0.3 producer sets it.
               */
              attempts: z.number().int().min(0).max(MAX_ATTEMPTS).optional(),
              /**
               * v0.3 §3.1: while the run waits on `answer`, the open questions (masked), so the
               * requester can read them before `answer`. Only the CLI and MCP doors show it; the
               * Slack door never posts question text.
               */
              questions: z.array(QuestionViewSchema).max(STEP_LIMITS.questionsMax).optional(),
              /**
               * GH-143: while the run waits `blocked`, what its build or fix step reported (the
               * reason masked and capped). Shown on the doors that show open questions.
               */
              blocker: z
                .object({
                  kind: z.enum(STEP_BLOCKER_KINDS),
                  reason: z.string().max(STEP_LIMITS.blockerReason),
                })
                .strict()
                .optional(),
              /** v0.3 §3.4: an onboarding run's control-repo pull request. */
              controlPr: ControlPrSchema.optional(),
              /**
               * v0.5 3.6: the run's latest auto-merge report (`runs.would_auto_merge`,
               * `auto_merge_blockers`); null before its tier was chosen. Report only (inv-43).
               */
              wouldAutoMerge: z.boolean().nullable().optional(),
              autoMergeBlockers: AutoMergeBlockersSchema.nullable().optional(),
              ...V06StatusFields,
            })
            .strict()
            .nullable(),
          step: z
            .object({
              kind: z.enum(RUN_STEP_KINDS),
              seq: z.number().int().positive(),
              state: z.enum(STEP_STATES),
              startedAt: TimestampSchema,
              endedAt: TimestampSchema.nullable(),
              /**
               * GH-118: the harness's error code of an ended step (`step.ended`), e.g. `max-turns`
               * for a triage that ran out of turns. Absent: none, the step runs, or an older service.
               */
              errorCode: z.enum(HARNESS_ERROR_CODES).optional(),
            })
            .strict()
            .nullable(),
          events: z.array(RunLogEntryWireSchema),
          /** Pass back as `sinceLogId` to get only newer events. */
          lastLogId: z.number().int().nonnegative(),
          /** What the plan was made with. Absent: without notes, or an older service. */
          knew: NotesKnewSchema.optional(),
          /** What the owner asked to remember with their answers. Absent: nothing, or an older service. */
          remembers: RemembersSchema.optional(),
          /** The newest time a step of the run changed notes only the service writes: how many were put back. */
          notesPutBack: z.number().int().positive().optional(),
          /**
           * GH-115 part 2: on the console door only: a single-use decision nonce bound to
           * (key, version, sha256, door) of the latest draft, valid for `DECISION_NONCE_TTL_MS`. A
           * console `accept` must present it. Part 3: an item with no draft gets one bound to
           * (key, null, null, door), for `cancel` and `answer`. Absent on every other door.
           * GitHub sign-in §5.1 (plan item 14): it names the person. The console may ask with the
           * signed-in person's token; from plan item 15 the nonce is then bound to that person too,
           * and only their decision may present it.
           */
          decisionNonce: DecisionNonceSchema.optional(),
          /**
           * Ship v1 (F2): on a merged item, the check named `deploy` on its merge commit (`passed`,
           * `failed`, `pending`, `skipped`, `none`, or `unknown` when the forge read failed). Display
           * only: nothing gates on it. Absent: not merged, no merge SHA, or an older service.
           */
          deploy: DeployCheckSchema.optional(),
        })
        .strict(),
    ]),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/status',
    mcpTool: 'status',
    mutates: false,
  }),
  /**
   * Run-level kill (`{ key }`): cancels the item's active run, ending its live step. Factory-level
   * (`{ all: true }`): pauses and ends the live step (`RunControl.pause(…, killLive: true)`).
   * v0.8 (3.1, inv-83): app-level (`{ app }`): blocks the app's claims, cancels its active runs,
   * stops their proxies and destroys their sandboxes; another app's step runs on.
   */
  kill: action({
    name: 'kill',
    summary: 'Kill one item’s run, one app (kill --app), or everything (kill --all)',
    input: z.union([
      z.object({ key: WorkItemKeySchema }).strict(),
      z.object({ app: AppNameSchema }).strict(),
      z.object({ all: z.literal(true) }).strict(),
    ]),
    output: z
      .object({
        cancelled: z.array(z.object({ key: WorkItemKeySchema, runId: UuidSchema }).strict()),
        paused: z.boolean(),
        killedLiveStep: z.boolean(),
      })
      .strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/kill',
    mcpTool: 'kill',
    mutates: true,
  }),
  /** Blocks claims. The live step, if any, runs on. */
  pause: action({
    name: 'pause',
    summary: 'Stop starting runs',
    input: z.object({}).strict(),
    output: z.object({ paused: z.literal(true) }).strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/pause',
    mcpTool: 'pause',
    mutates: true,
  }),
  /**
   * `{}`: lifts the pause and every app kill. v0.8 (inv-83; correctness review 5): `{app}` lifts that
   * app's kill only (`resume --app`); the pause stays as it was, and `paused` says which.
   */
  resume: action({
    name: 'resume',
    summary: 'Start runs again (resume --app: one killed app only)',
    input: z.union([z.object({}).strict(), z.object({ app: AppNameSchema }).strict()]),
    output: z.object({ paused: z.boolean() }).strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/resume',
    mcpTool: 'resume',
    mutates: true,
  }),
  /**
   * A new run from the same accepted brief, same limits, on a `failed` or (v0.2) `cancelled` item
   * with no active run, an accepted brief and an earlier run; otherwise `refused` with rule
   * `no-accepted-brief` (a declined or expired draft stays terminal). v0.2 (§3.5): the run starts
   * from the requester's open `session/<key>` pull request head when there is one, and is refused
   * (rule `session-head-*`, `SESSION_HEAD_REFUSAL_RULES`) when that head fails the hand-over check.
   * v0.3: on every door (Slack shows a refusal's rule code).
   * GH-118: on a `failed` item whose triage failed (no run, no brief) and whose request text is
   * still stored, the item goes back to `created` and triage runs again from that text (the answer
   * has no `runId`). With no stored text it is refused as before (`no-accepted-brief`).
   */
  retry: action({
    name: 'retry',
    summary: 'New run from the same accepted brief, or triage again after a failed triage',
    input: z.object({ key: WorkItemKeySchema }).strict(),
    output: z.union([
      // GH-104 spec 3: `waiting`, a run parked by an incomplete verify verifies its head again.
      z.object({ key: WorkItemKeySchema, runId: UuidSchema, state: z.enum(['queued', 'waiting']) }).strict(),
      z.object({ key: WorkItemKeySchema, state: z.literal('created') }).strict(),
    ]),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/retry',
    mcpTool: 'retry',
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
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/config',
    mcpTool: 'config',
    mutates: false,
  }),
  /**
   * The current step's input. On the MCP door with a `run` token: that step's input while it is
   * `running` (unchanged; `key` must be absent). v0.3 §3.6: with an owner session (an OAuth bearer
   * on the MCP door, or a door's API token over HTTP, `factory brief`), `key` is required and the
   * answer is that item's accepted brief as a `session` input (null brief: `not-found`). Read-only.
   */
  getStepInput: action({
    name: 'getStepInput',
    summary: 'The step input for the presented token, or an item’s accepted brief',
    input: z.object({ key: WorkItemKeySchema.optional() }).strict(),
    output: StepInputSchema,
    doors: ALL_DOORS,
    path: '/v1/step-input',
    mcpTool: GET_STEP_INPUT_TOOL,
    mutates: false,
  }),
  /**
   * v0.3 §3.1 step 3: answers every open question of the item's parked run at once, from the
   * requester only; each answer is a text or `{ recommended: true }`. The texts are masked and
   * stored as one `answer` row; they reach the next `spec` step only through `get_step_input`.
   * The run and item go `queued` (same run, same branch; the daily cap does not count it).
   * Refusals: `not-waiting`, `answers-incomplete`, `not-requester` (`V03_ACTION_ERRORS`).
   *
   * GH-115 part 3: on the decision doors (`cli`, `console`) the configured owner may answer any
   * parked run (owner only, rule `not-owner`); MCP and Slack keep the requester rule. The console
   * door holds it too, while `decisionDoorOn(config, 'console')` (else `door-off`), with a decision
   * nonce from `status { key }` (`bad-nonce`) and the owner's GitHub proof (`userToken`,
   * `signedInAt` at most 8 hours old), in `consoleInput`: any other door's call carrying them is refused.
   * Plan item 14: from plan item 15 the nonce is bound to the person who asked for it, and
   * `signedInAt` is no longer checked.
   */
  answer: action({
    name: 'answer',
    summary: 'Answer a parked run’s questions; the run resumes',
    input: z
      .object({
        key: WorkItemKeySchema,
        answers: z.array(AnswerItemSchema).min(1).max(STEP_LIMITS.questionsMax),
      })
      .strict(),
    // GH-115 part 3: the console's call adds the nonce and the owner's proof. The MCP tool lists
    // `input`, and the MCP and Slack doors (and the CLI) parse with it, so none of them carries these.
    consoleInput: z
      .object({
        key: WorkItemKeySchema,
        answers: z.array(AnswerItemSchema).min(1).max(STEP_LIMITS.questionsMax),
        ...ConsoleDecisionProof,
      })
      .strict(),
    output: z.object({ key: WorkItemKeySchema, runId: UuidSchema, state: z.literal('queued') }).strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/answer',
    mcpTool: 'answer',
    mutates: true,
  }),
  /**
   * v0.3 §3.4 step 1: proposes onboarding `repo` (an HTTPS GitHub URL) as app `name`. Requires the
   * App installed on it, the repo the owner's and the name unused. Stores a fixed-template brief
   * (repo, name, file and commit counts, the Runner's limits): the estimate. The item waits in
   * `triaged` on route `onboard` for `factory accept`. Refusals: `repo-not-installed`,
   * `app-exists` (`V03_ACTION_ERRORS`).
   *
   * Optional `display` (the app's colour) and `related` (listed apps that share context for
   * planning) ride on the estimate's brief (`onboardApp`), so accepting it approves them, and are
   * written into the new app's entry. A `related` app the factory does not list is refused
   * (`invalid-input`).
   */
  onboard: action({
    name: 'onboard',
    summary: 'Propose onboarding a repo as a new app (an estimate to accept)',
    input: z
      .object({
        repo: OnboardRepoUrlSchema,
        name: AppNameSchema,
        display: AppOnboardDisplaySchema.optional(),
        related: AppRelatedSchema.optional(),
      })
      .strict(),
    output: z.object({ key: WorkItemKeySchema, state: z.literal('triaged') }).strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/onboard',
    mcpTool: 'onboard',
    mutates: true,
  }),
  /**
   * The takeover marker (v0.2 review M1 kept under OAuth; request V3-7, coordinator note).
   * `factory start` calls it only after its local takeover check passed for the item's latest run
   * (`runId`, `failed` or `cancelled`; v0.2 §3.6). The service records a short-lived marker bound
   * to the owner, the item and that run (`store.recordTakeover`, `TAKEOVER_MARKER_TTL_MS`); the
   * read-only `/session` brief read (`getStepInput { key }` from the owner's verified session)
   * then serves the item's accepted brief while v0.2's conditions hold, and nothing else does.
   * It starts, resumes and writes no run. CLI only, like `accept` (`CLI_ONLY_ACTIONS`): it vouches
   * for a check made in the owner's terminal, so no agent-held door can make one. Refusals:
   * `not-found`, `conflict` with rule `takeover-closed` (the item or run is no longer taken over).
   */
  takeover: action({
    name: 'takeover',
    summary: 'Record a passed takeover check (factory start)',
    input: z.object({ key: WorkItemKeySchema, runId: UuidSchema }).strict(),
    output: z.object({ key: WorkItemKeySchema, runId: UuidSchema, expiresAt: TimestampSchema }).strict(),
    doors: ['cli'],
    path: '/v1/takeover',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * v0.4 §3.2: the weekly digest, recomputed from the run log, the forge mirror and the item table
   * (never traces, decision 26); nothing is stored. `week` absent: the current week (the service's
   * clock). A week that does not exist is refused (`bad-week`). `claimPost: true` (Slack door only;
   * any other door is `forbidden`, rule `door`): the service writes `digest.posted { week }` unless
   * such a row exists and answers `claimed: true` that one time, `false` after; the door posts only
   * on `claimed`. Not on the `/session` tool list (`MCP_SESSION_EXCLUDED`).
   */
  digest: action({
    name: 'digest',
    summary: 'The weekly digest: heartbeat, needs-you, counts, export backlog',
    input: z.object({ week: IsoWeekSchema.optional(), claimPost: z.boolean().optional() }).strict(),
    output: DigestViewSchema.extend({
      /** Set only with `claimPost`: true the one time this call wrote `digest.posted`. */
      claimed: z.boolean().optional(),
    }).strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/digest',
    mcpTool: 'digest',
    mutates: false,
  }),
  /**
   * v0.5 3.3: closes an undecided agent-raised item (`created` or `triaged`, `origin` `agent`) with
   * a person's reason; the item goes `cancelled` with `close_reason` and `closed_at`, and its key is
   * blocked for `KEY_BLOCK_DAYS[reason]` (`later` 14 days, the others 90). Refusals: `not-found`,
   * `not-agent-raised`, `already-decided` (`V05_ACTION_ERRORS`). `expired` is the daily tick's only.
   */
  close: action({
    name: 'close',
    summary: 'Close an undecided agent-raised item with a reason',
    input: z.object({ key: WorkItemKeySchema, reason: z.enum(PERSON_CLOSE_REASONS) }).strict(),
    output: z
      .object({ key: WorkItemKeySchema, state: z.literal('cancelled'), reason: z.enum(PERSON_CLOSE_REASONS) })
      .strict(),
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/close',
    mcpTool: 'close',
    mutates: true,
  }),
  /**
   * GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): the owner adjusts a draft brief.
   * - `mode: 'accept'`: an accept with the owner's own answers to the draft's questions. It runs
   *   every accept check of its door in that door's order (the CLI's `accept`, or the console's of
   *   part 2) and logs `brief.accepted` with `answers`. Every question is answered exactly once
   *   (`answers-incomplete`); the masked answers reach the run's first step as settled answers.
   *   On the CLI an answer may say `remember` (`CliAdjustAnswerSchema`); the console is refused it.
   * - `mode: 'triage'`: the item must be `triaged` on draft `version`. The note (redacted and masked
   *   before it is used) goes to triage as one settled round; triage drafts a new version, accepted
   *   as usual. The output's `created` says triage is running.
   * Owner only (`not-owner`). On the console: `door-off`, `bad-nonce`, `stale-proof`, `bad-token`
   * as for accept (`stale-proof` retires with `signedInAt` in plan item 15). Refusals log
   * `decision.refused { action: 'adjust', check }`.
   */
  adjust: action({
    name: 'adjust',
    summary: 'Adjust a draft brief: accept with your answers, or send it back to triage with a note',
    input: z.discriminatedUnion('mode', [
      AdjustAcceptFields.extend({
        answers: z.array(CliAdjustAnswerSchema).min(1).max(STEP_LIMITS.questionsMax),
      }).strict(),
      AdjustTriageFields.strict(),
    ]),
    // The console's call: the nonce and the sign-in time (accept mode), and the proof (triage mode).
    consoleInput: z.discriminatedUnion('mode', [
      AdjustAcceptFields.extend({
        nonce: DecisionNonceSchema.optional(),
        signedInAt: TimestampSchema.optional(),
      }).strict(),
      AdjustTriageFields.extend(ConsoleDecisionProof).strict(),
    ]),
    output: z.union([
      z.object({ key: WorkItemKeySchema, runId: UuidSchema, state: z.literal('queued') }).strict(),
      z.object({ key: WorkItemKeySchema, state: z.literal('created') }).strict(),
    ]),
    doors: DECISION_ACTION_DOORS,
    path: '/v1/adjust',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * GH-115 part 3: the owner cancels an item. An item with an active run: the run is cancelled as
   * `kill { key }` does it (`via: 'run'`). An undecided item (`created` or `triaged`), whoever raised
   * it, or a `failed` one (its run or its triage failed): closed with `reason` (default
   * `not-worth-it`; `via: 'close'`), so it leaves `needsYou`; a failed item's run stays `failed`. An
   * agent item nobody accepted keeps its key block; a person's item, or one a person accepted, gets
   * none. Anything else (merged, already cancelled): `conflict`, rule `already-decided`. Owner only
   * (`not-owner`); on the console as `adjust`. Logs `item.cancelled`, or `decision.refused`.
   */
  cancel: action({
    name: 'cancel',
    summary: 'Cancel an item: stop its run, or close it while undecided or failed',
    input: CancelFields.strict(),
    consoleInput: CancelFields.extend(ConsoleDecisionProof).strict(),
    output: z.object({ key: WorkItemKeySchema, state: z.literal('cancelled'), runId: UuidSchema.optional() }).strict(),
    doors: DECISION_ACTION_DOORS,
    path: '/v1/cancel',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * v0.8 (3.6, inv-80): `replay --runner <name>`, Ship level. Fixes the set (the newest merged items
   * of 30 days with a stored brief and merged tests, at most `REPLAY_MAX_RUNS` runs) and answers
   * `planned` with the worst-case cost first; the runs wait behind live work and publish nothing. A
   * second call with the same runner after the runs ended answers `scored` with the table.
   */
  replay: action({
    name: 'replay',
    summary: 'Replay recent merged items on another runner; a table, publishes nothing',
    // `set`: that set's view; absent: the runner's open set, else a new set is fixed.
    input: z.object({ runner: RunnerNameSchema, set: Sha256HexSchema.optional() }).strict(),
    output: ReplayViewSchema,
    doors: ALL_DOORS,
    path: '/v1/replay',
    mcpTool: 'replay',
    mutates: true,
  }),
  /**
   * Inbox reads: who the caller is on this door, so a door offers only the buttons that would work.
   * `login` null: the console's token with nobody signed in (reads run at the owner's level, every
   * change is refused `sign-in-again`). `level` null: no level was read (no applied config: the
   * owner acts as before). `canDecide`: the owner may call the decision actions on this door now:
   * `accept`, `adjust`, `cancel`, and `answer` on any parked run. Only the CLI and the console (while
   * on in `decisionDoors`) take these, so it is false on MCP and Slack. There `answer` still works
   * under the requester rule (a person answers their own item, the owner included),
   * and Slack's chat decisions (`chat` in `decisionDoors`) are their own route; `canDecide` covers
   * neither. `canAct`: the run control actions (retry, close, pause, resume, kill, onboard).
   * The console may send when its GitHub sign-in finished (`signedInAt`); `signInFreshUntil` is
   * then the end of the 8-hour proof window a console decision needs. Both are retiring (GitHub
   * sign-in §5.1, plan item 14): the service drops them in plan item 15, and the input stays accepted
   * for an older console.
   * GitHub sign-in F1: while `access.fromGitHub` is on, `roles` carries the caller's GitHub roles
   * (the control repository and each app they hold a role on), and any verified person may call it
   * (the role table's `person`). `owner`, `canDecide` and `canAct` keep speaking for the configured
   * owner's gates; with the switch on a door reads what a person may do from `roles` and `ACTION_ROLES`.
   */
  whoami: action({
    name: 'whoami',
    summary: 'Who the caller is on this door: login, level, owner, and what they can do',
    input: z.object({}).strict(),
    consoleInput: z.object({ signedInAt: TimestampSchema.optional() }).strict(),
    output: WhoamiViewSchema,
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/whoami',
    mcpTool: 'whoami',
    mutates: false,
  }),
  /**
   * Inbox reads: finished requests, the most recently finished first, a page at a time. `states`
   * filters (all five when absent); `before` is the `next` of the page before. Titles follow
   * `status`'s rule (an agent item's only on the CLI and the console).
   */
  history: action({
    name: 'history',
    summary: 'Finished requests (merged, taken back, cancelled, expired, failed), newest first, paged',
    input: z
      .object({
        app: AppNameSchema.optional(),
        states: z.array(z.enum(HISTORY_STATES)).min(1).max(HISTORY_STATES.length).optional(),
        before: HistoryCursorSchema.optional(),
        limit: z.number().int().min(1).max(HISTORY_LIMIT_MAX).optional(),
      })
      .strict(),
    output: HistoryViewSchema,
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/history',
    mcpTool: 'history',
    mutates: false,
  }),
} as const;

/**
 * v1.x CHT (V1x design §4; wave 1 fix, correctness review 2, security review 4): the inputs of the
 * team chat door, which name the person it acts for (`chatUser`). Not on the served catalogue: the
 * default doors' schemas (and the owner's MCP tools) stay v0.8's. CHT's wiring (wave 2) serves
 * these on the `slack` door only, resolving `chatUser` to a linked person in the same guard and
 * refusing a handler with no person-scoped path.
 *
 * NP-D1b (L4): `request` takes no `design` here: the chat door has no way to show, check or keep
 * one, and its handler passes the text only. A call that carries one is refused before any handler
 * (`invalid-input`, "invalid input: design"), never accepted with the design dropped. A design is
 * sent from the console, the CLI or MCP.
 */
export const TEAM_CHAT_INPUTS = {
  request: ACTIONS.request.input
    .extend({
      chatUser: ChatUserKeySchema,
      design: z.never({ error: 'a design is sent from the console, the CLI or MCP, not chat' }).optional(),
    })
    .strict(),
  status: ACTIONS.status.input.extend({ chatUser: ChatUserKeySchema }).strict(),
  needsYou: ACTIONS.needsYou.input.extend({ chatUser: ChatUserKeySchema }).strict(),
  ask: AskInputSchema.extend({ chatUser: ChatUserKeySchema }).strict(),
} as const;

// ---- v1.x CHT (wave 2 wiring): the team chat door's routes ----
/**
 * The team door's four person-scoped actions (`TEAM_CHAT_INPUTS`), served on the `slack` door only
 * and only while `DeployConfig.chat` is set (absent: no route is bound; inv-X-1). The service
 * resolves `chatUser` to a linked person before any handler runs (CHT-1: unlinked is `forbidden`,
 * rule `unlinked`) and acts at that person's level, read now. Outputs are the team views: narrower
 * than the owner's (`status` and `needsYou` show the person's own items only).
 */
export const TEAM_CHAT_ACTIONS = {
  request: {
    name: 'teamRequest',
    // `app` absent: the one configured app (as the v0.1 door does); several apps: refused `app-needed`.
    input: TEAM_CHAT_INPUTS.request.extend({ app: AppNameSchema.optional() }).strict(),
    output: z.object({ key: WorkItemKeySchema }).strict(),
    path: '/v1/chat/request',
    levelAs: 'request',
  },
  status: {
    name: 'teamStatus',
    input: TEAM_CHAT_INPUTS.status,
    output: TeamStatusSchema,
    path: '/v1/chat/status',
    levelAs: 'status',
  },
  needsYou: {
    name: 'teamNeedsYou',
    input: TEAM_CHAT_INPUTS.needsYou,
    output: TeamNeedsYouSchema,
    path: '/v1/chat/needs-you',
    levelAs: 'needsYou',
  },
  ask: {
    name: 'teamAsk',
    input: TEAM_CHAT_INPUTS.ask,
    output: AskReplySchema,
    path: '/v1/chat/ask',
    levelAs: 'status',
  },
} as const satisfies Record<
  keyof typeof TEAM_CHAT_INPUTS,
  { path: string; levelAs: string; name: string; input: unknown; output: unknown }
>;
export type TeamChatActionName = keyof typeof TEAM_CHAT_ACTIONS;
export const TEAM_CHAT_ACTION_NAMES = Object.keys(TEAM_CHAT_ACTIONS) as TeamChatActionName[];
export type TeamChatInput<N extends TeamChatActionName> = z.infer<(typeof TEAM_CHAT_ACTIONS)[N]['input']>;
export type TeamChatOutput<N extends TeamChatActionName> = z.infer<(typeof TEAM_CHAT_ACTIONS)[N]['output']>;
// ---- end v1.x CHT ----

// ---- GH-115 part 5 (specs/GH-115/5-chat-decision-commands.md): the owner's decisions in chat ----
/**
 * Which item origins (`requestOrigin`) the owner may decide in chat (accept, adjust, cancel): items
 * a person requested. Every other item (raised, follow-up, other, owner-agent, null) gets the
 * hand-over to the CLI or the console.
 */
export const CHAT_DECIDABLE_ORIGINS = ['owner', 'level:ship', 'level:build', 'level:propose'] as const;

/** The whole brief a chat `accept` (or `adjust … answers`) posts, masked; the door escapes it as chat text. */
export const ChatBriefViewSchema = z
  .object({
    key: WorkItemKeySchema,
    version: z.number().int().positive(),
    route: z.enum(ITEM_ROUTES),
    title: z.string().min(1).max(STEP_LIMITS.title),
    intent: z.string().max(STEP_LIMITS.intent),
    acceptance: z.array(z.string().max(STEP_LIMITS.criterion)).max(STEP_LIMITS.acceptanceMax),
    questions: z.array(z.string().max(STEP_LIMITS.question)).max(STEP_LIMITS.questionsMax),
    /** `adjust … answers`: the owner's answers as given (masked). Absent on `accept`. */
    answers: z.array(AdjustAnswerSchema).max(STEP_LIMITS.questionsMax).optional(),
  })
  .strict();
export type ChatBriefView = z.infer<typeof ChatBriefViewSchema>;

/**
 * A chat decision the service does not make here. `page`: a linked non-owner's `accept` (today's
 * hand-over to the accept page). `cli`: an item that is not a person's request (the CLI or console).
 */
const ChatHandoverSchema = z.union([
  z.object({ kind: z.literal('handover'), key: WorkItemKeySchema, to: z.literal('page') }).strict(),
  z
    .object({ kind: z.literal('handover'), key: WorkItemKeySchema, to: z.literal('cli'), command: z.string().max(200) })
    .strict(),
]);
const ChatBriefPostedSchema = z.object({ kind: z.literal('brief'), brief: ChatBriefViewSchema }).strict();
const ChatQueuedSchema = z
  .object({ kind: z.literal('decided'), key: WorkItemKeySchema, runId: UuidSchema, state: z.literal('queued') })
  .strict();

/**
 * The team door's decision routes. Served only on the team chat door's own token
 * (`slackTeamApiTokenPath`, `team: true`) while `DeployConfig.chat` is set; the pinned v0.1 Slack
 * door's token and the CLI's are refused (`forbidden`, rule `door`). The service resolves `chatUser`
 * through the link book before any handler runs (`unlinked`), then checks `chat` in the decision
 * doors (`door-off`), the configured owner (`not-owner`) and, for accept, adjust and cancel, the item
 * (`CHAT_DECIDABLE_ORIGINS`, else the hand-over). No user token goes through chat: the link is the proof.
 */
export const TEAM_CHAT_DECISION_ACTIONS = {
  /** Is `chat` a decision door now, and is this chat account the owner's? Reads only; no row. */
  decisionDoor: {
    name: 'teamDecisionDoor',
    input: z.object({ chatUser: ChatUserKeySchema }).strict(),
    output: z.object({ on: z.boolean(), owner: z.boolean() }).strict(),
    path: '/v1/chat/decision-door',
  },
  /** `accept <KEY>`: posts the whole brief and records its sha256 for this key and chat account. */
  accept: {
    name: 'teamAccept',
    input: z.object({ chatUser: ChatUserKeySchema, key: WorkItemKeySchema }).strict(),
    output: z.union([ChatBriefPostedSchema, ChatHandoverSchema]),
    path: '/v1/chat/accept',
  },
  /** `adjust <KEY> note <text>` (triage mode) or `adjust <KEY> answers <n>: <text>…` (posts the brief). */
  adjust: {
    name: 'teamAdjust',
    input: z.discriminatedUnion('mode', [
      z
        .object({
          chatUser: ChatUserKeySchema,
          key: WorkItemKeySchema,
          mode: z.literal('triage'),
          note: z.string().min(1).max(ADJUST_NOTE_MAX),
        })
        .strict(),
      z
        .object({
          chatUser: ChatUserKeySchema,
          key: WorkItemKeySchema,
          mode: z.literal('answers'),
          answers: z.array(AdjustAnswerSchema).min(1).max(STEP_LIMITS.questionsMax),
        })
        .strict(),
    ]),
    output: z.union([
      ChatBriefPostedSchema,
      z.object({ kind: z.literal('triage'), key: WorkItemKeySchema, state: z.literal('created') }).strict(),
      ChatHandoverSchema,
    ]),
    path: '/v1/chat/adjust',
  },
  /** `confirm <KEY> v<version>`: accepts the brief posted to this chat account (key, version and sha256). */
  confirm: {
    name: 'teamConfirm',
    input: z
      .object({ chatUser: ChatUserKeySchema, key: WorkItemKeySchema, version: z.number().int().positive() })
      .strict(),
    output: ChatQueuedSchema,
    path: '/v1/chat/confirm',
  },
  /** `cancel <KEY> [reason]`. */
  cancel: {
    name: 'teamCancel',
    input: z
      .object({ chatUser: ChatUserKeySchema, key: WorkItemKeySchema, reason: z.enum(PERSON_CLOSE_REASONS).optional() })
      .strict(),
    output: z.union([
      z
        .object({
          kind: z.literal('decided'),
          key: WorkItemKeySchema,
          state: z.literal('cancelled'),
          runId: UuidSchema.optional(),
        })
        .strict(),
      ChatHandoverSchema,
    ]),
    path: '/v1/chat/cancel',
  },
  /** `answer <KEY> <n>: <text>…`: the owner answers a parked run. */
  answer: {
    name: 'teamAnswer',
    input: z
      .object({
        chatUser: ChatUserKeySchema,
        key: WorkItemKeySchema,
        answers: z.array(AnswerItemSchema).min(1).max(STEP_LIMITS.questionsMax),
      })
      .strict(),
    output: ChatQueuedSchema,
    path: '/v1/chat/answer',
  },
} as const;
export type TeamChatDecisionName = keyof typeof TEAM_CHAT_DECISION_ACTIONS;
export const TEAM_CHAT_DECISION_NAMES = Object.keys(TEAM_CHAT_DECISION_ACTIONS) as TeamChatDecisionName[];
export type TeamChatDecisionInput<N extends TeamChatDecisionName> = z.infer<
  (typeof TEAM_CHAT_DECISION_ACTIONS)[N]['input']
>;
export type TeamChatDecisionOutput<N extends TeamChatDecisionName> = z.infer<
  (typeof TEAM_CHAT_DECISION_ACTIONS)[N]['output']
>;
// ---- end GH-115 part 5 ----

/**
 * Actions only the CLI holds (inv-28's exceptions): `accept` (§3.8, the accept step) and
 * `takeover` (the marker `factory start` records after its takeover check). Every other action
 * is on all three doors with an MCP tool. GH-115 (decision 24a, security 5 as amended
 * 2026-12-12): `accept` moves to the doors the owner turns on in `decisionDoors`, each door in its
 * own later change; until then it stays here and nothing changes. GH-115 part 3: `adjust` and
 * `cancel` are held by the CLI and the console only, with no MCP tool, until parts 4 and 5; no MCP
 * or Slack door reaches them. So this list is "no MCP or Slack door": the console holds `accept`,
 * `adjust` and `cancel` too (`CONSOLE_ACTIONS`), never `takeover`.
 */
export const CLI_ONLY_ACTIONS = ['accept', 'takeover', 'adjust', 'cancel'] as const;
/**
 * GH-115 part 2: the actions the `console` door holds. Part 3 adds the decisions `adjust`, `cancel`
 * and `answer`. The console door (2026-12-16) adds the reads `config` (its `refresh` is the
 * console's Sync button) and `digest`, the run control actions and `onboard`
 * (`CONSOLE_SIGNED_IN_ACTIONS`). The Inbox reads add `whoami` and `history`. It also holds the optional actions `ask`, `settingsPropose` and the
 * optional reads (`learnSuggestions`, `vmToolchains`, `slots`, `operations`). Every other action
 * refuses the console's token (`forbidden`, rule `door`): `takeover`, `replay`, `getStepInput` and
 * `undo` stay off it.
 */
export const CONSOLE_ACTIONS = [
  'status',
  'needsYou',
  'whoami',
  'history',
  'accept',
  'adjust',
  'cancel',
  'answer',
  'config',
  'digest',
  'request',
  'retry',
  'close',
  'pause',
  'resume',
  'kill',
  'onboard',
] as const;
/**
 * The console door (2026-12-16): the console actions that change state and carry no proof in their
 * body. On the console each needs the signed-in person's GitHub user token (`USER_TOKEN_HEADER`)
 * and runs at that person's level; without one it is refused (`refused`, rule `sign-in-again`). The
 * console token alone is no person, so a forge outage never lets it stop the factory as the owner.
 * `accept`, `adjust`, `cancel` and `answer` carry their own proof in the body (GH-115 parts 2, 3).
 */
export const CONSOLE_SIGNED_IN_ACTIONS = [
  'request',
  'retry',
  'close',
  'pause',
  'resume',
  'kill',
  'onboard',
] as const satisfies readonly (typeof CONSOLE_ACTIONS)[number][];
/**
 * GH-115 part 3: the owner's decisions besides `accept`. On the CLI and the console they are owner
 * only, checked by their handlers (`not-owner`); a refusal logs `decision.refused { action, check }`.
 */
export const OWNER_DECISION_ACTIONS = ['adjust', 'cancel', 'answer'] as const;
export type OwnerDecisionAction = (typeof OWNER_DECISION_ACTIONS)[number];
/** The rule of a `takeover` refused because the item or run is no longer one to take over. */
export const TAKEOVER_CLOSED_RULE = 'takeover-closed';

export type Actions = typeof ACTIONS;
export type ActionName = keyof Actions;
/**
 * What a handler receives: with a `consoleInput`, its fields and the `input`'s (a field of one door
 * alone is optional and simply absent on the others), else the `input`.
 */
export type ActionInput<N extends ActionName> = Actions[N] extends { readonly consoleInput: infer C extends z.ZodType }
  ? z.infer<Actions[N]['input']> & z.infer<C>
  : z.infer<Actions[N]['input']>;
export type ActionOutput<N extends ActionName> = z.infer<Actions[N]['output']>;
/** Actions served on the loopback HTTP API. */
export type HttpActionName = { [N in ActionName]: Actions[N]['path'] extends null ? never : N }[ActionName];
export const ACTION_NAMES = Object.keys(ACTIONS) as ActionName[];
export const HTTP_ACTION_NAMES = ACTION_NAMES.filter((n) => ACTIONS[n].path !== null) as HttpActionName[];

/**
 * GH-115 part 3: the schema a call of `name` from `door` is parsed with: the `console` door's own
 * `consoleInput` when the action has one, else `input` (the one the MCP tool lists).
 */
export function actionInputSchema(name: ActionName, door: DoorKind): z.ZodType {
  const def: ActionDef = ACTIONS[name];
  return door === 'console' && def.consoleInput ? def.consoleInput : def.input;
}

export function doorHolds(door: DoorKind, name: ActionName): boolean {
  return (ACTIONS[name].doors as readonly DoorKind[]).includes(door);
}

/**
 * The door check every caller of a handler runs first (the HTTP API, and v0.3's `ActionInvoker`):
 * throws `ApiError` `forbidden` (rule `door`) when `door` does not hold `name`. So `accept` from
 * `mcp` or `slack` never reaches its handler, whatever token or session the caller holds (§3.8,
 * invariant 13 extended).
 */
export function assertDoorHolds(door: DoorKind, name: ActionName): void {
  if (!doorHolds(door, name)) throw new ApiError('forbidden', `the ${door} door does not hold ${name}`, 'door');
}

/** Actions with an MCP tool (every action but `accept` in v0.3). */
export type McpActionName = { [N in ActionName]: Actions[N]['mcpTool'] extends null ? never : N }[ActionName];
export const MCP_ACTION_NAMES = ACTION_NAMES.filter((n) => ACTIONS[n].mcpTool !== null) as McpActionName[];
/**
 * Read-only actions kept off `/session` all the same. v0.4 §3.2: `digest` (a session's agent has
 * no use for the owner's weekly numbers, and v0.3's list is closed). The Inbox reads `whoami` and
 * `history` are the owner's doors' too, so the list stays closed.
 */
export const MCP_SESSION_EXCLUDED = ['digest', 'whoami', 'history'] as const satisfies readonly ActionName[];
/**
 * v1.x (V1x contracts design §3, inv-X-1): actions of optional modules. The static catalogue grows
 * here; the served one (`ACTIONS`, from which every door's list, the HTTP routes and the MCP tools
 * are derived) does not. A door serves one of these only when its module is on, through the wave's
 * wiring (`servedActions`); while off, a direct call answers the module's `not-enabled` rule.
 * Wave 1: ASK's `ask` (all doors, the console too; `mutates`: it spends one of the person's 20 a day, so no blind retry).
 * Wave 2: CHT's `chatWhoami`, `chatLinkCode`, `chatUnlink` (`slack`) and `externalStatus` (`mcp`).
 */
/**
 * Decision 93: the optional `slots` action's answer: each sandbox slot (one Lima VM each in local
 * mode). `vm`: the last probe of that slot's VM (`unknown` before the first, or while a step held
 * the slot). `toolchains`: the VM's manifest as last read, as `node <x.y.z>` / `rust <x.y.z>`
 * words (empty when none, null when unread). `login`: `broken` when that slot's last step failed on
 * the seat login (run the fallback login for that slot), `ok` after a step there succeeded,
 * `unknown` before either. `liveStep`: the step that holds the slot now, an `undo` step included: it
 * starts no sandbox, but holds its slot as every running step does.
 */
export const SlotsViewSchema = z
  .object({
    slots: z
      .array(
        z
          .object({
            slot: z.number().int().min(1).max(4),
            vm: z.enum(['ok', 'fail', 'unknown']),
            rule: z.string().optional(),
            toolchains: z.array(z.string()).nullable(),
            login: z.enum(SLOT_LOGIN_STATES),
            liveStep: z
              .object({ key: WorkItemKeySchema, kind: z.enum(RUN_STEP_KINDS) })
              .strict()
              .nullable(),
          })
          .strict(),
      )
      .max(4),
  })
  .strict();
export type SlotsView = z.infer<typeof SlotsViewSchema>;

/**
 * plan-ofs WP7b (§7.5, §7.1a, §7.4, §7.7): the optional `operations` action's answer, served only
 * while the applied tree is OFS. Read only.
 * - `operations`: what is in force now. `paused`, `pauseReason`, `pausedApps` and `dailyRunCap` are
 *   the effective values (the emergency flags OR the applied code); `liveSteps` and
 *   `sessionPollSeconds` are what this process started with.
 * - `code`: the applied `x-asf.operations` as written (absent keys: the defaults apply).
 * - `scopes`: the factory, then each app with a flag, a code pause or a stop/resume record. `emergency`
 *   is the scope's flag; `codePaused` what the applied code says; `stopPrPending`: a flag with no
 *   stop PR opened yet; `notInCode`: a flag with no open stop PR and no code pause ("emergency stop
 *   not in code"). `resumePr` `pending`: asked for and not opened yet.
 * - `restartNeeded`: the applied keys that take effect only at the next start (§7.1a).
 * - `drift`: the §7.7 checks. `blocks`: the last apply was refused for it (the last valid config
 *   stays); `notice`: an app repo's check, read at start and at most every 15 minutes after.
 *   `checkedAt`: when the app notices were last read (null: not read yet).
 */
const OperationsPrSchema = z
  .object({
    number: z.number().int().positive(),
    url: z.string().max(400),
    state: z.enum(['open', 'merged', 'closed']),
  })
  .strict();
const OperationsAppNameSchema = z.string().min(1).max(100);
export const OperationsViewSchema = z
  .object({
    appliedCommit: z.string().nullable(),
    operations: z
      .object({
        paused: z.boolean(),
        pauseReason: z.string().max(500),
        pausedApps: z.array(OperationsAppNameSchema),
        dailyRunCap: z.number().int().min(0),
        liveSteps: z.number().int().min(1),
        // What this process runs; a test start may set 0 (no session timer).
        sessionPollSeconds: z.number().int().min(0),
      })
      .strict(),
    code: z
      .object({
        paused: z.boolean().optional(),
        pauseReason: z.string().max(500).optional(),
        pausedApps: z.array(OperationsAppNameSchema).optional(),
        dailyRunCap: z.number().int().min(0).optional(),
        liveSteps: z.number().int().min(1).optional(),
        sessionPollSeconds: z.number().int().min(1).optional(),
      })
      .strict(),
    scopes: z.array(
      z
        .object({
          scope: z.union([
            z.object({ kind: z.literal('factory') }).strict(),
            z.object({ kind: z.literal('app'), app: OperationsAppNameSchema }).strict(),
          ]),
          paused: z.boolean(),
          emergency: z.boolean(),
          codePaused: z.boolean(),
          stopPr: OperationsPrSchema.nullable(),
          resumePr: z.union([OperationsPrSchema, z.literal('pending')]).nullable(),
          stopPrPending: z.boolean(),
          notInCode: z.boolean(),
        })
        .strict(),
    ),
    restartNeeded: z.array(z.string().max(200)),
    drift: z
      .object({
        checkedAt: z.string().nullable(),
        items: z.array(
          z
            .object({
              check: z.string().max(100),
              level: z.enum(['blocks', 'notice']),
              app: z.string().max(100).optional(),
              reason: z.string().max(2000),
            })
            .strict(),
        ),
      })
      .strict(),
  })
  .strict();
export type OperationsView = z.infer<typeof OperationsViewSchema>;

export const OPTIONAL_ACTIONS = {
  ask: action({
    name: 'ask',
    summary: 'Ask certified context a question: checked quotes, or not found',
    input: AskInputSchema,
    output: AskReplySchema,
    // The console's call names its person (`USER_TOKEN_HEADER`); without one it is refused.
    doors: ALL_DOORS_AND_CONSOLE,
    path: '/v1/ask',
    mcpTool: 'ask',
    mutates: true,
  }),
  /**
   * Wave 2, CHT: is this chat account linked? Reads `chat_links` only. `slack` door only, and only
   * while `DeployConfig.chat` is set.
   */
  chatWhoami: action({
    name: 'chatWhoami',
    summary: 'Is this chat account linked to a person',
    input: ChatWhoamiInputSchema,
    output: ChatWhoamiOutputSchema,
    doors: ['slack'],
    path: '/v1/chat/whoami',
    mcpTool: null,
    mutates: false,
  }),
  /** Wave 2, CHT (CHT-2): a single-use link code, posted to the person's own DM only. */
  chatLinkCode: action({
    name: 'chatLinkCode',
    summary: 'Issue a single-use code to link this chat account on the accept page',
    input: ChatLinkCodeInputSchema,
    output: ChatLinkCodeOutputSchema,
    doors: ['slack'],
    path: '/v1/chat/link-code',
    mcpTool: null,
    mutates: true,
  }),
  /** Wave 2, CHT: drops this chat account's link. */
  chatUnlink: action({
    name: 'chatUnlink',
    summary: 'Unlink this chat account',
    input: ChatUnlinkInputSchema,
    output: ChatUnlinkOutputSchema,
    doors: ['slack'],
    path: '/v1/chat/unlink',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * Wave 2, CHT (CHT-4, decision 52): the external status view, a key and one of five words per
   * item. MCP door only, to a registered external agent whose `statusView` switch is on; none
   * registered: refused, so the view is off. Its own action, not a `status` input: `status`'s
   * output union is narrowed on `kind` by every door (design deviation, V1x-23).
   */
  externalStatus: action({
    name: 'externalStatus',
    summary: 'Item keys and status words for a registered external agent',
    input: ExternalStatusInputSchema,
    output: ExternalStatusViewSchema,
    doors: ['mcp'],
    path: null,
    mcpTool: 'external_status',
    mutates: false,
  }),
  // ---- AU-17: rule suggestions ("you accepted N <route> items on <app> in 30 days with no changes
  // requested: add a standing rule?"). Served only while `policy.spec.learn: true` is applied; off,
  // the route answers as an unbound one (`not-found`, "no such action"). Read-only; a suggestion is
  // never applied by the service. The console door (2026-12-16) reads it too. ----
  learnSuggestions: action({
    name: 'learnSuggestions',
    summary: 'Standing accept rules the owner might add, from the last 30 days of accepts',
    input: LearnSuggestionsInputSchema,
    output: LearnSuggestionsOutputSchema,
    doors: ['cli', 'slack', 'console'],
    path: '/v1/learn/suggestions',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * AU-7 (plan-autonomy §3; issue #5): the PoC VM's toolchains, the applied apps' declarations and
   * the VM's manifest as last probed. `cli` and `console` doors, served only on the PoC VM adapter;
   * read only (the install is `factory vm toolchain sync`, on the host). Its own action: `status`
   * and `config` do not grow (inv-X-1).
   */
  vmToolchains: action({
    name: 'vmToolchains',
    summary: "The PoC VM's toolchains: what the apps declare and what the VM holds",
    input: z.object({}).strict(),
    output: VmToolchainsViewSchema,
    doors: ['cli', 'console'],
    path: '/v1/vm/toolchains',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * Decision 93: each sandbox slot (one Lima VM each), its VM, toolchains, seat login and live
   * step. Served only with more than one slot; read only. Its own action: `status` does not grow
   * (inv-X-1). The console door (2026-12-16): also on the console and as the MCP `slots` tool (an
   * owner on `/mcp` only).
   */
  slots: action({
    name: 'slots',
    summary: 'Each sandbox slot: its VM, toolchains, login and live step',
    input: z.object({}).strict(),
    output: SlotsViewSchema,
    doors: ['cli', 'mcp', 'console'],
    path: '/v1/slots',
    mcpTool: 'slots',
    mutates: false,
  }),
  /**
   * plan-ofs WP7c (§7.6): typed settings edits as a control-repo pull request, which a person merges
   * (the service never does: `.factory/**` is ALWAYS_HUMAN). Ship level; the owner's CLI token, the
   * MCP owner door (`/mcp`, never `/session`) and the console (with the person's own sign-in). Run
   * tokens and agent sessions are refused. Served only while the applied tree is OFS (§7.5).
   */
  settingsPropose: action({
    name: 'settingsPropose',
    summary: 'Propose factory settings changes as a control-repo pull request (a person merges it)',
    input: SettingsProposeInputSchema,
    output: SettingsProposeOutputSchema,
    doors: ['cli', 'mcp', 'console'],
    path: '/v1/settings/proposals',
    mcpTool: 'settings_propose',
    mutates: true,
  }),
  /**
   * plan-ofs WP7b (§7.5): the effective operations, the emergency flags and their stop/resume PRs,
   * drift and `restart-needed`. Served only while the applied tree is OFS; on a legacy install the
   * route answers as an unbound one. Read only. Its own action: `status`, `config` and the digest do
   * not grow (inv-X-1). The console door (2026-12-16) reads it too.
   */
  operations: action({
    name: 'operations',
    summary: 'Operations as code: effective pause, emergency stops and their PRs, drift, restart-needed',
    input: z.object({}).strict(),
    output: OperationsViewSchema,
    doors: ['cli', 'mcp', 'console'],
    path: '/v1/operations',
    mcpTool: 'operations',
    mutates: false,
  }),
  /**
   * The context browser (`context-files.ts`): an app's long, medium and short memory, listed. Read
   * only, at the level `status` needs; bound always, with no switch (as `undo`). `cli` and `console`
   * only: short memory (a step's report) never reaches an agent (MCP, the session door) or a chat.
   */
  contextFiles: action({
    name: 'contextFiles',
    summary: "An app's context files: long, medium and short memory, with dates and review flags",
    input: ContextFilesInputSchema,
    output: ContextFilesOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/context/files',
    mcpTool: null,
    mutates: false,
  }),
  /** One of those files' masked text, by its listed path or its step. The same doors and level. */
  contextFile: action({
    name: 'contextFile',
    summary: 'One context file of an app, masked: by its listed path, or a step report by its step',
    input: ContextFileInputSchema,
    output: ContextFileOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/context/file',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * The pipeline screen (`pipeline.ts`): the blueprint the factory runs and each stage's 30-day step
   * stats for one app. Read only, at the level `status` needs; bound always, with no switch (as
   * `contextFiles`). `cli` and `console` only, as the context browser.
   */
  pipeline: action({
    name: 'pipeline',
    summary:
      "The factory's blueprint (its stages, gates and edges, and the YAML text) with an app's 30-day step stats per stage",
    input: PipelineInputSchema,
    output: PipelineOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/pipeline',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * The Skills & tools screen (`skills-catalogue.ts`): every skill and tool the factory gives its
   * agents, where each is defined and who uses it. Read only, at the level `pipeline` reads; bound
   * always, with no switch. `cli` and `console` only, as the pipeline screen.
   */
  skills: action({
    name: 'skills',
    summary: 'The skills and tools the factory gives its agents: where each is defined in code and who uses it',
    input: SkillsCatalogueInputSchema,
    output: SkillsCatalogueOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/skills',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * The machines screen (`machines.ts`): the machines the factory uses (the workspace slot VMs and
   * ci-local's runner VMs), view only. Read only, at the level `status` needs; bound always, with no
   * switch (as `pipeline`). `cli` and `console` only.
   */
  machines: action({
    name: 'machines',
    summary:
      'The machines the factory uses: its workspace slot VMs and the CI runner VMs, with their size, state and isolation settings',
    input: MachinesInputSchema,
    output: MachinesOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/machines',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * The Agents screen (`agents.ts`): the factory's agents as distinct workers, what each is made of,
   * whether it runs for an app and how. Read only, at the level `pipeline` reads; bound always, with no
   * switch. `cli` and `console` only, as the pipeline screen.
   */
  agents: action({
    name: 'agents',
    summary:
      "The factory's agents: what each is made of, who it hands work to, whether it runs for an app and how (read only)",
    input: AgentsInputSchema,
    output: AgentsOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/agents',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * The Security & access screen (`access-view.ts`, spec SA/RV §4.1): who can do what, read live from
   * GitHub, view only. Bound always, read at the level `status` needs; `cli` and `console` only, no
   * MCP tool. People change on GitHub and settings by pull request: none of the three edits anything.
   * `accessPeople`: the apps the caller holds a role on and the people on them, with GitHub's role.
   */
  accessPeople: action({
    name: 'accessPeople',
    summary: 'Who can do what: the people on each app you hold a role on, with their GitHub role (read only)',
    input: AccessPeopleInputSchema,
    output: AccessPeopleOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/access/people',
    mcpTool: null,
    mutates: false,
  }),
  /** The Security & access screen: the sign-in App, the review App and the remote MCP door (public facts only). */
  accessChecks: action({
    name: 'accessChecks',
    summary: 'The sign-in App, the review App and the remote MCP door: their public IDs and checks (read only)',
    input: AccessChecksInputSchema,
    output: AccessChecksOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/access/checks',
    mcpTool: null,
    mutates: false,
  }),
  /** The Security & access screen: recent decisions and refusals by person, on apps you hold a role on. */
  accessDecisions: action({
    name: 'accessDecisions',
    summary: 'Recent decisions and refusals by person, on the apps you hold a role on (read only)',
    input: AccessDecisionsInputSchema,
    output: AccessDecisionsOutputSchema,
    doors: ['cli', 'console'],
    path: '/v1/access/decisions',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * Reviews from the console (`review-actions.ts`, spec SA/RV §4.1, §5.2): what a review card shows
   * and what each button would do. Bound always, app `read`; the `console` door only, no MCP tool.
   * `reviewApp: null` (none configured): the console keeps the "Open PR" link.
   */
  reviewCard: action({
    name: 'reviewCard',
    summary: "A run's pull request as the review card shows it: head, checks, reviews, what each button would do",
    input: ReviewCardInputSchema,
    output: ReviewCardOutputSchema,
    doors: ['console'],
    path: '/v1/review/card',
    mcpTool: null,
    mutates: false,
  }),
  /**
   * Spec SA/RV §5.3: approve the run's pull request as a real GitHub review by the signed-in person,
   * with the review App's one-use token. Bound only while `reviewApp` is set. The `console` door only,
   * never an MCP tool, never `MCP_PUBLIC_TOOLS`, never the CLI or chat: an agent or MCP caller can
   * never approve. App `write`, read live by the handler, which also checks the proof in the body
   * (nonce, identity token, review token) and refuses a run token. It merges nothing: the poller
   * counts the review as any made on github.com (sign-in item 11).
   */
  approve: action({
    name: 'approve',
    summary: 'Approve the pull request as yourself (a GitHub review; the factory merges by its rules)',
    input: ApproveInputSchema,
    output: ReviewSubmitOutputSchema,
    doors: ['console'],
    path: '/v1/review/approve',
    mcpTool: null,
    mutates: true,
  }),
  /**
   * Spec SA/RV §5.3: request changes as a real GitHub review by the signed-in person, with the note.
   * As `approve`: bound only while `reviewApp` is set, `console` only, no MCP tool, app `write`. The
   * poller then starts one fix round with the note as `reviewText`.
   */
  requestChanges: action({
    name: 'requestChanges',
    summary: 'Request changes as yourself (a GitHub review with your note; the factory starts a fix round)',
    input: RequestChangesInputSchema,
    output: ReviewSubmitOutputSchema,
    doors: ['console'],
    path: '/v1/review/request-changes',
    mcpTool: null,
    mutates: true,
  }),
} as const;
export type OptionalActions = typeof OPTIONAL_ACTIONS;
export type OptionalActionName = keyof OptionalActions;
export type OptionalActionInput<N extends OptionalActionName> = z.infer<OptionalActions[N]['input']>;
export type OptionalActionOutput<N extends OptionalActionName> = z.infer<OptionalActions[N]['output']>;
export const OPTIONAL_ACTION_NAMES = Object.keys(OPTIONAL_ACTIONS) as OptionalActionName[];

/**
 * V1 plan, item 7: `undo` takes back one merged change, or goes back to a version of an app. As
 * `onboard`, it makes a request with a fixed brief (`undoBrief`) and says what goes away. Whoever serves
 * it must see to it that nothing runs until a person accepts that brief (`accept`, with its proof; for
 * the standing rules, `AutoAcceptInput.undo`), and that nothing merges until the pull request is
 * approved on GitHub. CLI only: undo from chat or the console needs its own decision
 * (`context/security.md`). The service serves it (`/v1/undo`), and it is on neither list above, so the
 * other doors never learn of it; `levelAs` is the action whose level it needs (Ship, as `replay`).
 */
export const UNDO_ACTION = {
  ...action({
    name: 'undo',
    summary: 'Take back a merged change, or go back to a version (a pull request to approve)',
    input: UndoInputSchema,
    output: UndoOutputSchema,
    doors: ['cli'],
    path: '/v1/undo',
    mcpTool: null,
    mutates: true,
  }),
  levelAs: 'replay',
} as const satisfies ActionDef & { levelAs: HttpActionName };

/**
 * v0.3 §3.6: the tools the launcher's `/session` endpoint lists: read-only ones only (a session
 * may read run-written text, so it gets nothing that starts, stops or answers a run).
 */
export const MCP_SESSION_ACTION_NAMES = MCP_ACTION_NAMES.filter(
  (n) => !ACTIONS[n].mutates && !(MCP_SESSION_EXCLUDED as readonly string[]).includes(n),
);
