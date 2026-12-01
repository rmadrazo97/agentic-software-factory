// v0.8 agentic defence (plan-v0.8-security §5 VS-1; inv-92): the alert sources in force. Both
// switches must be merged: a `DeployConfig.hooks` source of kind `alert` naming the app, and
// `alert` in the app's triggers. Neither alone puts a source in force.
import type { EffectiveConfig, HooksConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { effectiveAlertSources, isLogWatchSource } from './effective.js';

const config = (shop: string[], fromApps?: string[]): Pick<EffectiveConfig, 'apps' | 'policy'> =>
  ({
    apps: { shop: { repo: { owner: 'o', name: 'shop' }, ...(fromApps ? { triggers: fromApps } : {}) } },
    policy: { apps: { shop: { triggers: shop } } },
  }) as unknown as Pick<EffectiveConfig, 'apps' | 'policy'>;

const logs = { name: 'shop-logs', kind: 'alert', auth: 'token', secret: 's', app: 'shop', lane: 'log-watch' } as const;
const hooks = (...sources: HooksConfig['sources']): HooksConfig => ({
  listen: { host: '127.0.0.1', port: 1 },
  sources,
});

describe('effectiveAlertSources', () => {
  it('a source naming an app with `alert` merged is in force, with the default caps', () => {
    expect(effectiveAlertSources(config(['request', 'alert']), hooks({ ...logs }))).toEqual([
      {
        source: 'shop-logs',
        app: 'shop',
        lane: 'log-watch',
        auth: 'token',
        caps: { perRuleHour: 2, perHour: 6, perDay: 24 },
        logWatch: true,
      },
    ]);
  });

  it('the copied app triggers win over the policy, as the run-time gate reads them', () => {
    expect(effectiveAlertSources(config(['request', 'alert'], ['request']), hooks({ ...logs }))).toEqual([]);
    expect(effectiveAlertSources(config(['request'], ['alert']), hooks({ ...logs }))).toHaveLength(1);
  });

  it.each([
    ['no hooks', config(['alert']), undefined],
    ['no source', config(['alert']), hooks()],
    ['no `alert` in the triggers', config(['request']), hooks({ ...logs })],
    ['another app', config(['alert']), hooks({ ...logs, app: 'billing' })],
    ['a github source', config(['alert']), hooks({ ...logs, kind: 'github' })],
    ['no lane', config(['alert']), hooks({ ...logs, lane: undefined })],
    ['an app named __proto__', config(['alert']), hooks({ ...logs, app: '__proto__' })],
  ])('%s: nothing in force', (_n, c, h) => {
    expect(effectiveAlertSources(c, h)).toEqual([]);
  });

  it('a lowered cap is kept; log watch is exactly the six fields', () => {
    const [s] = effectiveAlertSources(config(['alert']), hooks({ ...logs, caps: { perDay: 5 } as never }));
    expect(s?.caps).toEqual({ perRuleHour: 2, perHour: 6, perDay: 5 });
    expect(isLogWatchSource({ auth: 'hmac' })).toBe(false);
    expect(isLogWatchSource({ fields: { alert_id: { kind: 'id', required: true } } })).toBe(false);
  });
});
