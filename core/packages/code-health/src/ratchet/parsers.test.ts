// The ratchet's pure parts: config, adapters' parsers (against recorded real output), the
// suppression counter, the protected-file plan. Plus the import rule of `ratchet/`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { biomeArgs, biomeVersionMatches, countSuppressions, isBiomeFile, parseBiomeJson } from './biome.js';
import { parseRatchetConfig } from './config.js';
import { jscpdArgs, jscpdVersionMatches, parseJscpdReport } from './jscpd.js';
import { isProtected, isStripped, overlayPlan, strippedPaths, type Tree } from './protect.js';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');

describe('parseRatchetConfig', () => {
  it('reads tools, report-only and pins', () => {
    const r = parseRatchetConfig(
      JSON.stringify({
        version: 1,
        tools: [
          { id: 'biome', version: '2.6.9' },
          { id: 'jscpd', reportOnly: true },
        ],
      }),
    );
    expect(r).toEqual({
      ok: true,
      config: {
        version: 1,
        tools: [
          { id: 'biome', reportOnly: false, version: '2.6.9' },
          { id: 'jscpd', reportOnly: true, version: null },
        ],
      },
    });
  });

  it.each([
    ['not JSON', '{'],
    ['unknown key', '{"version":1,"tools":[{"id":"biome"}],"limits":{}}'],
    ['version must be 1', '{"version":2,"tools":[{"id":"biome"}]}'],
    ['tools must be a list', '{"version":1,"tools":{}}'],
    ['unknown tool', '{"version":1,"tools":[{"id":"eslint"}]}'],
    ['duplicate tool', '{"version":1,"tools":[{"id":"biome"},{"id":"biome"}]}'],
    ['bad tool entry', '{"version":1,"tools":[{"id":"biome","exempt":["src"]}]}'],
    ['reportOnly must be true or false', '{"version":1,"tools":[{"id":"biome","reportOnly":"yes"}]}'],
    ['bad version', '{"version":1,"tools":[{"id":"biome","version":"^2"}]}'],
    ['no tool', '{"version":1,"tools":[]}'],
  ])('refuses: %s', (detail, text) => {
    expect(parseRatchetConfig(text)).toEqual({ ok: false, detail });
  });
});

describe('Biome adapter', () => {
  it('parses the recorded Biome 2.6.9 output per rule, parse errors included', () => {
    const r = parseBiomeJson(fixture('biome-2.6.9.json'));
    expect(r.ok && Object.fromEntries(r.counts)).toEqual({
      'lint/suspicious/noDebugger': 2,
      'lint/suspicious/noExplicitAny': 1,
      'lint/complexity/noExcessiveCognitiveComplexity': 1,
      'lint/style/useConst': 1,
      'lint/correctness/noUnusedVariables': 2,
      parse: 3,
    });
  });

  const base = () => JSON.parse(fixture('biome-2.6.9.json')) as Record<string, Record<string, unknown> & unknown[]>;

  it.each([
    ['not JSON', () => 'lint ━━ Some errors were emitted', 'tool-unparsable'],
    ['no diagnostics', () => JSON.stringify({ summary: base().summary }), 'tool-unparsable'],
    [
      'diagnostics not printed',
      () => JSON.stringify({ ...base(), summary: { ...base().summary, diagnosticsNotPrinted: 4 } }),
      'tool-unparsable',
    ],
    [
      'summary that does not add up',
      () => JSON.stringify({ ...base(), summary: { ...base().summary, warnings: 99 } }),
      'tool-unparsable',
    ],
    [
      'a tool-level diagnostic',
      () =>
        JSON.stringify({
          summary: { errors: 1, warnings: 0, infos: 0, skipped: 0, diagnosticsNotPrinted: 0 },
          diagnostics: [{ severity: 'error', category: 'configuration' }],
        }),
      'tool-error',
    ],
    [
      'an internal error',
      () =>
        JSON.stringify({
          summary: { errors: 1, warnings: 0, infos: 0, skipped: 0, diagnosticsNotPrinted: 0 },
          diagnostics: [{ severity: 'error', category: 'internalError/fs' }],
        }),
      'tool-error',
    ],
  ])('fails closed on %s', (_n, make, failure) => {
    const r = parseBiomeJson(make());
    expect(r.ok).toBe(false);
    expect(!r.ok && r.failure).toBe(failure);
  });

  it('counts skipped files, and an unprintable category under one key', () => {
    const r = parseBiomeJson(
      JSON.stringify({
        summary: { errors: 0, warnings: 1, infos: 0, skipped: 2, diagnosticsNotPrinted: 0 },
        diagnostics: [{ severity: 'warning', category: 'lint/x|y`z' }],
      }),
    );
    expect(r.ok && Object.fromEntries(r.counts)).toEqual({ unnamed: 1, 'summary/skipped': 2 });
  });

  it('argv: explicit config, the tree as VCS root, every diagnostic, JSON', () => {
    expect(biomeArgs('/w/config', '/w/head')).toEqual([
      'lint',
      '--config-path=/w/config',
      '--vcs-root=/w/head',
      '--vcs-use-ignore-file=false', // review F3: every tracked file counts
      '--reporter=json',
      '--max-diagnostics=none',
      '--colors=off',
      '.',
    ]);
    // Only the hide check of the head's own ignore files honours them.
    expect(biomeArgs('/w/config', '/w/head', true)).not.toContain('--vcs-use-ignore-file=false');
    expect(biomeVersionMatches('Version: 2.6.9\n', '2.6.9')).toBe(true);
    expect(biomeVersionMatches('Version: 2.6.90\n', '2.6.9')).toBe(false);
  });

  it('counts suppressions per category; -end and prose without a category count apart', () => {
    const counts = countSuppressions([
      '// biome-ignore lint/suspicious/noExplicitAny: legacy\nconst a: any = 1;\n',
      '/* biome-ignore lint/suspicious/noExplicitAny: x */ {/** biome-ignore-all lint: generated */}',
      '// biome-ignore-start lint/style/useConst: a\n// biome-ignore-end lint/style/useConst: a\n',
      '// biome-ignore lint/style/useNamingConvention(foo): x\n// biome-ignore format: table',
      'biome-ignore',
    ]);
    expect(Object.fromEntries(counts)).toEqual({
      'suppression/lint/suspicious/noExplicitAny': 2,
      'suppression/lint': 1,
      'suppression/lint/style/useConst': 1,
      'suppression/lint/style/useNamingConvention': 1,
      'suppression/format': 1,
      'suppression/unnamed': 1,
    });
  });

  it('suppressions are read in the file types Biome handles', () => {
    expect(['a.ts', 'b/c.TSX', 'd.json', 'e.vue', 'f.css'].every(isBiomeFile)).toBe(true);
    expect(['a.md', 'Makefile', 'x.ts/README', 'a.tsx.bak'].some(isBiomeFile)).toBe(false);
  });
});

