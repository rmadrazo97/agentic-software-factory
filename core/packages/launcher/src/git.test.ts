// Review m5: the launcher's git calls take large outputs (ls-tree -r of a big repository).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitOk, MAX_GIT_OUTPUT, makeGit } from './git.js';

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('makeGit (review m5)', () => {
  it('reads an output well above the old 8 MiB cap', async () => {
    expect(MAX_GIT_OUTPUT).toBeGreaterThanOrEqual(64 * 1024 * 1024);
    dir = mkdtempSync(join(tmpdir(), 'asf-git-'));
    execFileSync('git', ['init', '--quiet', dir]);
    const big = join(dir, 'big.txt');
    writeFileSync(big, `${'x'.repeat(1023)}\n`.repeat(12 * 1024)); // 12 MiB
    const sha = execFileSync('git', ['hash-object', '-w', big], { cwd: dir, encoding: 'utf8' }).trim();
    const git = makeGit({ PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' });
    const out = await gitOk(git, dir, ['cat-file', 'blob', sha], 'git cat-file');
    expect(out.length).toBe(12 * 1024 * 1024 - 1); // trimmed final newline
  });

  it('passes extra environment to one call only', async () => {
    dir = mkdtempSync(join(tmpdir(), 'asf-git-'));
    const git = makeGit({ PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' });
    const r = await git(dir, ['var', 'GIT_EDITOR'], { GIT_EDITOR: 'asf-editor' });
    expect(r.stdout.trim()).toBe('asf-editor');
    expect((await git(dir, ['var', 'GIT_EDITOR'])).stdout.trim()).not.toBe('asf-editor');
  });
});
