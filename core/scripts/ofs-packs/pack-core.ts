// plan-ofs §6.5, §8.6 (WP4): `@asf/pack-core` with its `corePack` built by `packFromVendored` from the
// committed `build:ofs` output, read as `factory install` vendors it. `vitest.config.ts` here aliases
// `@asf/pack-core` to this module, so the tests that take its corePack (the executor harness
// `run/testing/env.ts`, the replay world, the direct importers) run unchanged against a pack from the
// vendored files. Everything else is the real package; add-on packs still come from their loaders.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { corePackFromVendored, vendorPack } from '../../packages/factory/src/index.ts';

export * from '../../../packs/core/src/index.ts';

const CORE = fileURLToPath(new URL('../../../packs/core/', import.meta.url));

function walk(rel: string): string[] {
  return readdirSync(join(CORE, rel)).flatMap((n) => {
    const p = `${rel}/${n}`;
    return statSync(join(CORE, p)).isDirectory() ? walk(p) : [p];
  });
}

const files = new Map([...walk('ofs'), ...walk('x-asf')].map((p) => [p, readFileSync(join(CORE, p), 'utf8')]));
const built = corePackFromVendored(vendorPack('core', files), null);
if (!built.ok) throw new Error(`packFromVendored refused the core pack: ${JSON.stringify(built.diagnostics)}`);

/** The core pack, from the vendored files (a lock-less read: no source, as the folder-built one). */
export const corePack = built.value;
