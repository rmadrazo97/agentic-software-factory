// Run-log event shapes (plan §8, runtime 8, invariant 15). One `run_log` row per state change,
// written in the same transaction. `data` holds numbers, IDs and codes only: harness stdout,
// stderr, error text, request, brief, review and report text never enter it. Every data shape
// is strict, so an unknown field is refused rather than stored.
import { z } from 'zod';
import { ASK_REFUSALS } from './ask.js';
import { CONTEXT_AUTO_MERGE_SETTING, CURATOR_AGENT } from './context-review.js';
import {
  ContextHeldLostSchema,
  ContextHeldSchema,
  ContextMergedSchema,
  ContextSplitDecidedSchema,
  ContextSplitEndedSchema,
  ContextSplitOpenedSchema,
} from './context-split.js';
import { DOOR_KINDS, type DoorKind } from './door.js';
import { NoOwnerSchema, ValueNoteDataSchema } from './heartbeat.js';
import {
  AppNameSchema,
  ForgeUserIdSchema,
  PersonIdSchema,
  Sha256HexSchema,
  ShaSchema,
  TimestampSchema,
  UuidSchema,
  WorkItemKeySchema,
} from './ids.js';
import {
  DumpStoredDataSchema,
  ItemGatedDataSchema,
  KILL_SCOPES,
  OperatorAccessDataSchema,
  PageSentDataSchema,
  PatchStaleDataSchema,
  PEOPLE_REFUSALS,
  PERSON_LEVELS,
  RestoreCheckedDataSchema,
} from './launch.js';
import { NotesGivenSchema, NotesPutBackSchema } from './notes.js';
import { PACK_REFUSALS } from './pack.js';
import {
  ADMITTED_EVIDENCE,
  CLOSE_REASONS,
  EVIDENCE_CHECK_KINDS,
  EVIDENCE_STATES,
  PERSON_CLOSE_REASONS,
  RAISE_CAPS,
  RAISE_REFUSALS,
} from './raise.js';
// autonomy AU-4
import { REVIEW_AGENT_VERDICTS } from './review-agent.js';
// AU-16
import { APPROVAL_SOURCES, BRIEF_KINDS, RISK_LEVELS, SENSITIVE_CLASSES } from './risk.js';
import { SreWakeupSchema } from './sre.js';
import {
  AUTO_MERGE_BLOCKERS,
  AUTO_MERGE_REFUSALS,
  AUTO_MERGE_REPORT_POINTS,
  type AutoMergeMode,
  BUDGET_NOTICE_KINDS,
  CROSS_APP_FLAGS,
  CROSS_APP_PHASES,
  DEFERRED_WHYS,
  HANDOVER_CHECKS,
  ITEM_ROUTES,
  ITEM_STATES,
  LEG_STATES,
  MAX_ATTEMPTS,
  MAX_CROSS_APP_LEGS,
  MODEL_REFUSALS,
  NO_CHANGE_KINDS,
  NO_CHANGE_NEXT,
  REAPED_KINDS,
  RUN_REASONS,
  RUN_START_FROM,
  RUN_STATES,
  RUN_TRIGGERS,
  START_CLASSES,
  STEP_BLOCKER_KINDS,
  STEP_STATES,
  TIER_REASONS,
  TIERS,
  VERIFY_INCOMPLETE_CAUSES,
  WAIT_KINDS,
} from './states.js';
import { CHECK_STATUSES, FIX_CAUSES, RUN_STEP_KINDS, STEP_LIMITS, VERDICTS } from './steps.js';
import { ALERT_FIELDS_MAX, HookSourceNameSchema } from './triggers.js';
import { IsoWeekSchema } from './week.js';

/** v0.7: an SDS secret name (`ModelRule.secretRef`, `DeployModelKey.secretRef`): never a value. */
const SecretNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);

/** The `decision` column: what the service decided at this event. */
export const DECISIONS = ['ok', 'refused', 'failed', 'cancelled', 'info'] as const;
export type Decision = (typeof DECISIONS)[number];

/**
 * The `actor` column: `service`, the owner acting through a door (`owner:<forge id>@cli`), or a
 * forge user whose action the service observed (`forge:<id>`, e.g. a review author). v0.3: the
 * MCP door is a door too (`owner:<id>@mcp`, an OAuth session the door verified as the owner's).
 */
export type Actor =
  | 'service'
  | `owner:${number}@${DoorKind}`
  | `forge:${number}`
  | `person:${string}@${DoorKind}`
  | `person:${string}`;
export const ActorSchema = z
  .string()
  .regex(
    /^(?:service|owner:[1-9][0-9]*@(?:cli|slack|mcp|console)|forge:[1-9][0-9]*|person:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:@(?:cli|slack|mcp|console))?)$/,
  ) as unknown as z.ZodType<Actor>;

export function ownerActor(forgeId: number, door: DoorKind): Actor {
  return `owner:${forgeId}@${door}`;
}

/**
 * v0.8 (plan-v0.8 3.5, §6): the opaque actor. Every stored actor becomes `person:<opaque id>`
 * (`person_ids.opaque_id`), with the door when the person acted through one, instead of a forge ID.
 * The `owner:<forge id>` and `forge:<forge id>` forms stay valid until the rewrite of §6 (V8-1) and
 * the writers (V8-8) move; V8-14 then narrows the check to this form and `service`.
 */
export function personActor(opaqueId: string, door?: DoorKind): Actor {
  if (!PersonIdSchema.safeParse(opaqueId).success) throw new Error('personActor: not an opaque person ID');
  return door === undefined ? `person:${opaqueId}` : `person:${opaqueId}@${door}`;
}

/** The opaque ID in a `person:<id>[@<door>]` actor; null for any other form. */
export function opaqueIdOfActor(actor: string): string | null {
  const m =
    /^person:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:@(?:cli|slack|mcp|console))?$/.exec(
      actor,
    );
  return m?.[1] ?? null;
}

/** Start checks (§13 invariants 1, 4, 8, 14, 16). A run starts only when every one passes. */
export const START_CHECKS = [
  'config-invalid',
  'paused',
  'owner-mismatch',
  'extra-usage-unconfirmed',
  'harness-version',
  'ci-check',
  'preflight',
  'daily-cap',
  'lane-full',
  'model-not-allowed',
  'limits-over-ceiling',
  'sandbox-refused',
  /** v0.3 §3.5: no valid `factory.lock` applied, or the run's pack could not be loaded (invariant 24). */
  'lock',
  /** v0.3 §3.4 step 6: the app is not live: no `AGENTS.md` at its protected head. */
  'agents-md',
  /**
   * v0.6 (3.6, inv-52): `egress: open` while a mounted repo is private, the app lists a
   * credential, or either fact is unknown. Exported as `gate.refused`.
   */
  'egress-open-private',
  /** v0.6 (3.6, inv-50): what the adapter delivers is weaker than the Runner's `isolation`. */
  'isolation-floor',
  /** v0.6 (3.3) *(ours)*: `buildEgressPlan` or `Proxy.start` refused the run's plan (`EGRESS_PLAN_RULES`). */
  'proxy-refused',
  /**
   * v0.8 (plan-v0.8 3.1, inv-82): no restore check has passed on this install yet, so no lane but
   * `session` starts (`factory_state.restore_checked_at` is null).
   */
  'install-incomplete',
  // AU-12 (written only while `apps.<n>.maxParallelRuns` is set): the app has that many runs
  // running or waiting; this run stays queued (never failed), and other apps' runs go on.
  'app-busy',
  // ---- v1.x MAP (written only while a MAP field is set) ----
  /** A reader app's protected head could not be read, or more than 8 reader mounts. */
  'reader-unavailable',
  /** `apps.<n>.environment` missing or denied at the app commit, or the adapter cannot boot it. */
  'environment-missing',
  /** A cross-app leg's stored plan no longer passes on the current config. */
  'cross-app-plan',
] as const;
export type StartCheck = (typeof START_CHECKS)[number];

/**
 * Why publish refused a step (§7). `secret-finding`: what the step adds holds a likely secret (the
 * service's scan, on every step that publishes; an `onboard` step's changed files are read whole).
 */
export const PUBLISH_CHECKS = [
  'forbidden-path',
  'hidden-text',
  'bad-tar',
  'too-large',
  'head-moved',
  'secret-finding',
  // v0.8 agentic defence (inv-86, inv-88): a changed lockfile failed the post-install check.
  'lockfile-check',
  /** AU-12: a conflict fix left git conflict markers in a file the merge conflicted on. */
  'conflict-unresolved',
  /** v1.x MAP: a changed path outside every one of the run's app roots (onboarding §6 "Write"). */
  'outside-app',
] as const;
export type PublishCheck = (typeof PUBLISH_CHECKS)[number];