describe('jscpd adapter', () => {
  it('parses the recorded jscpd 5.4.3 report per format', () => {
    const r = parseJscpdReport(fixture('jscpd-5.4.3.json'));
    expect(r.ok && Object.fromEntries(r.counts)).toEqual({ 'clones/typescript': 1 });
  });

  it.each([
    ['not JSON', '{'],
    ['no statistics', '{"duplicates":[]}'],
    [
      'formats that do not add up',
      '{"duplicates":[],"statistics":{"formats":{"ts":{"clones":1}},"total":{"clones":2}}}',
    ],
    ['a bad format name', '{"duplicates":[],"statistics":{"formats":{"T S":{"clones":1}},"total":{"clones":1}}}'],
    ['a negative count', '{"duplicates":[],"statistics":{"formats":{"ts":{"clones":-1}},"total":{"clones":-1}}}'],
  ])('fails closed on %s', (_n, text) => {
    const r = parseJscpdReport(text);
    expect(!r.ok && r.failure).toBe('tool-unparsable');
  });

  it('argv: explicit config and output, JSON; never the semantic mode', () => {
    const args = jscpdArgs('/w/config/.jscpd.json', '/w/out');
    expect(args).toEqual([
      '--config',
      '/w/config/.jscpd.json',
      '--reporters',
      'json',
      '--output',
      '/w/out',
      '--no-colors',
      '--no-gitignore', // review F3: every tracked file counts
      '.',
    ]);
    expect(jscpdArgs('/w/c.json', '/w/out', true)).not.toContain('--no-gitignore');
    expect(args.some((a) => a.includes('semantic'))).toBe(false);
    expect(jscpdVersionMatches('jscpd 5.4.3\n', '5.4.3')).toBe(true);
  });
});

describe('protected and stripped files', () => {
  const t = (o: Record<string, string>): Tree =>
    new Map(Object.entries(o).map(([p, oid]) => [p, { mode: oid === 'link' ? '120000' : '100644', oid }]));

  it('classifies', () => {
    expect(['biome.json', 'a/b/biome.jsonc', '.jscpd.json', '.github/code-health/x.json'].every(isStripped)).toBe(true);
    expect(['.gitignore', 'a/.gitignore', 'a/.ignore', 'package.json', 'pkg/package.json'].every(isProtected)).toBe(
      true,
    );
    expect(['src/a.ts', '.github/workflows/x.yml', 'gitignore'].some((p) => isStripped(p) || isProtected(p))).toBe(
      false,
    );
    expect(strippedPaths(t({ 'biome.json': '1', 'src/a.ts': '2', '.github/code-health/ratchet.json': '3' }))).toEqual([
      '.github/code-health/ratchet.json',
      'biome.json',
    ]);
  });

  it('restores changed or deleted protected files, removes added ones, leaves the rest', () => {
    const base = t({ '.gitignore': 'g1', 'package.json': 'p1', 'a/.gitignore': 'n1', 'src/x.ts': 'x1' });
    const head = t({ '.gitignore': 'g2', 'package.json': 'p1', 'b/.ignore': 'i1', 'src/x.ts': 'x2' });
    expect(overlayPlan(base, head)).toEqual({
      restore: ['.gitignore', 'a/.gitignore'],
      remove: ['b/.ignore'],
      unsafe: [],
    });
    expect(overlayPlan(base, base)).toEqual({ restore: [], remove: [], unsafe: [] });
  });

  it('a restore under a path the head made a file or symlink is unsafe', () => {
    const base = t({ 'sub/.gitignore': 'g', 'sub/x.ts': 'x' });
    expect(overlayPlan(base, t({ sub: 'link' })).unsafe).toEqual(['sub/.gitignore']);
    expect(overlayPlan(base, t({ sub: 'file' })).unsafe).toEqual(['sub/.gitignore']);
  });
});

describe('ratchet/ imports Node built-ins and its own files only (it is bundled as compare.mjs)', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  it.each(files)('%s', (f) => {
    const text = readFileSync(join(dir, f), 'utf8');
    const specs = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
    expect(specs.filter((s) => !s.startsWith('node:') && !s.startsWith('./'))).toEqual([]);
  });
});
