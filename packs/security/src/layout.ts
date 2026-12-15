// The security pack's file layout (plan-v1.x SEC: `packs/security/{skills,agents}/**`, the
// sensor template). Every file the pack ships is listed here; any other file is refused by the
// lint (`unknown-file`), so nothing rides along unreviewed.

export const PACK_NAME = 'security';
export const PACK_MANIFEST = 'pack.yaml';

/** Agent cards: `agents/<name>.md`. Each holds `raise` as its only tool. */
export const AGENTS = ['script-triage', 'scanner', 'log-triage'] as const;
export type AgentName = (typeof AGENTS)[number];
export const agentFile = (n: AgentName): string => `agents/${n}.md`;
/** The only tool a security agent may name (`RAISE_TOOL`; a pack can only shrink the tool list, inv-25). */
export const AGENT_TOOLS = ['raise'] as const;
export const AGENT_CARD_MAX_LINES = 40;

export const SKILLS = ['scan', 'script-triage', 'script-audit', 'log-triage'] as const;
export type SkillName = (typeof SKILLS)[number];
export const skillFile = (n: SkillName): string => `skills/${n}/SKILL.md`;

/** The sensor template (security README: a CI sensor template a person commits). */
export const TEMPLATE_DIR = 'templates/ci/script-monitor';
export const TEMPLATE_FILES = {
  workflow: `${TEMPLATE_DIR}/workflow.yml`,
  monitor: `${TEMPLATE_DIR}/monitor.mjs`,
  inventory: `${TEMPLATE_DIR}/inventory.json`,
} as const;

/** Golden cases of the triage skill: `golden/script-triage/<case>/{input,output}.json`. */
export const GOLDEN_DIR = 'golden/script-triage';
export const GOLDEN_MIN_CASES = 8;

/**
 * v0.8 agentic defence (VS-2): golden cases of the `log-triage` skill,
 * `golden/log-triage/<case>/{input.json,rules.yaml,output.json}`; `rules.yaml` is the app's
 * `LOG_RULES_PATH` as the run would read it, hostile cases included.
 */
export const LOG_GOLDEN_DIR = 'golden/log-triage';
export const LOG_GOLDEN_MIN_CASES = 5;
/** Where an app keeps its log-watch rules (VS-5's kit); `.github/**` is always-human. */
export const LOG_RULES_PATH = '.github/log-watch/rules.yaml';

/** Folders and files that may exist in the pack. `policies/` is absent on purpose (inv-X-3). */
export const PACK_TOP_LEVEL = [
  'pack.yaml',
  'package.json',
  'tsconfig.json',
  'agents',
  'skills',
  'templates',
  // plan-ofs WP3, WP4: the pack's OFS fragments and assets, built by `build:ofs` (pack-core).
  'ofs',
  'x-asf',
  'golden',
  'scripts',
  'src',
  'dist',
  'node_modules',
] as const;

/**
 * Text files a run or a person reads as prompt text: the role cards and the skills. Kept small,
 * like the core pack's (`PACK_TEXT_MAX_BYTES`).
 */
export const TEXT_FILE_MAX_BYTES = 16 * 1024;

/** The core pack's lists (packs/core/src/layout.ts), restated: pack-core does not export them. */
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
export const FORGE_VENDOR_NAMES = ['github', 'gitlab', 'bitbucket', 'gitea', 'forgejo'] as const;
export const PLACEHOLDER_MARKERS = ['{{', '${', 'TODO', 'TBD', 'FIXME', 'XXX'] as const;

/**
 * The forge paths pack text may name: the monitor's folder and the log-watch folder, which the
 * design fixes. They are paths a triage run reads, not a vendor claim.
 */
export const ALLOWED_FORGE_PATHS = ['.github/script-monitor/', '.github/log-watch/'] as const;

/** Words a triage raise about a critical script must not hold: no removal is proposed (SEC-3). */
export const REMOVAL_WORDS = /\b(remov|delet|quarantin|block|disabl|uninstall|strip|take it off|turn it off)\w*/i;
