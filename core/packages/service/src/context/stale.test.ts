// v1.x CUR (wave 2 wiring): the curator's git half reads the context at a commit (tracked paths,
// text, when each file last changed) and the staleness count; `packs/core/scripts/staleness.sh`
// prints the same numbers for a person. Other files are never read as context.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { commitFiles, git } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import { commitsBehindOf, looksLikeContext, readRepoContext } from './stale.js';

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('../../../../../packs/core/scripts/staleness.sh', import.meta.url));

let dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  dirs = [];
});

async function repo(): Promise<{ gitDir: string; commits: string[] }> {
  const gitDir = await mkdtemp(join(tmpdir(), 'asf-cur-'));
  dirs.push(gitDir);
  await git(['init', '-q', '--bare', gitDir]);
  const c1 = await commitFiles(gitDir, {
    parent: null,
    files: {
      'AGENTS.md': '# Agents\n\nRun `npm test`.\n',
      'services/legacy/AGENTS.md': '# Legacy\n\nRun `npm test` in `services/legacy/handler.ts`.\n',
      'services/legacy/handler.ts': 'export {};\n',
      'context/data/orders.md': '# Orders\n',
      'src/context/db.ts': 'export {};\n',
    },
    message: 'one',
  });
  const c2 = await commitFiles(gitDir, { parent: c1, deletes: ['services/legacy/handler.ts'], message: 'two' });
  const c3 = await commitFiles(gitDir, {
    parent: c2,
    files: { 'AGENTS.md': '# Agents\n\nRun `npm test` first.\n' },
    message: 'three',
  });
  return { gitDir, commits: [c1, c2, c3] };
}

describe('curator: context at a commit', () => {
  it('never reads the service’s recent notes, at the root or under an app', async () => {
    const { gitDir, commits } = await repo();
    const files = { 'context/recent/2026-12-13-GH-1.md': '# R\n', 'apps/web/Context/Recent/AGENTS.md': '# R\n' };
    const head = await commitFiles(gitDir, { parent: commits[2] as string, files, message: 'notes' });
    const r = await readRepoContext(gitDir, head);
    expect(r.files.filter((f) => /recent/iu.test(f.path))).toEqual([]);
    expect(looksLikeContext('context/recent/2026-12-13-GH-1.md')).toBe(false);
  });

  it('reads tracked paths and context files only, with the staleness count', async () => {
    const { gitDir, commits } = await repo();
    const head = commits[2] as string;
    const r = await readRepoContext(gitDir, head);
    expect(r.trackedPaths).toContain('src/context/db.ts');
    expect(r.trackedPaths).not.toContain('services/legacy/handler.ts');
    expect(r.files.map((f) => f.path).sort()).toEqual([
      'AGENTS.md',
      'context/data/orders.md',
      'services/legacy/AGENTS.md',
    ]);
    expect(r.files.every((f) => typeof f.mergedAt === 'string')).toBe(true);
    // AGENTS.md changed at the head; the other two two commits ago.
    expect(r.commitsBehind).toEqual({ 'context/data/orders.md': 2, 'services/legacy/AGENTS.md': 2 });
    expect(await commitsBehindOf(gitDir, head, 'AGENTS.md')).toBe(0);
    await expect(readRepoContext(gitDir, 'HEAD; rm -rf /')).rejects.toThrow('not a commit');
  });

  it('looksLikeContext: AGENTS.md anywhere, Markdown under context/ only', () => {
    expect(looksLikeContext('AGENTS.md')).toBe(true);
    expect(looksLikeContext('a/b/AGENTS.md')).toBe(true);
    expect(looksLikeContext('context/x.md')).toBe(true);
    expect(looksLikeContext('apps/web/context/x/y.md')).toBe(true);
    expect(looksLikeContext('src/context/db.ts')).toBe(false);
    expect(looksLikeContext('docs/AGENTS.md.bak')).toBe(false);
  });

  it('staleness.sh prints the same numbers for a person', async () => {
    const { gitDir, commits } = await repo();
    const { stdout } = await run('bash', [SCRIPT, commits[2] as string], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', GIT_DIR: gitDir, GIT_CONFIG_NOSYSTEM: '1', HOME: tmpdir() },
    });
    const printed = Object.fromEntries(
      stdout
        .trim()
        .split('\n')
        .map((l) => l.split('\t'))
        .map(([n, p]) => [p, Number(n)]),
    );
    expect(printed).toEqual({ 'AGENTS.md': 0, 'context/data/orders.md': 2, 'services/legacy/AGENTS.md': 2 });
  });

  // Fix round (security review w23, info): a tracked name is read as a literal path. A folder
  // named `:(glob)**` would otherwise make its AGENTS.md match every AGENTS.md (the root one
  // changed at the head), and the count would read 0.
  it('pathspec magic in a file name does not widen the count (service and script)', async () => {
    const gitDir = await mkdtemp(join(tmpdir(), 'asf-cur-'));
    dirs.push(gitDir);
    await git(['init', '-q', '--bare', gitDir]);
    const magic = ':(glob)**/AGENTS.md';
    const c1 = await commitFiles(gitDir, {
      parent: null,
      files: { 'AGENTS.md': '# Agents\n', [magic]: '# Odd\n' },
      message: 'one',
    });
    const c2 = await commitFiles(gitDir, { parent: c1, files: { 'AGENTS.md': '# Agents 2\n' }, message: 'two' });
    expect(await commitsBehindOf(gitDir, c2, magic)).toBe(1);
    expect((await readRepoContext(gitDir, c2)).commitsBehind).toEqual({ [magic]: 1 });
    const { stdout } = await run('bash', [SCRIPT, c2], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', GIT_DIR: gitDir, GIT_CONFIG_NOSYSTEM: '1', HOME: tmpdir() },
    });
    expect(stdout.trim().split('\n').sort()).toEqual(['0\tAGENTS.md', `1\t${magic}`]);
  });
});
