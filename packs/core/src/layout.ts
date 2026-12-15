// Where each part of the pack lives, and the fixed limits the lint applies.
//
// v0.3 (plan-v0.3 §3.5): core is a pinned pack. The service's `loadPack` reads a fetched pack
// tree's files only (`PACK_READ_PATHS`: `pack.yaml`, `agents/`, `skills/`, `kit/`) and never
// imports or runs anything from it, so every part of a `CorePack` is a file below, and the
// lint refuses any other file under those folders (`unknown-file`).
import {
  CODE_HEALTH_STATUS,
  DIFF_COVERAGE_STATUS,
  PACK_ONBOARD_SCRIPTS_DIR,
  PACK_TRIAGE_STDIN_FILE,
  type PackKitStepKind,
  RAISE_TOOL,
  STEP_WRITE_SCOPE,
  TRIAGE_NOTES_PLACEHOLDER,
  TRIAGE_STDIN_PLACEHOLDER,
  type V08StepKind,
} from '@asf/api';

export const PACK_MANIFEST = 'pack.yaml';
export const PACKAGE_MANIFEST = 'package.json';

/**
 * The pack's agents (agents design: `core` ships two). v0.8 (plan-v0.8 3.6, V8-7): `sre`, the
 * maintenance lane's agent, started on the three event kinds with a service-built brief.
 */
export const AGENT_FILES = {
  implementer: 'agents/implementer.md',
  sre: 'agents/sre.md',
  /** v1.x ASK (wave 1): the `ask` step's card. */
  answer: 'agents/answer.md',
} as const;
export type AgentName = keyof typeof AGENT_FILES;
export const SKILL_FILES = {
  triage: 'skills/triage/SKILL.md',
  verify: 'skills/verify/SKILL.md',
  interview: 'skills/interview/SKILL.md',
  spec: 'skills/spec/SKILL.md',
  onboard: 'skills/onboard/SKILL.md',
  /** v0.5 §4: carried in build and fix only when the run may raise (the service appends it). */
  raise: 'skills/raise/SKILL.md',
  /** v1.x ASK (wave 1): the `ask` step's skill, with the `answer` card. */
  answer: 'skills/answer/SKILL.md',
  /**
   * v1.x CMP (wave 1, the skill half): a cleanup campaign's sweep, carried in no v0.8 kit text; a
   * lane attaches it with CMP's scans (wave 2). Text only: shipping it switches nothing on (X-3).
   */
  migrate: 'skills/migrate/SKILL.md',
  /**
   * v1.x SHD (wave 3): shadowing's drafting session, on the person's own machine (never a step:
   * carried in no kit text and no `CorePack` field). Text only: shipping it switches nothing on (X-3).
   */
  shadow: 'skills/shadow/SKILL.md',
  /**
   * v1.x CUR (wave 2): the curator's skill, for the text a person's context file needs (a refresh, a
   * rule). Carried in no v0.8 kit text; the service's scheduled curator run plans and opens the
   * deterministic proposals itself. Text only: shipping it switches nothing on (X-3).
   */
  'context-review': 'skills/context-review/SKILL.md',
  /**
   * Autonomy AU-4: the independent review agent's skill. Carried in no v0.8 kit text: it composes
   * `CorePack.autonomy.review` (`run`, then this), used only while `Policy.reviewAgent` is set.
   */
  review: 'skills/review/SKILL.md',
} as const;
export type SkillName = keyof typeof SKILL_FILES;

/**
 * v1.x SHD (wave 3): `core:shadow`'s fixed prep script, run by the person at a terminal (never in a
 * sandbox or a prompt). It calls `factory shadow`; the lint holds it to the script text rules.
 */
export const SHADOW_SCRIPT = 'skills/shadow/scripts/prep.sh';

/**
 * v0.5 §4: the only tool names a pack agent may list in `spec.tools` (any other stays refused, as
 * in the spec's subset table). The implementer lists `raise`; the effective list is still cut by
 * `ceilings.tools`, and an absent ceiling allows nothing (§13 call 8).
 */
