// The `SpecApi` the service holds: `load` runs every layer (validate.ts) over the FACTORY_FILES
// read at the protected head, plus the v0.3 parts: the lock reader, the pack tree hash, the
// policy combine table and the onboarding templates. Pure: no I/O beyond the package's schemas.
import type { Repo, SpecApi, SpecResult } from '@asf/api';
import { combine } from './combine/table.js';
import { checkModelMap } from './model-map.js';
import { renderOnboarding } from './onboard/render.js';
import { treeHash } from './pack/tree-hash.js';
import { readLock } from './resolve/lock.js';
import { validateFactory } from './validate.js';

export type { ValidationReport, ValidationTarget } from './validate.js';
export { validateFactory } from './validate.js';

function load(i: { files: Map<string, Buffer | null>; commit: string; controlRepo: Repo }): SpecResult {
  const report = validateFactory(i.files, { commit: i.commit, controlRepo: i.controlRepo });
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
};
