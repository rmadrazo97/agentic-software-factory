// v0.8 agentic defence: reference fakes of the watch's two seams (`DependencyScanner`,
// `AdvisorySource`). Scripted, recorded and switchable to "down", so the watch's tests and the
// e2e scenario (ce) run without OSV-Scanner or `api.osv.dev`.
import { PACKAGE_TOKEN_RE } from '@asf/api';
import type { AdvisoryHit, AdvisorySource, DependencyScanner, DepRow, DepScan, LockfileText } from '../advisory.js';
import { AdvisoryUnavailable } from '../errors.js';

/**
 * Rows per lockfile path, scripted. A path never scripted is `unparsed`; a scripted row whose name
 * or version fails `PACKAGE_TOKEN_RE` is `rejected` (the real scanner's shape check).
 */
export class FakeDependencyScanner implements DependencyScanner {
  private readonly byPath = new Map<string, DepRow[]>();
  /** Every call's input paths, in order. */
  readonly calls: string[][] = [];
  down = false;

  setRows(path: string, rows: readonly DepRow[]): void {
    this.byPath.set(
      path,
      rows.map((r) => ({ ...r })),
    );
  }

  async scan(files: readonly LockfileText[]): Promise<DepScan> {
    this.calls.push(files.map((f) => f.path));
    if (this.down) throw new AdvisoryUnavailable('scanner unavailable');
    const out: DepScan = { rows: [], rejected: 0, unparsed: [] };
    for (const f of files) {
      const rows = this.byPath.get(f.path);
      if (rows === undefined) {
        out.unparsed.push(f.path);
        continue;
      }
      for (const r of rows) {
        if (PACKAGE_TOKEN_RE.test(r.name) && PACKAGE_TOKEN_RE.test(r.version)) out.rows.push({ ...r });
        else out.rejected += 1;
      }
    }
    return out;
  }
}

/**
 * Hits per `ecosystem/name@version`, scripted. `queried` records every row sent, so a test can
 * assert that no private or non-public row ever left (review A9).
 */
export class FakeAdvisorySource implements AdvisorySource {
  private readonly hits = new Map<string, Omit<AdvisoryHit, 'row'>[]>();
  /** Every row any `query` was sent, in order. */
  readonly queried: DepRow[] = [];
  down = false;

  setHits(row: Pick<DepRow, 'ecosystem' | 'name' | 'version'>, hits: readonly Omit<AdvisoryHit, 'row'>[]): void {
    this.hits.set(
      rowKey(row),
      hits.map((h) => ({ ...h, aliases: [...h.aliases], fixed: [...h.fixed] })),
    );
  }

  async query(rows: readonly DepRow[]): Promise<AdvisoryHit[]> {
    if (this.down) throw new AdvisoryUnavailable('advisory source unavailable');
    this.queried.push(...rows.map((r) => ({ ...r })));
    const out: AdvisoryHit[] = [];
    for (const row of rows) {
      for (const h of this.hits.get(rowKey(row)) ?? []) out.push({ ...h, row: { ...row } });
    }
    return out;
  }
}

function rowKey(r: Pick<DepRow, 'ecosystem' | 'name' | 'version'>): string {
  return `${r.ecosystem}/${r.name}@${r.version}`;
}