/** Harness error codes (no free text). Mirrors `HarnessResult.errorCode` in seams. */
export const HARNESS_ERROR_CODES = ['max-turns', 'plan-limit', 'bad-output', 'crash'] as const;
export type HarnessErrorCode = (typeof HARNESS_ERROR_CODES)[number];

/** Why `request` refused a requester (invariant 1): `request.refused { check }`. */
export const REQUEST_REFUSAL_CHECKS = [
  'not-owner',
  'repo-not-owned',
  'unknown-app',
  'trigger-not-allowed',
  'config-invalid',
  'paused',
] as const;
export type RequestRefusalCheck = (typeof REQUEST_REFUSAL_CHECKS)[number];

/** Why `accept` refused (decision 24): `brief.refused { check }`. */
export const BRIEF_REFUSAL_CHECKS = [
  'bad-token',
  'not-owner',
  'stale-version',
  'sha-mismatch',
  'route-unsupported',
  'expired',
  'key-mismatch',
  'door',
  'repo-not-owned',
  'unknown-app',
  'trigger-not-allowed',
  'config-invalid',
  // v0.3 (request V3-9): an onboarding accept whose app name the applied config already lists.
  'app-exists',
  // v1.x MAP: the brief's `crossApp` plan fails `checkCrossAppPlan` at accept.
  'cross-app-plan',
  // GH-115 part 2 (the console door): the owner turned `console` off in `decisionDoors`; the
  // decision nonce is missing, expired, used or bound to another brief (GitHub sign-in: or, from plan
  // item 15, to another person); the console's GitHub sign-in (`signedInAt`) is over 8 hours old or in
  // the future. `stale-proof` is retiring with `signedInAt` (plan item 14): the service stops writing
  // it in plan item 15, and it stays here so stored rows parse.
  'door-off',
  'bad-nonce',
  'stale-proof',
] as const;
export type BriefRefusalCheck = (typeof BRIEF_REFUSAL_CHECKS)[number];

/**
 * GH-115 part 3: the decisions besides `accept` whose refusals log `decision.refused { action }`
 * (`OWNER_DECISION_ACTIONS` in `actions.ts`).
 */
export const DECISION_REFUSAL_ACTIONS = [
  'adjust',
  'cancel',
  'answer',
  // Operate from the console (PRD §4.5, A3): the actions whose app or control check may refuse.
  // `approve` and `requestChanges` are named before their actions exist (A4, R).
  'retry',
  'close',
  'kill',
  'approve',
  'requestChanges',
  'pause',
  'resume',
  'onboard',
  'request',
] as const;
/**
 * GH-115 part 3: why `adjust`, `cancel` or `answer` refused: `decision.refused { action, check }`.
 * An adjust in accept mode runs accept's checks, so every `BRIEF_REFUSAL_CHECKS` entry is one; then
 * the answers (`answers-incomplete`), the item's state (`already-decided`), a run
 * not waiting on answers (`not-waiting`), the requester rule of `answer` on MCP and Slack
 * (`not-requester`), and a note the redactor could not clear (`note-unredacted`).
 */
export const DECISION_REFUSAL_CHECKS = [
  ...BRIEF_REFUSAL_CHECKS,
  'answers-incomplete',
  'already-decided',
  'not-waiting',
  'not-requester',
  'note-unredacted',
  // Operate from the console (PRD §4.5, A3). Only here: `BRIEF_REFUSAL_CHECKS` and
  // `REQUEST_REFUSAL_CHECKS` feed `digest` (X-1) and do not grow. The review head moved
  // (`head-moved`), a person reviewing their own work (`self-review`), a review token that is not
  // usable (`review-token`), GitHub refused the review (`review-rejected`), a non-owner decision on a
  // cross-app item (`cross-app`); the people rules are reused for the app and control checks.
  'head-moved',
  'self-review',
  'review-token',
  'review-rejected',
  'cross-app',
  ...PEOPLE_REFUSALS,
] as const;
export type DecisionRefusalCheck = (typeof DECISION_REFUSAL_CHECKS)[number];

// ---- Operate from the console (PRD §4.5, A3): the access a decision or refusal was judged on ----

/** Which check judged the caller: the item's app (`levelFor(person, app)`) or the factory-wide level. */
export const ACCESS_SCOPES = ['app', 'control'] as const;
export type AccessScope = (typeof ACCESS_SCOPES)[number];
/**
 * The GitHub role on the app's repo, folded (PRD §4.2): a custom role is `other` (its power comes from
 * its base permission, never from this name).
 */
export const ACCESS_ROLES = ['read', 'triage', 'write', 'maintain', 'admin', 'none', 'other'] as const;
export type AccessRole = (typeof ACCESS_ROLES)[number];
/** Where the level came from: the configured owner, the repo role, or `Policy.levels`. */
export const ACCESS_SOURCES = ['owner', 'repo-role', 'levels'] as const;
export type AccessSource = (typeof ACCESS_SOURCES)[number];

/**
 * `access` on a decision or refusal row (PRD §4.5): codes only, the repo named by app name. `role`
 * is null when no repo role was read (the owner's shortcut, a factory-wide level); `level` is null
 * when the caller holds none. Optional on every row that carries it: a missing `access` reads as
 * "owner, before this change". Written only while `access.fromGitHub` is on.
 */
export const AccessDataSchema = z
  .object({
    scope: z.enum(ACCESS_SCOPES),
    app: AppNameSchema.optional(),
    role: z.enum(ACCESS_ROLES).nullable(),
    level: z.enum(PERSON_LEVELS).nullable(),
    source: z.enum(ACCESS_SOURCES),
  })
  .strict();
export type AccessData = z.infer<typeof AccessDataSchema>;

/**
 * The run-log events that may carry `access` (PRD §4.5; criterion 10 reads this list). A6 adds the
 * rows retry, close, kill and onboard write.
 */
export const ACCESS_EVENTS = [
  'brief.accepted',
  'brief.adjusted',
  'item.cancelled',
  'run.answered',
  'brief.refused',
  'decision.refused',
  'request.refused',
  'factory.paused',
  'factory.resumed',
  'review.submitted',
] as const satisfies readonly LogEventName[];
export type AccessEventName = (typeof ACCESS_EVENTS)[number];

/** `merge.decision { check }`: `merged`, or why the service did not merge. */
export const MERGE_CHECKS = [
  'merged',
  'not-owner',
  'not-head',
  'checks-not-green',
  'not-mergeable',
  'head-mismatch',
] as const;
export type MergeCheck = (typeof MERGE_CHECKS)[number];

/**
 * GitHub sign-in, plan item 10 (decision github-signin §5.5): why the service merged, on
 * `merge.decision { basis }`. The service's own `MergeBasis` (`review/merge.ts`) maps onto it.
 * - `owner`: the configured owner's approval of the head (v0.1). The only person basis while
 *   `access.fromGitHub` is off, so the owner stays the only person whose approval merges.
 * - `approval`: with `access.fromGitHub` on, one approval of the head by a person whose role on the
 *   app's repository, read live from GitHub at the merge, is write or above, and whose review
 *   GitHub's ruleset counts (a code owner where the ruleset asks for one). An approval by the person
 *   who asked for the item counts only when that person is an admin of the app's repository
 *   (PRD §5.3, kept in §5.5); otherwise it is no approval, and the item waits for another.
 * - `auto`: decision 68's auto-merge switch. Nobody's act: no approver is named.
 * Absent: a row written before item 10, or a merge made by hand on GitHub that the service recorded.
 */
export const MERGE_BASES = ['owner', 'approval', 'auto'] as const;
export type MergeBasisName = (typeof MERGE_BASES)[number];

/**
 * The roles whose approval the `approval` basis counts: GitHub's write and above (`GITHUB_ROLES` in
 * `roles.ts`, listed here so this file does not import that one, which imports `actions.ts`).
 */
export const MERGE_APPROVER_ROLES = ['write', 'maintain', 'admin'] as const;

/**
 * v0.4 §3.1 step 2: what `export.failed` names. An HTTP status (a `3xx` is never followed; `200`
 * for spans a partial success rejected), or no response at all. Mirrors seams `ExportFailureStatus`.
 */
