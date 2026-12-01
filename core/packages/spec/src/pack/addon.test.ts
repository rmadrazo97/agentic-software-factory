// v0.8 agentic defence (ported from v1.x D5, the `security` pack only): `loadAddOnPack` over the
// shipped pack's real files. Nothing is read without a pin (the caller asks only for a pinned
// alias); a pack that would switch something on, or give an agent a tool beyond `raise`, is refused
// and named (X3, X4). The lock's add-on entries (`resolve/lock.ts`) and their test are VS-2's.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddOnPack } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { AddOnPackError, loadAddOnPack } from './addon.js';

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

describe('loadAddOnPack', () => {
  it.each(['security'] as const)(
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

  it('the security pack’s agents are the two lanes’ cards', () => {
    const p = loadAddOnPack('security', { files: packFiles('security') });
    expect(Object.keys(p.agents).sort()).toEqual(['scanner', 'script-triage']);
    expect(p.agents['script-triage']?.tools).toEqual(['raise']);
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
