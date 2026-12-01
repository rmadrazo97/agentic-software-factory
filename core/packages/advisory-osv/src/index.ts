// v0.8 agentic defence (plan-v0.8-security §3 "write new", §4; VS-4 builds it). Spike DW-1 failed
// (the dependency-graph SBOM is not readable for ring 0), so the watch reads lockfiles itself:
// - `osvScanner`: OSV-Scanner, pinned by digest, run in a sandbox with no model and no egress, on the
//   lockfiles `Forge.lockfiles` names; its JSON is parsed as data into `DepRow`s (shape-checked).
// - `osvSource`: OSV's batch query at `api.osv.dev` (the only host the watch's egress allows), sent
//   the public, non-private rows only (review A9), then each record's fixed fields.
// Until VS-4 lands both are fail-closed stubs: every call throws `AdvisoryUnavailable`, so the
// watch counts every package "not checked" and opens or closes nothing.
import {
  type AdvisoryHit,
  type AdvisorySource,
  AdvisoryUnavailable,
  type DependencyScanner,
  type DepScan,
} from '@asf/seams';

/** The one host the watch's advisory source talks to (`dataBoundaries`, the compliance sheet). */
export const OSV_API_HOST = 'api.osv.dev';

/** OSV-Scanner's extraction half (VS-4). Stub: throws `AdvisoryUnavailable`. */
export function osvScanner(): DependencyScanner {
  return {
    async scan(): Promise<DepScan> {
      throw new AdvisoryUnavailable('osv-scanner: not built');
    },
  };
}

/** OSV's API (VS-4). Stub: throws `AdvisoryUnavailable`. */
export function osvSource(): AdvisorySource {
  return {
    async query(): Promise<AdvisoryHit[]> {
      throw new AdvisoryUnavailable('osv: not built');
    },
  };
}
