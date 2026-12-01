// Where each part of the pack lives, and the fixed limits the lint applies.
import type { StepKind } from '@asf/api';

export const PACK_MANIFEST = 'pack.yaml';
export const PACKAGE_MANIFEST = 'package.json';

export const AGENT_FILES = { implementer: 'agents/implementer.md' } as const;
export const SKILL_FILES = { triage: 'skills/triage/SKILL.md', verify: 'skills/verify/SKILL.md' } as const;
export type SkillName = keyof typeof SKILL_FILES;

export const KIT_FILES = {
  triage: 'kit/triage.md',
  run: 'kit/run.md',
  change: 'kit/change.md',
  fix: 'kit/fix.md',
  session: 'kit/session.md',
} as const;
export type KitPart = keyof typeof KIT_FILES;
export const STDIN_FILE = 'kit/stdin.yaml';
/** The last line of triage's fixed stdin text; the masked request follows it to the end of input. */
export const TRIAGE_REQUEST_MARKER = '----- REQUEST -----';

/** What each step's system-prompt text is made of, in order. `card` and `skill:*` are bodies. */
export type KitSource = KitPart | 'card' | `skill:${SkillName}`;
export const KIT_COMPOSITION: Readonly<Record<StepKind, readonly KitSource[]>> = {
  triage: ['triage', 'skill:triage'],
  build: ['run', 'change', 'card'],
  fix: ['run', 'change', 'fix', 'card'],
  verify: ['run', 'skill:verify'],
  // V3-0 placeholders (wave A): V3-4 composes these from the `interview`, `spec` and `onboard`
  // skills. Until then they carry the shared run rules only, and no run reaches these kinds.
  spec: ['run'],
  onboard: ['run'],
};
export const SESSION_COMPOSITION: readonly KitSource[] = ['session'];

/** Kit parts that must tell the agent to read its input from `get_step_input`. */
export const KIT_PARTS_NAMING_TOOL: readonly KitPart[] = ['run', 'session'];
/** Kit parts that must list the forbidden paths (§7 step 4) a change may not touch. */
export const KIT_PARTS_LISTING_FORBIDDEN: readonly KitPart[] = ['change'];

export const GOLDEN_DIR = 'golden';

/** Role card limit (agents design: at most 40 lines, a pack CI lint, not a schema rule). */
export const ROLE_CARD_MAX_LINES = 40;
/** The role card's parts (agents design, "Role card"), as `##` headings. */
export const ROLE_CARD_SECTIONS = [
  'Who you are',
  'What you deliver',
  'What you never do',
  'When to stop',
  'Evidence that you are done',
] as const;

/** Agent Skills limits (`SKILL.md` frontmatter). */
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;
/** No pack text file may be larger: kit text goes into every run's system prompt. */
export const TEXT_FILE_MAX_BYTES = 16 * 1024;
export const STDIN_SENTENCE_MAX = 300;

/**
 * Model, harness and model-vendor names (ADR-0002). None may appear in any pack text: the role
 * card and skills are vendor-neutral by design, and the kit is shared by every harness type.
 */
export const VENDOR_NAMES = [
  'anthropic',
  'claude',
  'sonnet',
  'opus',
  'haiku',
  'openai',
  'chatgpt',
  'gpt',
  'codex',
  'gemini',
  'google',
  'opencode',
  'copilot',
  'cursor',
  'windsurf',
  'aider',
  'mistral',
  'llama',
  'deepseek',
  'qwen',
  'bedrock',
  'vertex',
] as const;
/** Forge vendors: also banned from the role card and skills, which must work on any forge. */
export const FORGE_VENDOR_NAMES = ['github', 'gitlab', 'bitbucket', 'gitea', 'forgejo'] as const;

/** Text that marks an unfinished template. Kit text is fixed: nothing is ever substituted in. */
export const PLACEHOLDER_MARKERS = ['{{', '${', 'TODO', 'TBD', 'FIXME', 'XXX'] as const;
