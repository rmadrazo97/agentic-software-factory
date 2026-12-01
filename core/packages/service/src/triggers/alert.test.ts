// v0.8 agentic defence (plan-v0.8-security §5 VS-1; inv-90, inv-92): an authentic alert wake-up
// becomes at most one `alert` run, only with both switches merged, only for a rule in `rules.yaml`
// at the protected commit, never on route `seat`, within the caps. E-TRG-b's service half (the
// intake half, a forged alert never reaching here, is `@asf/webhooks`' `intake-token.test.ts`).
import { type AlertWakeUp, SCRIPT_MONITOR_ALERT_FIELDS } from '@asf/api';
import { noopTelemetry } from '@asf/seams';
import { FakeClock } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { triggerAllowed } from '../onboard/levels.js';
import {
  alertAgentOf,
  alertCapsOf,
  handleAlert,
  isLogWatchSource,
  LOG_TRIAGE_AGENT,
  SCRIPT_TRIAGE_AGENT,
} from './alert.js';
import { hookLedger, hooksIntakeOptions, hooksOn, purgeHookLedger } from './hooks.js';
import { alertConfig, alertCtx, HEAD, HOOKS, LOG_SOURCE, logFields, MemoryTriggers, stubForge } from './testing/rig.js';

const wake = (fields = logFields(), source = 'shop-logs'): AlertWakeUp => ({
  kind: 'alert',
  source,
  deliveryId: String(fields.alert_id),
  receivedAt: new Date('2026-12-01T10:00:00Z'),
  fields,
});

describe('E-TRG-b (service half)', () => {
  it('an authentic log alert queues one alert run: security:log-triage, the protected commit, a key route', async () => {
    const ctx = alertCtx();
    expect(await handleAlert(ctx, wake())).toBeUndefined();
    expect(ctx.triggers.runs).toHaveLength(1);
    const r = ctx.triggers.runs[0];
    expect(r).toMatchObject({ source: 'shop-logs', deliveryId: 'mon-17-1796000000', rule: 'login-failures' });
    expect(r?.run).toMatchObject({
      app: 'shop',
      lane: 'maintenance',
      agent: LOG_TRIAGE_AGENT,
      route: 'anthropic-api',
      spendNote: null,
      appCommit: HEAD,
      isolationDelivered: 'vm',
      egressDelivered: 'none',
    });
    expect(r?.fields).toEqual({ ...logFields() });
    // Nothing of the alert reaches a log line but the source name and the run.
    expect(ctx.log.lines.join('\n')).not.toMatch(/login-failures|mon-17|412/);
  });

  it('the same alert again is a duplicate, not a second run', async () => {
    const ctx = alertCtx();
    await handleAlert(ctx, wake());
    expect(await handleAlert(ctx, wake())).toBe('duplicate');
    expect(ctx.triggers.runs).toHaveLength(1);
  });
});

describe('inv-92: log watch is off unless both switches are merged', () => {
  it('no `alert` in the app’s triggers: the source is not served, no run, no forge read', async () => {
    const ctx = alertCtx({ config: alertConfig(['request']) });
    expect(await handleAlert(ctx, wake())).toEqual({ reject: 'unknown_source' });
    expect(ctx.triggers.runs).toEqual([]);
    expect(ctx.forge.reads).toBe(0);
  });

  it('no hook source naming the app: `alert` in the Policy starts nothing', async () => {
    const ctx = alertCtx({ hooks: { ...HOOKS, sources: [{ ...LOG_SOURCE, app: 'billing' }] } });
    expect(await handleAlert(ctx, wake())).toEqual({ reject: 'unknown_source' });
    expect(ctx.triggers.runs).toEqual([]);
  });

  it('triggerAllowed: alert needs the Policy and a hook source; without hooks it is refused (fail closed)', () => {
    const on = alertConfig();
    expect(triggerAllowed(on, 'shop', 'alert', HOOKS)).toBe(true);
    expect(triggerAllowed(on, 'shop', 'alert')).toBe(false);
    expect(triggerAllowed(on, 'shop', 'alert', { sources: [] })).toBe(false);
    expect(triggerAllowed(on, 'shop', 'alert', { sources: [{ ...LOG_SOURCE, kind: 'github' }] })).toBe(false);
    expect(triggerAllowed(alertConfig(['request']), 'shop', 'alert', HOOKS)).toBe(false);
    expect(triggerAllowed(on, 'web', 'alert', HOOKS)).toBe(false);
    // The other triggers are as before.
    expect(triggerAllowed(on, 'shop', 'request', HOOKS)).toBe(true);
    expect(triggerAllowed(on, 'shop', 'schedule', HOOKS)).toBe(false);
    expect(triggerAllowed(on, 'shop', 'session')).toBe(true);
  });

  it('hooks are off with no source, and the intake gets no options without a trigger store', () => {
    expect(hooksOn(undefined)).toBe(false);
    expect(hooksOn({ ...HOOKS, sources: [] })).toBe(false);
    const ctx = { ...alertCtx(), clock: new FakeClock('2026-12-01T10:00:00Z'), telemetry: noopTelemetry };
    const deps = { secrets: async () => undefined };
    expect(hooksIntakeOptions(ctx, { ...deps, hooks: undefined, triggers: new MemoryTriggers() as never })).toBeNull();
    expect(hooksIntakeOptions(ctx, { ...deps, hooks: HOOKS, triggers: undefined })).toBeNull();
  });
});