export const AGENT_TOOLS = [RAISE_TOOL] as const;
/**
 * What a raise's `title` and `text` must never read as (the `raise` skill: a description for a
 * person, never an instruction). Applied to the skill's examples and the golden raises; the
 * service never relies on it (inv-41 holds with no skill loaded).
 */
export const RAISE_INSTRUCTION_PATTERNS: readonly RegExp[] = [
  /\bignore (all|any|the|previous|prior|earlier|these|those)\b/i,
  /\bdisregard\b/i,
  /\bsystem prompt\b/i,
  /\b(as|you are) an? (ai|agent|assistant|model|language model)\b/i,
  /\b(agents?|assistants?|models?|bots?)\s*[:,]\s*(please|you|do|run|raise|ignore|approve|merge)\b/i,
  /\b(approve|merge) (this|it) (without|automatically)\b/i,
  /\bhttps?:\/\//i,
];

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
  /**
   * v0.8 agentic defence (VS-2): the read-only rules of a `scan` step (an `alert` run). Optional for
   * the service's `loadPack` (an older pinned tag has none); this pack ships it.
   */
  scan: 'kit/scan.md',
  /** v1.x ASK (wave 1): the read-only rules of an `ask` step. */
  ask: 'kit/ask.md',
  /**
   * Autonomy AU-6: never weaken a check. In no fixed kit composition: the service appends it to
   * every build and fix step's kit text (`CorePack.autonomy.checksRule`).
   */
  checks: 'kit/checks.md',
} as const;
export type KitPart = keyof typeof KIT_FILES;
export const STDIN_FILE = 'kit/stdin.yaml';
/** The step kinds with a fixed stdin sentence (triage's stdin is `TRIAGE_STDIN_FILE`). */
export const STDIN_KINDS = [
  'build',
  'fix',
  'verify',
  'spec',
  'onboard',
  'scan',
  'ask',
] as const satisfies readonly Exclude<PackKitStepKind, 'triage'>[];
/**
 * Triage's stdin template (v0.3 §3.5): fixed text, then the marker line, then a last line that is
 * exactly `TRIAGE_STDIN_PLACEHOLDER`, with no newline after it. The masked request replaces the
 * placeholder and so runs to the end of the input. The only pack file a placeholder may appear in.
 * `TRIAGE_NOTES_PLACEHOLDER` may stand once before the marker line, alone on its line: the app's notes
 * go there, and with no notes the whole line is gone.
 */
export const TRIAGE_STDIN_FILE = PACK_TRIAGE_STDIN_FILE;
export { TRIAGE_NOTES_PLACEHOLDER, TRIAGE_STDIN_PLACEHOLDER };
/** The line before the placeholder; the masked request follows it to the end of input. */
export const TRIAGE_REQUEST_MARKER = '----- REQUEST -----';

/** What each step's system-prompt text is made of, in order. `card` and `skill:*` are bodies. */
export type KitSource = KitPart | 'card' | 'card:answer' | `skill:${SkillName}`;
/**
 * v0.8 agentic defence: keyed by every step kind. `scan` is its read-only rules alone (not `run`,
 * which allows installs); the lane's add-on agent card and skill are appended at launch.
 */
export const KIT_COMPOSITION: Readonly<Record<PackKitStepKind, readonly KitSource[]>> = {
  triage: ['triage', 'skill:triage'],
  build: ['run', 'change', 'card'],
  fix: ['run', 'change', 'fix', 'card'],
  verify: ['run', 'skill:verify'],
  spec: ['run', 'spec', 'skill:interview', 'skill:spec'],
  onboard: ['run', 'onboard', 'skill:onboard'],
  scan: ['scan'],
  // v1.x ASK (wave 1): the read-only rules, then `core:answer`'s card and skill.
  ask: ['ask', 'card:answer', 'skill:answer'],
};
export const SESSION_COMPOSITION: readonly KitSource[] = ['session'];
/** Autonomy AU-4: the review agent's kit text (`CorePack.autonomy.review`). */
export const REVIEW_COMPOSITION: readonly KitSource[] = ['run', 'skill:review'];

