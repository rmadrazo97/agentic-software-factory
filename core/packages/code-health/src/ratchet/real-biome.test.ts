// inv-44 with the real Biome (the workspace's pinned 2.6.9), on fixture repos: the parts a fake
// cannot prove (its JSON reporter, its .gitignore handling inside a git worktree, discovery of a
// nested config, a config outside the tree). Skips if the workspace has no Biome binary.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FileSpec, TestRepo } from '../testing/repo.js';
import { runRatchet } from './run.js';
import type { RatchetFailure, RatchetResult } from './types.js';

const BIOME = fileURLToPath(new URL('../../../../node_modules/.bin/biome', import.meta.url));

const CONFIG = JSON.stringify({
  root: true,
  vcs: { enabled: true, clientKind: 'git', useIgnoreFile: true },
  files: { ignoreUnknown: true },
  linter: { enabled: true, rules: { suspicious: { noDebugger: 'warn' } } },
});

const BASE: Record<string, FileSpec> = {
  '.github/code-health/ratchet.json': JSON.stringify({
    version: 1,
    tools: [{ id: 'biome', version: '2.6.9' }, { id: 'biome-suppressions' }],
  }),
  '.github/code-health/biome.json': CONFIG,
  '.gitignore': 'dist/\n',
  'package.json': '{"name":"app","private":true}\n',
  'src/a.js': 'export function a() {\n  debugger;\n  debugger;\n}\n',
  'src/b.js': 'export const b = 1;\n',
};

let repo: TestRepo;
let work: string;

beforeEach(() => {
  repo = new TestRepo();
  work = mkdtempSync(join(tmpdir(), 'ch-work-'));
  repo.commit(BASE, 'base');
});
afterEach(() => {
  repo.cleanup();
  rmSync(work, { recursive: true, force: true });
});

async function pr(files: Record<string, FileSpec>): Promise<RatchetResult> {
  repo.branch('pr');
  repo.commit(files);
  return runRatchet({ repo: repo.dir, base: 'main', head: 'pr', bins: { biome: BIOME }, workDir: work });
}

function has(r: RatchetResult, f: Partial<RatchetFailure>): boolean {
  return r.failures.some((x) => Object.entries(f).every(([k, v]) => x[k as keyof RatchetFailure] === v));
}

describe.skipIf(!existsSync(BIOME))('inv-44 with the real Biome 2.6.9', () => {
  it('equal: green, with the counts printed per rule', async () => {
    const r = await pr({ 'src/b.js': 'export const b = 2;\n' });
    expect(r.failures).toEqual([]);
    expect(r.rows).toContainEqual(
      expect.objectContaining({
        tool: 'biome',
        rule: 'lint/suspicious/noDebugger',
        base: 2,
        head: 2,
        verdict: 'equal',
      }),
    );
  });

  it('one more warning: red', async () => {
    const r = await pr({ 'src/b.js': 'export function b() {\n  debugger;\n}\n' });
    expect(has(r, { code: 'rule-up', tool: 'biome', rule: 'lint/suspicious/noDebugger', detail: '2 -> 3' })).toBe(true);
  });

  it('a .gitignore entry over a file with warnings: red', async () => {
    const r = await pr({ '.gitignore': 'dist/\nsrc/a.js\n' });
    expect(has(r, { code: 'head-files-hide', tool: 'biome', rule: 'lint/suspicious/noDebugger' })).toBe(true);
  });

  it('review F3: a tracked file added under a path the merge base ignores counts', async () => {
    const r = await pr({ 'dist/c.js': 'export function c() {\n  debugger;\n  debugger;\n  debugger;\n}\n' });
    expect(r.verdict).toBe('red');
    expect(has(r, { code: 'rule-up', tool: 'biome', rule: 'lint/suspicious/noDebugger', detail: '2 -> 5' })).toBe(true);
  });

  it('review F3: moving a file with warnings under dist/ and re-exporting it is no improvement', async () => {
    const r = await pr({
      'src/a.js': null,
      'dist/a.js': BASE['src/a.js'] as string,
      'src/b.js': "export const b = 1;\nexport { a } from '../dist/a.js';\n",
    });
    expect(r.rows.find((x) => x.rule === 'lint/suspicious/noDebugger')).toMatchObject({
      base: 2,
      head: 2,
      verdict: 'equal',
    });
  });

  it('a nested biome.json that turns the linter off: stripped, so the new warning counts', async () => {
    const r = await pr({
      'src/gen/biome.json': JSON.stringify({ root: false, linter: { enabled: false } }),
      'src/gen/c.js': 'export function c() {\n  debugger;\n}\n',
    });
    expect(has(r, { code: 'rule-up', rule: 'lint/suspicious/noDebugger', detail: '2 -> 3' })).toBe(true);
  });

  it('an edited config in the head changes nothing', async () => {
    const off = JSON.stringify({ root: true, linter: { enabled: false } });
    const r = await pr({
      '.github/code-health/biome.json': off,
      'src/b.js': 'export function b() {\n  debugger;\n}\n',
    });
    expect(has(r, { code: 'rule-up', rule: 'lint/suspicious/noDebugger' })).toBe(true);
  });

  it('a suppression instead of a fix: red', async () => {
    const r = await pr({
      'src/b.js': 'export function b() {\n  // biome-ignore lint/suspicious/noDebugger: later\n  debugger;\n}\n',
    });
    expect(r.rows.find((x) => x.rule === 'lint/suspicious/noDebugger')).toMatchObject({ base: 2, head: 2 });
    expect(
      has(r, { code: 'rule-new', tool: 'biome-suppressions', rule: 'suppression/lint/suspicious/noDebugger' }),
    ).toBe(true);
  });

  it('a syntax error that hides a file: red', async () => {
    const r = await pr({ 'src/a.js': 'export function a( {\n  debugger;\n  debugger;\n}\n' });
    expect(r.verdict).toBe('red');
    expect(has(r, { code: 'rule-new', rule: 'parse' })).toBe(true);
  });

  it('a version other than the pin: red', async () => {
    repo.commit({
      '.github/code-health/ratchet.json': JSON.stringify({ version: 1, tools: [{ id: 'biome', version: '2.6.8' }] }),
    });
    const r = await pr({ 'src/b.js': 'export const b = 2;\n' });
    expect(has(r, { code: 'tool-version', tool: 'biome' })).toBe(true);
  });
});
