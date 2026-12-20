// plan-ofs WP6b (§7.2, §8.4, §8.6): `loadFactory`, the service's one entry onto an OFS tree. It runs
// every layer in order and stops at the first that refuses; the host view adds the host checks.
import { describe, expect, it } from 'vitest';
import { checkCodeowners, coversFactoryConfig } from './codeowners.js';
import { loadFactory, pinsOfFactory } from './load.js';
import { baseSpec, COMMIT, CONTROL, edited, keyBudgets, specFiles, type TreeSpec, xa } from './testing/tree.js';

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

describe('secrets-bound (§7.7, WP7d): with the host view', () => {
  const host = (secrets: Record<string, { use: string }>) => ({ secrets, trust: {} });
  /** A key route (`harness.auth.secretName`) with its caps and a model map of concrete IDs. */
  const keyRoute = (s: TreeSpec) => {
    keyBudgets(s);
    xa(s).models = { provider: 'anthropic', tiers: { 'tier/standard': 'claude-test-1' } };
  };
  it('a key route whose model secret host.yaml does not bind is refused; bound, it loads', () => {
    const s = edited(keyRoute);
    const unbound = loadFactory({ files: files(s), commit: COMMIT, controlRepo: CONTROL, host: host({}) });
    expect(rules(unbound)).toEqual(['secrets-bound']);
    const bound = loadFactory({
      files: files(s),
      commit: COMMIT,
      controlRepo: CONTROL,
      host: host({ ANTHROPIC_API_KEY: { use: 'model' } }),
    });
    expect(bound.ok, JSON.stringify(bound.ok ? '' : bound.problems)).toBe(true);
  });

  it('without the host view (the CLI) nothing is checked', () => {
    expect(loadFactory({ files: files(edited(keyRoute)), commit: COMMIT, controlRepo: CONTROL }).ok).toBe(true);
  });
});