describe('inv-90: the rule must be in rules.yaml at the protected commit', () => {
  it.each([
    ['a rule not in the file', logFields({ rule: 'made-up' })],
    ['another app (the intake refuses it first)', logFields({ app: 'billing' })],
  ])('%s → bad_shape, no run', async (_n, fields) => {
    const ctx = alertCtx();
    expect(await handleAlert(ctx, wake(fields))).toEqual({ reject: 'bad_shape' });
    expect(ctx.triggers.runs).toEqual([]);
  });

  it.each([
    ['no rules.yaml', null],
    ['a file that is not the schema', 'rules: [{id: x}]\n'],
  ])('%s accepts no rule', async (_n, file) => {
    const ctx = alertCtx({ forge: stubForge(file) });
    expect(await handleAlert(ctx, wake())).toEqual({ reject: 'bad_shape' });
    expect(ctx.triggers.runs).toEqual([]);
  });

  it('a forge failure throws (the intake answers 500), nothing written', async () => {
    const forge = stubForge();
    forge.readProtected = async () => {
      throw new Error('forge down');
    };
    const ctx = alertCtx({ forge });
    await expect(handleAlert(ctx, wake())).rejects.toThrow('forge down');
    expect(ctx.triggers.runs).toEqual([]);
  });
});

describe('the run: never on seat, never for a killed app, within the caps', () => {
  it('route seat starts no alert run', async () => {
    const c = alertConfig();
    c.models = { ...c.models, plan: 'seat' };
    const ctx = alertCtx({ config: c });
    expect(await handleAlert(ctx, wake())).toBe('ignored');
    expect(ctx.triggers.runs).toEqual([]);
    expect(ctx.log.lines.join()).toMatch(/alert\.route-seat/);
  });

  it('a killed app starts nothing', async () => {
    const ctx = alertCtx({ killed: true });
    expect(await handleAlert(ctx, wake())).toBe('ignored');
    expect(ctx.triggers.runs).toEqual([]);
  });

  it('caps: 2 per rule and hour, then 6 per hour: past them `capped`', async () => {
    const ctx = alertCtx();
    const got: unknown[] = [];
    for (let i = 0; i < 3; i++) got.push(await handleAlert(ctx, wake(logFields({ alert_id: `a-${i}` }))));
    expect(got).toEqual([undefined, undefined, 'capped']);
    for (let i = 3; i < 8; i++) {
      got.push(await handleAlert(ctx, wake(logFields({ rule: 'error-rate', alert_id: `a-${i}` }))));
    }
    expect(got.slice(3)).toEqual([undefined, undefined, 'capped', 'capped', 'capped']);
    expect(ctx.triggers.runs).toHaveLength(4);
  });

  it('a source’s lowered caps are used; absent keys default (decision 78)', async () => {
    expect(alertCapsOf({})).toEqual({ perRuleHour: 2, perHour: 6, perDay: 24 });
    expect(alertCapsOf({ caps: { perDay: 3 } as never })).toEqual({ perRuleHour: 2, perHour: 6, perDay: 3 });
    const ctx = alertCtx({ hooks: { ...HOOKS, sources: [{ ...LOG_SOURCE, caps: { perRuleHour: 1 } as never }] } });
    await handleAlert(ctx, wake(logFields({ alert_id: 'a-1' })));
    expect(await handleAlert(ctx, wake(logFields({ alert_id: 'a-2' })))).toBe('capped');
  });
});

