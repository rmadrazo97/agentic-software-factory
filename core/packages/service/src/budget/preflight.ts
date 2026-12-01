// The provider limit and tier against the month (plan-v0.7 3.4; inv-68), pure: `Budget.preflight`
// on a key route, at service start and at each run start. Moved from route-anthropic `caps.ts` by V7-0.
import { type MeterMode, type ModelAccount, PROVIDER_CHECK_MAX_DAYS, toMicros } from '@asf/api';
import type { Refusal } from '@asf/seams';

export interface PreflightFacts {
  mode: MeterMode;
  monthlyBudgetUsd: number;
  account: ModelAccount;
  now: Date;
}

/**
 * `budget.preflight` on a key route, at service start and at each run start. Refusals stop starts;
 * `needsYou` lines do not.
 *   - `monthlyBudgetUsd ≤ tierUsd`, else `budget-over-tier`.
 *   - count mode: `spendLimitUsd ≤ monthlyBudgetUsd` (the provider limit is the hard stop, so it sits
 *     at the cap); usage mode: `spendLimitUsd ≥ monthlyBudgetUsd` (the backstop above it); else
 *     `provider-limit-mismatch`.
 *   - `dedicated` false: `provider-key-shared` (a shared key undercounts).
 */
export function preflight(f: PreflightFacts): { refusals: Refusal[]; needsYou: string[] } {
  const refusals: Refusal[] = [];
  const needsYou: string[] = [];
  const a = f.account;
  const month = toMicros(f.monthlyBudgetUsd);
  if (month > toMicros(a.tierUsd)) {
    refusals.push({ rule: 'budget-over-tier', message: 'monthlyBudgetUsd is above the provider tier.' });
  }
  const limit = toMicros(a.spendLimitUsd);
  if (f.mode === 'count' ? limit > month : limit < month) {
    refusals.push({
      rule: 'provider-limit-mismatch',
      message:
        f.mode === 'count'
          ? 'Count mode: the provider spend limit must be at or below monthlyBudgetUsd.'
          : 'Usage mode: the provider spend limit must be at or above monthlyBudgetUsd.',
    });
  }
  if (!a.dedicated) {
    refusals.push({
      rule: 'provider-key-shared',
      message: 'The model key and workspace must be dedicated to the factory.',
    });
  }
  const checked = /^\d{4}-\d{2}-\d{2}$/.test(a.checkedOn) ? Date.parse(`${a.checkedOn}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(checked)) {
    refusals.push({ rule: 'provider-check-date', message: 'modelAccount.checkedOn is not a YYYY-MM-DD date.' });
  } else if (f.now.getTime() - checked > PROVIDER_CHECK_MAX_DAYS * 24 * 60 * 60 * 1000) {
    needsYou.push(`The provider limit and tier were last checked on ${a.checkedOn}: check them again.`);
  }
  return { refusals, needsYou };
}
