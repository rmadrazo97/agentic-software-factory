// Where each part of the pack lives, and the fixed lists the lint checks it against. The lists
// pin the design (docs/new-product/README.md) so that text drifting from it fails the lint.

export const PACK_NAME = 'new-product';
export const PACK_API = 'asf.dev/v1alpha1';
export const PACK_MANIFEST = 'pack.yaml';
export const PACKAGE_MANIFEST = 'package.json';

/** The one skill. Its full name is `<pack alias>:<skill>`, and the alias must equal the pack name. */
export const SKILL_NAME = 'new-product';
export const SKILLS_DIR = 'skills';
export const SKILL_DIR = `${SKILLS_DIR}/${SKILL_NAME}`;
/** Paths below are relative to `SKILL_DIR`, as the skill text names them. */
export const SKILL_FILE = 'SKILL.md';
export const CHECKLIST_FILES = { baseline: 'checklists/baseline.md', 'go-live': 'checklists/go-live.md' } as const;
export type ChecklistName = keyof typeof CHECKLIST_FILES;
export const TEMPLATE_FILES = { pitch: 'templates/pitch.md', handover: 'templates/HANDOVER.md' } as const;
export type TemplateName = keyof typeof TEMPLATE_FILES;
export const REFERENCE_DIR = 'references';
/** `references/stack-<id>.md`; the id is the first word of the pitch's `Stack` line. */
export const REFERENCE_FILE = /^stack-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
/** What the skill tells the agent to load: the one place the stack is chosen. */
export const REFERENCE_PATTERN_TEXT = 'references/stack-<id>.md';

/** Paths and names `SKILL.md` must mention, so no shipped part is unreachable from the skill. */
export const SKILL_MUST_NAME = [
  ...Object.values(CHECKLIST_FILES),
  ...Object.values(TEMPLATE_FILES),
  REFERENCE_PATTERN_TEXT,
  'pitch.md',
  'HANDOVER.md',
  'AGENTS.md',
  'noindex',
  'off-list',
] as const;

/** Each stack reference's `##` sections, so a replacement reference covers the same ground. */
export const REFERENCE_SECTIONS = [
  'Fit',
  'Scaffold',
  'Platform',
  'Previews',
  'Skeleton',
  'Baseline notes',
  'Rollback and restore',
  'Vendor knowledge',
] as const;

/** Terms each checklist must hold (case-insensitive): the design's items, so none is dropped. */
export const CHECKLIST_TERMS: Readonly<Record<ChecklistName, readonly string[]>> = {
  baseline: [
    'commit SHA',
    '`permissions` block',
    'Dependabot',
    'licence check',
    'secret scanning',
    'CodeQL',
    'error tracking',
    'dataCollection',
    'test error',
    'health check',
    'JSON',
    'OpenTelemetry',
    'pg_dump',
    'ASVS Level 1',
    '28 auth',
    'about 40%',
    'headers',
    'server-side authorisation',
    'uploads',
    'ASVS excludes backups',
    'HANDOVER.md',
  ],
  'go-live': [
    'go-live checklist',
    'live keys',
    'secret store',
    'spend caps',
    'domain',
    'DNS',
    'paid plan',
    'restore to a new instance',
    'no keys in code',
    'idempotent',
    'API version',
    'access gate',
    'noindex',
    'founder signs off',
  ],
};
/** Go-live items say who does them: a person, or a run that only checks. */
export const GO_LIVE_ACTORS = ['(person)', '(run)'] as const;

export const HANDOVER_SECTIONS = [
  'Accounts and owners',
  'Plans and prices',
  'Deploy',
  'Rollback and restore',
  'Exit',
  'Open items',
] as const;

export const GOLDEN_DIR = 'golden';
export const GOLDEN_PITCH_DIR = `${GOLDEN_DIR}/pitch`;

/** Agent Skills limits (`SKILL.md` frontmatter). */
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;
/** No pack text file may be larger. */
export const TEXT_FILE_MAX_BYTES = 16 * 1024;

/** Model, harness and model-vendor names (ADR-0002): banned from every pack text file. */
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
/** Forge vendors: banned from `SKILL.md`, which must work on any forge. */
export const FORGE_VENDOR_NAMES = ['github', 'gitlab', 'bitbucket', 'gitea', 'forgejo'] as const;

/**
 * NPR-1 (decision 29): `SKILL.md` names no framework, language, database, platform or bought
 * service; the stack lives in one replaceable reference file. Matched case-insensitively.
 */
export const STACK_NAMES = [
  'next.js',
  'nextjs',
  'nuxt',
  'vue',
  'svelte',
  'sveltekit',
  'django',
  'fastapi',
  'laravel',
  'nestjs',
  'typescript',
  'javascript',
  'node.js',
  'nodejs',
  'golang',
  'php',
  'postgres',
  'postgresql',
  'mysql',
  'mariadb',
  'mongodb',
  'sqlite',
  'redis',
  'prisma',
  'drizzle',
  'vercel',
  'netlify',
  'heroku',
  'fly.io',
  'flyctl',
  'render.com',
  'render.yaml',
  'aws',
  'azure',
  'gcp',
  'cloudflare',
  'supabase',
  'firebase',
  'planetscale',
  'digitalocean',
  'stripe',
  'auth0',
  'sentry',
  'posthog',
  'datadog',
  'dependabot',
  'docker',
  'dockerfile',
  'kubernetes',
  'playwright',
  'vitest',
  'tailwind',
  'pnpm',
  'npm',
] as const;
/** Names that are also ordinary words ("react", "rails", "render"): matched only as written. */
export const STACK_NAMES_CASED = [
  'React',
  'Remix',
  'Angular',
  'Astro',
  'Rails',
  'Ruby',
  'Python',
  'Flask',
  'Express',
  'Spring',
  'Phoenix',
  'Deno',
  'Bun',
  'Jest',
  'Render',
  'Fly',
  'Neon',
  'Railway',
  'Clerk',
] as const;

/** Text that marks an unfinished file or a substitution engine. Template prompts use `<...>`. */
export const PLACEHOLDER_MARKERS = ['{{', '${', 'TODO', 'TBD', 'FIXME', 'XXX'] as const;
