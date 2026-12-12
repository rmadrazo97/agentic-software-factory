// Test support for the budget: a key-route config (Solo defaults: $300 a month, $6 a run), a
// deployment config with the provider account, the in-memory store, a settable clock and a
// recording logger, and `createBudget` over them.
import type { DeployConfig, EffectiveConfig, ModelAccount, Prices, RunMeter } from '@asf/api';
import type { ServiceLogger } from '../../context.js';
import { type BudgetOptions, createBudget, type LedgerBudget } from '../budget.js';
import { MemoryBudgetStore } from './memory-store.js';

export const T0 = new Date('2026-12-14T10:00:00Z');
export const MODEL = 'claude-sonnet-5-5';
export const HELPER = 'claude-haiku-5';
export const COMMIT_A = 'a'.repeat(40);
export const COMMIT_B = 'b'.repeat(40);

/** Sonnet-like list prices per million tokens; `maxCallUsd` a full-context call. */
export const PRICES: Prices = {
  [MODEL]: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 },
};

export function keyConfig(
  over: Partial<EffectiveConfig['models']> = {},
  maxBudgetUsd: number | null = 6,
): EffectiveConfig {
  return {
    commit: COMMIT_A,
    runner: {
      harness: { type: 'claude-code', version: '2.1.0' },
      model: 'tier/coding-mid',
      maxTurns: 40,
      timeoutMinutes: 45,
      ...(maxBudgetUsd === null ? {} : { limits: { maxBudgetUsd } }),
    },
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
    },
    attended: null,
    apps: {},
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: {},
      areas: [],
      approveMerge: { maxLines: 200, require: ['factory/verify'] },
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'], maxBudgetUsd: 10 },
      deny: ['.env*'],
    },
    models: {
      provider: 'anthropic',
      plan: 'api',
      tiers: { 'tier/coding-mid': MODEL },
      prices: PRICES,
      monthlyBudgetUsd: 300,
      ...over,
    },
  };
}

export const ACCOUNT: ModelAccount = { spendLimitUsd: 300, tierUsd: 500, checkedOn: '2026-12-01', dedicated: true };

export function deployConfig(usage: boolean, account: ModelAccount | null = ACCOUNT): DeployConfig {
  return {
    sandbox: null,
    proxy: null,
    ...(account ? { modelAccount: account } : {}),
    meter: { usage: { anthropic: usage } },
  };
}

export class RecordingLog implements ServiceLogger {
  readonly lines: { level: string; event: string; fields?: Record<string, unknown> }[] = [];
  info(event: string, fields?: Record<string, string | number | boolean | null>) {
    this.lines.push({ level: 'info', event, ...(fields ? { fields } : {}) });
  }
  warn(event: string, fields?: Record<string, string | number | boolean | null>) {
    this.lines.push({ level: 'warn', event, ...(fields ? { fields } : {}) });
  }
  error(event: string, fields?: Record<string, string | number | boolean | null>) {
    this.lines.push({ level: 'error', event, ...(fields ? { fields } : {}) });
  }
}

export interface World {
  budget: LedgerBudget;
  store: MemoryBudgetStore;
  log: RecordingLog;
  clock: { at: Date; now(): Date };
  cfg: { current: EffectiveConfig | null };
  deploy: { deploy?: DeployConfig };
}

export function world(
  o: { usage?: boolean; config?: EffectiveConfig | null; deploy?: DeployConfig; options?: BudgetOptions } = {},
): World {
  const clock = {
    at: T0,
    now() {
      return this.at;
    },
  };
  const store = new MemoryBudgetStore(() => clock.now());
  const log = new RecordingLog();
  const cfg = { current: o.config === undefined ? keyConfig() : o.config };
  const deploy = { deploy: o.deploy ?? deployConfig(o.usage ?? true) };
  const budget = createBudget(
    { store, factory: { current: () => cfg.current }, config: deploy, log, clock },
    o.options ?? {},
  );
  return { budget, store, log, clock, cfg, deploy };
}

/**
 * Decision 59: the budget with v0.7's enforcing path on (`enforce: true`), kept behind
 * `BUDGET_ENFORCE` so it can be turned back on. Tests of that path use this; `world` is the default
 * (record-only).
 */
export function enforced(o: Parameters<typeof world>[0] = {}): World {
  return world({ ...o, options: { ...o.options, enforce: true } });
}

export const usageRun = (budgetUsd = 6): RunMeter => ({
  meterMode: 'usage',
  startClass: 'person-accepted',
  budgetUsd,
  callCap: null,
});
export const countRun = (callCap = 4): RunMeter => ({
  meterMode: 'count',
  startClass: 'person-accepted',
  budgetUsd: 6,
  callCap,
});
