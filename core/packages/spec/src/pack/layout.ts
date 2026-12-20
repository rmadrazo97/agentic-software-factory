// The core pack's file layout as `loadPack` reads it (plan-v0.3 §3.5). It mirrors `packs/core`'s
// own layout (`packs/core/src/layout.ts`, V3-4), which spec cannot import: the pack is fetched
// data, never code. A test loads the `packs/core` folder with `loadPack` so the two cannot drift
// silently.
import type { OptionalKitStepKind, PackKitStepKind, V08StepKind } from '@asf/api';
import { PACK_ONBOARD_SCRIPTS_DIR, PACK_TRIAGE_STDIN_FILE } from '@asf/api';

export const PACK_MANIFEST_FILE = 'pack.yaml';
export const PACK_AGENT_FILE = 'agents/implementer.md';
/**
 * v0.8 (plan-v0.8 3.6): the maintenance lane's role card, `CorePack.agents.sre`. Optional until
 * every pinned pack ships it: absent, the pack has no `sre` (no event item starts a run).
 */
export const PACK_SRE_AGENT_FILE = 'agents/sre.md';
/** v1.x ASK (wave 1): the `ask` step's card, `CorePack.agents.answer`. Optional, as `sre`. */
export const PACK_ANSWER_AGENT_FILE = 'agents/answer.md';
export const PACK_SKILLS = ['triage', 'verify', 'interview', 'spec', 'onboard'] as const;
/**
 * v0.5: skills a pack may ship (`CorePack.skills.raise`). Read like the others when any file of
 * the folder is present; absent, the pack has no such skill (the tool is gated by `tools`).
 */
export const PACK_OPTIONAL_SKILLS = [
  'raise',
  'answer',
  'migrate',
  // v1.x CUR (wave 2): the curator's skill (read, carried in no kit text).
  'context-review',
  // autonomy AU-4: the review agent's skill (`CorePack.autonomy.review`, with `kit/run.md`).
  'review',
] as const;
export type PackSkillName = (typeof PACK_SKILLS)[number];
export type PackOptionalSkillName = (typeof PACK_OPTIONAL_SKILLS)[number];
export const packSkillFile = (name: PackSkillName | PackOptionalSkillName): string => `skills/${name}/SKILL.md`;

export const PACK_KIT_FILES = {
  triage: 'kit/triage.md',
  run: 'kit/run.md',
  change: 'kit/change.md',
  fix: 'kit/fix.md',
  session: 'kit/session.md',
  spec: 'kit/spec.md',
  onboard: 'kit/onboard.md',
} as const;
export type PackKitPart = keyof typeof PACK_KIT_FILES;
/**
 * v0.8 agentic defence (VS-2): kit parts a pack may ship, one per `OptionalKitStepKind`. Read when
 * present, with that kind's stdin sentence; absent, the kind has no kit text (its launch is refused)
 * and the pack still loads, so a lock pinning an older core tag stays valid.
 */
export const PACK_OPTIONAL_KIT_FILES = { scan: 'kit/scan.md', ask: 'kit/ask.md' } as const satisfies Record<
  OptionalKitStepKind,
  string
>;
export type PackOptionalKitPart = keyof typeof PACK_OPTIONAL_KIT_FILES;
// ---- autonomy AU-6 ----
/** AU-6: the never-weaken-a-check rule (`CorePack.autonomy.checksRule`), read when shipped. */
export const PACK_CHECKS_RULE_FILE = 'kit/checks.md';
// ---- end AU-6 ----
export const PACK_STDIN_FILE = 'kit/stdin.yaml';
/** The step kinds with a fixed stdin sentence; triage's stdin is the template file. */
export const PACK_STDIN_KINDS = ['build', 'fix', 'verify', 'spec', 'onboard'] as const satisfies readonly V08StepKind[];
/** v0.8 agentic defence: stdin sentences a pack ships exactly when it ships the kind's kit part. */
export const PACK_OPTIONAL_STDIN_KINDS = ['scan', 'ask'] as const satisfies readonly OptionalKitStepKind[];
export { PACK_ONBOARD_SCRIPTS_DIR, PACK_TRIAGE_STDIN_FILE };

/** What each step's system-prompt text is made of, in order (`card` and `skill:*` are bodies). */
export type PackKitSource =
  | PackKitPart
  | PackOptionalKitPart
  | 'card'
  | 'card:answer'
  | `skill:${PackSkillName}`
  | 'skill:answer';
/**
 * v0.8 agentic defence: keyed by every kit step kind (`PackKitStepKind`). `scan` is its read-only rules alone (not `run`,
 * which allows installing dependencies): the lane's add-on agent card and skill follow at launch.
 */
export const PACK_KIT_COMPOSITION: Readonly<Record<PackKitStepKind, readonly PackKitSource[]>> = {
  triage: ['triage', 'skill:triage'],
  build: ['run', 'change', 'card'],
  fix: ['run', 'change', 'fix', 'card'],
  verify: ['run', 'skill:verify'],
  spec: ['run', 'spec', 'skill:interview', 'skill:spec'],
  onboard: ['run', 'onboard', 'skill:onboard'],
  scan: ['scan'],
  // v1.x ASK (wave 1): the read-only rules, then `core:answer`'s card and skill (all three or no kit).
  ask: ['ask', 'card:answer', 'skill:answer'],
};
export const PACK_SESSION_COMPOSITION: readonly PackKitSource[] = ['session'];
/**
 * AU-4: the review agent's kit (`autonomy.review.kitText`): these kit parts, then the optional
 * `core:review` skill (`autonomyOf`). One table for the loader and the Agents read.
 */
export const PACK_REVIEW_COMPOSITION = ['run'] as const satisfies readonly PackKitPart[];

/** Kit, skill and role-card text goes into every run's system prompt: kept small. */
export const PACK_TEXT_MAX_BYTES = 16 * 1024;
/** An onboarding script (data for the sandbox; the service never runs it). */
export const PACK_SCRIPT_MAX_BYTES = 256 * 1024;
export const PACK_SCRIPTS_MAX = 32;
export const PACK_STDIN_SENTENCE_MAX = 300;
export const PACK_SKILL_DESCRIPTION_MAX = 1024;
