// Proposed contract additions for V8-7, onboarding (plan-v0.8 §3.5, §5; onboarding §1 to §4;
// inv-77). Defined here, in the module, until V8-0 applies them to `@asf/api`; the exact diff is
// in `core/.build/requests/ahead-v08-onboard.md`. Everything in this file is meant to move to
// `@asf/api` unchanged (names, values and doc comments), so the module imports it from here today
// and from `@asf/api` after wave A, with no other change.
import {
  type EffectiveConfig,
  OnboardInputSchema,
  type OnboardingRender,
  OnboardReportSchema,
  STEP_LIMITS,
} from '@asf/api';
import { z } from 'zod';

// ---- levels and triggers (onboarding §4; plan-v0.8 3.5) ----

/**
 * The four readiness levels (onboarding §4). Levels 1 and 2 are checked in the sandbox by the
 * pack's fixed scripts (the agent reports them: `OnboardReport.level`); levels 3 and 4 add the
 * service's own fixed checks of the repo and the forge (`onboard/levels.ts`). The level the
 * service proposes is never above what the agent reported for the sandbox part.
 */
export const ONBOARD_LEVELS_V08 = [1, 2, 3, 4] as const;
export type OnboardLevelV08 = (typeof ONBOARD_LEVELS_V08)[number];

