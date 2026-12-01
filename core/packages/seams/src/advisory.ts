// v0.8 agentic defence (plan-v0.8-security §4; spike DW-1 failed, so no dependency-graph SBOM): the
// dependency watch's two seams. `DependencyScanner` turns the lockfiles `Forge.lockfiles` lists
// into rows: OSV-Scanner, pinned, run in a sandbox with no model, its JSON parsed as data (rows only;
// it sends nothing). `AdvisorySource` asks one advisory database about the public, non-private rows
// only (review A9): OSV at `api.osv.dev`, the only host the watch's egress allows. Both throw
// `AdvisoryUnavailable` rather than answer empty, so a caller reads a throw as "not checked" and
// closes nothing (fail closed).
import type { AdvisoryEcosystem, AdvisorySeverity } from '@asf/api';

/** One resolved package of a lockfile. `name` and `version` pass `PACKAGE_TOKEN_RE` or the row is rejected. */
export interface DepRow {
  ecosystem: AdvisoryEcosystem;
  name: string;
  version: string;
  /** The lockfile resolves it from the ecosystem's public registry (never a private index or a path). */
  publicRegistry: boolean;
}

/** A lockfile at a commit, as `Forge.lockfiles` names it (the path's base name is in `LOCKFILE_TABLE`). */
export interface LockfileRef {
  path: string;
  ecosystem: AdvisoryEcosystem;
}

/** A lockfile's bytes, read at the same commit (`Forge.readProtected`), for the scanner. */
export interface LockfileText extends LockfileRef {
  text: Buffer;
}

/** What the scanner made of the lockfiles: rows, rows it rejected (hostile or malformed), files it could not parse. */
export interface DepScan {
  rows: DepRow[];
  /** Rows whose name or version failed the shape check: counted "not watched", never shown. */
  rejected: number;
  /** Lockfile paths (from the input) the scanner could not parse: "not watched". */
  unparsed: string[];
}

/** OSV-Scanner's extraction half, sandboxed and pinned. Throws `AdvisoryUnavailable`. */
export interface DependencyScanner {
  scan(files: readonly LockfileText[]): Promise<DepScan>;
}

/** One advisory on one row. No summary, details or reference: nothing free-form crosses this seam. */
export interface AdvisoryHit {
  row: DepRow;
  /** The advisory's own ID (`ADVISORY_ID_RE`). */
  id: string;
  /** Its aliases (`ADVISORY_ID_RE`), at most `ADVISORY_ALIASES_MAX`. */
  aliases: string[];
  severity: AdvisorySeverity;
  /** The fixed versions the record names above `row.version`; `reviewed`: a reviewed GHSA names it. */
  fixed: { version: string; reviewed: boolean }[];
  /** An OSV `MAL-` record (or an alias of one). */
  malicious: boolean;
  published: Date;
}

/** One advisory database. `query` throws `AdvisoryUnavailable`; it never answers empty for "down". */
export interface AdvisorySource {
  query(rows: readonly DepRow[]): Promise<AdvisoryHit[]>;
}
