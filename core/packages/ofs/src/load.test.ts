// loadOfsTree: the API shape, the layer order, the read-only fs, the Warp v1alpha1 refusals and the
// schema layer's Ajv registration (against stand-in schemas in a temp folder; the vendored upstream
// schemas are checked by vendor.test.ts).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { loadOfsTree, nodeTreeFs, type ReadonlyTreeFs } from './index.js';
import { type MemoryEntry, memoryTreeFs } from './read.js';
import { checkSchemas, OFS_SCHEMA_FILES } from './schema.js';
import { baseSpec, parsedOf, specFiles } from './testing/tree.js';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
const OPTS = { strictness: 'ofs', defaultHarnessType: 'claude-code' } as const;

describe('loadOfsTree(fs, {strictness, defaultHarnessType, limits})', () => {
  it('returns tree, resolved and diagnostics', () => {
    const r = loadOfsTree(memoryTreeFs(specFiles(baseSpec())), { ...OPTS, limits: { maxFiles: 50 } });
    expect(Object.keys(r).sort()).toEqual(['diagnostics', 'resolved', 'tree']);
    expect(r.tree?.workers.has('lead')).toBe(true);
    expect(Array.isArray(r.diagnostics)).toBe(true);
  });

  it('reads only through the fs it is given', () => {
    const inner = memoryTreeFs(specFiles(baseSpec()));
    const calls: string[] = [];
    const fs: ReadonlyTreeFs = {
      list: (d) => {
        calls.push(`list:${d}`);
        return inner.list(d);
      },
      read: (f) => {
        calls.push(`read:${f}`);
        return inner.read(f);
      },
    };
    const r = loadOfsTree(fs, OPTS);
    expect(calls).toContain('list:');
    expect(calls).toContain('read:factory.yaml');
    // Every file in the tree came through `read`.
    for (const file of r.tree?.files.keys() ?? []) expect(calls).toContain(`read:${file}`);
  });

  it('stops after a layer with an error: a parse error gives no schema diagnostics and no resolution', () => {
    const r = loadOfsTree(memoryTreeFs({ 'factory.yaml': 'schemaVersion: 0.1\nname: x\n' }), OPTS);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['unquoted-version']);
    expect(r.resolved).toBeNull();
  });

  it("strictness 'ofs': a symlinked factory.yaml counts as missing, and nothing resolves", () => {
    const files = specFiles(baseSpec());
    files['factory.yaml'] = { symlink: 'elsewhere/factory.yaml' };
    const r = loadOfsTree(memoryTreeFs(files), OPTS);
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'missing-resource-file', severity: 'error', file: 'factory.yaml' }),
    );
    expect(r.resolved).toBeNull();
  });

  it("strictness 'ofs': a binary asset in a skill folder is skipped with a warning, and the tree resolves", () => {
    const files = specFiles(baseSpec());
    files['skills/diagram/SKILL.md'] = '---\nname: diagram\ndescription: Draws.\n---\nDraw it.\n';
    files['skills/diagram/assets/example.png'] = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const r = loadOfsTree(memoryTreeFs(files), OPTS);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.diagnostics.map((d) => [d.code, d.severity])).toEqual([['bad-encoding', 'warning']]);
    expect(r.resolved).not.toBeNull();
  });

  describe('prompt.file outside stages/ is read on demand through the fs (SPEC §5.3)', () => {
    const withPrompt = (file: string, extra: Record<string, MemoryEntry>) => {
      const spec = baseSpec();
      const stages = (spec.factory.blueprint as { stages: Record<string, Record<string, unknown>> }).stages;
      (stages.build as Record<string, unknown>).prompt = { file };
      return loadOfsTree(memoryTreeFs({ ...specFiles(spec), ...extra }), OPTS);
    };
    const codes = (r: ReturnType<typeof loadOfsTree>) =>
      r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

    it('accepts a file in prompts/', () => {
      const r = withPrompt('prompts/build.md', { 'prompts/build.md': 'Build it.\n' });
      expect(codes(r)).toEqual([]);
      expect(r.resolved).not.toBeNull();
    });
    it('refuses a path outside the root', () => {
      expect(codes(withPrompt('../prompts/build.md', {}))).toEqual(['prompt-file-outside-root']);
    });
    it('refuses a symlink', () => {
      expect(codes(withPrompt('prompts/build.md', { 'prompts/build.md': { symlink: '/etc/passwd' } }))).toEqual([
        'prompt-file-outside-root',
      ]);
    });
    it('refuses a missing file, and matches case exactly', () => {
      expect(codes(withPrompt('prompts/build.md', {}))).toEqual(['prompt-file-missing']);
      expect(codes(withPrompt('Prompts/build.md', { 'prompts/build.md': 'x\n' }))).toEqual(['prompt-file-missing']);
    });
  });

  it('applies the limits it is given', () => {
    const r = loadOfsTree(memoryTreeFs(specFiles(baseSpec())), {
      strictness: 'asf',
      defaultHarnessType: 'claude-code',
      limits: { maxFiles: 2 },
    });
    expect(r.diagnostics.map((d) => d.code)).toEqual(['tree-too-large']);
  });

  it('refuses options it does not know', () => {
    expect(() => loadOfsTree(memoryTreeFs({}), { strictness: 'loose' as 'ofs', defaultHarnessType: 'x' })).toThrow();
    expect(() => loadOfsTree(memoryTreeFs({}), { strictness: 'ofs', defaultHarnessType: '' })).toThrow();
  });

  it.each(['sdlc-issue-to-pr', 'multi-harness'])(
    'the Warp v1alpha1 fixture %s fails with unsupported-schema-version',
    (name) => {
      const r = loadOfsTree(nodeTreeFs(join(FIXTURES, 'warp-v1alpha1', name)), OPTS);
      const hit = r.diagnostics.find((d) => d.code === 'unsupported-schema-version');
      expect(hit, JSON.stringify(r.diagnostics)).toMatchObject({
        severity: 'error',
        layer: 'schema',
        file: 'factory.yaml',
        line: 1,
        fix: 'schemaVersion: "0.1"',
      });
      expect(r.resolved).toBeNull();
    },
  );
});

