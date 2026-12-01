// `@asf/pack-core`: the core pack's source and the tests' fixture (C7). v0.1 and v0.2 built it into
// the service; from v0.3 (plan-v0.3 §3.5) the service loads the pinned pack from its files with
// `loadPack` and no longer imports this package. `loadCorePack` reads the same files the same way.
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
