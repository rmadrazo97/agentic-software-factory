// v0.8 agentic defence (plan-v0.8-security §3 "write new", §5 VS-2; inv-91): the Postgres
// `PagedKeys` over `alert_pages` (migration `20261208000000001_sec.sql`): one `alert.raise` page per
// work item key, ever. Insert-only: the first `claim` of a key inserts its row and answers true;
// every later one, concurrent ones included, finds the row and answers false. A key that is not a
// work item key is refused before any query (no row, no page).
import { type PagedKeys, WorkItemKeySchema } from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';

export function pagedKeys(db: Db): PagedKeys {
  return {
    async claim(itemKey: string): Promise<boolean> {
      if (!WorkItemKeySchema.safeParse(itemKey).success) {
        throw new StoreInputError('item', 'alert page: not a work item key');
      }
      const rows = await db.query<{ item_key: string }>(
        'INSERT INTO alert_pages (item_key) VALUES ($1) ON CONFLICT (item_key) DO NOTHING RETURNING item_key',
        [itemKey],
      );
      return rows.length === 1;
    },
  };
}
