// `@asf/pack-core`: the built-in core pack (C7). `packs.core` resolves to `corePack` in v0.1.
import type { CorePack } from '@asf/api';
import { composeCorePack } from './compose.js';
import { PackError } from './problems.js';
import { PACK_ROOT } from './root.js';
import { readPackSources } from './sources.js';

export { lintPack } from './check.js';
export { formatPackProblem, PACK_RULES, PackError, type PackProblem, type PackRule } from './problems.js';

export { PACK_ROOT } from './root.js';

/** Reads and checks the pack's shipped files; throws `PackError` on any problem (fail closed). */
export function loadCorePack(root: string = PACK_ROOT): CorePack {
  const { sources, problems } = readPackSources(root);
  if (problems.length > 0 || sources === null) throw new PackError(problems);
  return composeCorePack(sources);
}

export const corePack: CorePack = loadCorePack();