describe('the triage agent comes from the source’s field set', () => {
  const scriptFields = Object.fromEntries(
    Object.entries(SCRIPT_MONITOR_ALERT_FIELDS).map(([k, v]) => [k, { kind: v.kind, required: true }]),
  );

  it('log-watch fields → log-triage; script-monitor fields → script-triage; any other set → none', () => {
    expect(alertAgentOf(LOG_SOURCE)).toBe(LOG_TRIAGE_AGENT);
    expect(isLogWatchSource({ auth: 'hmac' })).toBe(false);
    expect(alertAgentOf({ kind: 'alert', fields: scriptFields as never })).toBe(SCRIPT_TRIAGE_AGENT);
    expect(alertAgentOf({ kind: 'alert', auth: 'token', fields: scriptFields as never })).toBeNull();
    expect(alertAgentOf({ kind: 'alert', fields: { alert_id: { kind: 'id', required: true } } })).toBeNull();
    expect(alertAgentOf({ kind: 'github' })).toBeNull();
  });

  it('a source with no agent starts nothing', async () => {
    const source = {
      ...LOG_SOURCE,
      auth: 'hmac' as const,
      fields: { alert_id: { kind: 'id' as const, required: true } },
    };
    const ctx = alertCtx({ hooks: { ...HOOKS, sources: [source] } });
    expect(await handleAlert(ctx, wake(Object.freeze({ alert_id: 'a-1' }) as never))).toEqual({
      reject: 'unknown_source',
    });
  });

  it('a script-monitor alert reads the default branch head; its rule is ""', async () => {
    const source = { ...LOG_SOURCE, name: 'scripts', auth: 'hmac' as const, fields: scriptFields as never };
    const ctx = alertCtx({ hooks: { ...HOOKS, sources: [source] } });
    const fields = Object.freeze({ script: 'checkout', pr: 7 });
    expect(await handleAlert(ctx, { ...wake(), source: 'scripts', deliveryId: 'sm-1', fields })).toBeUndefined();
    expect(ctx.triggers.runs[0]).toMatchObject({ rule: '', run: { agent: SCRIPT_TRIAGE_AGENT, appCommit: HEAD } });
    expect(ctx.forge.reads).toBe(0);
  });
});

describe('hooks glue', () => {
  it('the ledger and its purge go through the trigger store', async () => {
    const t = new MemoryTriggers();
    const ledger = hookLedger(t);
    const exp = new Date('2026-12-08T10:00:00Z');
    expect(await ledger.claim('shop-logs', ['alert:a-1'], exp)).toBe('new');
    expect(await ledger.claim('shop-logs', ['alert:a-1'], exp)).toBe('seen');
    expect(await purgeHookLedger(t, new Date('2026-12-09T00:00:00Z'))).toBe(1);
  });

  it('onWake sends alerts to the handler and ignores forge wake-ups unless asked', async () => {
    const base = alertCtx();
    const ctx = { ...base, clock: new FakeClock('2026-12-01T10:00:00Z'), telemetry: noopTelemetry };
    const forgeWakes: unknown[] = [];
    const o = hooksIntakeOptions(ctx, {
      hooks: HOOKS,
      triggers: base.triggers as never,
      secrets: async () => undefined,
    });
    expect(await o?.onWake(wake())).toBeUndefined();
    expect(base.triggers.runs).toHaveLength(1);
    const fw = {
      kind: 'forge' as const,
      forge: 'github' as const,
      source: 'github',
      event: 'push' as const,
      deliveryId: 'x',
      receivedAt: new Date(),
      lookup: {},
    };
    expect(await o?.onWake(fw)).toBe('ignored');
    const o2 = hooksIntakeOptions(ctx, {
      hooks: HOOKS,
      triggers: base.triggers as never,
      secrets: async () => undefined,
      onForgeWake: (w) => {
        forgeWakes.push(w);
      },
    });
    expect(await o2?.onWake(fw)).toBeUndefined();
    expect(forgeWakes).toHaveLength(1);
  });
});
