// `factory-admin tracker export [--dry-run]` (plan-v0.8 3.2, Ring 0 migration): one tracker issue
// per open item and the key mapping (`export.ts`). Output: counts and keys only, never a title.
// The mapping needs a store query that the launch contract does not have yet (request V8-4 §2):
// until the store offers `mapLegacyItem`, the command refuses before it creates any issue, so a
// rerun can never duplicate issues it could not map.
import { ADMIN_EXIT, type AdminCommand, type AdminDeps } from '../admin-command.js';
import { exportOpenItems, type ExportReport, type MapLegacyItem } from './export.js';

/** The store's mapping query, when the store has it (request V8-4 §2); null otherwise. */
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
