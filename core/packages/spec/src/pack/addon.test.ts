// v0.8 agentic defence (ported from v1.x D5, the `security` pack only): the add-on pack in the lock,
// and `loadAddOnPack` over the shipped pack's real files. Nothing is read without a pin (the caller
// asks only for a pinned alias); a pack that would switch something on, or give an agent a tool
// beyond `raise`, is refused and named (X3, X4). `addOnKitText`: a `scan` step's kit text.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddOnPack, FactoryLock } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { formatLock, readLock } from '../resolve/lock.js';
import { AddOnPackError, addOnKitText, loadAddOnPack } from './addon.js';

const PACKS = fileURLToPath(new URL('../../../../../packs/', import.meta.url));
const PIN = {
  git: 'https://github.com/asf-packs/x',
  ref: 'v1.0.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};

function packFiles(alias: AddOnPack): Map<string, Buffer | null> {
  const root = join(PACKS, alias);
  const out = new Map<string, Buffer | null>();
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (['node_modules', 'dist', 'src', 'golden', 'templates'].includes(n) && dir === root) continue;
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(root, p).split('\\').join('/'), readFileSync(p));
    }
  };
  walk(root);
  return out;
}

describe('the lock admits the add-on packs (security; v1.x new-product), and nothing else', () => {
  it('core plus security read back as typed entries', () => {
    const r = readLock(Buffer.from(stringify({ lockVersion: 1, packs: { core: { ...PIN }, security: { ...PIN } } })));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lock.packs.security).toEqual({ alias: 'security', ...PIN });
    expect(readLock(Buffer.from(formatLock(r.lock)))).toEqual(r);
  });

  it('v1.x D5: core plus new-product reads back as a typed entry', () => {
    const r = readLock(
      Buffer.from(stringify({ lockVersion: 1, packs: { core: { ...PIN }, 'new-product': { ...PIN } } })),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lock.packs['new-product']).toEqual({ alias: 'new-product', ...PIN });
    expect(readLock(Buffer.from(formatLock(r.lock)))).toEqual(r);
  });

  it('a core-only lock has no add-on entry (off: X-1), and formats as v0.8 did', () => {
    const lock: FactoryLock = { lockVersion: 1, packs: { core: { alias: 'core', ...PIN } } };
    expect(formatLock(lock)).not.toContain('security');
    const r = readLock(Buffer.from(formatLock(lock)));
    expect(r.ok && Object.keys(r.lock.packs)).toEqual(['core']);
  });

  it.each([
    ['an unknown alias', { core: { ...PIN }, 'stack-nextjs': { ...PIN } }],
    ['security without core', { security: { ...PIN } }],
  ])('refuses %s', (_n, packs) => {
    expect(readLock(Buffer.from(stringify({ lockVersion: 1, packs }))).ok).toBe(false);
  });
});

describe('loadAddOnPack', () => {
  it.each(['security', 'new-product'] as const)(
    'loads the shipped %s pack: named, text only, tools raise only',
    (alias) => {
      const p = loadAddOnPack(alias, { files: packFiles(alias), lock: { alias, ...PIN } });
      expect(p.alias).toBe(alias);
      expect(p.version).toBe('1.0.0');
      for (const [name, a] of Object.entries(p.agents)) {
        expect(a.name).toBe(`${alias}:${name}`);
        expect(a.tools?.every((t) => t === 'raise')).toBe(true);
      }
      for (const [name, s] of Object.entries(p.skills)) expect(s.name).toBe(`${alias}:${name}`);
      expect(Object.keys(p.skills).length).toBeGreaterThan(0);
    },
  );

  it('the security pack’s agents are the lanes’ cards', () => {
    const p = loadAddOnPack('security', { files: packFiles('security') });
    expect(Object.keys(p.agents).sort()).toEqual(['log-triage', 'scanner', 'script-triage']);
    expect(p.agents['script-triage']?.tools).toEqual(['raise']);
    expect(p.agents['log-triage']?.tools).toEqual(['raise']);
  });

  const refuse = (alias: AddOnPack, edit: (f: Map<string, Buffer | null>) => void) => {
    const files = packFiles(alias);
    edit(files);
    return () => loadAddOnPack(alias, { files });
  };

  it.each([
    [
      'a policy',
      (f: Map<string, Buffer | null>) => f.set('policies/lanes.yaml', Buffer.from('x: 1\n')),
      /ships no policy/,
    ],
    [
      'a trigger in pack.yaml',
      (f: Map<string, Buffer | null>) =>
        f.set('pack.yaml', Buffer.from(`${String(f.get('pack.yaml'))}  triggers: [schedule]\n`)),
      /triggers is a switch/,
    ],
    [
      'an agent tool beyond raise',
      (f: Map<string, Buffer | null>) =>
        f.set(
          'agents/scanner.md',
          Buffer.from(String(f.get('agents/scanner.md')).replace('    - raise', '    - raise\n    - Bash')),
        ),
      /tools are raise only/,
    ],
    ['no pack.yaml', (f: Map<string, Buffer | null>) => f.delete('pack.yaml'), /pack.yaml: missing/],
  ])('X3, X4: refuses %s, naming the pack', (_n, edit, message) => {
    const load = refuse('security', edit);
    expect(load).toThrow(AddOnPackError);
    expect(load).toThrow(/^security pack refused: /);
    expect(load).toThrow(message);
  });
});

describe('addOnKitText: a scan step’s kit text', () => {
  const pack = loadAddOnPack('security', { files: packFiles('security'), lock: { alias: 'security', ...PIN } });
  const CORE_SCAN = '# Factory step: scan\n\nRead only.\n';

  it.each(['security:log-triage', 'security:script-triage'])('%s: the core rules, its card, its skill', (ref) => {
    const name = ref.slice('security:'.length);
    const t = addOnKitText(CORE_SCAN, pack, ref);
    expect(t).not.toBeNull();
    expect(t?.startsWith(CORE_SCAN)).toBe(true);
    const card = (pack.agents[name]?.card ?? '').trim();
    const skill = (pack.skills[name]?.body ?? '').trim();
    expect(t?.indexOf(card)).toBeGreaterThan(0);
    expect(t?.indexOf(skill)).toBeGreaterThan(t?.indexOf(card) ?? 0);
    expect(t?.endsWith('\n')).toBe(true);
  });

  it('v1.x TRG: security:scanner (a schedule lane’s agent) reads the scan skill, as its card says', () => {
    const t = addOnKitText(CORE_SCAN, pack, 'security:scanner');
    const card = (pack.agents.scanner?.card ?? '').trim();
    const skill = (pack.skills.scan?.body ?? '').trim();
    expect(t?.indexOf(card)).toBeGreaterThan(0);
    expect(t?.indexOf(skill)).toBeGreaterThan(t?.indexOf(card) ?? 0);
  });

  it.each([
    ['no core scan text (an older core pin)', undefined, 'security:log-triage'],
    ['another pack', CORE_SCAN, 'core:log-triage'],
    ['a skill with no agent of its name', CORE_SCAN, 'security:script-audit'],
    ['an unknown agent', CORE_SCAN, 'security:nobody'],
    ['an inherited name', CORE_SCAN, 'security:constructor'],
    ['no alias', CORE_SCAN, 'log-triage'],
  ])('null (no launch) for %s', (_n, core, ref) => {
    expect(addOnKitText(core, pack, ref)).toBeNull();
  });
});
