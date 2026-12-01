// Writes `templates/ci/script-monitor/monitor.mjs`: the script-monitor sensor bundled from
// `@asf/script-monitor`'s `src/sensor/main.ts` into one Node file with no dependency. Run it from
// the repository after any change under that folder:
//
//   node packs/security/scripts/bundle-monitor.mjs
//
// The header records a hash of the sensor's sources; a pack test recomputes it, so a stale bundle
// fails the tests instead of shipping. The bundler is the workspace's own (rolldown, via vite), as
// for the core pack's code-health step: nothing is installed for it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const coreRoot = join(packRoot, '..', '..', 'core');
const sensorDir = join(coreRoot, 'packages', 'script-monitor', 'src', 'sensor');
const out = join(packRoot, 'templates', 'ci', 'script-monitor', 'monitor.mjs');

/** The same hash `templates.test.ts` computes: every non-test `.ts` file of the sensor, by name. */
function sourceHash() {
  const h = createHash('sha256');
  for (const name of readdirSync(sensorDir).sort()) {
    if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
    h.update(`${name}\0${readFileSync(join(sensorDir, name), 'utf8')}\0`);
  }
  return h.digest('hex');
}

const requireFromCore = createRequire(join(coreRoot, 'package.json'));
const requireFromVite = createRequire(requireFromCore.resolve('vite'));
const { rolldown } = await import(pathToFileURL(requireFromVite.resolve('rolldown')).href);

const bundle = await rolldown({
  input: join(sensorDir, 'main.ts'),
  platform: 'node',
  external: [/^node:/],
  treeshake: true,
});
const { output } = await bundle.generate({ format: 'esm', comments: { legal: false, annotation: false } });
await bundle.close();
if (output.length !== 1) throw new Error(`expected one chunk, got ${output.length}`);
const code = output[0].code;
const imports = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
const bad = imports.filter((s) => !s.startsWith('node:'));
if (bad.length > 0) throw new Error(`the bundle imports more than Node built-ins: ${bad.join(', ')}`);

const header = [
  '// biome-ignore-all lint: a generated bundle; its source is linted where it lives.',
  '// The script-monitor sensor (plan-v1.x SEC; security README, "Proactive defence"). Copy it to',
  '// `.github/script-monitor/monitor.mjs`. Node 22, Node built-ins only, no dependency, no model.',
  '// Generated from core/packages/script-monitor/src/sensor/main.ts by',
  '// packs/security/scripts/bundle-monitor.mjs. Do not edit: regenerate it.',
  `// source-sha256: ${sourceHash()}`,
  '',
].join('\n');
writeFileSync(out, `${header}${code}`);
// The workspace's formatter, so the bundle passes `biome check` like every other file.
execFileSync(join(coreRoot, 'node_modules', '.bin', 'biome'), ['check', '--write', out], {
  cwd: coreRoot,
  stdio: 'inherit',
});
console.log(`wrote ${out}`);
