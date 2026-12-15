// plan-ofs WP7c (§7.6): the settings writer's served half. `settingsPropose {edits, reason}` opens a
// control-repo pull request that makes typed edits to `.factory/` (the OFS tree). The service never
// merges it: `.factory/**` is ALWAYS_HUMAN. Served only while the applied tree is OFS (§7.5), as an
// optional action (`OPTIONAL_ACTIONS`), so the X-1 surface does not move.
//
// The served edits are the closed R1 union of §7.6 minus `addApp`, which only onboarding calls
// (it carries the onboarding scans and level checks; through this action it would skip them).
// Values are bounded here as `x-asf/operations.schema.json` bounds them; the writer validates the
// whole resulting tree again (O1–A5) before any pull request is opened.
import { z } from 'zod';

/** A name in the tree: a DNS label (apps, automations; `x-asf` `dnsLabel`). */
const DnsLabelSchema = z.string().regex(/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/);

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const ONE_LINE_RE = /^[^\u0000-\u001f\u007f]*$/;
/** `pauseReason`: one line, no control character (`operations.schema.json`). */
const OneLineSchema = z.string().max(300).regex(ONE_LINE_RE);

/** The app triggers `repositories[].x-asf.apps.<app>.triggers` accepts (`repository.x-asf.schema.json`). */
export const SETTINGS_APP_TRIGGERS = [
  'backlog',
  'schedule',
  'request',
  'alert',
  'ci-failure',
  'dependency-update',
  'security-update',
] as const;

/** The `x-asf.operations` keys a `setOperation` edit may set (§7.6). */
export const SETTINGS_OPERATION_KEYS = ['dailyRunCap', 'liveSteps', 'sessionPollSeconds', 'pauseReason'] as const;
export type SettingsOperationKey = (typeof SETTINGS_OPERATION_KEYS)[number];

const setOperation = <K extends SettingsOperationKey, V extends z.ZodType>(key: K, value: V) =>
  z.object({ kind: z.literal('setOperation'), key: z.literal(key), value }).strict();

/** One served typed edit (§7.6, the closed R1 union minus `addApp`). */
export const SettingsEditSchema = z.union([
  setOperation('dailyRunCap', z.number().int().min(0).max(1000)),
  setOperation('liveSteps', z.number().int().min(1).max(4)),
  setOperation('sessionPollSeconds', z.number().int().min(30).max(3600)),
  setOperation('pauseReason', OneLineSchema),
  z.object({ kind: z.literal('setPaused'), paused: z.boolean(), reason: OneLineSchema.optional() }).strict(),
  z.object({ kind: z.literal('setAppPaused'), app: DnsLabelSchema, paused: z.boolean() }).strict(),
  z.object({ kind: z.literal('setAutomationEnabled'), name: DnsLabelSchema, enabled: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal('setAppTriggers'),
      app: DnsLabelSchema,
      triggers: z
        .array(z.enum(SETTINGS_APP_TRIGGERS))
        .max(SETTINGS_APP_TRIGGERS.length)
        .refine((t) => new Set(t).size === t.length, 'each trigger once'),
    })
    .strict(),
]);
export type SettingsEdit = z.infer<typeof SettingsEditSchema>;

/** At most this many edits in one proposal (one hand-reviewable pull request). */
export const SETTINGS_EDITS_MAX = 16;

export const SettingsProposeInputSchema = z
  .object({
    edits: z.array(SettingsEditSchema).min(1).max(SETTINGS_EDITS_MAX),
    /** Why, in the person's words: shown in the pull request body as code, masked. */
    reason: OneLineSchema.min(1),
  })
  .strict();
export type SettingsProposeInput = z.infer<typeof SettingsProposeInputSchema>;

/** The proposal's pull request (the service never merges it). */
export const SettingsProposeOutputSchema = z
  .object({
    pr: z.object({ number: z.number().int().positive(), url: z.url() }).strict(),
    branch: z.string().regex(/^factory\/settings\/[a-z0-9-]{1,80}$/),
    /** The `.factory/` files the pull request changes, sorted: each served edit changes one file at most. */
    files: z.array(z.string().max(256)).max(SETTINGS_EDITS_MAX),
  })
  .strict();
export type SettingsProposeOutput = z.infer<typeof SettingsProposeOutputSchema>;

/** The settings pull request's branch prefix (inside `factory/**`, where the service may push). */
export const SETTINGS_BRANCH_PREFIX = 'factory/settings/';