describe('O3 schema layer (Ajv 2020, schemas registered by file name)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ofs-schemas-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const permissive = { type: 'object' };
  // Stand-ins: factory.schema.json reaches common.schema.json by a relative $ref, as upstream's do.
  const standIns: Record<string, object> = {
    'common.schema.json': {
      $defs: { name: { type: 'string', minLength: 1, examples: ['demo'] } },
    },
    'factory.schema.json': {
      type: 'object',
      required: ['schemaVersion', 'name'],
      properties: { schemaVersion: { const: '0.1' }, name: { $ref: 'common.schema.json#/$defs/name' } },
      patternProperties: { '^x-': true },
    },
    'worker.schema.json': {
      type: 'object',
      properties: { workerRole: { enum: ['foreman', 'custom', null] } },
    },
  };
  mkdirSync(join(dir, 'schemas'));
  for (const f of OFS_SCHEMA_FILES) writeFileSync(join(dir, 'schemas', f), JSON.stringify(standIns[f] ?? permissive));
  const url = pathToFileURL(`${dir}/`);

  it('resolves relative $refs between schemas and maps Ajv errors to ofs-schema diagnostics with lines', () => {
    const { tree } = parsedOf({
      'factory.yaml': 'schemaVersion: "0.1"\nname: ""\n',
      'workers/a/worker.md': '---\nworkerRole: FOREMAN\n---\n',
    });
    const ds = checkSchemas(tree, url);
    expect(ds.map((d) => [d.code, d.file, d.line, d.message.split(' ')[0]])).toEqual([
      ['ofs-schema', 'factory.yaml', 2, '[minLength]'],
      ['ofs-schema', 'workers/a/worker.md', 2, '[enum]'],
    ]);
  });

  it('accepts a tree its schemas accept', () => {
    const { tree } = parsedOf({ 'factory.yaml': 'schemaVersion: "0.1"\nname: demo\nx-note: kept\n' });
    expect(checkSchemas(tree, url)).toEqual([]);
  });

  it('fails closed when the schemas are missing', () => {
    const empty = mkdtempSync(join(tmpdir(), 'ofs-empty-'));
    try {
      const { tree } = parsedOf({ 'factory.yaml': 'schemaVersion: "0.1"\nname: demo\n' });
      const ds = checkSchemas(tree, pathToFileURL(`${empty}/`));
      expect(ds).toHaveLength(1);
      expect(ds[0]).toMatchObject({ code: 'ofs-schema', severity: 'error' });
      expect(ds[0]?.message).toContain('factory.schema.json');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe('the real validator with the vendored upstream schemas', () => {
  it('accepts a valid OFS 0.1 tree with no error diagnostics', () => {
    const r = loadOfsTree(memoryTreeFs(specFiles(baseSpec())), OPTS);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.resolved).not.toBeNull();
  });

  it("strictness 'ofs' accepts the OFS docs tree (plan-ofs §14.2) with no error diagnostics", () => {
    const r = loadOfsTree(nodeTreeFs(join(FIXTURES, 'ofs-docs-tree')), OPTS);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.resolved).not.toBeNull();
  });
});
