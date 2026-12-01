// The `SpecApi` the service holds: `load` runs every layer (validate.ts) over the FACTORY_FILES
// read at the protected head, plus the v0.3 parts: the lock reader, the pack tree hash, the
// policy combine table and the onboarding templates, and (v0.4) `explain`. Pure: no I/O beyond
// the package's schemas.
import type { PolicySpec, Repo, SpecApi, SpecResult } from '@asf/api';
import { combine } from './combine/table.js';
import { explain } from './explain/index.js';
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
 * v0.5: `agentTools`, the loaded pack's implementer tools (`PackAgent.tools`), sets
 * `lane.agentTools`; absent, it is left out (none). `withPackAgentTools` does the same after `load`.
 */
export function loadWithPack(
  i: LoadInput & { packPolicies: ReadonlyMap<string, PolicySpec>; agentTools?: readonly string[] },
): SpecResult {
  const report = validateFactory(
    i.files,
    { commit: i.commit, controlRepo: i.controlRepo },
    { packPolicies: i.packPolicies, ...(i.agentTools ? { packAgentTools: i.agentTools } : {}) },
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
  explain,
};