describe('codeowners (§7.8, S26)', () => {
  const enc = (t: string) => new TextEncoder().encode(t);
  const check = (text: string, path = '.github/CODEOWNERS') =>
    checkCodeowners({ path, bytes: enc(text) }, 'Octo').map((d) => d.code);

  it('accepts exactly `* @owner`, with comments, blank lines and CRLF, at .github/ or the root', () => {
    expect(check('* @octo\n')).toEqual([]);
    expect(check('* @octo')).toEqual([]);
    expect(check('# owner review\n\n* @Octo\n')).toEqual([]);
    expect(check('# owner review\r\n* @octo\r\n')).toEqual([]);
    expect(check('* @octo\n', 'CODEOWNERS')).toEqual([]);
  });

  it('refuses no file, no rule, another owner, a second owner, another pattern and a repeated rule', () => {
    expect(checkCodeowners(null, 'octo').map((d) => d.code)).toEqual(['codeowners-changed']);
    for (const bad of [
      '# nothing\n',
      '* @someone-else\n',
      '* @octo @someone-else\n',
      '* @octo\n.factory/ @octo\n',
      '* @octo\n* @octo\n',
    ]) {
      expect(check(bad), bad).toEqual(['codeowners-changed']);
    }
  });

  it('no leniency: extra spaces, tabs, a trailing comment, a BOM, non-ASCII or invalid UTF-8 refuse', () => {
    for (const bad of [
      '*  @octo\n',
      ' * @octo\n',
      '* @octo \n',
      '*\t@octo\n',
      '* @octo # me\n',
      '\ufeff* @octo\n',
      '* @octo\n# é\n',
      '* @octo\u00a0\n',
    ]) {
      expect(check(bad), JSON.stringify(bad)).toEqual(['codeowners-changed']);
    }
    expect(
      checkCodeowners({ path: 'CODEOWNERS', bytes: new Uint8Array([0x2a, 0x20, 0x40, 0xff]) }, 'octo'),
    ).toHaveLength(1);
  });

  it('a location that cannot be read refuses (never the next location), and docs/CODEOWNERS refuses (interim, Q10)', () => {
    expect(checkCodeowners({ path: '.github/CODEOWNERS', refused: 'it is too large' }, 'octo')).toHaveLength(1);
    expect(check('* @octo\n', 'docs/CODEOWNERS')).toEqual(['codeowners-changed']);
  });

  describe('decision 75: the control repo marked reviews: optional', () => {
    const opt = (text: string, path = '.github/CODEOWNERS') =>
      checkCodeowners({ path, bytes: enc(text) }, 'Octo', 'optional').map((d) => d.code);
    const CONFIG = '/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n';

    it('the default and `required` stay exactly `* @owner`', () => {
      expect(check(CONFIG)).toEqual(['codeowners-changed']);
      expect(checkCodeowners({ path: 'CODEOWNERS', bytes: enc(CONFIG) }, 'Octo', 'required')).toHaveLength(1);
      expect(checkCodeowners({ path: 'CODEOWNERS', bytes: enc(CONFIG) }, 'Octo', 'required')[0]?.fix).toContain(
        'the one rule `* @Octo`',
      );
    });

    it('accepts owner-only rules that cover .factory/, .github/ and CODEOWNERS, in every spelling, or `* @owner`', () => {
      expect(opt(CONFIG)).toEqual([]);
      expect(opt(`# config only\r\n${CONFIG.replaceAll('\n', '\r\n')}`, 'CODEOWNERS')).toEqual([]);
      expect(opt('.factory/ @Octo\n.github/ @octo\nCODEOWNERS @octo\n')).toEqual([]);
      expect(opt('/.factory/** @octo\n.github/** @octo\n/CODEOWNERS @octo\n/docs/ @octo\n')).toEqual([]);
      expect(opt('* @octo\n')).toEqual([]);
    });

    it('refuses a gap, another owner, a second owner, lenient spacing and docs/CODEOWNERS', () => {
      for (const bad of [
        '/.factory/ @octo\n/.github/ @octo\n',
        '/.factory/ @octo\n/CODEOWNERS @octo\n',
        '/.github/ @octo\n/CODEOWNERS @octo\n',
        '/.factory/* @octo\n/.github/ @octo\n/CODEOWNERS @octo\n',
        `${CONFIG}/.factory/ @someone-else\n`,
        `${CONFIG}/.github/\n`,
        '/.factory/ @octo @other\n/.github/ @octo\n/CODEOWNERS @octo\n',
        '/.factory/  @octo\n/.github/ @octo\n/CODEOWNERS @octo\n',
        `${CONFIG}/src/ @octo # me\n`,
        '',
      ]) {
        expect(opt(bad), JSON.stringify(bad)).toEqual(['codeowners-changed']);
      }
      expect(opt(CONFIG, 'docs/CODEOWNERS')).toEqual(['codeowners-changed']);
      expect(checkCodeowners(null, 'octo', 'optional').map((d) => d.code)).toEqual(['codeowners-changed']);
      expect(checkCodeowners({ path: 'CODEOWNERS', bytes: enc('/x @octo\n') }, 'Octo', 'optional')[0]?.fix).toContain(
        'give it .factory/, .github/ and CODEOWNERS',
      );
    });

    it('coversFactoryConfig: the rule the CI check shares', () => {
      const c = (ps: string[], path = 'CODEOWNERS') => coversFactoryConfig(new Set(ps), path);
      expect(c(['*'])).toBe(true);
      expect(c(['/.factory/', '/.github/', '/CODEOWNERS'])).toBe(true);
      expect(c(['/.factory/', '/.github/'], '.github/CODEOWNERS')).toBe(false);
      expect(c(['/.factory/', '/.github/', '/CODEOWNERS'], 'docs/CODEOWNERS')).toBe(false);
      expect(c(['/.factory/', '/.github/', 'CODEOWNERS'], 'docs/CODEOWNERS')).toBe(true);
      expect(c(['/.factory/', '/.github/', '/docs/CODEOWNERS'], 'docs/CODEOWNERS')).toBe(false);
    });
  });
});
