// v0.7 (plan-v0.7 §5, §6) store queries: wave-A placeholders (V7-0). V7-1 replaces each with the
// real query over `model_calls`, `runs`, `budget_notices` and `credential_leases`
// (migrations/20261206000000000_key_route.sql). Until then every call throws `StoreNotBuilt`, so a
// caller fails closed: no call is admitted, no run starts on a key route, no notice is sent.
import type { StoreQueries } from '@asf/api';
import type { Db } from './db.js';

/** A v0.7 query that V7-1 has not built yet. */
export class StoreNotBuilt extends Error {
  override readonly name = 'StoreNotBuilt';
  constructor(readonly method: string) {
    super(`store: ${method} is not built yet (V7-1)`);
  }
}

type KeyRouteQueries = Pick<
  StoreQueries,
  | 'setRunMeter'
  | 'addCall'
  | 'spendOf'
  | 'addReportedUsd'
  | 'monthSpend'
  | 'putNotice'
  | 'setBudgetHold'
  | 'budgetQueued'
  | 'expireBudgetQueued'
  | 'issueLease'
  | 'endLeases'
>;

const notBuilt = (method: string) => () => Promise.reject(new StoreNotBuilt(method));

/** The v0.7 queries bound to `db` (placeholders until V7-1). */
export function keyRouteQueries(_db: Db): KeyRouteQueries {
  return {
    setRunMeter: notBuilt('setRunMeter'),
    addCall: notBuilt('addCall'),
    spendOf: notBuilt('spendOf'),
    addReportedUsd: notBuilt('addReportedUsd'),
    monthSpend: notBuilt('monthSpend'),
    putNotice: notBuilt('putNotice'),
    setBudgetHold: notBuilt('setBudgetHold'),
    budgetQueued: notBuilt('budgetQueued'),
    expireBudgetQueued: notBuilt('expireBudgetQueued'),
    issueLease: notBuilt('issueLease'),
    endLeases: notBuilt('endLeases'),
  };
}
