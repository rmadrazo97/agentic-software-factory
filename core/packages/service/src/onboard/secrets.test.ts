// M1 (review v0.3-security): the service's own secret scan reads raw bytes, whatever the repo's
// attributes or encodings say, and uses exactly the rules of the pack's `secret-scan` script.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { nameFinding, SECRET_RULES, scanCommit, scanContent } from './secrets.js';

const SCRIPT = fileURLToPath(
  new URL('../../../../../packs/core/skills/onboard/scripts/secret-scan', import.meta.url),
);
// Built at run time so this file holds no secret-shaped text.
const KEY = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
const TOKEN = ['ghp', '_', 'a'.repeat(36)].join('');

describe('the service secret scan', () => {
  it('uses exactly the rules of the pack script', () => {
    const text = readFileSync(SCRIPT, 'utf8');
    const block = /RULES=\$\(\n {2}cat <<'EOF'\n([\s\S]*?)\nEOF\n\)/.exec(text)?.[1];
    expect(block).toBeDefined();
    const rules = (block ?? '').split('\n').map((l) => l.split('\t'));
    expect(rules).toEqual(SECRET_RULES.map(([r, p]) => [r, p]));
  });

  it('counts matching lines per rule and never returns the value', () => {
    const f = scanContent('a.txt', Buffer.from(`x=${KEY}\ny=${KEY} ${TOKEN}\nclean\n`));
    expect(f).toEqual([
      { rule: 'cloud-access-key', path: 'a.txt', count: 2 },
      { rule: 'forge-token', path: 'a.txt', count: 1 },
    ]);
    expect(JSON.stringify(f)).not.toContain(KEY);
  });

  it('reads binary-looking and UTF-16 text: a NUL byte hides nothing', () => {
    const behindNul = Buffer.concat([Buffer.from([0, 1, 2, 0xff]), Buffer.from(`k=${KEY}\n`)]);
    expect(scanContent('b.dat', behindNul)).toEqual([{ rule: 'cloud-access-key', path: 'b.dat', count: 1 }]);
    const utf16 = Buffer.from(`k=${KEY}\n`, 'utf16le');
    expect(scanContent('u.txt', utf16)).toEqual([{ rule: 'cloud-access-key', path: 'u.txt', count: 1 }]);
    expect(scanContent('c.bin', Buffer.from([0, 0, 7, 0]))).toEqual([]);
  });

  it('names files that are secrets by name, as the script does', () => {
    expect(nameFinding('.env')).toBe('env-file');
    expect(nameFinding('app/.env.production')).toBe('env-file');
    expect(nameFinding('.env.example')).toBeNull();
    expect(nameFinding('home/id_ed25519')).toBe('private-key-file');
    expect(nameFinding('certs/store.p12')).toBe('key-store');
    expect(nameFinding('src/env.ts')).toBeNull();
  });

  describe('over a commit', () => {
    let forge: FakeForge;
    afterEach(() => forge?.cleanup());

    it('scans every committed blob raw: .gitattributes binary, -diff and encodings change nothing', async () => {
      forge = new FakeForge();
      const repo = { owner: 'owner', name: 'app' };
      const { sha } = await forge.addRepo(repo, {
        '.gitattributes': '* binary -diff\nenc.txt working-tree-encoding=UTF-16LE\n',
        'config.py': `key = "${KEY}"\n`,
        'enc.txt': `key = "${KEY}"\n`,
        'README.md': 'nothing here\n',
        '.env': 'A=1\n',
      });
      const { gitDir } = await forge.mirror(repo);
      const r = await scanCommit(gitDir, sha);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.blobs).toBe(5);
      expect(r.findings.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
        { rule: 'env-file', path: '.env', count: 1 },
        { rule: 'cloud-access-key', path: 'config.py', count: 1 },
        { rule: 'cloud-access-key', path: 'enc.txt', count: 1 },
      ]);
    });

    it('fails closed on a commit it cannot read', async () => {
      forge = new FakeForge();
      const repo = { owner: 'owner', name: 'app' };
      await forge.addRepo(repo, { 'a.txt': 'a\n' });
      const { gitDir } = await forge.mirror(repo);
      expect(await scanCommit(gitDir, 'd'.repeat(40))).toEqual({ ok: false });
    });
  });
});
