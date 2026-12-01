// v0.8 agentic defence (plan-v0.8-security §3 "write new", §5 VS-1): the Postgres `TriggerStore`
// over `hook_deliveries` and `alert_events` (migration `20261208000000000_trg.sql`). VS-0 leaves a
// fail-closed stub: every method throws `StoreNotBuilt('triggers')`.
import type { TriggerStore } from '@asf/api';
import type { Db } from './db.js';
import { StoreNotBuilt } from './errors-defence.js';

export function triggerStore(_db: Db): TriggerStore {
  const no = async (): Promise<never> => {
    throw new StoreNotBuilt('triggers');
  };
  return { claimHookDelivery: no, purgeHookDeliveries: no, alertCounts: no, insertAlertRun: no, alertOfRun: no };
}
