import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Diagnostic } from '@asf/ofs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type LoadOfsTree, validateOfsCommand } from './commands/validate-ofs.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';

const WARP = fileURLToPath(new URL('../../ofs/fixtures/warp-v1alpha1/', import.meta.url));

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

async function tree(files: Record<string, string>): Promise<string> {
  const dir = join(t.home, 'tree');
  for (const [p, text] of Object.entries(files)) {
    await mkdir(join(dir, p, '..'), { recursive: true });
    await writeFile(join(dir, p), text);
  }
  return dir;
}

const WARNING: Diagnostic = {
  code: 'symlink-skipped',
  severity: 'warning',
  layer: 'parse',
  file: 'stages/a.md',
  line: null,
  message: 'symbolic link not followed',
  fix: '',
};

function stub(diagnostics: Diagnostic[]): LoadOfsTree & { calls: unknown[] } {
  const calls: unknown[] = [];
  const load: LoadOfsTree = (fs, opts) => {
    calls.push(opts);
    expect(fs.list('')).not.toBeNull();
    return { tree: null, resolved: null, diagnostics };
  };
  return Object.assign(load, { calls });
}

describe('factory validate --ofs-only <dir>', () => {
  it('exits 0 on a valid tree and prints its warnings', async () => {
    const dir = await tree({ 'factory.yaml': 'schemaVersion: "0.1"\nname: demo\n' });
    const load = stub([WARNING]);
    expect(await validateOfsCommand(t.deps, dir, load)).toBe(0);
    expect(load.calls).toEqual([{ strictness: 'ofs', defaultHarnessType: 'claude-code' }]);
    expect(t.stdout()).toContain('stages/a.md:0 warning symlink-skipped symbolic link not followed');
    expect(t.stdout()).toContain('valid OFS 0.1 (1 warning)');
  });

  it('exits 0 on a valid tree with the real validator', async () => {
    const dir = await tree({
      'factory.yaml': [
        'schemaVersion: "0.1"',
        'name: demo',
        'repositories: [{owner: acme, name: api}]',
        'workerDefaults: {model: model-default}',
        'blueprint:',
        '  worker: lead',
        '  start: {to: build}',
        '  stages:',
        '    build: {worker: dev, prompt: {file: stages/build.md}, to: end}',
        '',
      ].join('\n'),
      'workers/lead/worker.md': '---\nworkerRole: foreman\ndescription: Drives the root scope.\n---\nLead.\n',
      'workers/dev/worker.md': '---\ndescription: Builds.\n---\nBuild things.\n',
      'stages/build.md': 'Build the change.\n',
    });
    expect(await t.run('validate', '--ofs-only', dir)).toBe(0);
    expect(t.stdout()).toContain('valid OFS 0.1');
    expect(t.stderr()).not.toContain('not valid');
  });

  it('exits non-zero on an invalid tree and prints the diagnostics (real validator)', async () => {
    const dir = await tree({ 'factory.yaml': 'schemaVersion: 0.1\nname: demo\n' });
    expect(await t.run('validate', '--ofs-only', dir)).toBe(1);
    expect(t.stdout()).toContain('factory.yaml:1 error unquoted-version');
    expect(t.stderr()).toContain('not valid OFS 0.1, 1 error');
  });

  it('refuses a Warp v1alpha1 tree with unsupported-schema-version', async () => {
    expect(await t.run('validate', '--ofs-only', join(WARP, 'sdlc-issue-to-pr'))).toBe(1);
    expect(t.stdout()).toContain('factory.yaml:1 error unsupported-schema-version');
  });

  it('exits non-zero on a tree with an invariant error, through the injected loader', async () => {
    const dir = await tree({ 'factory.yaml': 'schemaVersion: "0.1"\nname: demo\n' });
    const err: Diagnostic = { ...WARNING, code: 'foreman-count', severity: 'error', layer: 'resolve', file: 'workers' };
    expect(await validateOfsCommand(t.deps, dir, stub([err]))).toBe(1);
    expect(t.stdout()).toContain('workers:0 error foreman-count');
  });

  it('exits 2 when the path is not a folder', async () => {
    expect(await t.run('validate', '--ofs-only', join(t.home, 'nowhere'))).toBe(2);
    expect(t.stderr()).toContain('is not a folder');
  });
});
