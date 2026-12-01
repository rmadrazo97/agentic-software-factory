// Structural checks: the package is pure. No clock, randomness, environment, file, process or
// network access in shipped code, and imports only from @asf/api, zod and node:crypto.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const shipped = readdirSync(SRC)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => ({ f, text: readFileSync(join(SRC, f), 'utf8') }));

describe('pure functions only', () => {
  it('finds the shipped modules', () => {
    expect(shipped.map((s) => s.f).sort()).toEqual([
      'index.ts',
      'proposed-contract.ts',
      'record.ts',
      'release-mark.ts',
      'replay.ts',
      'rings.ts',
      'sre.ts',
      'version.ts',
    ]);
  });

  it.each([
    ['the clock', /Date\.now\(|new Date\(\)/],
    ['randomness', /Math\.random|randomUUID|randomBytes/],
    ['the environment', /process\./],
    ['the network', /\bfetch\(|node:https?|node:net/],
    ['files', /node:fs|node:child_process/],
  ])('no module reads %s', (_n, re) => {
    for (const { f, text } of shipped) expect(`${f}: ${re.test(text)}`).toBe(`${f}: false`);
  });

  it('imports only @asf/api, zod, node:crypto and siblings', () => {
    for (const { f, text } of shipped) {
      for (const m of text.matchAll(/from '([^']+)'/g)) {
        expect(`${f} -> ${m[1]}`).toMatch(/ -> (@asf\/api|zod|node:crypto|\.\/[a-z-]+\.js)$/);
      }
    }
  });
});