/** v0.8 3.6 (decision 50): the three event kinds `sre` is started on. Same list as V8-0's `states.ts`. */
export const EVENT_KINDS = ['ci-failure', 'dependency-update', 'security-update'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** The triggers onboarding may ever propose in `Policy.apps.<name>.triggers` (`session` is always allowed). */
export const ONBOARD_TRIGGERS = ['request', ...EVENT_KINDS] as const;
export type OnboardTrigger = (typeof ONBOARD_TRIGGERS)[number];

/**
 * Level 3's triggers onboarding §4 lists that v0.8 still refuses (plan-v0.8 §2 call 3): they need
 * webhooks and a clock. The subset table refuses them in `apps.*.triggers`; onboarding never
 * proposes them and `triggerAllowed` refuses them even when a Policy lists one.
 */
export const REFUSED_APP_TRIGGERS = ['backlog', 'schedule', 'alert'] as const;

/**
 * What onboarding proposes per level (onboarding §4; plan-v0.8 3.5). Level 4 adds no trigger:
 * it only makes the app eligible for `mergeTiers.autoMerge.apps`, which a person adds by hand
 * (the service-written Policy never lists it, v0.5 3.4 step 4).
 */
export const LEVEL_TRIGGERS: Readonly<Record<OnboardLevelV08, readonly OnboardTrigger[]>> = {
  1: [],
  2: ['request'],
  3: ['request', ...EVENT_KINDS],
  4: ['request', ...EVENT_KINDS],
};

/**
 * The service's fixed level checks, by code (rendered as fixed text; never agent prose). The
 * first three are level 1 and 2's (read from the agent's report and the service's own scans),
 * the rest level 3's and 4's (read by the service itself).
 */
export const LEVEL_CHECKS = [
  /** Level 1: the service's scans of the tree and of history are clean, or history is acknowledged. */
  'secret-scan',
  /** Level 2: the sandbox part the agent reported (build and test ran, baseline, `AGENTS.md`). */
  'sandbox',
  /** `dataBoundaries.deny` is not empty and the build failed without the denied paths (onboarding §3). */
  'deny-build',
  /** Level 3: no test fails in every baseline run (flaky ones are quarantined, never deleted). */
  'no-failing-tests',
  /** Level 3: the app's smoke command booted in the baseline (`OnboardReport.smoke`). */
  'smoke-boot',
  /** Level 3: a workflow runs on every pull request (no branch, path or type filter that skips one). */
  'ci-on-every-pr',
  /** Level 3: `CODEOWNERS` has a catch-all line with an owner, and no later line unsets it. */
  'codeowners',
  /**
   * Level 3: identity's CI credential check passes (`gates/ci-check.ts`, v0.1 §11), with security's
   * four CI checks: no secret on `factory/**`, a read-only token, no persistent self-hosted runner,
   * no environment on pull request runs (previews only behind a protected environment).
   */
  'ci-credential-check',
  /** Level 4: a contract or end-to-end check is a required status check of the default branch. */
  'required-contract-check',
] as const;
export type LevelCheck = (typeof LEVEL_CHECKS)[number];

// ---- data boundaries (onboarding §3; plan-v0.8 3.5) ----

/** `dataBoundaries.history`. `full` stays refused by the subset in v0.8. Default `aggregates`. */
export const HISTORY_MODES = ['none', 'aggregates'] as const;
export type HistoryMode = (typeof HISTORY_MODES)[number];

/**
 * `EffectivePolicy.dataBoundaries` (V8-0, `config.ts`). `deny` is the same list as today's
 * `EffectivePolicy.deny` (kept, so nothing that reads `deny` changes).
 */
export interface DataBoundaries {
  deny: string[];
  history: HistoryMode;
}

/** The policy as V8-0 widens it: `dataBoundaries` is optional here only until it lands. */
export type PolicyWithBoundaries = EffectiveConfig['policy'] & { dataBoundaries?: DataBoundaries };

// ---- history aggregates (onboarding §2; plan-v0.8 3.5 step 3) ----

/** Fixed bounds of step 3 (onboarding §2: a 24-month window and 20,000 commits by default). */
export const HISTORY_LIMITS = {
  windowMonths: 24,
  maxCommits: 20_000,
  hotspots: 10,
  couplings: 10,
  areas: 20,
  /** A contributor under this share of an area's commits is a minor contributor (onboarding §2). */
  minorShare: 0.05,
  /** Commits touching more files than this are left out of coupling (a sweep says nothing). */
  couplingMaxFiles: 20,
  /** A pair must change together at least this often to be listed. *(ours)* */
  couplingMinTogether: 3,
  /** Areas with this many minor contributors are suggested for `maxTier: full-review`. *(ours)* */
  riskyMinorContributors: 5,
  /** A hotspot file at least this large (bytes) marks its area for `full-review`. *(ours)* */
  riskyHotspotBytes: 50_000,
} as const;

/** A repo-relative path as the aggregates print it: a safe character set only, capped. */
export const AggregatePathSchema = z
  .string()
  .min(1)
  .max(STEP_LIMITS.reportedPath)
  .regex(/^[A-Za-z0-9._@+-]+(\/[A-Za-z0-9._@+-]+)*$/);

/** What step 3 could not compute from git alone; the report says so (onboarding §2). */
export const HISTORY_NOT_COMPUTED = [
  'review-wait',
  'pr-open-to-merge',
  'deployment-frequency',
  'change-lead-time',
  'change-fail-rate',
] as const;

/**
 * Step 3's output: numbers and safe paths only. No name, email, subject or pseudonym leaves the
 * service (onboarding §2 privacy rules: reports name areas, never people; ownership is a count
 * or a share). Computed by the service from its mirror with git plumbing; never by a model.
 * Given to the `onboard` step (`OnboardInputV08.history`) and rendered into the drafts.
 */
export const HistoryAggregatesSchema = z
  .object({
    /** The commit the aggregates were computed at. */
    head: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
    window: z
      .object({
        months: z.number().int().positive(),
        commits: z.number().int().nonnegative(),
        /** More commits than `HISTORY_LIMITS.maxCommits` were in the window; the oldest were left out. */
        truncated: z.boolean(),
        /** Commits by a bot or the factory's own identity, left out (onboarding §2). */
        botCommits: z.number().int().nonnegative(),
      })
      .strict(),
    contributors: z.number().int().nonnegative(),
    conventions: z
      .object({
        medianLines: z.number().nonnegative(),
        p90Lines: z.number().nonnegative(),
        medianFiles: z.number().nonnegative(),
        mergeShare: z.number().min(0).max(1),
        revertShare: z.number().min(0).max(1),
        hotfixShare: z.number().min(0).max(1),
        conventionalShare: z.number().min(0).max(1),
        commitsPerWeek: z.number().nonnegative(),
      })
      .strict(),
    hotspots: z
      .array(
        z
          .object({
            path: AggregatePathSchema,
            changes: z.number().int().positive(),
            bytes: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .max(HISTORY_LIMITS.hotspots),
    coupling: z
      .array(
        z.object({ a: AggregatePathSchema, b: AggregatePathSchema, together: z.number().int().positive() }).strict(),
      )
      .max(HISTORY_LIMITS.couplings),
    areas: z
      .array(
        z
          .object({
            area: AggregatePathSchema,
            commits: z.number().int().positive(),
            contributors: z.number().int().positive(),
            topShare: z.number().min(0).max(1),
            minor: z.number().int().nonnegative(),
            /** Onboarding §2: suggested for `Policy.areas` with `maxTier: full-review`. */
            fullReview: z.boolean(),
          })
          .strict(),
      )
      .max(HISTORY_LIMITS.areas),
    /** Changed paths left out: denied (`dataBoundaries.deny`) or with characters outside the safe set. */
    skippedPaths: z.number().int().nonnegative(),
    notComputed: z.array(z.enum(HISTORY_NOT_COMPUTED)),
  })
  .strict();
export type HistoryAggregates = z.infer<typeof HistoryAggregatesSchema>;

/**
 * `OnboardInput` gains `history` (V8-0, `steps.ts`): the service's aggregates, or null when
 * `dataBoundaries.history` is `none` or the repo has no history to read (a new codebase).
 */
export const OnboardInputV08Schema = OnboardInputSchema.extend({
  history: HistoryAggregatesSchema.nullable(),
}).strict();
export type OnboardInputV08 = z.infer<typeof OnboardInputV08Schema>;

/** `OnboardReport.smoke` (V8-0, `steps.ts`): the smoke boot of the baseline, as `level` prints it. */
export const SMOKE_RESULTS = ['passed', 'failed', 'none'] as const;
export type SmokeResult = (typeof SMOKE_RESULTS)[number];

/** `OnboardReport` gains an optional `smoke`; absent reads as `none` (level 3 fails closed). */
export const OnboardReportV08Schema = OnboardReportSchema.extend({
  smoke: z.enum(SMOKE_RESULTS).optional(),
}).strict();
export type OnboardReportV08 = z.infer<typeof OnboardReportV08Schema>;

// ---- the history secret scan (onboarding §3; inv-77's third clause) ----

/** Fixed bounds of the history scan. Past them the scan is `truncated`, which must be acknowledged too. */
export const HISTORY_SCAN_LIMITS = {
  /** Distinct blobs read. */
  maxBlobs: 200_000,
  /** Bytes read in all. */
  maxBytes: 2 * 1024 * 1024 * 1024,
  /** Findings listed in the brief (the fingerprint covers all of them). */
  listed: 5,
} as const;

/** One finding of the history scan: rule, the commit that added the blob, its path, lines. Never a value. */
export interface HistoryFinding {
  rule: string;
  commit: string;
  path: string;
  count: number;
}

/**
 * Acknowledgement (onboarding §3: findings "block the PR until acknowledged"). *(ours)* The
 * onboarding estimate (`onboard` action) states the history scan's result as one fixed
 * acceptance line holding its fingerprint; accepting that brief (CLI only, the owner) is the
 * acknowledgement, bound by the brief's sha256. No new action, store method or wait kind.
 */
export const HISTORY_ACK_PREFIX = 'History secret scan:';

// ---- the control-repo pull request (plan-v0.8 3.5 step 5, `HANDOVER.md`) ----

/** `OnboardingRender.level` widens to the four levels (V8-2 renders `LEVEL_TRIGGERS[level]`). */
export type OnboardingRenderV08 = Omit<OnboardingRender, 'level'> & { level: OnboardLevelV08 };

/** The exit-checks record (delivery, "Record"): created by onboarding when the control repo has none. */
export const HANDOVER_PATH = 'HANDOVER.md';
/** Step 5's skill drafts in the control repo (onboarding §1, §7: drafts by PR, owners certify by merging). */
export const CONVENTIONS_SKILL_PATH = '.factory/skills/conventions/SKILL.md';
export const verifySkillPath = (app: string): string => `.factory/skills/verify-${app}/SKILL.md`;
/** Onboarding §1: hand-reviewable files only, under 400 lines per app (all service-written files together). */
export const CONTROL_PR_LINES_MAX = 400;
