// The sensor's fixed names (security README, "Proactive defence"). Everything under the monitor's
// folder is named from the inventory's IDs, which this file's pattern bounds: never from a URL, a
// response header or a response body. Node built-ins only in src/sensor/ (dependency-cruiser):
// the sensor is bundled into one file a client commits.

/** The folder in the client's repo. `.github/**` is an always-human path: no lane can merge a hash. */
export const MONITOR_DIR = '.github/script-monitor';
/** The inventory, written by people only. */
export const INVENTORY_FILE = 'inventory.json';

/**
 * Script and page IDs: lower case, digits and `-`, 1 to 40 characters, starting with a letter or
 * digit. Safe as a file name on every OS (no dot, slash, space or reserved word is possible except
 * the device names, refused below), as a branch segment and as an alert `id` field. 40 keeps the
 * raise key `script:<id>#<64 hex>` within the 128-character dedupe key.
 */
export const ITEM_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Windows device names: refused as IDs so a copy can be checked out anywhere. */
export const RESERVED_IDS: ReadonlySet<string> = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`),
]);

/** Where the sensor keeps one script's baseline record (the only files it ever writes, with `copyPath`). */
export const scriptBaselinePath = (id: string): string => `${MONITOR_DIR}/baseline/scripts/${id}.json`;
/** The byte-exact copy of a script, for the person's diff. Withheld from every alert run's mount (SEC-1). */
export const scriptCopyPath = (id: string): string => `${MONITOR_DIR}/copies/${id}.txt`;
/** One page's security-header baseline (header values are short text, kept inline). */
export const pageBaselinePath = (id: string): string => `${MONITOR_DIR}/baseline/pages/${id}.json`;

/** Branches the sensor opens: `script-monitor/<kind>/<id>/<first 16 hex of the new hash>`. */
export const BRANCH_PREFIX = 'script-monitor/';
export const scriptBranch = (id: string, sha256: string): string =>
  `${BRANCH_PREFIX}script/${id}/${sha256.slice(0, 16)}`;
export const pageBranch = (id: string, sha256: string): string => `${BRANCH_PREFIX}page/${id}/${sha256.slice(0, 16)}`;

/** The label on every issue the sensor opens; open issues with it are how the sensor dedupes them. */
export const ISSUE_LABEL = 'script-monitor';

/** The security headers watched on each inventoried page (lower case). */
export const WATCHED_HEADERS = [
  'content-security-policy',
  'content-security-policy-report-only',
  'integrity-policy',
  'integrity-policy-report-only',
] as const;
export type WatchedHeader = (typeof WATCHED_HEADERS)[number];

/** Defaults the inventory may lower or raise within the bounds in `inventory.ts`. */
export const DEFAULTS = {
  /** A script larger than this is a fetch failure (`too-large`), read no further. */
  maxBytes: 2 * 1024 * 1024,
  /** Per fetch, headers and body together. */
  timeoutMs: 15_000,
  /** Alerts per script per hour; over it alerts are counted and one issue is opened. */
  perScriptHourlyCap: 3,
  /** A sensor pull request older than this gets one issue (ours: security README, 7 days). */
  stalePrDays: 7,
} as const;

/** Bytes of a header value kept in a page baseline (a CSP can be long; a hostile one is cut, never parsed). */
export const HEADER_VALUE_MAX = 8192;
