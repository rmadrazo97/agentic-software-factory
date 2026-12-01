// v0.7 (plan-v0.7 §5) api deltas: routes and the route a model map selects, the new states, the
// new run-log events (names and hosts only, never a key), the deployment's key and account schemas,
// the status, config and digest fields, and the export of a lease. V7-0.
import { describe, expect, it } from 'vitest';
import { ACTIONS } from './actions.js';
import { ConfigViewSchema, DeployModelKeySchema, ModelAccountSchema, PricesSchema } from './config.js';
import { type LOG_EVENTS, type LogEntryInput, parseLogEntry } from './events.js';
import { EXPORT_MAP, exportRuleFor } from './export.js';
import { mask } from './mask.js';
import {
  ANSWER_CLASSES,
  BUDGET_NOTICE_KINDS,
  INJECTION_MODE,
  isKeyRoute,
  KEY_ROUTES,
  MAX_OPEN_CALLS,
  METER_MODES,
  MODEL_REFUSALS,
  MODEL_ROUTES,
  RUN_REASONS,
  routeOf,
  START_CLASSES,
} from './states.js';

const KEY = ['sk', 'ant', 'api03', 'A'.repeat(90)].join('-');

describe('routes (plan-v0.7 3.1, 3.6)', () => {
  it('the two key routes join seat until V7-11; seat is not a key route', () => {
    expect(MODEL_ROUTES).toEqual(['seat', 'anthropic-api', 'openrouter']);
    expect(KEY_ROUTES).toEqual(['anthropic-api', 'openrouter']);
    expect(isKeyRoute('seat')).toBe(false);
    expect(isKeyRoute('openrouter')).toBe(true);
  });

  it('a model map selects its route; any other pair selects none', () => {
    expect(routeOf('anthropic', 'api')).toBe('anthropic-api');
    expect(routeOf('openrouter', 'api')).toBe('openrouter');
    expect(routeOf('anthropic', 'seat')).toBe('seat');
    for (const [p, plan] of [
      ['openrouter', 'seat'],
      ['bedrock', 'api'],
      ['anthropic', 'max'],
      ['', ''],
    ]) {
      expect(routeOf(p ?? '', plan ?? '')).toBeNull();
    }
  });

  it('the new codes', () => {
    expect(METER_MODES).toEqual(['count', 'usage']);
    // v0.8 agentic defence appends `security` (`alert` stays for old rows).
    expect(START_CLASSES).toEqual(['person-accepted', 'alert', 'background', 'security']);
    expect(MODEL_REFUSALS).toEqual([
      'run-cap',
      'call-cap',
      'open-calls',
      'drift',
      'key-form',
      'price-modifier',
      'server-tool',
    ]);
    expect(BUDGET_NOTICE_KINDS).toEqual(['day', 'p80', 'p100']);
    expect(ANSWER_CLASSES).toContain('budget');
    expect(MAX_OPEN_CALLS).toBe(4);
    expect(RUN_REASONS).toEqual(expect.arrayContaining(['limit', 'budget', 'route-changed']));
  });

  it('injection stays off: it turns on in its own human-merged pull request after spike ID-1 (inv-54)', () => {
    expect(INJECTION_MODE).toBe('off');
  });
});

describe('run-log events (names, hosts and codes only)', () => {
  const entry = (event: keyof typeof LOG_EVENTS, data: Record<string, unknown>): LogEntryInput =>
    ({
      event,
      decision: 'info',
      actor: 'service',
      workItemId: null,
      runId: null,
      stepId: null,
      reason: null,
      data,
    }) as unknown as LogEntryInput;

  it('accepts a lease, a refusal, a notice and a budget queue', () => {
    for (const [event, data] of [
      ['credential.issued', { name: 'model-key', host: 'api.anthropic.com' }],
      ['credential.ended', { name: 'model-key', host: 'openrouter.ai' }],
      ['model.refused', { reason: 'run-cap' }],
      ['budget.notice', { kind: 'p80' }],
      ['run.budget_queued', { startClass: 'background' }],
    ] as const) {
      expect(() => parseLogEntry(entry(event, data))).not.toThrow();
    }
  });

  it('refuses a key, a URL or a fragment where a name or host goes, and unknown fields', () => {
    for (const data of [
      { name: KEY, host: 'api.anthropic.com' },
      { name: 'model-key', host: 'https://api.anthropic.com/v1/messages' },
      { name: 'Model Key', host: 'api.anthropic.com' },
      { name: 'model-key', host: 'api.anthropic.com', value: 'x' },
    ]) {
      expect(() => parseLogEntry(entry('credential.issued', data))).toThrow();
    }
    expect(() => parseLogEntry(entry('model.refused', { reason: 'too-expensive' }))).toThrow();
    expect(() => parseLogEntry(entry('budget.notice', { kind: 'p90' }))).toThrow();
  });

  it('every new event is classified for export; a lease leaves with its class and host only', () => {
    for (const e of ['credential.issued', 'credential.ended', 'model.refused', 'budget.notice', 'run.budget_queued']) {
      expect(Object.hasOwn(EXPORT_MAP, e)).toBe(true);
    }
    const r = exportRuleFor('credential.issued', { name: 'model-key', host: 'api.anthropic.com' });
    expect(r).toMatchObject({ event: 'credential.issued', extras: { class: { value: 'model-key' } } });
    expect(JSON.stringify(r)).not.toContain('"name"');
  });
});

