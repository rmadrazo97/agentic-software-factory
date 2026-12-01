// v0.8 agentic defence (plan-v0.8-security §3 "write new", §4; VS-4). Spike DW-1 failed (the
// dependency-graph SBOM is not readable for ring 0), so the watch reads lockfiles itself:
// - `osvScanner`: OSV-Scanner, pinned by version and digest, run by a `ScannerExec` (a sandbox with
//   no model, no credential and no egress) on the lockfiles `Forge.lockfiles` names; its JSON is
//   parsed as data into shape-checked `DepRow`s, each marked public or not from the lockfile text.
// - `osvSource`: OSV's batch query at `api.osv.dev` (the only host the watch reaches), sent the
//   public, non-private rows only (review A9), then each record's fixed fields.
// Both throw `AdvisoryUnavailable` rather than answer empty, so the watch counts "not checked".
// Nothing here is constructed unless VS-6 wires the watch (off by default).
export { httpsHost, PUBLIC_REGISTRY_HOSTS, type PublicRowTest, publicRowsOf } from './registry.js';
export {
  EMPTY_ZIP,
  LOCKFILE_MAX_BYTES,
  OSV_SCANNER_PIN,
  type OsvScannerOptions,
  osvScanner,
  SCAN_DB_ROOT,
  SCAN_FILES_MAX,
  SCAN_ROOT,
  SCAN_TIMEOUT_MS,
  SCANNER_DIGEST_RE,
  SCANNER_OK_EXIT_CODES,
  SCANNER_OUTPUT_MAX_BYTES,
  type ScannerExec,
  type ScannerJob,
  scannerArgv,
  scannerDatabases,
} from './scanner.js';
export {
  OSV_ANSWER_MAX_BYTES,
  OSV_API_HOST,
  OSV_BATCH_MAX,
  OSV_PAGES_MAX,
  OSV_RECORDS_MAX,
  OSV_TIMEOUT_MS,
  type OsvFetch,
  type OsvSourceOptions,
  osvSource,
} from './source.js';
export { compareVersions } from './version.js';