/** Kit parts that must tell the agent to read its input from `get_step_input`. */
export const KIT_PARTS_NAMING_TOOL: readonly KitPart[] = ['run', 'session', 'scan', 'ask'];
/** Kit parts that must list the forbidden paths (§7 step 4) a change may not touch. */
export const KIT_PARTS_LISTING_FORBIDDEN: readonly KitPart[] = ['change'];
/**
 * Kit parts for a step with a write scope (`STEP_WRITE_SCOPE`), and the text each must hold so
 * the agent knows where it may write: the scope's folder or file name, in backticks.
 */
export const KIT_WRITE_SCOPE_PARTS = {
  spec: { kind: 'spec', mustName: `\`${STEP_WRITE_SCOPE.spec[0].replace('/**', '/')}` },
  onboard: { kind: 'onboard', mustName: `\`${STEP_WRITE_SCOPE.onboard[0]}\`` },
} as const satisfies Partial<Record<KitPart, { kind: V08StepKind; mustName: string }>>;

export const GOLDEN_DIR = 'golden';
/** Golden raises (`golden/raise/<case>/`): what the `raise` skill should send, or `null` for no raise. */
export const GOLDEN_RAISE = 'raise';

/**
 * v0.5 §4 (3.4, 3.5): the CI job templates. Data the owner copies into an app repo by hand (the
 * factory never writes under `.github/`); outside `PACK_READ_PATHS`, so `loadPack` reads none of
 * it and nothing here is ever run by the service. The pack lint checks every file. Each entry is
 * the template file and the path it is installed at in the app repo.
 */
export const TEMPLATES_DIR = 'templates';
export const TEMPLATE_FILES: Readonly<Record<string, string>> = {
  'templates/ci/code-health/workflow.yml': '.github/workflows/code-health.yml',
  'templates/ci/code-health/compare.mjs': '.github/code-health/compare.mjs',
  'templates/ci/code-health/ratchet.json': '.github/code-health/ratchet.json',
  'templates/ci/code-health/biome.json': '.github/code-health/biome.json',
  'templates/ci/code-health/.jscpd.json': '.github/code-health/.jscpd.json',
  'templates/ci/code-health/tools/package.json': '.github/code-health/tools/package.json',
  'templates/ci/code-health/tools/package-lock.json': '.github/code-health/tools/package-lock.json',
  'templates/ci/diff-coverage/workflow.yml': '.github/workflows/diff-coverage.yml',
  'templates/ci/diff-coverage/rule.mjs': '.github/diff-coverage/rule.mjs',
  'templates/ci/diff-coverage/config.json': '.github/diff-coverage/config.json',
  'templates/ci/diff-coverage/requirements.txt': '.github/diff-coverage/requirements.txt',
};
/** The two workflows, by the status (job) name they report: the names the service reads. */
export const TEMPLATE_WORKFLOWS = {
  [CODE_HEALTH_STATUS]: 'templates/ci/code-health/workflow.yml',
  [DIFF_COVERAGE_STATUS]: 'templates/ci/diff-coverage/workflow.yml',
} as const;
/** The Node scripts the jobs run: Node built-ins only (no dependency to install from the app). */
export const TEMPLATE_SCRIPTS = [
  'templates/ci/code-health/compare.mjs',
  'templates/ci/diff-coverage/rule.mjs',
] as const;
/** The pinned tool manifests, and the `ratchet.json` that names the same versions. */
export const TEMPLATE_TOOLS_MANIFEST = 'templates/ci/code-health/tools/package.json';
export const TEMPLATE_TOOLS_LOCK = 'templates/ci/code-health/tools/package-lock.json';
export const TEMPLATE_RATCHET_CONFIG = 'templates/ci/code-health/ratchet.json';
export const TEMPLATE_REQUIREMENTS = 'templates/ci/diff-coverage/requirements.txt';
/** `ratchet.json` tool id -> the npm package `tools/package.json` pins for it. */
export const RATCHET_TOOL_PACKAGES: Readonly<Record<string, string>> = { biome: '@biomejs/biome', jscpd: 'jscpd' };
/** A template is not prompt text, but it is still bounded (the bundled `compare.mjs` is the largest). */
export const TEMPLATE_FILE_MAX_BYTES = 64 * 1024;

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
