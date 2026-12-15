// plan-ofs WP6b (§7.2, §8.4, §8.6): `loadFactory`, the service's one entry onto an OFS tree. It runs
// every layer in order and stops at the first that refuses; the host view adds the host checks.
import { describe, expect, it } from 'vitest';
import { CODEOWNERS_PATHS, checkCodeowners, pickCodeownersFile } from './codeowners.js';
import { loadFactory, pinsOfFactory } from './load.js';
import { baseSpec, COMMIT, CONTROL, edited, specFiles, type TreeSpec, xa } from './testing/tree.js';

const files = (s: TreeSpec, extra: Record<string, string> = {}) =>
  new Map(Object.entries({ ...specFiles(s), ...extra }).map(([p, t]) => [p, new TextEncoder().encode(t)]));
const rules = (r: ReturnType<typeof loadFactory>) => (r.ok ? [] : r.problems.map((p) => p.rule));

describe('loadFactory', () => {
  it('accepts the base tree and returns its config, code settings and pins', () => {
    const r = loadFactory({ files: files(baseSpec()), commit: COMMIT, controlRepo: CONTROL });
    expect(r.ok, JSON.stringify(r.ok ? '' : r.problems)).toBe(true);
    if (!r.ok) return;
    expect(r.loaded.config.commit).toBe(COMMIT);
    expect(pinsOfFactory).toBeTypeOf('function');
  });

  it('refuses a tree the OFS layers refuse, with paths under .factory/', () => {
    const r = loadFactory({
      files: files(baseSpec(), { 'factory.yaml': 'schemaVersion: [\n' }),
      commit: COMMIT,
      controlRepo: CONTROL,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.every((p) => p.file.startsWith('.factory/'))).toBe(true);
  });

  it('refuses a key profile 1 does not allow (A1)', () => {
    const r = loadFactory({
      files: files(edited((s) => Object.assign(xa(s), { notAKey: true }))),
      commit: COMMIT,
      controlRepo: CONTROL,
    });
    expect(r.ok).toBe(false);
  });

  it('a lock without the tree pinning those packs is lock-stale', () => {
    const lock = `lockVersion: 2\npacks:\n  core:\n    git: "https://github.com/asf-packs/core"\n    ref: "v0.9.0"\n    commit: "${'a'.repeat(40)}"\n    contentHash: "sha256:${'b'.repeat(64)}"\n    files: {}\n`;
    const r = loadFactory({ files: files(baseSpec(), { 'factory.lock': lock }), commit: COMMIT, controlRepo: CONTROL });
    expect(rules(r)).toContain('lock-stale');
  });
});

describe('codeowners (§7.8, S26)', () => {
  const at = (path: string, text: string | null) =>
    new Map<string, string | null>(CODEOWNERS_PATHS.map((p) => [p, p === path ? text : null]));
  const check = (text: string | null, path = '.github/CODEOWNERS') =>
    checkCodeowners(pickCodeownersFile(at(path, text)), 'Octo').map((d) => d.code);

  it('accepts exactly `* @owner`, with comments and blank lines, in any of the three places', () => {
    expect(check('* @octo\n')).toEqual([]);
    expect(check('# owner review\n\n* @Octo  # the owner\n')).toEqual([]);
    expect(check('* @octo\n', 'CODEOWNERS')).toEqual([]);
    expect(check('* @octo\n', 'docs/CODEOWNERS')).toEqual([]);
  });

  it('refuses no file, no rule, another owner, a second owner, another pattern and a repeated rule', () => {
    expect(check(null)).toEqual(['codeowners-changed']);
    expect(check('# nothing\n')).toEqual(['codeowners-changed']);
    expect(check('* @someone-else\n')).toEqual(['codeowners-changed']);
    expect(check('* @octo @someone-else\n')).toEqual(['codeowners-changed']);
    expect(check('* @octo\n.factory/ @octo\n')).toEqual(['codeowners-changed']);
    expect(check('* @octo\n* @octo\n')).toEqual(['codeowners-changed']);
  });

  it('GitHub uses the first file present: a good docs/ file does not mend a bad .github/ one', () => {
    const read = new Map<string, string | null>([
      ['.github/CODEOWNERS', '* @someone-else\n'],
      ['CODEOWNERS', null],
      ['docs/CODEOWNERS', '* @octo\n'],
    ]);
    expect(checkCodeowners(pickCodeownersFile(read), 'octo').map((d) => d.code)).toEqual(['codeowners-changed']);
  });
});