describe('deployment config: the key file and the provider account (3.1, 3.4)', () => {
  it('the key is a file and a secret name, never a value', () => {
    expect(DeployModelKeySchema.safeParse({ file: '/etc/asf/model-key', secretRef: 'model-key' }).success).toBe(true);
    for (const bad of [
      { file: 'model-key', secretRef: 'model-key' },
      { file: '/etc/asf/model-key', secretRef: KEY },
      { file: '/etc/asf/model-key', secretRef: 'model-key', value: KEY },
      { file: '/etc/asf/model-key' },
    ]) {
      expect(DeployModelKeySchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 40)).toBe(false);
    }
  });

  it('the account records limit, tier, check date and dedication, strictly', () => {
    const ok = { spendLimitUsd: 300, tierUsd: 500, checkedOn: '2026-12-14', dedicated: true };
    expect(ModelAccountSchema.safeParse(ok).success).toBe(true);
    expect(ModelAccountSchema.safeParse({ ...ok, checkedOn: '14/12/2026' }).success).toBe(false);
    expect(ModelAccountSchema.safeParse({ ...ok, spendLimitUsd: 0 }).success).toBe(false);
    expect(ModelAccountSchema.safeParse({ ...ok, markupPct: 5 }).success).toBe(false);
  });
});

describe('views: status, config and digest gain the spend fields', () => {
  it('a status row carries route, meter mode, dollars and calls; seat has no meter mode', () => {
    const output = ACTIONS.status.output;
    const factory = {
      kind: 'factory',
      health: {
        postgres: { status: 'ok' },
        vm: { status: 'ok' },
        harnessPin: { status: 'ok', pinned: null, found: null },
        config: { status: 'ok', appliedCommit: null, lastFailedCommit: null },
        ciCheck: [],
        extraUsageOffConfirmedAt: null,
      },
      paused: false,
      pauseReason: null,
      dailyRuns: { used: 0, cap: 10 },
      liveStep: null,
      items: [
        {
          key: 'ASF-58',
          app: 'my-app',
          state: 'running',
          reason: null,
          title: 'Add a page',
          runState: 'running',
          waitKind: null,
          tier: null,
          prNumber: null,
          prUrl: null,
          updatedAt: '2026-12-14T10:00:00.000Z',
          modelRoute: 'anthropic-api',
          meterMode: 'usage',
          spendUsd: 1.84,
          reportedUsd: null,
          budgetUsd: 6,
          calls: 12,
          callCap: null,
        },
      ],
    };
    const parsed = output.safeParse(factory);
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues).slice(0, 400));
    const seat = { ...factory, items: [{ ...factory.items[0], modelRoute: 'seat', meterMode: null, spendUsd: null }] };
    expect(output.safeParse(seat).success).toBe(true);
    const bad = { ...factory, items: [{ ...factory.items[0], meterMode: 'estimate' }] };
    expect(output.safeParse(bad).success).toBe(false);
  });

  it('config shows the month, limit, tier and price rows; a row cannot hold a markup', () => {
    const budget = {
      route: 'anthropic-api',
      meterMode: 'usage',
      monthlyBudgetUsd: 300,
      monthSpentUsd: 212,
      monthCounted: true,
      providerLimitUsd: 300,
      tierUsd: 500,
      checkedOn: '2026-12-14',
      prices: [{ model: 'claude-opus-5-5', input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, maxCallUsd: 6.56 }],
    };
    const shape = ConfigViewSchema.shape.budget;
    expect(shape.safeParse(budget).success).toBe(true);
    expect(shape.safeParse(null).success).toBe(true);
    const marked = { ...budget, prices: [{ ...budget.prices[0], markupPct: 10 }] };
    expect(shape.safeParse(marked).success).toBe(false);
  });

  it('the price table refuses a fee row by shape, any key by strictness', () => {
    expect(PricesSchema.safeParse({}).success).toBe(false);
    expect(
      PricesSchema.safeParse({ 'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } }).success,
    ).toBe(false);
  });
});

describe('mask (inv-62)', () => {
  it('masks both key forms wherever they appear', () => {
    const or = ['sk', 'or', 'v1', 'ab'.repeat(32)].join('-');
    const out = mask(`a ${KEY} b ${or} c`);
    expect(out).not.toContain(KEY.slice(10, 30));
    expect(out).not.toContain(or.slice(10, 30));
    expect(out).toBe('a [anthropic-key] b [openrouter-key] c');
  });
});
