// jscpd adapter (code health §1 "New clones"; plan-v0.5 3.4 step 2). Pure parts only.
//
// Format recorded from jscpd 5.4.3 (MIT), `--reporters json --output <dir>` writes
// `<dir>/jscpd-report.json` (fixture `fixtures/jscpd-5.4.3.json`): `{duplicates: [...],
// statistics: {formats: {<format>: {clones, ...}}, total: {clones, ...}}}`. Counted per format
// (`clones/<format>`), so clones moved from one language to another are seen.
// The semantic mode embeds code locally or through an API (code health §1); it is never passed.
import type { ToolOutcome } from './types.js';

export const JSCPD_REPORT = 'jscpd-report.json';

const FORMAT = /^[a-z0-9_+#.-]{1,64}$/;

/**
 * Without `ignoreFiles` (the counts compared, review F3) `--no-gitignore` overrides the config's
 * `gitignore`, so tracked files under ignored paths count. The config's own `ignore` list (the
 * owner's, always-human, from the merge base) stays.
 */
export function jscpdArgs(configFile: string, outDir: string, ignoreFiles = false): string[] {
  return [
    '--config',
    configFile,
    '--reporters',
    'json',
    '--output',
    outDir,
    '--no-colors',
    ...(ignoreFiles ? [] : ['--no-gitignore']),
    '.',
  ];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function nonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

export function parseJscpdReport(text: string): ToolOutcome {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, failure: 'tool-unparsable', detail: 'not JSON' };
  }
  if (!isRecord(raw) || !isRecord(raw.statistics) || !Array.isArray(raw.duplicates)) {
    return { ok: false, failure: 'tool-unparsable', detail: 'unexpected shape' };
  }
  const { formats, total } = raw.statistics;
  if (!isRecord(formats) || !isRecord(total) || !nonNegInt(total.clones)) {
    return { ok: false, failure: 'tool-unparsable', detail: 'unexpected statistics' };
  }
  const counts = new Map<string, number>();
  let sum = 0;
  for (const [format, stats] of Object.entries(formats)) {
    if (!FORMAT.test(format) || !isRecord(stats) || !nonNegInt(stats.clones)) {
      return { ok: false, failure: 'tool-unparsable', detail: 'unexpected format entry' };
    }
    sum += stats.clones;
    if (stats.clones > 0) counts.set(`clones/${format}`, stats.clones);
  }
  if (sum !== total.clones) return { ok: false, failure: 'tool-unparsable', detail: 'formats do not add up' };
  return { ok: true, counts };
}

/** `jscpd --version` prints `jscpd 5.4.3`. */
export function jscpdVersionMatches(stdout: string, pinned: string): boolean {
  return stdout.trim() === `jscpd ${pinned}`;
}
