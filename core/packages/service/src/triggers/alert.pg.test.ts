// v0.8 agentic defence: E-TRG-b's service half on Postgres (plan-v0.8-security §5 VS-1; inv-90,
// inv-92): an authentic log alert queues one `alert` run of class `security` with no item, brief,
// branch or pull request; the same `alert_id` again starts none; past the rule-hour cap alerts are
// `capped` and write nothing. The forged half is `@asf/webhooks`' `intake-token.test.ts`. Needs
// Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/service test`).
import type { AlertWakeUp } from '@asf/api';
import type { PgStore } from '@asf/store';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, freshDatabase, type TestDb } from '../review/testing/db.js';
import { handleAlert } from './alert.js';
import { hookLedger } from './hooks.js';
import { alertCtx, HEAD, logFields } from './testing/rig.js';

const wake = (alertId: string, rule = 'login-failures'): AlertWakeUp => ({
  kind: 'alert',
  source: 'shop-logs',
  deliveryId: alertId,
  receivedAt: new Date(),
  fields: logFields({ alert_id: alertId, rule }),
});

describe.skipIf(!baseUrl)('alert runs on Postgres', () => {
  let db: TestDb;
  let store: PgStore;
  beforeAll(async () => {
    db = await freshDatabase('trg');
    store = db.store as PgStore;
  });
  afterAll(async () => {
    await db?.drop();
  });

  it('E-TRG-b: one alert, one queued security run; a replay none; the rule-hour cap counts', async () => {
    const ctx = alertCtx({ triggers: store.triggers });
    expect(await handleAlert(ctx, wake('a-1'))).toBeUndefined();
    const runs = await store.listRuns({ app: 'shop' });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      trigger: 'alert',
      state: 'queued',
      // `toRun` reads a NULL item, brief and branch as '' (as for replay runs).
      workItemId: '',
      briefId: '',
      branch: '',
      startClass: 'security',
      agent: 'security:log-triage',
      route: 'anthropic-api',
      appCommit: HEAD,
    });
    const own = await store.triggers.alertOfRun(runs[0]?.id as string);
    expect(own).toEqual({ deliveryId: 'a-1', source: 'shop-logs', fields: { ...logFields({ alert_id: 'a-1' }) } });

    expect(await handleAlert(ctx, wake('a-1'))).toBe('duplicate');
    expect(await handleAlert(ctx, wake('a-2'))).toBeUndefined();
    expect(await handleAlert(ctx, wake('a-3'))).toBe('capped');
    expect(await store.listRuns({ app: 'shop' })).toHaveLength(2);
    expect(
      await store.triggers.alertCounts({
        source: 'shop-logs',
        rule: 'login-failures',
        now: new Date(Date.now() + 1000),
      }),
    ).toMatchObject({
      ruleHour: 2,
      hour: 2,
    });
  });

  it('the durable ledger keeps an alert_id across a restart (a second ledger over the same store)', async () => {
    const exp = new Date(Date.now() + 7 * 24 * 3_600_000);
    expect(await hookLedger(store.triggers).claim('shop-logs', ['alert:b-1'], exp)).toBe('new');
    expect(await hookLedger(store.triggers).claim('shop-logs', ['alert:b-1'], exp)).toBe('seen');
  });
});
