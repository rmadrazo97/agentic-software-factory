// "It executes nothing" (security README, sensor): the sensor's source imports only Node built-ins
// and its own files, and holds no way to run code or a process. Dependency-cruiser holds the import
// half for the whole tree (`script-monitor-sensor-node-only`); this test holds both here.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = fileURLToPath(new URL('.', import.meta.url));
const sources = readdirSync(dir)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => ({ f, text: readFileSync(`${dir}${f}`, 'utf8') }));

const BUILTINS_ALLOWED = ['node:crypto', 'node:fs/promises', 'node:path', 'node:url'];

describe('the sensor source', () => {
  it('exists', () => expect(sources.length).toBeGreaterThan(5));

  it.each(sources)('$f imports only allowed Node built-ins and its own files', ({ text }) => {
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)) {
      const spec = m[1] as string;
      expect(spec.startsWith('./') || BUILTINS_ALLOWED.includes(spec), spec).toBe(true);
    }
  });

  it.each(sources)('$f holds no way to run code or a process', ({ text }) => {
    const code = text.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const bad of [
      /\beval\s*\(/,
      /\bnew\s+Function\b/,
      /child_process/,
      /node:vm\b/,
      /worker_threads/,
      /\bimport\s*\(/,
      /\brequire\s*\(/,
      /\bspawn\b|\bexec(File|Sync)?\s*\(/,
      /writeFile|rm\(|unlink|chmod|symlink/,
    ]) {
      expect(bad.test(code), String(bad)).toBe(false);
    }
  });
});
