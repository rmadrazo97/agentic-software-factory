// O1 read and O2 parse fixtures: valid inputs parse; invalid inputs give the diagnostics §6.1 and §6.10 name.
import { describe, expect, it } from 'vitest';
import type { OfsCode } from './diagnostics.js';
import { parseTree } from './parse.js';
import { type MemoryEntry, memoryTreeFs, readTree } from './read.js';
import { baseSpec, parsedOf, specFiles } from './testing/tree.js';

const FACTORY = 'schemaVersion: "0.1"\nname: demo\nworkerDefaults:\n  model: m\n';
const WORKER = '---\nworkerRole: foreman\n---\nLead.\n';

function parse(files: Record<string, MemoryEntry>, strictness: 'ofs' | 'asf' = 'ofs', limits = {}) {
  const read = readTree(memoryTreeFs(files), strictness, {
    maxFiles: 1000,
    maxTotalBytes: 4 * 1024 * 1024,
    maxFileBytes: 256 * 1024,
    ...limits,
  });
  const parsed = parseTree(read, strictness);
  return { tree: parsed.tree, read, diagnostics: [...read.diagnostics, ...parsed.diagnostics] };
}

describe('O2 parse: valid inputs', () => {
  it('parses the base tree with no diagnostics and path-derived identities', () => {
    const { tree, diagnostics } = parsedOf(specFiles(baseSpec()));
    expect(diagnostics).toEqual([]);
    expect([...tree.workers.keys()].sort()).toEqual(['dev', 'lead']);
    expect([...tree.automations.keys()]).toEqual(['nightly']);
    expect([...tree.runners.keys()]).toEqual(['linux']);
    expect([...tree.webhooks.keys()]).toEqual(['alerts']);
    expect(tree.factory?.value.schemaVersion).toBe('0.1');
  });

  it('keeps the Markdown body raw and normalises CRLF and the BOM', () => {
    const { tree, diagnostics } = parse({
      'factory.yaml': `\uFEFF${FACTORY.replace(/\n/g, '\r\n')}`,
      'workers/lead/worker.md': '---\r\nworkerRole: foreman\r\n---\r\n# Lead\r\n\r\n  keep *this*\r\n',
    });
    expect(diagnostics).toEqual([]);
    expect(tree.factory?.value.name).toBe('demo');
    expect(tree.workers.get('lead')?.body).toBe('# Lead\n\n  keep *this*\n');
  });

  it('reads empty frontmatter as {}', () => {
    const { tree, diagnostics } = parse({ 'factory.yaml': FACTORY, 'workers/a/worker.md': '---\n---\nBody\n' });
    expect(diagnostics).toEqual([]);
    expect(tree.workers.get('a')?.value).toEqual({});
  });

  it('matches paths with exact case and ignores files outside the layout', () => {
    const { tree, read } = parse({
      'factory.yaml': FACTORY,
      'Workers/x/worker.md': WORKER,
      'workers/a/Worker.md': WORKER,
      'README.md': 'not read\n',
      'notes/x.yaml': 'a: 1\n',
    });
    expect(tree.workers.size).toBe(0);
    expect([...read.files.keys()].sort()).toEqual(['factory.yaml', 'workers/a/Worker.md']);
  });

  it('resolves anchors and aliases under strictness ofs', () => {
    const { tree, diagnostics } = parse({
      'factory.yaml': 'schemaVersion: "0.1"\nname: &n demo\nworkerDefaults:\n  model: *n\n',
    });
    expect(diagnostics).toEqual([]);
    expect(tree.factory?.value.workerDefaults).toEqual({ model: 'demo' });
  });
});

interface Bad {
  readonly name: string;
  readonly files: Record<string, MemoryEntry>;
  readonly strictness?: 'ofs' | 'asf';
  readonly limits?: Record<string, number>;
  readonly code: OfsCode;
  readonly severity: 'error' | 'warning';
  readonly line?: number | null;
}

