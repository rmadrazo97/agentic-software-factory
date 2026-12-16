// plan-ofs WP7c (§7.6): the typed edits of the settings writer, a closed union for R1. Each edit
// declares the exact files, and in them the exact YAML paths, it may change (`declared`); the writer
// refuses any change outside them (`propose.ts`), so this table is the writer's whole write scope.
// Never a typed edit (hand edits only, §7.6): PS-class settings, attestations, `secrets`,
// `workerDefaults`, `webhooks/**`, `runners/**`, `integrations`, `x-asf.deployment`, `x-asf.models`,
// `x-asf.packs`, `x-asf.policy`, `App.credentials`, `App.readers` and `networkPolicy`.
import type {
  AppDisplay,
  AppReviews,
  OnboardGapCode,
  OnboardingRender,
  OnboardLevelV08,
  OnboardReport,
  Repo,
} from '@asf/api';

/** The `x-asf.operations` keys `setOperation` may set (§7.6); `paused`/`pausedApps` have their own edits. */
export const OPERATION_EDIT_KEYS = ['dailyRunCap', 'liveSteps', 'sessionPollSeconds', 'pauseReason'] as const;
export type OperationEditKey = (typeof OPERATION_EDIT_KEYS)[number];

export type SetOperationEdit =
  | {
      readonly kind: 'setOperation';
      readonly key: 'dailyRunCap' | 'liveSteps' | 'sessionPollSeconds';
      readonly value: number;
    }
  | { readonly kind: 'setOperation'; readonly key: 'pauseReason'; readonly value: string };
export interface SetPausedEdit {
  readonly kind: 'setPaused';
  readonly paused: boolean;
  readonly reason?: string | undefined;
}
export interface SetAppPausedEdit {
  readonly kind: 'setAppPaused';
  readonly app: string;
  readonly paused: boolean;
}
export interface SetAutomationEnabledEdit {
  readonly kind: 'setAutomationEnabled';
  readonly name: string;
  readonly enabled: boolean;
}
export interface SetAppTriggersEdit {
  readonly kind: 'setAppTriggers';
  readonly app: string;
  readonly triggers: readonly string[];
}

/**
 * Onboarding's edit (§7.6): the new app's entry under its repository and the onboarding report,
 * from the same validated fields `SpecApi.renderOnboarding` takes, plus step 5's skill drafts. Only
 * the onboarding publisher makes it: the served `settingsPropose` refuses it (it would skip the
 * onboarding scans and level checks).
 */
export interface AddAppEdit {
  readonly kind: 'addApp';
  readonly app: string;
  readonly repo: Repo;
  readonly level: OnboardLevelV08;
  readonly report: OnboardReport;
  readonly key: string;
  readonly serviceGaps?: readonly OnboardGapCode[];
  readonly reviews?: AppReviews;
  readonly secretScan?: OnboardingRender['secretScan'];
  /** The accepted estimate's colour for the app (`display.color`). Absent: none written. */
  readonly display?: AppDisplay;
  /** The accepted estimate's related apps (listed apps; checked again by validate). Absent or empty: none written. */
  readonly related?: readonly string[];
  /**
   * Step 5's drafts by tree path: only `skills/conventions/SKILL.md` and `skills/verify-<app>/SKILL.md`,
   * each only when the tree lacks it (a file the control repo has is never rewritten).
   */
  readonly drafts?: Readonly<Record<string, string>>;
}

export type TypedEdit =
  | SetOperationEdit
  | SetPausedEdit
  | SetAppPausedEdit
  | SetAutomationEnabledEdit
  | SetAppTriggersEdit
  | AddAppEdit;

export type TypedEditKind = TypedEdit['kind'];
export const TYPED_EDIT_KINDS = [
  'setOperation',
  'setPaused',
  'setAppPaused',
  'setAutomationEnabled',
  'setAppTriggers',
  'addApp',
] as const satisfies readonly TypedEditKind[];

/** The tree paths (relative to `.factory/`) the writer may write, as a pattern table (S1, S22). */
export const FACTORY_YAML = 'factory.yaml';
export const automationFile = (name: string): string => `automations/${name}/automation.md`;
export const onboardingReportFile = (app: string): string => `x-asf/onboarding/${app}/report.md`;
export const CONVENTIONS_SKILL_FILE = 'skills/conventions/SKILL.md';
export const verifySkillFile = (app: string): string => `skills/verify-${app}/SKILL.md`;

/**
 * Where one edit may write: a YAML mapping file (`factory.yaml`) or a Markdown file's frontmatter,
 * with `strip` removing exactly the declared slots from a parsed document; or a whole new file.
 */
export type Declared =
  | { readonly file: string; readonly kind: 'yaml'; readonly strip: (doc: unknown) => unknown }
  | { readonly file: string; readonly kind: 'frontmatter'; readonly strip: (doc: unknown) => unknown }
  | { readonly file: string; readonly kind: 'new' };
