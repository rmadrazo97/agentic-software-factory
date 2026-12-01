// v0.8 agentic defence (plan-v0.8-security §5 VS-1; security README "`alert` trigger", "Production
// log watch"; TRG-4, TRG-6; inv-90, inv-92): an authentic alert wake-up becomes at most one queued
// `alert` run, or a verdict the intake counts. In order:
//
// 1. The source is an `alert` source naming an app and a lane, and both switches are merged: the
//    source, and `alert` in the app's triggers (`triggerAllowed` with the hooks). Else
//    `unknown_source`: log watch is off for it, no run.
// 2. Its field set has a triage agent: the log-watch fields (`security:log-triage`) or the script
//    monitor's (`security:script-triage`). Any other set starts nothing.
// 3. A killed app starts nothing (`ignored`, inv-83).
// 4. A log alert's `rule` is in `rules.yaml` at the protected commit (verify.ts); else `bad_shape`.
//    The run reads that commit.
// 5. The route: never `seat` (alert runs are proven on a key route only), else `ignored`.
// 6. `TriggerStore.insertAlertRun` with the source's caps: one transaction writes the run (class
//    `security`, written at insert; no item, brief, branch or pull request), its alert row and
//    `alert.received`, or nothing: `capped` (counted, one notice per hour by the intake) or `seen`
//    (a replay: `duplicate`).
//
// Nothing of a body reaches here but the fixed fields, and nothing here copies a field into text.
// The run's credentials and egress (none and model only, inv-90's second sentence) are the
// launch's (VS-6).
import {
  type AlertWakeUp,
  type EffectiveConfig,
  HOOK_ALERT_CAPS,
  type HookAlertCaps,
  type HookSourceConfig,
  type HooksConfig,
  LOG_WATCH_ALERT_FIELDS,
  SCRIPT_MONITOR_ALERT_FIELDS,
  type TriggerStore,
} from '@asf/api';
import type { Forge } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { triggerAllowed } from '../onboard/levels.js';
import { newRunRoute } from '../run/key-route.js';
import { runnerModelId } from '../run/limits.js';
import { logAlertAdmitted, readLogRuleIds } from './verify.js';

/** The agent of a log-watch alert run (`packs/security`, VS-2). */
export const LOG_TRIAGE_AGENT = 'security:log-triage';
/** The agent of a script-monitor alert run (`packs/security`). */
export const SCRIPT_TRIAGE_AGENT = 'security:script-triage';

/**
 * What the intake does with the alert (`@asf/webhooks`' `WakeVerdict`, the same shape): nothing
 * (`undefined`): woken, a run is queued. The rest start no run.
 */
export type AlertVerdict = undefined | 'capped' | 'duplicate' | 'ignored' | { reject: 'bad_shape' | 'unknown_source' };

export type AlertCtx = Pick<ServiceContext, 'factory' | 'log' | 'control' | 'routes' | 'sandbox'> & {
  forge: Pick<Forge, 'readProtected' | 'defaultBranch'>;
  triggers: Pick<TriggerStore, 'insertAlertRun'>;
  /** `DeployConfig.hooks` as loaded (and checked in full by `@asf/webhooks` at wiring). */
  hooks: HooksConfig;
};

type FieldSpecs = Readonly<Record<string, { kind: string; required?: boolean }>>;

function sameFields(got: FieldSpecs | undefined, want: FieldSpecs): boolean {
  if (got === undefined || typeof got !== 'object' || got === null) return false;
  const names = Object.keys(want);
  return (
    Object.keys(got).length === names.length &&
    names.every((n) => Object.hasOwn(got, n) && got[n]?.kind === want[n]?.kind && got[n]?.required === true)
  );
}

/** True for a source taking exactly the log-watch fields (a token source without `fields` gets them). */
export function isLogWatchSource(s: Pick<HookSourceConfig, 'auth' | 'fields'>): boolean {
  return s.fields === undefined ? s.auth === 'token' : sameFields(s.fields, LOG_WATCH_ALERT_FIELDS);
}

/** The triage agent of a source's field set, or null: an alert with no agent starts nothing. */
export function alertAgentOf(s: Pick<HookSourceConfig, 'kind' | 'auth' | 'fields'>): string | null {
  if (s.kind !== 'alert') return null;
  if (isLogWatchSource(s)) return LOG_TRIAGE_AGENT;
  if (s.auth !== 'token' && sameFields(s.fields, SCRIPT_MONITOR_ALERT_FIELDS)) return SCRIPT_TRIAGE_AGENT;
  return null;
}