export const EXPORT_FAILURE_WORDS = ['network', 'timeout'] as const;
export const ExportFailureStatusSchema = z.union([z.number().int().min(100).max(599), z.enum(EXPORT_FAILURE_WORDS)]);

const count = z.number().int().nonnegative();

// ---- v0.6 (plan-v0.6 §5, §6): denied egress ----

/** The longest denied host stored or logged (a DNS name's limit). */
export const DENIED_HOST_MAX = 253;
/** What a denied host is stored as when it is not a plain DNS name or an IPv4 literal (an IPv6 literal, junk). */
export const DENIED_HOST_UNREADABLE = 'unreadable.invalid';
/** What a denied host is stored as when the mask would change it (it may carry a secret). */
export const DENIED_HOST_MASKED = 'masked.invalid';
const DENIED_HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** A denied destination host as stored: a lowercase DNS name (or dotted IPv4), at most `DENIED_HOST_MAX`. */
export const DeniedHostSchema = z.string().regex(DENIED_HOST_RE);

/**
 * A destination a hostile run chose (plan-v0.6 §6): lowercased, then kept only when it is a plain
 * DNS name or dotted IPv4 that `mask` leaves unchanged; else one of two fixed `.invalid` names.
 * Never rendered as a link; posts show counts only.
 */
export function deniedHostLabel(raw: string, maskText: (t: string) => string): string {
  const h = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!DENIED_HOST_RE.test(h)) return DENIED_HOST_UNREADABLE;
  return maskText(h) === h ? h : DENIED_HOST_MASKED;
}

/**
 * `door.auth` outcomes (v0.3 §3.6, invariant 27). `ok`: an owner session; the others are the
 * refusals: no bearer, a token the forge refused or that expired, a valid session of another
 * user, a retired `asfs.` token, an `Origin` header or a non-loopback `Host`, the forge unreadable.
 */
export const DOOR_AUTH_OUTCOMES = [
  'ok',
  'no-token',
  'bad-token',
  'not-owner',
  'session-token-retired',
  'bad-origin',
  'unavailable',
] as const;
export type DoorAuthOutcome = (typeof DOOR_AUTH_OUTCOMES)[number];
/**
 * v0.4 review M1: refused door authentications are written as at most one `door.auth` row per
 * outcome per window (the first refusal of a quiet window at once, the rest summed into the next).
 */
export const DOOR_AUTH_WINDOW_MS = 60_000;

/**
 * Issue #12: which service check failed a run, beside its `RunReason` (`run.transition`'s optional
 * `check`, written only on the move to `failed`). A fixed code, never model text, a path or a value,
 * so `factory status <key>` can say why in words (`RUN_FAIL_CHECK_LINES`). Set by the run worker's
 * onboarding, spec, build and undo checks and by the fix and verify steps' report checks. Other failures
 * carry none: their reason (`limit`, `interrupted`, ...) or their own event (`publish.refused`,
 * `run.start_refused`) says it already.
 */
export const RUN_FAIL_CHECKS = [
  // Onboarding (AU-9).
  'history',
  'secret-findings',
  'control-publish',
  // Any step with a structured report.
  'no-report',
  'report-parse',
  'no-worktree',
  'no-change',
  // Spec and Program steps.
  'answers-missing',
  'more-questions',
  'spec-paths',
  // Stored state the run needs (service faults, not the agent's).
  'specs-unrecorded',
  'report-unrecorded',
  'park-failed',
  // Verify step.
  'brief-missing',
  // Undo step (V1 plan, item 7): what it would publish is not what the person accepted (a retry starts from a newer
  // head, or the settings changed which files it may touch).
  'undo-moved',
] as const;
export type RunFailCheck = (typeof RUN_FAIL_CHECKS)[number];

/** One fixed line per check, as `factory status <key>` prints it after `failed: <reason> (<check>)`. */
export const RUN_FAIL_CHECK_LINES: Readonly<Record<RunFailCheck, string>> = {
  history: 'the repository history secret scan was not clean, or not acknowledged by the accepted estimate',
  'secret-findings': 'the onboarding scan reported secrets in the repository; no pull request was opened',
  'control-publish': 'the control-repo pull request could not be opened',
  'no-report': 'the agent ended without a structured report (the harness returned no result)',
  'report-parse': "the agent's report did not match the step's report schema",
  'no-worktree': 'no files came back from the sandbox',
  'no-change': 'the agent changed no files, so there was nothing to review',
  'answers-missing': 'the answers to the parked questions are gone or do not pair with them',
  'more-questions': 'the agent asked questions again after the one answered round',
  'spec-paths': "the spec step named paths outside the item's spec directory",
  'specs-unrecorded': "the Program's specs could not be stored, so nothing was published",
  'report-unrecorded': 'the onboarding report could not be stored, so no pull request was opened',
  'park-failed': "the run could not be parked on the agent's questions",
  'brief-missing': "the run's accepted brief could not be read for the verify step",
  'undo-moved':
    'the app or the settings changed since this undo was worked out, so nothing was published; ask for it again',
};

export function isRunFailCheck(v: unknown): v is RunFailCheck {
  return (RUN_FAIL_CHECKS as readonly unknown[]).includes(v);
}

const id = UuidSchema;

/** Every event name and its `data` shape. Adding an event is a contracts change (wave-0 owner). */
/**
 * v0.8 (plan-v0.8 3.5, §6; request V8-1 §1): a person field of a log row: the opaque ID
 * (`person_ids.opaque_id`, which `factory-admin forget` unlinks), or a forge ID on a row written
 * before the launch migration's rewrite.
 */
export const PersonRefSchema = z.union([ForgeUserIdSchema, PersonIdSchema]);

/**
 * The `mode` of a `merge.auto` row: the switch's two "on" modes (decision 68, AU-5), and `context`,
 * the curator's own context pull request merged under `policy.spec.context.autoMerge`.
 */
export const MERGE_AUTO_ROW_MODES = ['low-risk', 'agent-reviewed', 'context'] as const satisfies readonly (
  | Exclude<AutoMergeMode, 'report-only'>
  | 'context'
)[];
export type MergeAutoRowMode = (typeof MERGE_AUTO_ROW_MODES)[number];

