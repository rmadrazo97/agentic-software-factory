// The switch (off unless the lock pins `security`), the loaded value, inv-X-4 (on and
// misconfigured fails closed and names itself), and the pack tree as the lock hashes it.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { treeHash } from '@asf/spec';
import { afterEach, describe, expect, it } from 'vitest';
import { isPinned, loadSecurityPack, securityPackFor } from './pack.js';
import { PackError, PinError } from './problems.js';
import { PACK_ROOT } from './root.js';
import { PackCopy } from './testing/copy.js';

const PIN = {
  git: 'https://forge.example/acme/factory-packs',
  ref: 'v0.1.0',
  commit: 'c'.repeat(40),
  contentHash: `sha256:${'d'.repeat(64)}`,
};
const NOWHERE = join(PACK_ROOT, 'does-not-exist');

let copy: PackCopy | null = null;
afterEach(() => {
  copy?.remove();
  copy = null;
});

describe('the switch: the lock', () => {
  it.each([
    ['no lock', null],
    ['an empty lock', {}],
    ['core only', { packs: { core: PIN } }],
    ['an inherited key', { packs: Object.create({ security: PIN }) as Record<string, unknown> }],
  ])('off with %s: null, and no file is read', (_, lock) => {
    expect(isPinned(lock)).toBe(false);
    // A root that does not exist: any read would throw.
    expect(securityPackFor(lock, NOWHERE)).toBeNull();
  });

  it('on when pinned: the agents, skills and sensor template', () => {
    const pack = securityPackFor({ packs: { core: PIN, security: PIN } });
    expect(pack?.name).toBe('security');
    expect(pack?.agents['script-triage']).toMatchObject({ name: 'security:script-triage', tools: ['raise'] });
    expect(pack?.agents.scanner).toMatchObject({ name: 'security:scanner', tools: ['raise'] });
    expect(pack?.agents['log-triage']).toMatchObject({ name: 'security:log-triage', tools: ['raise'] });
    expect(Object.keys(pack?.skills ?? {}).sort()).toEqual(['log-triage', 'scan', 'script-audit', 'script-triage']);
    expect(pack?.skills['log-triage'].name).toBe('security:log-triage');
    expect(pack?.skills['script-triage'].name).toBe('security:script-triage');
    expect(pack?.skills['script-triage'].body.startsWith('---')).toBe(false);
    expect(pack?.sensorTemplate.monitor).toContain('source-sha256:');
    expect(Object.isFrozen(pack)).toBe(true);
  });

  it.each([
    ['a tag string', 'v0.1.0'],
    ['a branch ref', { ...PIN, ref: 'main' }],
    ['a short commit', { ...PIN, commit: 'abc' }],
    ['no content hash', { ...PIN, contentHash: undefined }],
    ['an http source', { ...PIN, git: 'http://forge.example/x' }],
    ['an extra key', { ...PIN, enabled: true }],
  ])('inv-X-4: a malformed pin (%s) fails closed and names the pack', (_, entry) => {
    expect(() => securityPackFor({ packs: { security: entry } }, NOWHERE)).toThrow(PinError);
    expect(() => securityPackFor({ packs: { security: entry } }, NOWHERE)).toThrow(/security pack refused/);
  });

  it('inv-X-4: pinned files the lint refuses fail closed and name the pack', () => {
    copy = new PackCopy();
    copy.write('policies/lanes.yaml', 'x: 1\n');
    expect(() => securityPackFor({ packs: { security: PIN } }, copy?.root)).toThrow(PackError);
    expect(() => loadSecurityPack(copy?.root)).toThrow(/security pack refused: .*\n.*switch-in-pack/);
  });
});

/** Shipped files, as `git ls-tree -r` would list them in the pack's own repository. */
function shipped(dir: string, rel = ''): { mode: string; path: string; blobSha: string }[] {
  const out: { mode: string; path: string; blobSha: string }[] = [];
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const r = rel === '' ? name : `${rel}/${name}`;
    if (['dist', 'node_modules'].includes(r)) continue;
    const st = lstatSync(join(dir, r));
    expect(st.isSymbolicLink(), `${r} is a link`).toBe(false);
    if (st.isDirectory()) out.push(...shipped(dir, r));
    else {
      const bytes = readFileSync(join(dir, r));
      const blobSha = createHash('sha1')
        .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]))
        .digest('hex');
      out.push({ mode: st.mode & 0o111 ? '100755' : '100644', path: r, blobSha });
    }
  }
  return out;
}

describe('the pack tree as the lock sees it', () => {
  it('hashes with the spec’s treeHash: regular files, safe paths, nothing executable but none needed', () => {
    const entries = shipped(PACK_ROOT);
    expect(treeHash(entries)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(entries.every((e) => e.mode === '100644')).toBe(true);
  });
});
