// v0.8 agentic defence (plan-v0.8-security §3 "write new", §5 VS-2): the Postgres `PagedKeys` over
// `alert_pages` (migration `20261208000000001_sec.sql`): one `alert.raise` page per item key, ever.
// VS-0 leaves a fail-closed stub: `claim` throws `StoreNotBuilt('pages')`, so no page is sent.
import type { PagedKeys } from '@asf/api';
import type { Db } from './db.js';
import { StoreNotBuilt } from './errors-defence.js';

export function pagedKeys(_db: Db): PagedKeys {
  return {
    claim: async () => {
      throw new StoreNotBuilt('pages');
    },
  };
}