const BAD: Bad[] = [
  {
    name: 'a duplicate key',
    files: { 'factory.yaml': `${FACTORY}name: again\n` },
    code: 'duplicate-key',
    severity: 'error',
    line: 5,
  },
  {
    name: 'a duplicate key in frontmatter',
    files: { 'factory.yaml': FACTORY, 'workers/a/worker.md': '---\nworkerRole: foreman\nworkerRole: custom\n---\n' },
    code: 'duplicate-key',
    severity: 'error',
    line: 3,
  },
  {
    name: 'a non-string mapping key',
    files: { 'factory.yaml': `${FACTORY}1: one\n` },
    code: 'non-string-key',
    severity: 'error',
    line: 5,
  },
  {
    name: 'schemaVersion: 0.1 unquoted (a float)',
    files: { 'factory.yaml': 'schemaVersion: 0.1\nname: demo\n' },
    code: 'unquoted-version',
    severity: 'error',
    line: 1,
  },
  {
    name: 'a Markdown resource whose first line is not ---',
    files: { 'factory.yaml': FACTORY, 'workers/a/worker.md': 'workerRole: foreman\n---\n' },
    code: 'bad-frontmatter',
    severity: 'error',
  },
  {
    name: 'a fence with trailing spaces',
    files: { 'factory.yaml': FACTORY, 'workers/a/worker.md': '--- \nworkerRole: foreman\n---\n' },
    code: 'bad-frontmatter',
    severity: 'error',
  },
  {
    name: 'frontmatter with no closing ---',
    files: { 'factory.yaml': FACTORY, 'automations/a/automation.md': '---\nworker: a\n' },
    code: 'bad-frontmatter',
    severity: 'error',
  },
  {
    name: 'frontmatter that is not a mapping',
    files: { 'factory.yaml': FACTORY, 'workers/a/worker.md': '---\n- a\n- b\n---\n' },
    code: 'bad-frontmatter',
    severity: 'error',
  },
  {
    name: 'a YAML file that is not one mapping',
    files: { 'factory.yaml': FACTORY, 'runners/r.yaml': '- a\n' },
    code: 'yaml-syntax',
    severity: 'error',
  },
  {
    name: 'two YAML documents',
    files: { 'factory.yaml': `${FACTORY}---\nname: two\n` },
    code: 'yaml-syntax',
    severity: 'error',
  },
  {
    name: 'broken YAML',
    files: { 'factory.yaml': 'name: [unclosed\n' },
    code: 'yaml-syntax',
    severity: 'error',
  },
  {
    name: 'bytes that are not UTF-8',
    files: { 'factory.yaml': new Uint8Array([0x6e, 0x3a, 0x20, 0xff, 0x0a]) },
    code: 'bad-encoding',
    severity: 'error',
  },
  {
    name: 'no factory.yaml',
    files: { 'workers/a/worker.md': WORKER },
    code: 'missing-resource-file',
    severity: 'error',
  },
  {
    name: 'a symlinked factory.yaml under strictness ofs (skipped, so missing)',
    files: { 'factory.yaml': { symlink: '/tmp/other/factory.yaml' } },
    code: 'missing-resource-file',
    severity: 'error',
  },
  {
    name: 'a non-UTF-8 Markdown file under skills/ (a text resource)',
    files: { 'factory.yaml': FACTORY, 'skills/s/SKILL.md': new Uint8Array([0xff, 0x0a]) },
    code: 'bad-encoding',
    severity: 'error',
  },
  {
    name: 'a binary asset under skills/ under strictness asf (refused)',
    files: { 'factory.yaml': FACTORY, 'skills/s/logo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]) },
    strictness: 'asf',
    code: 'bad-encoding',
    severity: 'error',
  },
  {
    name: 'an anchor under strictness asf',
    files: { 'factory.yaml': 'schemaVersion: "0.1"\nname: &n demo\n' },
    strictness: 'asf',
    code: 'yaml-anchor-refused',
    severity: 'error',
    line: 2,
  },
  {
    name: 'an alias under strictness asf',
    files: { 'factory.yaml': 'schemaVersion: "0.1"\nname: demo\ndescription: *n\n' },
    strictness: 'asf',
    code: 'yaml-anchor-refused',
    severity: 'error',
    line: 3,
  },
  {
    name: 'an explicit tag under strictness asf',
    files: { 'factory.yaml': 'schemaVersion: "0.1"\nname: !!str demo\n' },
    strictness: 'asf',
    code: 'yaml-tag-refused',
    severity: 'error',
  },
  {
    name: 'a symlink under strictness ofs (skipped)',
    files: { 'factory.yaml': FACTORY, 'stages/a.md': { symlink: '/etc/passwd' } },
    code: 'symlink-skipped',
    severity: 'warning',
  },
  {
    name: 'a symlink under strictness asf (refused)',
    files: { 'factory.yaml': FACTORY, 'stages/a.md': { symlink: '/etc/passwd' } },
    strictness: 'asf',
    code: 'symlink-refused',
    severity: 'error',
  },
  {
    name: 'a gitlink under strictness asf',
    files: { 'factory.yaml': FACTORY, 'skills/vendor': { gitlink: true } },
    strictness: 'asf',
    code: 'gitlink-refused',
    severity: 'error',
  },
  {
    name: 'a hidden character under strictness ofs (warning)',
    files: { 'factory.yaml': `${FACTORY}description: "a\u200Bb"\n` },
    code: 'hidden-character',
    severity: 'warning',
    line: 5,
  },
  {
    name: 'a bidi control under strictness asf (error)',
    files: { 'factory.yaml': `${FACTORY}description: "a\u202Eb"\n` },
    strictness: 'asf',
    code: 'hidden-character',
    severity: 'error',
  },
  {
    name: 'a file over the per-file limit under strictness asf',
    files: { 'factory.yaml': FACTORY, 'stages/big.md': 'x'.repeat(64) },
    strictness: 'asf',
    limits: { maxFileBytes: 63 },
    code: 'file-too-large',
    severity: 'error',
  },
  {
    name: 'a file over the per-file limit under strictness ofs (warning)',
    files: { 'factory.yaml': FACTORY, 'stages/big.md': 'x'.repeat(64) },
    limits: { maxFileBytes: 63 },
    code: 'file-too-large',
    severity: 'warning',
  },
  {
    name: 'too many files',
    files: { 'factory.yaml': FACTORY, 'stages/a.md': 'a', 'stages/b.md': 'b' },
    strictness: 'asf',
    limits: { maxFiles: 2 },
    code: 'tree-too-large',
    severity: 'error',
  },
  {
    name: 'too many bytes in total',
    files: { 'factory.yaml': FACTORY, 'stages/a.md': 'a'.repeat(100) },
    limits: { maxTotalBytes: 100 },
    code: 'tree-too-large',
    severity: 'warning',
  },
];

describe('O1/O2: invalid inputs give the named diagnostics', () => {
  it.each(BAD)('$name → $code', ({ files, strictness, limits, code, severity, line }) => {
    const { diagnostics } = parse(files, strictness, limits);
    const hit = diagnostics.find((d) => d.code === code);
    expect(hit, JSON.stringify(diagnostics)).toBeDefined();
    expect(hit?.severity).toBe(severity);
    if (line !== undefined) expect(hit?.line).toBe(line);
  });

  it('skips a binary asset under skills/ with a warning under strictness ofs', () => {
    // The PNG signature: 0x89 is not valid UTF-8.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const { read, diagnostics } = parse({
      'factory.yaml': FACTORY,
      'skills/s/SKILL.md': '---\nname: s\ndescription: d\n---\nDo it.\n',
      'skills/s/assets/logo.png': png,
    });
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ code: 'bad-encoding', severity: 'warning', file: 'skills/s/assets/logo.png' }),
    );
    expect(read.files.has('skills/s/assets/logo.png')).toBe(false);
    expect(read.files.has('skills/s/SKILL.md')).toBe(true);
  });

  it('never follows a symlink', () => {
    const fs = memoryTreeFs({ 'factory.yaml': FACTORY, 'stages/a.md': { symlink: '/etc/passwd' } });
    const reads: string[] = [];
    readTree(
      {
        list: (d) => fs.list(d),
        read: (f) => {
          reads.push(f);
          return fs.read(f);
        },
      },
      'ofs',
      {
        maxFiles: 10,
        maxTotalBytes: 10_000,
        maxFileBytes: 10_000,
      },
    );
    expect(reads).toEqual(['factory.yaml']);
  });
});
