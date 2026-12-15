// The checks `build:ofs` runs after a build (plan-ofs §8.2): the packs' vendored files, mapped as
// `factory install` maps them, in a synthetic profile 1 tree (`@asf/factory` `checkVendoredPacks`).
import { checkVendoredPacks, vendorPack } from '@asf/factory';
import { type BuiltPack, packOutput } from './build.js';

/** The vendored files of `packs` (`.factory/`-relative path → text), as install writes them. */
export function vendored(packs: readonly BuiltPack[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of packs) {
    for (const [path, text] of vendorPack(p.name, packOutput(p))) {
      if (Object.hasOwn(out, path)) throw new Error(`two packs vendor ${path}`);
      out[path] = text;
    }
  }
  return out;
}

/**
 * The synthetic-tree check of core alone, of core with each add-on, and of all four. One line per
 * problem; empty when every combination is a valid profile 1 tree.
 */
export function checkBuilt(packs: readonly BuiltPack[]): string[] {
  const core = packs.filter((p) => p.name === 'core');
  const sets = [core, ...packs.filter((p) => p.name !== 'core').map((p) => [...core, p]), packs];
  const out = new Set<string>();
  for (const set of sets) {
    const names = set.map((p) => p.name);
    for (const d of checkVendoredPacks(vendored(set), names)) {
      out.add(`[${names.join('+')}] ${d.file}${d.path ? ` ${d.path}` : ''}: ${d.code}: ${d.message}`);
    }
  }
  return [...out];
}
