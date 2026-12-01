// The core pack's file layout as `loadPack` reads it (plan-v0.3 §3.5). It mirrors `packs/core`'s
// own layout (`packs/core/src/layout.ts`, V3-4), which spec cannot import: the pack is fetched
// data, never code. A test loads the `packs/core` folder with `loadPack` so the two cannot drift
// silently.
import type { V08StepKind } from '@asf/api';
import { PACK_ONBOARD_SCRIPTS_DIR, PACK_TRIAGE_STDIN_FILE } from '@asf/api';

export const PACK_MANIFEST_FILE = 'pack.yaml';
export const PACK_AGENT_FILE = 'agents/implementer.md';
/**
 * v0.8 (plan-v0.8 3.6): the maintenance lane's role card, `CorePack.agents.sre`. Optional until
 * every pinned pack ships it: absent, the pack has no `sre` (no event item starts a run).
 */
export const PACK_SRE_AGENT_FILE = 'agents/sre.md';
export const PACK_SKILLS = ['triage', 'verify', 'interview', 'spec', 'onboard'] as const;
/**
 * v0.5: skills a pack may ship (`CorePack.skills.raise`). Read like the others when any file of
 * the folder is present; absent, the pack has no such skill (the tool is gated by `tools`).
 */
export const PACK_OPTIONAL_SKILLS = ['raise'] as const;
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
export const PACK_STDIN_FILE = 'kit/stdin.yaml';
/** The step kinds with a fixed stdin sentence; triage's stdin is the template file. */
export const PACK_STDIN_KINDS = ['build', 'fix', 'verify', 'spec', 'onboard'] as const satisfies readonly V08StepKind[];
export { PACK_ONBOARD_SCRIPTS_DIR, PACK_TRIAGE_STDIN_FILE };

/** What each step's system-prompt text is made of, in order (`card` and `skill:*` are bodies). */
export type PackKitSource = PackKitPart | 'card' | `skill:${PackSkillName}`;
export const PACK_KIT_COMPOSITION: Readonly<Record<V08StepKind, readonly PackKitSource[]>> = {
  triage: ['triage', 'skill:triage'],
  build: ['run', 'change', 'card'],
  fix: ['run', 'change', 'fix', 'card'],
  verify: ['run', 'skill:verify'],
  spec: ['run', 'spec', 'skill:interview', 'skill:spec'],
  onboard: ['run', 'onboard', 'skill:onboard'],
};
export const PACK_SESSION_COMPOSITION: readonly PackKitSource[] = ['session'];

/** Kit, skill and role-card text goes into every run's system prompt: kept small. */
export const PACK_TEXT_MAX_BYTES = 16 * 1024;
/** An onboarding script (data for the sandbox; the service never runs it). */
export const PACK_SCRIPT_MAX_BYTES = 256 * 1024;
export const PACK_SCRIPTS_MAX = 32;
export const PACK_STDIN_SENTENCE_MAX = 300;
export const PACK_SKILL_DESCRIPTION_MAX = 1024;
