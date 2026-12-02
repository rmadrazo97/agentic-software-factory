// The spec side of MAP's switch (plan-v1.x MAP "Seam, switch"): three subset rows move from
// `refused` to `enforced`, each with the narrowing below, written in the shape of
// `spec/src/subset-table.ts` (`SubsetValue` → `Narrowing`) so the contracts agent can paste them in.
// The types are structural copies: this package imports `@asf/api` only, so spec can import it.
//
// What stays as is: `areas[].apps` (enforced since v0.1; guardrails already refuses an unknown
// name), `mergeTiers.autoMerge.apps` (report-only, inv-43; guardrails refuses an unknown name),
// and the duplicate-root refusal (`guardrail.app-repo-duplicate`, which `appRootKey` makes
// blind to a trailing `/`).
// The rows live in `@asf/api` (`map-rules.ts`) since the fix round: `spec` reads them from there,
// so a default start never loads this package (inv-X-2). Re-exported unchanged.
export {
  appEnvironmentNarrow,
  appPathNarrow,
  appRootKey,
  MAP_SUBSET_ROWS,
  type NarrowingLike,
  readersNarrow,
  type SubsetRowLike,
  type SubsetValueLike,
} from '@asf/api';
