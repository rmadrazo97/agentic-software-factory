// Autonomy review fixes (C-L3): the conflict fix's `merge-tree --write-tree` needs git 2.38 or later;
// an older or unreadable git is named (`git-merge-tree`), never left to show as hand-overs only.
import { describe, expect, it } from 'vitest';
import { checkGitVersion, hasMergeTreeWrite, parseGitVersion } from './git-version.js';

describe('the host git version (C-L3)', () => {
  it('parses git --version output, macOS and Linux forms', () => {
    expect(parseGitVersion('git version 2.43.0\n')).toEqual([2, 43, 0]);
    expect(parseGitVersion('git version 2.39.5 (Apple Git-154)\n')).toEqual([2, 39, 5]);
    expect(parseGitVersion('git version 2.38\n')).toEqual([2, 38, 0]);
    expect(parseGitVersion('not git')).toBeNull();
  });

  it('2.38 and later have merge-tree --write-tree; older ones do not', () => {
    expect(hasMergeTreeWrite([2, 38, 0])).toBe(true);
    expect(hasMergeTreeWrite([3, 0, 0])).toBe(true);
    expect(hasMergeTreeWrite([2, 37, 9])).toBe(false);
    expect(hasMergeTreeWrite([1, 99, 0])).toBe(false);
  });

  it('an old or unreadable git is named, with the version found', async () => {
    expect(await checkGitVersion(async () => 'git version 2.45.1\n')).toEqual({ ok: true, version: '2.45.1' });
    const old = await checkGitVersion(async () => 'git version 2.34.1\n');
    expect(old).toMatchObject({ ok: false, version: '2.34.1', rule: 'git-merge-tree' });
    expect(old.ok ? '' : old.message).toContain('git 2.38 or later is needed by the conflict fix');
    expect(
      await checkGitVersion(async () => {
        throw new Error('no git');
      }),
    ).toMatchObject({ ok: false, version: null, rule: 'git-merge-tree' });
  });

  it('this host’s git (the one the service runs) is read', async () => {
    const r = await checkGitVersion();
    expect(r.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
