// Where each part of the pack lives, and the fixed limits the lint applies.
//
// v0.3 (plan-v0.3 §3.5): core is a pinned pack. The service's `loadPack` reads a fetched pack
// tree's files only (`PACK_READ_PATHS`: `pack.yaml`, `agents/`, `skills/`, `kit/`) and never
// imports or runs anything from it, so every part of a `CorePack` is a file below, and the
// lint refuses any other file under those folders (`unknown-file`).
import {
  PACK_ONBOARD_SCRIPTS_DIR,
  PACK_TRIAGE_STDIN_FILE,
  STEP_WRITE_SCOPE,
  type StepKind,
  TRIAGE_STDIN_PLACEHOLDER,
} from '@asf/api';

export const PACK_MANIFEST = 'pack.yaml';
export const PACKAGE_MANIFEST = 'package.json';

export const AGENT_FILES = { implementer: 'agents/implementer.md' } as const;
export const SKILL_FILES = {
  triage: 'skills/triage/SKILL.md',
  verify: 'skills/verify/SKILL.md',
  interview: 'skills/interview/SKILL.md',
  spec: 'skills/spec/SKILL.md',
  onboard: 'skills/onboard/SKILL.md',
} as const;
export type SkillName = keyof typeof SKILL_FILES;

/**
 * The `onboard` skill's fixed scripts (v0.3 §3.4 step 3), exactly these, under
 * `PACK_ONBOARD_SCRIPTS_DIR`. Bash, run by the agent in the sandbox as `bash <scriptsDir>/<name>`;
 * the service never runs them. `CorePack.onboardScripts[].pathRel` is the name.
 */
export const ONBOARD_SCRIPTS = ['baseline', 'detect', 'level', 'secret-scan'] as const;
export const ONBOARD_SCRIPTS_DIR = PACK_ONBOARD_SCRIPTS_DIR.replace(/\/$/, '');
export const ONBOARD_SCRIPT_SHEBANG = '#!/usr/bin/env bash';

export const KIT_FILES = {
  triage: 'kit/triage.md',
  run: 'kit/run.md',
  change: 'kit/change.md',
  fix: 'kit/fix.md',
  session: 'kit/session.md',
  spec: 'kit/spec.md',
  onboard: 'kit/onboard.md',
} as const;
export type KitPart = keyof typeof KIT_FILES;
export const STDIN_FILE = 'kit/stdin.yaml';
/** The step kinds with a fixed stdin sentence (triage's stdin is `TRIAGE_STDIN_FILE`). */
export const STDIN_KINDS = ['build', 'fix', 'verify', 'spec', 'onboard'] as const satisfies readonly StepKind[];
/**
 * Triage's stdin template (v0.3 §3.5): fixed text, then the marker line, then a last line that is
 * exactly `TRIAGE_STDIN_PLACEHOLDER`, with no newline after it. The masked request replaces the
 * placeholder and so runs to the end of the input. The only pack file a placeholder may appear in.
 */
export const TRIAGE_STDIN_FILE = PACK_TRIAGE_STDIN_FILE;
export { TRIAGE_STDIN_PLACEHOLDER };
/** The line before the placeholder; the masked request follows it to the end of input. */
export const TRIAGE_REQUEST_MARKER = '----- REQUEST -----';

/** What each step's system-prompt text is made of, in order. `card` and `skill:*` are bodies. */
export type KitSource = KitPart | 'card' | `skill:${SkillName}`;
export const KIT_COMPOSITION: Readonly<Record<StepKind, readonly KitSource[]>> = {
  triage: ['triage', 'skill:triage'],
  build: ['run', 'change', 'card'],
  fix: ['run', 'change', 'fix', 'card'],
  verify: ['run', 'skill:verify'],
  spec: ['run', 'spec', 'skill:interview', 'skill:spec'],
  onboard: ['run', 'onboard', 'skill:onboard'],
};
export const SESSION_COMPOSITION: readonly KitSource[] = ['session'];

/** Kit parts that must tell the agent to read its input from `get_step_input`. */
export const KIT_PARTS_NAMING_TOOL: readonly KitPart[] = ['run', 'session'];
/** Kit parts that must list the forbidden paths (§7 step 4) a change may not touch. */
export const KIT_PARTS_LISTING_FORBIDDEN: readonly KitPart[] = ['change'];
/**
 * Kit parts for a step with a write scope (`STEP_WRITE_SCOPE`), and the text each must hold so
 * the agent knows where it may write: the scope's folder or file name, in backticks.
 */
export const KIT_WRITE_SCOPE_PARTS = {
  spec: { kind: 'spec', mustName: `\`${STEP_WRITE_SCOPE.spec[0].replace('/**', '/')}` },
  onboard: { kind: 'onboard', mustName: `\`${STEP_WRITE_SCOPE.onboard[0]}\`` },
} as const satisfies Partial<Record<KitPart, { kind: StepKind; mustName: string }>>;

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

/**
 * Text that marks an unfinished template. Kit text is fixed: nothing is ever substituted in,
 * except the one `TRIAGE_STDIN_PLACEHOLDER` in `TRIAGE_STDIN_FILE`.
 */
export const PLACEHOLDER_MARKERS = ['{{', '${', 'TODO', 'TBD', 'FIXME', 'XXX'] as const;