export const LOG_EVENTS = {
  /** A door created an item. */
  /**
   * v0.8 (3.5, §6; request V8-1 §1): `requesterId` is the requester's opaque ID (a v0.7 row the
   * launch migration did not rewrite may still hold a forge ID), or null: an item no person asked
   * for (a bot's issue, an event item).
   */
  'item.created': z
    .object({ key: WorkItemKeySchema, app: AppNameSchema, requesterId: PersonRefSchema.nullable() })
    .strict(),
  /** Any item state move; `reason` column set on failed/cancelled. */
  'item.transition': z.object({ from: z.enum(ITEM_STATES), to: z.enum(ITEM_STATES) }).strict(),
  /** A request from anyone but the configured owner (invariant 1). Nothing starts. */
  'request.refused': z
    .object({
      requesterId: PersonRefSchema.nullable(),
      check: z.enum(REQUEST_REFUSAL_CHECKS),
      access: AccessDataSchema.optional(),
    })
    .strict(),
  'brief.drafted': z
    .object({
      briefId: id,
      version: z.number().int().positive(),
      route: z.enum(ITEM_ROUTES),
      acceptance: count,
      questions: count,
    })
    .strict(),
  'brief.accepted': z
    .object({
      briefId: id,
      version: z.number().int().positive(),
      sha256: Sha256HexSchema,
      /** Null only for an event item's service-built brief (3.6: nobody accepts it). */
      acceptorId: PersonRefSchema.nullable(),
      /** v1.x ACC: `page` when the accept completed on the accept page; absent for every other door. */
      /**
       * AU-1: `rule` when a standing rule accepted on the owner's behalf (with `rule`), `tracker`
       * when the owner accepted on the item's issue. The acceptor is then the configured owner.
       */
      via: z.enum(['page', 'rule', 'tracker']).optional(),
      /** AU-1: the rule's index in the effective `policy.autoAccept` and the control-repo commit. */
      rule: z.object({ index: z.number().int().nonnegative(), commit: ShaSchema }).strict().optional(),
      /**
       * GH-115 part 2: on a console accept, when the console's browser session finished the GitHub
       * sign-in (the console server's claim; the service refused it over 8 hours old). Absent
       * on every other door. Retiring (GitHub sign-in plan item 14): not written from plan item 15,
       * kept so stored rows parse.
       */
      signedInAt: TimestampSchema.optional(),
      /**
       * GH-115 part 3: an `adjust { mode: 'accept' }`: how many of the draft's questions the owner
       * answered (every one; the masked texts are the run's, never in this row). Absent on `accept`.
       */
      answers: count.optional(),
      access: AccessDataSchema.optional(),
    })
    .strict()
    // AU-1: a rule is named exactly on an accept by rule.
    .refine((d) => (d.via === 'rule') === (d.rule !== undefined), { message: 'rule is set exactly when via is rule' }),
  // ---- AU-16: a draft's classification, and a one-tap merge approval. Codes only. ----
  /**
   * Triage's classification of a draft (written beside `brief.drafted` while classification is
   * offered): the model's `kind` and `modelRisk`, the service's `floor` and the sensitive classes it
   * hit, and the effective `risk` (never below either). Not exported.
   */
  'brief.classified': z
    .object({
      briefId: id,
      version: z.number().int().positive(),
      kind: z.enum(BRIEF_KINDS),
      modelRisk: z.enum(RISK_LEVELS),
      floor: z.enum(RISK_LEVELS),
      risk: z.enum(RISK_LEVELS),
      classes: z.array(z.enum(SENSITIVE_CLASSES)).max(SENSITIVE_CLASSES.length),
    })
    .strict(),
  /**
   * An `/approve` that lifted the merge's risk limit (`autoMergeMaxRisk`) for `headSha`: who (a forge
   * ID, checked against the owner's or a Ship member's) and where (`pr` or `issue`), with the
   * comment's forge ID. Logged once per run, head and comment (§4.7). Not exported.
   */
  'merge.approval': z
    .object({
      headSha: ShaSchema,
      risk: z.enum(RISK_LEVELS).nullable(),
      approverId: z.number().int().positive(),
      source: z.enum(APPROVAL_SOURCES),
      commentId: z.number().int().positive(),
    })
    .strict(),
  // ---- end AU-16 ----
  'brief.refused': z
    .object({
      check: z.enum(BRIEF_REFUSAL_CHECKS),
      /**
       * GH-115 part 2: a console refusal before the user token was verified. The caller is not
       * known, so the row's actor is `service`, never the owner, and these name the door.
       */
      unverified: z.literal(true).optional(),
      door: z.enum(DOOR_KINDS).optional(),
      access: AccessDataSchema.optional(),
    })
    .strict(),
  'brief.expired': z.object({ briefId: id }).strict(),
  // ---- GH-115 part 3: the owner's adjust, cancel and answer ----
  /**
   * `adjust { mode: 'triage' }`: the owner sent draft `version` (hash `sha256`) back to triage with
   * a note (never in this row). `signedInAt` on the console only (retiring, plan item 14: not written
   * from plan item 15, kept so stored rows parse). The actor names door and identity.
   */
  'brief.adjusted': z
    .object({
      mode: z.literal('triage'),
      version: z.number().int().positive(),
      sha256: Sha256HexSchema,
      signedInAt: TimestampSchema.optional(),
      access: AccessDataSchema.optional(),
    })
    .strict(),
  /**
   * `cancel`: the item's active run was cancelled as `kill` does it (`run`), or the undecided item
   * was closed (`close`, with its reason). `signedInAt` on the console only (retiring, plan item 14:
   * not written from plan item 15, kept so stored rows parse).
   */
  'item.cancelled': z
    .object({
      via: z.enum(['run', 'close']),
      reason: z.enum(PERSON_CLOSE_REASONS).optional(),
      signedInAt: TimestampSchema.optional(),
      access: AccessDataSchema.optional(),
    })
    .strict(),
  /**
   * A refused `adjust` (either mode), `cancel` or `answer`: nothing changed. As `brief.refused` on the
   * console: before the user token was verified the actor is `service`, with `unverified` and `door`.
   */
  'decision.refused': z
    .object({
      action: z.enum(DECISION_REFUSAL_ACTIONS),
      check: z.enum(DECISION_REFUSAL_CHECKS),
      unverified: z.literal(true).optional(),
      door: z.enum(DOOR_KINDS).optional(),
      access: AccessDataSchema.optional(),
    })
    .strict(),
  // ---- end GH-115 part 3 ----
  /**
   * A run was created (accept or retry). v0.2 (§3.5): `startFrom` says whether its `app_commit` is
   * the default branch head (`base`) or the requester's session pull request head
   * (`session-head`, with that pull request's number in `sessionPr`; null for `base`). Both are
   * optional only because rows written before v0.2 lack them: read a missing `startFrom` as
   * `base` and a missing `sessionPr` as null. Every v0.2 writer sets both.
   */
  'run.created': z
    .object({
      trigger: z.enum(RUN_TRIGGERS),
      briefId: id,
      startFrom: z.enum(RUN_START_FROM).optional(),
      sessionPr: z.number().int().positive().nullable().optional(),
    })
    .strict()
    .refine((d) => d.startFrom !== 'session-head' || (d.sessionPr !== null && d.sessionPr !== undefined), {
      message: 'a session-head start names its pull request',
    })
    .refine((d) => d.startFrom !== 'base' || d.sessionPr === null || d.sessionPr === undefined, {
      message: 'a base start has no session pull request',
    }),
  /**
   * `accept` or `retry` refused to start a run from a session head (v0.2 §3.5 step 2); nothing
   * was created. `sessionPr` is null when the pull request itself could not be read; `paths`
   * counts the paths that failed the check (0 for `unreadable`). Decision `refused`.
   */
  'handover.refused': z
    .object({
      check: z.enum(HANDOVER_CHECKS),
      sessionPr: z.number().int().positive().nullable(),
      paths: count,
    })
    .strict(),
  /**
   * One attempt at a session review brief (v0.2 §3.3) ended, for the session pull request
   * `prNumber` at `headSha`. `posted`: the comment and `factory/verify` were written on that
   * head (a head "has a brief" when such a row exists for its SHA); `failed`: the step or the
   * post failed, or the head moved or lost its slot meanwhile, so nothing was posted;
   * `attempts-exhausted`: the head has used its two attempts with no brief and gets no further
   * step (logged once per head). The row carries the item's `workItemId`
   * and the step's `stepId`, and no `runId`.
   */
  'session.review': z
    .object({
      prNumber: z.number().int().positive(),
      headSha: ShaSchema,
      outcome: z.enum(['posted', 'failed', 'attempts-exhausted']),
      /** The posted brief's verdict (what `needsYou` shows); null unless `outcome` is `posted`. */
      verdict: z.enum(VERDICTS).nullable(),
    })
    .strict()
    .refine((d) => (d.outcome === 'posted') === (d.verdict !== null), {
      message: 'a verdict exactly when the brief was posted',
    }),
  /** Any run state move. `reason` column set on failed/cancelled; `waitKind` on waiting. */
  /**
   * Issue #12: `check` names the service check that failed the run (`RUN_FAIL_CHECKS`), on a move
   * to `failed` only; absent on every other move and on a failure no check names. Optional, so
   * rows written before it parse. `status` serves `data` as an open record (inv-X-1 unchanged).
   */
  'run.transition': z
    .object({
      from: z.enum(RUN_STATES),
      to: z.enum(RUN_STATES),
      waitKind: z.enum(WAIT_KINDS).nullable(),
      check: z.enum(RUN_FAIL_CHECKS).optional(),
    })
    .strict()
    .refine((d) => d.check === undefined || d.to === 'failed', { message: 'a check is named only on a failure' }),
  'run.claimed': z.object({ workerId: z.string().regex(/^[A-Za-z0-9-]{1,64}$/) }).strict(),
  /**
   * A start check failed; the run stays queued, or fails: `harness-version` and `preflight` with
   * reason `preflight`, `sandbox-refused` with `sandbox`, `owner-mismatch` with `preflight`.
   */
  'run.start_refused': z
    .object({ check: z.enum(START_CHECKS), rules: z.array(z.string().regex(/^[a-z0-9-]{1,64}$/)).max(20) })
    .strict(),
  /**
   * v0.3 §3.5 (V3-15 fix): `pack` names the core pack the step ran with: the locked commit, or
   * `builtin` (the service's own pack, triage and session reviews before any lock applies).
   */
  'step.started': z
    .object({
      kind: z.enum(RUN_STEP_KINDS),
      seq: z.number().int().positive(),
      pack: z.union([z.literal('builtin'), ShaSchema]).optional(),
    })
    .strict(),
  'step.ended': z
    .object({
      kind: z.enum(RUN_STEP_KINDS),
      state: z.enum(STEP_STATES),
      exitCode: z.number().int().nullable(),
      timedOut: z.boolean(),
      turns: count.nullable(),
      reportedCostUsd: z.number().nonnegative().nullable(),
      permissionDenials: count,
      errorCode: z.enum(HARNESS_ERROR_CODES).nullable(),
      wallMs: count,
    })
    .strict(),
  /**
   * `remember`: of the sentences the owner asked to remember, how many the branch now holds (`kept`) and
   * how many it does not (`lost`). Absent: none was asked, or this publish could not tell.
   */
  'publish.done': z
    .object({
      commit: ShaSchema,
      changedPaths: count,
      prNumber: z.number().int().positive(),
      remember: z.object({ kept: count, lost: count }).strict().optional(),
    })
    .strict(),
  'publish.refused': z.object({ check: z.enum(PUBLISH_CHECKS), paths: count }).strict(),
  'checks.finished': z.object({ headSha: ShaSchema, green: z.boolean(), failed: count, pending: count }).strict(),
  'review.received': z
    .object({
      reviewId: z.number().int().positive(),
      state: z.enum(['approved', 'changes_requested', 'commented']),
      commitSha: ShaSchema,
      onHead: z.boolean(),
    })
    .strict(),
  /**
   * Reviews from the console (sa-rv spec §4.1, §5.3 step 13): a person approved or asked for changes
   * on the run's pull request from the console, as a real GitHub review the review App made for them
   * (or one of theirs already on this head, `adopted`). The row's actor is the person; `access` is
   * the role it was judged on. The note is never logged. Nothing is merged or started by this row:
   * the poller's `review.received` and `merge.decision` rows follow as for a review on github.com.
   */
  'review.submitted': z
    .object({
      reviewId: z.number().int().positive(),
      /** `REVIEW_STATES` of `review-actions.ts`, written out: that module reads this one (a test holds them equal). */
      state: z.enum(['approved', 'changes_requested']),
      headSha: ShaSchema,
      adopted: z.boolean(),
      access: AccessDataSchema.optional(),
    })
    .strict(),
  'verify.done': z
    .object({
      verdict: z.enum(VERDICTS),
      allMet: z.boolean(),
      diffTruncated: z.boolean(),
      statusSet: z.enum(CHECK_STATUSES).nullable(),
      /** GH-104 spec 2: the verify step's turn budget; absent on rows written before it. */
      turns: z.number().int().positive().optional(),
      /**
       * V1 plan: the numbers (from 1, in the brief's order) of the acceptance criteria verify did not
       * find met: `no`, `unclear` or not answered. Empty: all met. Absent on rows written before it.
       */
      open: z.array(z.number().int().min(1).max(STEP_LIMITS.acceptanceMax)).max(STEP_LIMITS.acceptanceMax).optional(),
      /**
       * Operate from the console (PRD §8.2, A3): the head whose diff verify read, so `card` can bind
       * the result to a head. Absent on rows written before it (I1a writes it).
       */
      headSha: ShaSchema.optional(),
    })
    .strict(),
  /**
   * GH-104: verify stopped at its turn limit (`max-turns`) or its time limit (`time-limit`, a run
   * cap included) without a review brief, or no time was left to start it; the run is parked in
   * its review wait with tier `full-review` instead of failing.
   */
  'verify.incomplete': z.object({ cause: z.enum(VERIFY_INCOMPLETE_CAUSES), headSha: ShaSchema }).strict(),
  /**
   * GH-104 spec 3: the owner retried a run parked by an incomplete verify; the run waits on CI
   * again and verify runs once more on the same head (`headSha`), with no new run or pull request.
   */
  'verify.retry': z.object({ headSha: ShaSchema }).strict(),
  'tier.chosen': z.object({ tier: z.enum(TIERS), reasons: z.array(z.enum(TIER_REASONS)) }).strict(),
  'merge.decision': z
    .object({
      tier: z.enum(TIERS),
      merged: z.boolean(),
      check: z.enum(MERGE_CHECKS),
      mergeSha: ShaSchema.nullable(),
      // ---- GitHub sign-in, plan item 10: the merge basis names the approving person ----
      /** Why the service merged, or on which basis it refused (`MERGE_BASES`). Absent on older rows. */
      basis: z.enum(MERGE_BASES).optional(),
      /**
       * The opaque ID (`person_ids.opaque_id`) of the person whose approval of the head the merge
       * counts: never a forge ID or a login. Required on the `approval` basis; on the `owner` basis
       * the owner's, absent when the owner's link cannot be read; never on `auto`.
       */
      approverId: PersonIdSchema.optional(),
      /** The forge's ID of that approving review (only with `approverId`). */
      reviewId: z.number().int().positive().optional(),
      /** `approval` basis only: the approver's role on the app's repository, read live at the merge (write or above). */
      approverRole: z.enum(MERGE_APPROVER_ROLES).optional(),
      // ---- end item 10 ----
    })
    .strict()
    .refine((d) => d.basis === 'approval' || d.approverRole === undefined, {
      message: 'an approver role only on the approval basis',
    })
    .refine((d) => d.basis !== 'approval' || (d.approverId !== undefined && d.approverRole !== undefined), {
      message: 'the approval basis names the approver and a role of write or above',
    })
    .refine((d) => d.basis === 'owner' || d.basis === 'approval' || d.approverId === undefined, {
      message: 'an approver only on a person basis',
    })
    .refine((d) => d.reviewId === undefined || d.approverId !== undefined, {
      message: 'a review only with its approver',
    }),
  /** A fix step was started for red checks or a changes-requested review. */
  /** `reviewId` (cause `review`): the owner's review this fix acts on (lifecycle review H1). */
  'fix.started': z
    .object({
      // AU-12: `conflict`, a fix step that merges the base branch into the run's branch (its own
      // budget, `conflictSteps`; `fixSteps` is then the run's checks/review count, unchanged).
      cause: z.enum(FIX_CAUSES),
      fixSteps: count,
      reviewId: z.number().int().positive().optional(),
      /** Autonomy AU-4: `agent` when the review agent's request for changes started it. */
      by: z.literal('agent').optional(),
      conflictSteps: count.optional(), // AU-12
    })
    .strict(),
  /**
   * v0.3 §3.3 (lifecycle review H1): a requeued run whose `fix` step was lost to a crash goes back
   * to waiting on CI, so the poller starts the fix again from forge facts; the lost fix is not
   * counted (`fixSteps` is the count after), and the review it acted on (`reviewId`) is open again.
   */
  'fix.lost': z
    .object({
      fixSteps: count,
      reviewId: z.number().int().positive().optional(),
      // AU-12: the lost step was a conflict fix (it is uncounted from the conflict budget, not `fixSteps`).
      cause: z.literal('conflict').optional(),
    })
    .strict(),
  /**
   * AU-12: the run's pull request conflicts with its base and the service hands it to a person: the
   * conflict budget is spent (`budget`), the step left conflict markers or changed nothing
   * (`unresolved`), the step failed or its publish was refused (`step-failed`), or the merge could
   * not be prepared (`unreadable`). The run keeps waiting; a push to the branch (the person's
   * resolution) moves the head, and the run goes on from there. One row per head.
   */
  'conflict.needs_you': z
    .object({
      headSha: ShaSchema,
      baseSha: ShaSchema.nullable(),
      why: z.enum(['budget', 'unresolved', 'step-failed', 'unreadable']),
      conflictSteps: count,
    })
    .strict(),
  /** v0.8 (3.1, inv-83): scope `app` (`kill --app`) names the app; `run` and `factory` never do. */
  kill_switch: z
    .object({ scope: z.enum(KILL_SCOPES), killLive: z.boolean(), app: AppNameSchema.optional() })
    .strict()
    .refine((k) => (k.scope === 'app') === (k.app !== undefined), { message: 'an app exactly with scope app' }),
  'factory.paused': z.object({ killLive: z.boolean(), access: AccessDataSchema.optional() }).strict(),
  /** v0.8 (inv-83): `app` when `resume {app}` lifts one app kill only; `{}` lifts every block and the pause. */
  'factory.resumed': z.object({ app: AppNameSchema.optional(), access: AccessDataSchema.optional() }).strict(),
  'config.applied': z.object({ commit: ShaSchema }).strict(),
  'config.refused': z
    .object({ commit: ShaSchema, problems: count, rules: z.array(z.string().regex(/^[a-z0-9.-]{1,64}$/)).max(20) })
    .strict(),
  'ci_check.result': z
    .object({ app: AppNameSchema, treeSha: ShaSchema, passed: z.boolean(), failures: count })
    .strict(),

  // ---- v0.3 (plan-v0.3 §5) ----

  /** A `spec` step parked the run on `answer` with `count` questions (1 to 5); their text is in `run_text` only. */
  'run.parked': z.object({ count: z.number().int().min(1).max(5) }).strict(),
  /** The requester answered every open question (`count`); the run is queued again. No answer text. */
  'run.answered': z.object({ count: z.number().int().min(1).max(5), access: AccessDataSchema.optional() }).strict(),
  /** A `spec` step changed the acceptance criteria: a new draft brief `version` waits for a CLI accept. */
  'brief.changed': z.object({ version: z.number().int().positive() }).strict(),
  /**
   * The crash sweep queued a `running` run again (§3.3): `attempt` is its new `attempts` (1 to 3);
   * `fromSha` the pushed head it resumes from (null: nothing was pushed, so `app_commit`).
   */
  'run.requeued': z
    .object({ attempt: z.number().int().min(1).max(MAX_ATTEMPTS), fromSha: ShaSchema.nullable() })
    .strict(),
  /** A pack version was applied (§3.5): the locked commit whose tree matched. */
  'pack.applied': z.object({ commit: ShaSchema }).strict(),
  /** A pack version was refused; the last valid version stays (invariant 24). */
  'pack.refused': z.object({ check: z.enum(PACK_REFUSALS) }).strict(),
  /** Both onboarding pull requests exist (§3.4 step 4): the control repo's first. */
  'onboard.published': z
    .object({
      controlPr: z.number().int().positive(),
      appPr: z.number().int().positive(),
      level: z.union([z.literal(1), z.literal(2)]),
    })
    .strict(),
  /** A merged Program run made `count` child items (§3.2), once per run. Logged on the parent. */
  'program.spawned': z.object({ count: z.number().int().min(1).max(5) }).strict(),
  /**
   * A merged Program run's children could never be made (lifecycle review M4): the merged spec
   * files are missing, invalid or carry hidden text. The merge is recorded; no child exists.
   */
  'program.spawn_refused': z.object({ check: z.enum(['no-specs', 'invalid-specs', 'hidden-text']) }).strict(),
  /**
   * A door's authentication outcome (invariant 27). Logged for refusals; never the token, its
   * hash, the login or the user ID of a non-owner. v0.4 review M1: refusals are coalesced per
   * outcome, at most one row per `DOOR_AUTH_WINDOW_MS`, and `count` is how many refusals the row
   * stands for (absent: one, as written before v0.4's fix round).
   */
  'door.auth': z
    .object({
      door: z.enum(DOOR_KINDS),
      outcome: z.enum(DOOR_AUTH_OUTCOMES),
      count: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    })
    .strict(),
  /**
   * The takeover marker (v0.2 review M1 kept under OAuth; request V3-7, coordinator note): the
   * owner's `factory start` passed its takeover check for this item and run (`work_item_id`,
   * `run_id` of the row; actor `owner:<ownerId>@cli`), and the `/session` brief read may serve
   * the item's accepted brief until `expiresAt` (at most `TAKEOVER_MARKER_MAX_MS` later) while
   * v0.2's conditions hold: the item `failed` or `cancelled`, the run its latest and itself
   * `failed` or `cancelled`. `store.recordTakeover` writes it; `store.findTakeover` reads it.
   */
  // v0.8 (correctness review 6): no forge ID in the row; the actor is the owner's opaque ID.
  'session.takeover': z.object({ expiresAt: z.iso.datetime({ offset: true }) }).strict(),

  // ---- v0.4 (plan-v0.4 §5): observation. Counts and codes only; none of them is exported (`EXPORT_MAP`). ----

  /**
   * The export tick lost or keeps failing to send `rows` run-log rows (3.1 step 2; under status
   * `200`, spans a partial success rejected). Written when a failure streak starts and when its
   * status changes, never per tick; a loss streak writes one more when it ends. Decision `failed`.
   */
  'export.failed': z.object({ rows: count, status: ExportFailureStatusSchema }).strict(),
  /**
   * A text sweep that deleted something (3.4 step 4): `texts` `run_text` rows deleted, `briefs`
   * brief bodies redacted to `{}`. Never written for a sweep that changed nothing.
   */
  'text.expired': z.object({ texts: count, briefs: count }).strict(),
  /**
   * The daily prune (3.5): `rows` run-log rows older than `LOG_RETENTION_MONTHS` deleted, of which
   * `unsent` were above the export cursor (never exported). Sent or not, by the database clock.
   */
  'log.pruned': z.object({ rows: count, unsent: count }).strict(),
  /**
   * The Slack door claimed the post of `week`'s digest (3.2, `digest { claimPost: true }`): at most
   * one such row per week, so a restart of the door or the service posts nothing twice.
   */
  'digest.posted': z.object({ week: IsoWeekSchema }).strict(),
  /**
   * A `person_ids` row was created for the configured owner (3.1 step 6). Carries nothing: neither
   * the forge ID nor the opaque ID.
   */
  'person.created': z.object({}).strict(),

  // ---- v0.5 (plan-v0.5 §5): raise and the auto-merge report. Codes and counts only. ----

  /**
   * A raise was admitted (3.1 step 4): a new agent item (`occurrence` false; `work_item_id` is the
   * new item) or an occurrence on an open one (`occurrence` true, `evidence` `dropped`). `run_id` is
   * the raiser's run. Never the title, text, dedupe key or evidence. Decision `ok`.
   */
  'raise.admitted': z
    .object({ evidence: z.enum(ADMITTED_EVIDENCE), private: z.boolean(), occurrence: z.boolean() })
    .strict()
    .refine((d) => d.occurrence === (d.evidence === 'dropped'), {
      message: 'an occurrence, and only an occurrence, drops its payload',
    }),
  /**
   * A raise was refused at `check` (3.1 step 3). At most one row per run and code: a repeat is
   * answered and not logged, so a looping agent cannot fill the log (inv-39). Decision `refused`.
   */
  'raise.refused': z.object({ check: z.enum(RAISE_REFUSALS) }).strict(),
  /**
   * A cap refused a raise (`cap-per-day` → `per-day`, `cap-open` → `open`), written beside its
   * `raise.refused` row, and as rarely. Exported as a `guardrail` span (`EXPORT_MAP`). Decision `refused`.
   */
  'raise.cap_hit': z.object({ cap: z.enum(RAISE_CAPS) }).strict(),
  /**
   * The evidence check set an agent item's label, once (3.2, inv-40): `kind` the evidence kind (or
   * `none`: nothing to check), `result` the label. Never the script, quote, path or output. Decision `info`.
   */
  'evidence.checked': z.object({ kind: z.enum(EVIDENCE_CHECK_KINDS), result: z.enum(EVIDENCE_STATES) }).strict(),
  /**
   * An undecided agent item was closed (3.3): by a person (`close`, actor the owner), or `expired`
   * by the daily tick (actor `service`). Its `item.transition` row is written too. Decision `ok`.
   */
  'raise.closed': z.object({ reason: z.enum(CLOSE_REASONS) }).strict(),
  /**
   * "Would auto-merge" (3.6), report only: written when the tier is chosen (`at: tier`) and again
   * at merge (`at: merge`). `would` holds exactly when `blockers` is empty; each blocker at most
   * once, in `AUTO_MERGE_BLOCKERS` order. It never changes the tier and never merges. Decision `info`.
   */
  'automerge.report': z
    .object({
      would: z.boolean(),
      blockers: z.array(z.enum(AUTO_MERGE_BLOCKERS)).max(AUTO_MERGE_BLOCKERS.length),
      at: z.enum(AUTO_MERGE_REPORT_POINTS),
    })
    .strict()
    .refine((d) => d.would === (d.blockers.length === 0), { message: 'would exactly when no blocker' })
    .refine(
      (d) =>
        d.blockers.every(
          (b, i) =>
            i === 0 || AUTO_MERGE_BLOCKERS.indexOf(d.blockers[i - 1] as typeof b) < AUTO_MERGE_BLOCKERS.indexOf(b),
        ),
      { message: 'each blocker once, in AUTO_MERGE_BLOCKERS order' },
    ),
  /**
   * Decision 68: the service's own merge of a `low-risk` candidate (an `approve-merge` run whose
   * report said "would" at the tier), decided on facts read again right before the merge. `merged`
   * holds exactly when `refusals` is empty; then `mergeSha` is the forge's merge commit and the
   * run's `merge.decision` row (actor `service`, no person) is written too. A refusal names every
   * reason, each once in `AUTO_MERGE_REFUSALS` order, and the report's blockers (`report-blocked`
   * exactly when there is one). Logged once per head and set of reasons. Codes only. Decision `ok`
   * when merged, else `refused`.
   */
  'merge.auto': z
    .object({
      // autonomy AU-5: `agent-reviewed` too. Context auto-merge: `context`, the curator's own context
      // pull request merged under `policy.spec.context.autoMerge` (not a switch mode: `AUTO_MERGE_MODES`
      // is unchanged).
      mode: z.enum(MERGE_AUTO_ROW_MODES),
      merged: z.boolean(),
      headSha: ShaSchema,
      refusals: z.array(z.enum(AUTO_MERGE_REFUSALS)).max(AUTO_MERGE_REFUSALS.length),
      blockers: z.array(z.enum(AUTO_MERGE_BLOCKERS)).max(AUTO_MERGE_BLOCKERS.length),
      mergeSha: ShaSchema.nullable(),
      /** Context auto-merge: the agent whose pull request it is (`core:context-review`); with mode `context` only. */
      agent: z.literal(CURATOR_AGENT).optional(),
      /** Context auto-merge: the setting that allowed it; with mode `context` only. */
      setting: z.literal(CONTEXT_AUTO_MERGE_SETTING).optional(),
      /** Context auto-merge: the pull request's number (a curator run's row has no item); with mode `context` only. */
      pr: z.number().int().positive().optional(),
    })
    .strict()
    .refine(
      (d) =>
        (d.mode === 'context') === (d.agent !== undefined) &&
        (d.mode === 'context') === (d.setting !== undefined) &&
        (d.mode === 'context') === (d.pr !== undefined),
      { message: 'agent, setting and pr exactly with mode context' },
    )
    .refine((d) => d.merged === (d.refusals.length === 0), { message: 'merged exactly when no refusal' })
    .refine((d) => d.merged === (d.mergeSha !== null), { message: 'a merge commit exactly when merged' })
    .refine((d) => d.refusals.includes('report-blocked') === d.blockers.length > 0, {
      message: 'report-blocked exactly when the report has a blocker',
    })
    .refine(
      (d) =>
        d.refusals.every(
          (r, i) =>
            i === 0 || AUTO_MERGE_REFUSALS.indexOf(d.refusals[i - 1] as typeof r) < AUTO_MERGE_REFUSALS.indexOf(r),
        ) &&
        d.blockers.every(
          (b, i) =>
            i === 0 || AUTO_MERGE_BLOCKERS.indexOf(d.blockers[i - 1] as typeof b) < AUTO_MERGE_BLOCKERS.indexOf(b),
        ),
      { message: 'each reason once, in order' },
    ),

  // ---- v0.6 (plan-v0.6 §5): sandbox and egress. Codes, counts and masked hosts only. ----

  /**
   * The denial reader saw the run's proxy refuse `host:port` (3.5) for the first time in the run
   * (one row per host and port; the count lives in `egress_denials`). `internal`: the service,
   * Postgres, the host, the metadata address or another sandbox. `host` is `deniedHostLabel`'s.
   * Nothing is killed (security). Exported as an `egress.denied` guardrail. Decision `refused`.
   */
  'egress.denied': z
    .object({ host: DeniedHostSchema, port: z.number().int().min(0).max(65535), internal: z.boolean() })
    .strict(),
  /**
   * The reaper destroyed a sandbox or stopped a proxy that no `running` step owns (runtime 7):
   * at start-up or on its two-minute sweep. Exported as `tamper.signal { signal: orphan }`. Decision `info`.
   */
  'sandbox.reaped': z.object({ kind: z.enum(REAPED_KINDS) }).strict(),
  /**
   * A run's proxy exited mid-step (3.5, runtime 1): the harness was killed and the sandbox
   * destroyed; v0.3's requeue takes the run (or it fails `proxy-lost` when attempts ran out).
   * Exported as `tamper.signal { signal: proxy_stopped }`. Decision `failed`.
   */
  'proxy.lost': z.object({}).strict(),

  // ---- v0.7 (plan-v0.7 §5): the key route and the budget. Names, hosts, codes and kinds only. ----

  /**
   * The lease writer gave the run's proxy a credential at step start, or renewed it (3.1; identity
   * 7, 9). `name` is the SDS secret name (`ModelRule.secretRef`), `host` the bound model host;
   * never the value. Run-less for triage. Decision `info`.
   */
  'credential.issued': z.object({ name: SecretNameSchema, host: DeniedHostSchema }).strict(),
  /** The lease ended: step end, or 60 minutes with no renewal; the SDS file is gone. Decision `info`. */
  'credential.ended': z.object({ name: SecretNameSchema, host: DeniedHostSchema }).strict(),
  /**
   * The meter or the route refused a model call (`MODEL_REFUSALS`). `run-cap`, `call-cap` and
   * `drift` end the step by the kill path (3.2); `open-calls` does not. Decision `refused`.
   */
  'model.refused': z.object({ reason: z.enum(MODEL_REFUSALS) }).strict(),
  /**
   * A month or day notice was sent to every door (3.3): `day` once per UTC day, `p80` and `p100`
   * once per UTC month (`budget_notices` keeps it to one under concurrency). Decision `info`.
   */
  'budget.notice': z.object({ kind: z.enum(BUDGET_NOTICE_KINDS) }).strict(),
  /**
   * *(ours, V7-0)* `mayStart` refused a run start for the month (3.3): the run stays `queued` in
   * the budget queue (`runs.budget_queued_at`) with its derived class. Decision `refused`.
   */
  'run.budget_queued': z.object({ startClass: z.enum(START_CLASSES) }).strict(),
  /**
   * v0.7 review fixes S2, C2, C3: a run's step was deferred (the month not known, at 100%, the
   * provider limit disagreeing, or the provider's answer): the run is requeued, never failed for
   * it (held in the budget queue for `budget` and `answer-budget`). Decision `failed`.
   */
  'run.deferred': z.object({ why: z.enum(DEFERRED_WHYS) }).strict(),

  // ---- v0.8 (plan-v0.8 §5): launch. Codes, counts, times and IDs only. ----

  /** A host session the hook reported (3.1, inv-84); see `OperatorAccessDataSchema`. Actor `service`. */
  'operator.access': OperatorAccessDataSchema,
  /** The image or pack has gone unpatched since a release was offered (3.6, OP-2). Pages both destinations. */
  'patch.stale': PatchStaleDataSchema,
  /** A polled item no level-holder created (3.2, inv-71): triage only, `non-member` for good. Decision `info`. */
  'item.gated': ItemGatedDataSchema,
  /** The service opened an `sre` item from fixed fields (3.6, inv-81); the wake-up as `release` built it. */
  'event.item_opened': SreWakeupSchema,
  /** A value note's pull request was opened (3.4, value §4): the digest's one line. */
  'value.note': ValueNoteDataSchema,
  /** The no-owner rule started to hold (3.4, inv-75): one notice, one digest line. */
  'owner.absent': NoOwnerSchema,
  /** *(ours, request ahead-v08-heartbeat 5)* The no-owner rule lifted: an owner merged or accepted again. */
  'owner.returned': z.object({}).strict(),
  /** `factory-admin restore --check` ran (3.1, inv-82). Decision `ok` or `failed`. */
  'install.restore_checked': RestoreCheckedDataSchema,
  /** One page to one destination (3.1, inv-83): `ok` false is that destination down. */
  'page.sent': PageSentDataSchema,
  /** The nightly dump was stored (3.1; security review 4): name, ciphertext SHA-256, size. Decision `ok`. */
  'dump.stored': DumpStoredDataSchema,
  /** `factory-admin forget` deleted a person's link row (3.5, C7). Actor `service`; no data. */
  'person.forgotten': z.object({}).strict(),

  // ---- v0.8 agentic defence (plan-v0.8-security §4): written only while the module is on. Text-free; none is exported. ----

  /**
   * TRG: an alert delivery was accepted and started (or queued) its run. `source` is the configured
   * source name; `fields` the count of fixed-shape fields (TRG-1), never a value.
   */
  'alert.received': z
    .object({ source: HookSourceNameSchema, fields: z.number().int().nonnegative().max(ALERT_FIELDS_MAX) })
    .strict(),
  /**
   * The watch ran once for an app (the digest's counts): packages checked, rows rejected or lockfiles
   * not covered (`notWatched`), packages not checked because the advisory source was down
   * (`notChecked`), and whether the run failed. Counts only: no package name, path or advisory ID.
   */
  'depwatch.ran': z.object({ packages: count, notWatched: count, notChecked: count, failed: z.boolean() }).strict(),
  /**
   * VS-3: a run's sandbox package-manager files excepted exactly one version from the release-age
   * rule (`runs.cooldown_version` written; the blocker `cooldown-exception` follows). `runs`: the
   * app's excepted runs that UTC day, this one included.
   */
  'cooldown.excepted': z.object({ runs: count }).strict(),
  /**
   * VS-6: an `alert` run's `scan` step ended with this verdict (`none`: no valid verdict). The
   * digest counts benign ones (SEC-2: one count, nothing else). No field of the alert.
   */
  'alert.triaged': z.object({ verdict: z.enum(['benign', 'unclear', 'suspected', 'none']) }).strict(),
  /**
   * VS-6 (TRG-6): a source went over its alert caps; one row per source and hour (the intake's
   * notice). `perHour`: the source's hourly cap. The capped deliveries are counted, never run.
   */
  'alert.capped': z.object({ source: HookSourceNameSchema, perHour: count }).strict(),

  // ---- v1.x (V1x contracts design §3): written only while the module is on. None is exported. ----

  /** ASK: an ask was answered: checked claims, claims dropped by the quote check (ASK-2), repos mounted. */
  'ask.answered': z.object({ claims: count, dropped: count, repos: count }).strict(),
  /** ASK: an ask was refused (`ASK_REFUSALS`). Decision `refused`. */
  'ask.refused': z.object({ rule: z.enum(ASK_REFUSALS) }).strict(),
  /**
   * v1.x TRG (wave 1 wiring): a lane's schedule fired and queued its `schedule` run (the run's own
   * first row, as `alert.received` is an alert run's). `lane` is the configured lane name.
   */
  'schedule.fired': z.object({ lane: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/) }).strict(),

  // ---- wave 2 ----

  /** CHT: a chat account was linked to a person (codes only: no ID, login or name). */
  'chat.linked': z.object({}).strict(),
  /** CHT: a chat account's link was dropped. */
  'chat.unlinked': z.object({}).strict(),
  /** MAP: a cross-app item's legs were planned at accept. */
  'crossapp.planned': z.object({ legs: z.number().int().min(1).max(MAX_CROSS_APP_LEGS) }).strict(),
  /** MAP: one leg moved. */
  'crossapp.leg': z
    .object({
      seq: z.number().int().min(1).max(MAX_CROSS_APP_LEGS),
      phase: z.enum(CROSS_APP_PHASES),
      state: z.enum(LEG_STATES),
    })
    .strict(),
  /** MAP: the item went on the needs-you list for a cross-app reason. */
  'crossapp.flagged': z.object({ flag: z.enum(CROSS_APP_FLAGS) }).strict(),

  // ---- autonomy AU-3, AU-4 (docs/poc/plan-autonomy.md) ----

  /**
   * AU-4: the review agent reviewed one head (or could not). `verdict` null: no usable verdict (a
   * bad output, a refused or timed-out step, no budget left), which approves nothing. Counts per
   * severity only, never the text (that is on the pull request). `posted`: the COMMENT review (or,
   * on a forge without reviews, the comment) went up. `fix`: the verdict starts a fix step.
   */
  'review.agent': z
    .object({
      headSha: ShaSchema,
      verdict: z.enum(REVIEW_AGENT_VERDICTS).nullable(),
      high: count,
      medium: count,
      low: count,
      posted: z.boolean(),
      fix: z.boolean(),
    })
    .strict(),
  /**
   * AU-3: a change request after the review fix budget was used, handed over to a follow-up item
   * (`key`) that starts from the pull request's head; the run is then cancelled with reason
   * `review`. `prNumber` and `headSha` name where the follow-up starts.
   */
  'followup.created': z
    .object({ key: WorkItemKeySchema, prNumber: z.number().int().positive(), headSha: ShaSchema })
    .strict(),
  // ---- end AU-3, AU-4 ----
  /**
   * GH-105: a build step ended with no change, so the run fails with `kind` (never `harness`).
   * `reason` is the step's own one-line reason, masked and capped by the service, or null when the
   * step gave none (`factory status` and needs-you then say the reason is missing). `next` is the
   * one suggested action. Written just before the run's move to `failed`.
   */
  'run.no_change': z
    .object({
      kind: z.enum(NO_CHANGE_KINDS),
      reason: z.string().min(1).max(STEP_LIMITS.noChangeReason).nullable(),
      next: z.enum(NO_CHANGE_NEXT),
    })
    .strict(),
  /**
   * GH-143 (spec GH-121/3): a `build` or `fix` step reported a blocker of `kind`, so nothing was
   * published and the run parks `waiting (blocked)`. Fixed fields only: the reason is agent free
   * text and lives masked in the run's `blocker` text row, never here.
   */
  'run.blocked': z.object({ step: z.enum(['build', 'fix']), kind: z.enum(STEP_BLOCKER_KINDS) }).strict(),
  /** A planning step was handed the app's notes: the commit they were read at and counts, never a path. */
  'notes.given': NotesGivenSchema,
  /** A build or fix changed notes only the service writes: they went back to what they were. A count, never a path. */
  'publish.notes_put_back': NotesPutBackSchema,
  /**
   * Context pull request split (docs/context/context-pr-split.md 3.8): a split run's own notes wait
   * on `factory/context-run/<key>-<run id>` and open as a second pull request after its code merges.
   * An install that never turned `policy.spec.context.autoMerge` on writes none of these. Codes,
   * SHAs, numbers and the branch name only.
   */
  /** The run's first publish decided once whether it is split, and why. */
  'context.split_decided': ContextSplitDecidedSchema,
  /** A publish of a split run: its notes wait at `headSha`, for the code at `codeHeadSha`. */
  'context.held': ContextHeldSchema,
  /** A failed context push, or a head a redone step cannot adopt: the split ends for the whole run. */
  'context.held_lost': ContextHeldLostSchema,
  /** The run's context pull request was opened after its code merged. */
  'context.split': ContextSplitOpenedSchema,
  /** The factory merged the run's context pull request (never a `merge.auto` row: a build run has an item). */
  'context.merged': ContextMergedSchema,
  /** The context pull request ended without the factory's merge: declined, taken back, expired, or merged by a person. */
  'context.split_ended': ContextSplitEndedSchema,
} as const satisfies Record<string, z.ZodType>;

