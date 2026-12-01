// Biome adapters (plan-v0.5 3.4 step 2: "Biome (warnings and suppressions)"). Pure parts only:
// the argv, the JSON-reporter parser, the suppression counter. Running them is `run.ts`.
//
// Format recorded from Biome 2.6.9 (`biome lint --reporter=json`, see the fixture
// `fixtures/biome-2.6.9.json`): `{summary: {errors, warnings, infos, skipped,
// diagnosticsNotPrinted, ...}, diagnostics: [{severity, category, location: {path}}], command}`.
// The reporter is marked experimental by Biome, so the parser is strict: any other shape is
// `tool-unparsable`, which is red.
import type { ToolOutcome } from './types.js';

/** Categories that mean the tool itself failed, not the code. */
const TOOL_ERROR_CATEGORY = /^(configuration|internalError|flags|args|io|vcs)(\/|$)/;
/** Rule keys must be plain: they are printed in the job summary. */
const RULE_KEY = /^[A-Za-z0-9_./:@-]{1,128}$/;

/**
 * The argv for one Biome run on `tree` (absolute; also the cwd). `configDir` is the merge base's
 * `.github/code-health/` copy, outside every tree; `--config-path` turns Biome's own config
 * discovery off. Biome resolves `vcs.root` from the config's folder, so the tree is passed as the
 * VCS root: its (overlaid) `.gitignore` and `.ignore` files are the ones read when `ignoreFiles`.
 * Without it (the counts compared, review F3) every file of the tree is linted: a worktree holds
 * tracked files only, so that is every tracked file, wherever an ignore file points.
 */
export function biomeArgs(configDir: string, tree: string, ignoreFiles = false): string[] {
  return [
    'lint',
    `--config-path=${configDir}`,
    `--vcs-root=${tree}`,
    ...(ignoreFiles ? [] : ['--vcs-use-ignore-file=false']),
    '--reporter=json',
    '--max-diagnostics=none',
    '--colors=off',
    '.',
  ];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function nonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

/**
 * Counts per diagnostic category: every lint rule, `parse` (a head that breaks a file's syntax
 * hides that file's warnings, so a parse error is counted like a rule), and any other code
 * category. Plus `summary/skipped`: files Biome skipped. A tool-level category is `tool-error`.
 */
export function parseBiomeJson(stdout: string): ToolOutcome {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return { ok: false, failure: 'tool-unparsable', detail: 'not JSON' };
  }
  if (!isRecord(raw) || !isRecord(raw.summary) || !Array.isArray(raw.diagnostics)) {
    return { ok: false, failure: 'tool-unparsable', detail: 'unexpected shape' };
  }
  const s = raw.summary;
  if (![s.errors, s.warnings, s.infos, s.skipped, s.diagnosticsNotPrinted].every(nonNegInt)) {
    return { ok: false, failure: 'tool-unparsable', detail: 'unexpected summary' };
  }
  // Every diagnostic must be listed, or the per-rule counts are short.
  if (s.diagnosticsNotPrinted !== 0)
    return { ok: false, failure: 'tool-unparsable', detail: 'diagnostics not printed' };
  const counts = new Map<string, number>();
  for (const d of raw.diagnostics) {
    if (!isRecord(d) || typeof d.category !== 'string' || typeof d.severity !== 'string') {
      return { ok: false, failure: 'tool-unparsable', detail: 'unexpected diagnostic' };
    }
    if (TOOL_ERROR_CATEGORY.test(d.category)) return { ok: false, failure: 'tool-error', detail: 'tool diagnostic' };
    const key = RULE_KEY.test(d.category) ? d.category : 'unnamed';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const listed = raw.diagnostics.length;
  if (listed !== (s.errors as number) + (s.warnings as number) + (s.infos as number)) {
    return { ok: false, failure: 'tool-unparsable', detail: 'summary does not match diagnostics' };
  }
  if ((s.skipped as number) > 0) counts.set('summary/skipped', s.skipped as number);
  return { ok: true, counts };
}

// ---- suppressions ----

/** The file types Biome handles; suppressions are counted in every tracked file of these. */
export const BIOME_EXTENSIONS = [
  'js',
  'jsx',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'mts',
  'cts',
  'json',
  'jsonc',
  'css',
  'graphql',
  'gql',
  'html',
  'vue',
  'svelte',
  'astro',
  'grit',
] as const;

export function isBiomeFile(path: string): boolean {
  const dot = path.lastIndexOf('.');
  if (dot < 0 || dot < path.lastIndexOf('/')) return false;
  return (BIOME_EXTENSIONS as readonly string[]).includes(path.slice(dot + 1).toLowerCase());
}

/**
 * `biome-ignore`, `biome-ignore-all` and `biome-ignore-start`, each with its category
 * (`lint/suspicious/noExplicitAny`, `lint`, `format`, with an optional `(value)`). `-end` closes a
 * range and is not counted. Matched anywhere in the text, comment or not: both sides are read the
 * same way, and a suppression Biome honours always matches.
 */
const SUPPRESSION = /biome-ignore(-all|-start|-end)?(?:[ \t]+([^\s:(]+)(?:\([^)\n]*\))?)?/g;

/** Counts per suppressed category, keyed `suppression/<category>` (per rule, so swaps are seen). */
export function countSuppressions(texts: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const text of texts) {
    for (const m of text.matchAll(SUPPRESSION)) {
      if (m[1] === '-end') continue;
      const cat = m[2] && RULE_KEY.test(m[2]) ? m[2] : 'unnamed';
      const key = `suppression/${cat}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** `biome --version` prints `Version: 2.6.9`. */
export function biomeVersionMatches(stdout: string, pinned: string): boolean {
  return stdout.trim() === `Version: ${pinned}`;
}
