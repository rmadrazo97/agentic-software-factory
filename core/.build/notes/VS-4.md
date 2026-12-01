# VS-4: the dependency watch (plan-v0.8-security §5; DW-1's fallback)

Acceptance: inv-87, inv-88, on recorded OSV-Scanner and api.osv.dev fixtures with hostile names,
paths and summaries (`advisory-osv/src/testing/fixtures`). Off by default: nothing runs unless VS-6
sets `ServiceContext.defence.{depWatch, dependencyScanner}` (and `advisories` unless `osv: false`).

## Built
- `advisory-osv`: `osvScanner({exec, digest})` (OSV-Scanner `v2.2.2`, digest required; files written
  as `/scan/in/<n>/<table name>`, never the repo path; JSON parsed as data; vulnerability fields
  ignored; rows shape-, ecosystem- and source-checked, rejected rows counted; `publicRowsOf` marks
  each row public only from the lockfile text) and `osvSource()` (querybatch + `/v1/vulns/<id>` at
  `api.osv.dev` only; refuses a non-public row before any request; ID, aliases, severity, reviewed
  fixed versions above current, `MAL-`, publish time; no summary/details/reference crosses). Both
  pass `dependencyScannerContract` / `advisorySourceContract`.
- `forge-github`: `lockfilesOf` (`dependencies.ts`) and `GitHubForge.lockfiles` (mirror `ls-tree`).
- `store/src/depwatch.ts`: the Postgres `DepWatchStore`.
- `service/src/watch/**`: `runDepWatch`, `tickDepWatch`, `findingsOf`, `maliciousRunGuard`.
- `events/poll.ts`: forge alerts join watch findings (occurrence, no item); a new forge alert's item
  is keyed `forgeDepKey(eco, package, GHSA)` so the watch joins it later; event runs get `security`
  for critical/high/`MAL-`. `events/fields.ts`: `MAL-` tracker item is kind + `critical` only;
  acceptance per finding kind. `release/src/sre.ts`: watch briefs (package quoted as data, the one
  reviewed fix or none, `MAL-` removal + rotate), `forgeDepKey`. `tracker-github/src/mapping.ts`:
  `unknown` severity, optional `package`/`version` in code spans.

## Choices (safer or forward-compatible)
- The scanner sandbox gets **no** egress (`allowHosts: []`), narrower than "api.osv.dev only": the
  scanner extracts, the service queries (security README: "the service, never a sandbox, gains
  api.osv.dev"); a scanner query would send private rows. The argv (`--offline-vulnerabilities
  --no-resolve --all-packages`) must be confirmed on the pinned release (a spike line, like DW-1);
  if the pin refuses to run offline the exec fails and the watch shows "not checked".
- Public-registry rows: per row for package-lock/shrinkwrap, pnpm, yarn, Cargo, uv, poetry, composer,
  NuGet; per file (every URL host public, no path/VCS marker) for the rest. Registries set outside
  the lockfile (`.npmrc`, Yarn 2, GOPROXY, Go module names) are invisible: `privatePrefixes` covers.
- Rows not sent (non-public, private prefix) count as "not checked"; `osv: false` makes every row
  "not checked". A lockfile with a rejected row is found by rescanning each file alone (only when
  `rejected > 0`) and shown "not watched"; an odd path shows by its table name, never read.
- Fixed version: each vulnerability (hits linked by shared IDs) offers its first reviewed fix; one
  is named only if all agree, else null (no exception). Adapters list fixed versions ascending.
- Per-app cap: `DEP_WATCH_RUN_CAP = 3` runs/app/UTC day over dep-keyed items (forge items keyed
  by `forgeDepKey` count too); findings handled most urgent first; waiting items start on a later
  day's sighting while their draft is unexpired.
- `maliciousRunGuard` reads open `MAL-` items from the watch's `event.item_opened` rows + store;
  unreadable → no test credentials. VS-6 applies it (credentials are VS-6's).
- Not done: closed-item blocking (`KEY_BLOCK_DAYS`) needs a store read (request VS-4 §4); package
  and version in tracker items need `EventFields` (request §2); `forgeContract` cases (request §1).