export type LogEventName = keyof typeof LOG_EVENTS;
export const LOG_EVENT_NAMES = Object.keys(LOG_EVENTS) as LogEventName[];
export type LogEventData<E extends LogEventName> = z.infer<(typeof LOG_EVENTS)[E]>;

/** Common columns of a log row. `reason` is set only where a run or item fails or is cancelled. */
interface LogColumns {
  workItemId: string | null;
  runId: string | null;
  stepId: string | null;
  decision: Decision;
  reason: (typeof RUN_REASONS)[number] | null;
  actor: Actor;
}

/** What a writer passes to the store. A union over every event, so `data` is checked per event. */
export type LogEntryInput = {
  [E in LogEventName]: LogColumns & { event: E; data: LogEventData<E> };
}[LogEventName];

/** A stored row. `id` is the bigserial, strictly increasing; `at` is the database clock. */
export type RunLogEntry = LogEntryInput & { id: number; at: Date };

/** Validates one entry's `data` against its event shape. The store calls this before every insert. */
export function parseLogEntry(entry: LogEntryInput): LogEntryInput {
  const schema = LOG_EVENTS[entry.event] as z.ZodType;
  const data = schema.parse(entry.data);
  ActorSchema.parse(entry.actor);
  return { ...entry, data } as LogEntryInput;
}

/** Wire shape of a log row in `status` (dates as ISO strings). */
export const RunLogEntryWireSchema = z
  .object({
    id: z.number().int().positive(),
    at: z.iso.datetime({ offset: true }),
    event: z.enum(Object.keys(LOG_EVENTS) as [LogEventName, ...LogEventName[]]),
    decision: z.enum(DECISIONS),
    reason: z.enum(RUN_REASONS).nullable(),
    actor: z.string(),
    runId: UuidSchema.nullable(),
    stepId: UuidSchema.nullable(),
    data: z.record(z.string(), z.unknown()),
  })
  .strict();
export type RunLogEntryWire = z.infer<typeof RunLogEntryWireSchema>;
