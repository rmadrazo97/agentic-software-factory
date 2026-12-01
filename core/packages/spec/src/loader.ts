// The `SpecApi` the service holds: `load` runs every layer (validate.ts) over the FACTORY_FILES
// read at the protected head, plus the v0.3 parts: the lock reader, the pack tree hash, the
// policy combine table and the onboarding templates. Pure: no I/O beyond the package's schemas.
import type { PolicySpec, Repo, SpecApi, SpecResult } from '@asf/api';
import { unbuiltExplain } from '@asf/api';
import { combine } from './combine/table.js';
import { checkModelMap } from './model-map.js';
import { renderOnboarding } from './onboard/render.js';
import { treeHash } from './pack/tree-hash.js';
import { readLock } from './resolve/lock.js';
import { validateFactory } from './validate.js';

export type { ValidationOptions, ValidationReport, ValidationTarget } from './validate.js';
export { validateFactory } from './validate.js';

interface LoadInput {
  files: Map<string, Buffer | null>;
  commit: string;
  controlRepo: Repo;
}

/** `SpecApi.load`: a listed `core:<policy>` is refused here; the service applies it with the pack. */
function load(i: LoadInput): SpecResult {
  const report = validateFactory(
    i.files,
    { commit: i.commit, controlRepo: i.controlRepo },
    { requirePackPolicies: true },
  );
  if (report.problems.length > 0 || !report.config) return { ok: false, problems: report.problems };
  return { ok: true, config: report.config };
}

/**
 * v0.3 §3.5: the same as `load`, with the loaded core pack's policies (`loadPack(...).policies`)
 * combined under the floor rule, so the effective policy is the tightest of local and pack.
 */
export function loadWithPack(i: LoadInput & { packPolicies: ReadonlyMap<string, PolicySpec> }): SpecResult {
  const report = validateFactory(
    i.files,
    { commit: i.commit, controlRepo: i.controlRepo },
    { packPolicies: i.packPolicies },
  );
  if (report.problems.length > 0 || !report.config) return { ok: false, problems: report.problems };
  return { ok: true, config: report.config };
}

/** The `SpecApi` the service holds (`ServiceContext.spec`). */
export const spec: SpecApi = {
  load,
  checkModelMap: (previous, next) => checkModelMap(previous, next),
  readLock,
  treeHash,
  combine,
  renderOnboarding,
  // v0.4 §3.3: a placeholder (V4-0) that throws `SpecNotBuilt` until V4-3 builds `src/explain/**`.
  ...unbuiltExplain(),
};
