// v0.8 agentic defence (plan-v0.8-security §4, §5 VS-4): the Postgres `DepWatchStore` over
// `depwatch_runs` and the `dep_*` columns of `work_items` (migration `20261208000000002_defence.sql`).
// VS-0 leaves a fail-closed stub: every method throws `StoreNotBuilt('depwatch')`.
import type { DepWatchStore } from '@asf/api';
import type { Db } from './db.js';
import { StoreNotBuilt } from './errors-defence.js';

export function depWatchStore(_db: Db): DepWatchStore {
  const no = async (): Promise<never> => {
    throw new StoreNotBuilt('depwatch');
  };
  return {
    recordDepWatchRun: no,
    depWatchRuns: no,
    openDepItem: no,
    markDepItem: no,
    addDepOccurrence: no,
    depFixRunsOn: no,
  };
}
