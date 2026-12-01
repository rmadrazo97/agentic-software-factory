import { describe, expect, it } from 'vitest';
import { TOOL_PATH_MAX_BYTES } from './proposed-contract.js';
import { parentRel, worktreeRelPath } from './worktree-path.js';

describe('worktreeRelPath (inv-56, lexical half)', () => {
  it.each([
    ['a.txt', 'a.txt'],
    ['src/x/y.ts', 'src/x/y.ts'],
    ['src/', 'src'],
    ['-rf', '-rf'],
    ['.github/workflows/ci.yml', '.github/workflows/ci.yml'],
    ['dir with space/ü.txt', 'dir with space/ü.txt'],
  ])('accepts %j', (p, want) => {
    expect(worktreeRelPath(p)).toBe(want);
  });

  it.each([
    '',
    '/etc/passwd',
    '../x',
    'a/../../x',
    'a/./b',
    '.',
    'a//b',
    '.git/config',
    'sub/.git/hooks/pre-commit',
    'a\\b',
    'a\nb',
    'a\0b',
    'a\u0085b',
    'x'.repeat(TOOL_PATH_MAX_BYTES + 1),
  ])('refuses %j', (p) => {
    expect(worktreeRelPath(p)).toBeNull();
  });

  it('parentRel', () => {
    expect(parentRel('a')).toBeNull();
    expect(parentRel('a/b/c')).toBe('a/b');
  });
});