/** A source's caps: `HOOK_ALERT_CAPS` for an absent key (the intake refused raised ones at wiring). */
export function alertCapsOf(s: Pick<HookSourceConfig, 'caps'>): HookAlertCaps {
  return { ...HOOK_ALERT_CAPS, ...(s.caps ?? {}) };
}

function sourceOf(hooks: HooksConfig, name: string): HookSourceConfig | null {
  return hooks.sources.find((s) => s.name === name) ?? null;
}

async function appKilled(ctx: Pick<AlertCtx, 'control' | 'log'>, app: string): Promise<boolean> {
  if (!ctx.control.appKilled) return false;
  try {
    return await ctx.control.appKilled(app);
  } catch {
    ctx.log.warn('alert.app-blocks-unread', { app });
    return true;
  }
}

/**
 * One authentic alert wake-up → at most one queued `alert` run. A forge or store failure throws
 * (the intake answers 500 and gives the `alert_id` back to the ledger, so the tool's retry is
 * handled again; `insertAlertRun`'s `(source, delivery)` check keeps it from running twice).
 */
export async function handleAlert(ctx: AlertCtx, w: AlertWakeUp): Promise<AlertVerdict> {
  const source = sourceOf(ctx.hooks, w.source);
  const config: EffectiveConfig | null = ctx.factory.current();
  if (!config) throw new Error('alert: no applied configuration');
  if (source?.kind !== 'alert' || typeof source.app !== 'string' || typeof source.lane !== 'string') {
    return { reject: 'unknown_source' };
  }
  const app = source.app;
  const repo = Object.hasOwn(config.apps, app) ? config.apps[app]?.repo : undefined;
  if (!repo || !triggerAllowed(config, app, 'alert', ctx.hooks)) {
    ctx.log.info('alert.off', { source: source.name });
    return { reject: 'unknown_source' };
  }
  const agent = alertAgentOf(source);
  if (!agent) {
    ctx.log.warn('alert.no-agent', { source: source.name });
    return { reject: 'unknown_source' };
  }
  if (await appKilled(ctx, app)) {
    ctx.log.info('alert.app-killed', { source: source.name });
    return 'ignored';
  }

  let appCommit: string;
  let rule = '';
  if (agent === LOG_TRIAGE_AGENT) {
    const rules = await readLogRuleIds(ctx.forge, repo);
    if (!logAlertAdmitted(w.fields, app, rules.ruleIds)) {
      ctx.log.info('alert.rule-refused', { source: source.name });
      return { reject: 'bad_shape' };
    }
    appCommit = rules.commit;
    rule = w.fields.rule as string;
  } else {
    appCommit = (await ctx.forge.defaultBranch(repo)).sha;
  }

  let route: ReturnType<typeof newRunRoute>;
  try {
    route = newRunRoute(ctx, config);
  } catch {
    ctx.log.warn('alert.no-route', { source: source.name });
    return 'ignored';
  }
  // Alert runs never use route `seat` (security README): they are proven on a key route only.
  if (route.route === 'seat') {
    ctx.log.warn('alert.route-seat', { source: source.name });
    return 'ignored';
  }
  const modelId = runnerModelId(config);
  if (!modelId) {
    ctx.log.warn('alert.model-not-allowed', { source: source.name });
    return 'ignored';
  }
  const delivered = ctx.sandbox.delivers();
  const r = await ctx.triggers.insertAlertRun({
    source: source.name,
    deliveryId: w.deliveryId,
    app,
    rule,
    fields: w.fields,
    caps: alertCapsOf(source),
    run: {
      app,
      // `Run.lane` records the lane kind: an alert run is the service's, as `maintenance` is (no
      // person accepts it). The source's lane name is the `scan` input's (VS-6).
      lane: 'maintenance',
      agent,
      route: route.route,
      spendNote: route.spendNote,
      isolationDelivered: delivered.isolation,
      egressDelivered: delivered.egress,
      harnessType: config.runner.harness.type,
      harnessVersion: config.runner.harness.version,
      modelTier: config.runner.model,
      modelId,
      factoryCommit: config.commit,
      appCommit,
    },
    actor: 'service',
  });
  if (r === 'capped') {
    ctx.log.info('alert.capped', { source: source.name });
    return 'capped';
  }
  if (r === 'seen') return 'duplicate';
  ctx.log.info('alert.run.queued', { source: source.name, runId: r.runId });
  return undefined;
}
