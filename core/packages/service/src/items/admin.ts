// `factory-admin tracker export [--dry-run]` (plan-v0.8 3.2, Ring 0 migration): one tracker issue
// per open item and the key mapping (`export.ts`). Output: counts and keys only, never a title.
// The mapping is the store's `mapLegacyItem` (api `LaunchStore`); a store without it (a test
// double) refuses before any issue is created, so a rerun can never duplicate issues it could not map.
// The factory must be paused (the service's tracker poll stops while it is), so no poll records an
// exported issue between its creation and its mapping.
import { ADMIN_EXIT, type AdminCommand, type AdminDeps } from '../admin-command.js';
import { type ExportReport, exportOpenItems, type MapLegacyItem } from './export.js';

/** The store's mapping query; null for a store object without it (the command then refuses). */
export function storeMapLegacyItem(store: AdminDeps['store']): MapLegacyItem | null {
  const q = (store as unknown as { mapLegacyItem?: unknown }).mapLegacyItem;
  return typeof q === 'function' ? (q.bind(store) as MapLegacyItem) : null;
}

export function renderExport(r: ExportReport, dryRun: boolean): string {
  const lines = r.moved.map((m) => `${m.legacyKey} ${m.key}`);
  lines.push(
    `${dryRun ? 'would export' : 'exported'} ${r.moved.length}; already in the tracker ${r.skipped.alreadyInTracker}; raised, not exported ${r.skipped.raised}`,
  );
  if (r.stopped) {
    lines.push(
      r.stopped.orphan
        ? `stopped at ${r.stopped.legacyKey}: issue ${r.stopped.orphan} exists without a mapping; close it by hand before a rerun`
        : `stopped at ${r.stopped.legacyKey}: the tracker refused; rerun to continue`,
    );
  }
  return lines.join('\n');
}

export const trackerExportCommand: AdminCommand = {
  name: 'tracker',
  usage: 'tracker export [--dry-run]',
  async run(args, deps) {
    const [sub, ...rest] = args;
    const dryRun = rest.length === 1 && rest[0] === '--dry-run';
    if (sub !== 'export' || (rest.length > 0 && !dryRun)) {
      return { code: ADMIN_EXIT.usage, out: 'usage: factory-admin tracker export [--dry-run]' };
    }
    const mapItem = storeMapLegacyItem(deps.store);
    if (!mapItem && !dryRun) {
      return { code: ADMIN_EXIT.notBuilt, out: 'tracker export: the store cannot write the key mapping yet' };
    }
    // Correctness review 8: the export creates each issue before it maps it, from another process; a
    // service poll in between would record the issue as a new (gated) item and the mapping would then
    // fail. The poll does not run while the factory is paused, so the export runs only then.
    if (!dryRun && !(await deps.store.getFactoryState()).paused) {
      return {
        code: ADMIN_EXIT.usage,
        out: 'tracker export: pause the factory first (factory pause), then export, then factory resume',
      };
    }
    const report = await exportOpenItems(
      { store: deps.store, tracker: deps.tracker },
      mapItem ??
        (async () => {
          throw new Error('dry run');
        }),
      { dryRun },
    );
    return { code: report.stopped ? ADMIN_EXIT.failed : ADMIN_EXIT.ok, out: renderExport(report, dryRun) };
  },
};
