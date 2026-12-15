// plan-ofs WP7b (§7.5, §7.1a, §7.4, §7.7): the optional `operations` action. Served only while the
// applied tree is OFS (`operationsServed`); a legacy install binds no handler path to it (the route
// answers as an unbound one).
//
// Everything is read at call time: the flags and the code pause from `factory_state`, the stop and
// resume PRs from `pause_pr`, the app blocks from the run log (through the run module's control).
// `EmergencyStops.view()` is the last pass's cache (empty after a restart, stale right after a
// `pause`), so it is not served; the per-scope words come from the same `scopeViewOf`.
import { ApiError, type OperationsView, type SpecProblem } from '@asf/api';
import type { ServiceContext } from '../context.js';
import {
  APP_INSTALLATION_RULE,
  type AppDriftRead,
  RULESETS_RULE,
  RULESETS_UNREADABLE_RULE,
  SLOTS_RULE,
} from '../drift.js';
import { dailyRunCapOf } from './limits.js';
import { type PausePr, parsePausePrs, type ScopeView, scopePrsIn, scopeViewOf } from './operations.js';
import type { StopScope } from './stop-pr.js';

/** The apply refusals that are §7.7 drift (they block applying; the last valid config stays). */
const BLOCKING_DRIFT: Readonly<Record<string, string>> = Object.freeze({
  [RULESETS_RULE]: 'rulesets',
  [RULESETS_UNREADABLE_RULE]: 'rulesets',
  'codeowners-changed': 'codeowners',
  [SLOTS_RULE]: 'slots',
  'secrets-bound': 'secrets-bound',
});

export interface OperationsViewDeps {
  ctx: Pick<ServiceContext, 'config' | 'store' | 'factory'>;
  /** The applied keys that wait for the next start (`FactoryConfig.restartNeeded`). */
  restartNeeded(): readonly string[];
  /** The app blocks of the run log (`kill --app`), read now. */
  killedApps(): Promise<readonly string[]>;
  /** The app drift notices as last read (`AppDriftCache.current`). */
  appDrift(): AppDriftRead;
}

/** Whether the action is served now: the applied tree is OFS (`operations()` is null on legacy). */
export function operationsServed(factory: Pick<ServiceContext['factory'], 'operations'>): boolean {
  return (factory.operations?.() ?? null) !== null;
}

const str = (v: unknown): v is string => typeof v === 'string';
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** The applied `x-asf.operations` as written, only the keys of the profile (§7.4). */
function codeOf(ops: Readonly<Record<string, unknown>>): OperationsView['code'] {
  const out: OperationsView['code'] = {};
  if (typeof ops.paused === 'boolean') out.paused = ops.paused;
  if (str(ops.pauseReason)) out.pauseReason = ops.pauseReason;
  if (Array.isArray(ops.pausedApps) && ops.pausedApps.every(str)) out.pausedApps = [...ops.pausedApps];
  if (int(ops.dailyRunCap)) out.dailyRunCap = ops.dailyRunCap;
  if (int(ops.liveSteps)) out.liveSteps = ops.liveSteps;
  if (int(ops.sessionPollSeconds)) out.sessionPollSeconds = ops.sessionPollSeconds;
  return out;
}

function prView(
  repo: { owner: string; name: string },
  pr: PausePr,
): { number: number; url: string; state: PausePr['state'] } {
  return { number: pr.number, url: `https://github.com/${repo.owner}/${repo.name}/pull/${pr.number}`, state: pr.state };
}

function driftItems(problems: readonly SpecProblem[], app: AppDriftRead): OperationsView['drift']['items'] {
  const items: OperationsView['drift']['items'] = [];
  for (const p of problems) {
    const check = BLOCKING_DRIFT[p.rule];
    if (check) items.push({ check, level: 'blocks', reason: p.message });
  }
  if (app.failedAt !== null) {
    items.push({
      check: 'drift',
      level: 'notice',
      reason: `the app repos' drift could not be read (last tried ${app.failedAt}); the service tries again`,
    });
  }
  for (const n of app.notices) {
    items.push({
      check: n.check === APP_INSTALLATION_RULE ? 'app-installation' : 'rulesets',
      level: 'notice',
      app: n.app,
      reason: n.reason,
    });
  }
  return items;
}

/** The `operations` answer. Throws `not-found` on a legacy install (never served there). */
export async function operationsView(d: OperationsViewDeps): Promise<OperationsView> {
  const { ctx } = d;
  const ops = ctx.factory.operations?.() ?? null;
  if (ops === null) throw new ApiError('not-found', 'no such action');
  const st = await ctx.store.getFactoryState();
  const prs = parsePausePrs(ctx.store.getPausePrs ? await ctx.store.getPausePrs() : null);
  // Never guess: a record this release cannot read might hold a PR still open.
  if (prs === null) throw new ApiError('unavailable', 'the stop record could not be read', 'pause-pr-unreadable');
  const killed = [...(await d.killedApps())];
  const so = st.operations;
  const codeApps = so ? [...so.codePausedApps] : [];
  const apps = [...new Set([...killed, ...codeApps, ...Object.keys(prs.apps ?? {})])].sort();
  const repo = ctx.config.controlRepo;
  const views: { view: ScopeView; paused: boolean }[] = [];
  const factoryScope: StopScope = { kind: 'factory' };
  views.push({
    view: scopeViewOf(factoryScope, so?.emergency === true, so?.codePaused === true, scopePrsIn(prs, factoryScope)),
    paused: st.paused,
  });
  for (const app of apps) {
    const scope: StopScope = { kind: 'app', app };
    const flag = killed.includes(app);
    const code = codeApps.includes(app);
    views.push({ view: scopeViewOf(scope, flag, code, scopePrsIn(prs, scope)), paused: flag || code });
  }
  const drift = d.appDrift();
  return {
    appliedCommit: ctx.factory.current()?.commit ?? st.appliedCommit,
    operations: {
      paused: st.paused,
      // Held by code alone, the store says `code`: show the reason the code wrote instead.
      pauseReason: !st.paused
        ? ''
        : st.pauseReason === 'code'
          ? (codeOf(ops).pauseReason ?? '')
          : (st.pauseReason ?? ''),
      pausedApps: views.flatMap((v) => (v.view.scope.kind === 'app' && v.paused ? [v.view.scope.app] : [])),
      dailyRunCap: dailyRunCapOf(ctx),
      liveSteps: ctx.config.run?.maxLiveSteps ?? 1,
      sessionPollSeconds: ctx.config.sessionPollSeconds ?? 60,
    },
    code: codeOf(ops),
    scopes: views.map(({ view: v, paused }) => ({
      scope: v.scope,
      paused,
      emergency: v.emergency,
      codePaused: v.codePaused,
      stopPr: v.stopPr ? prView(repo, v.stopPr) : null,
      resumePr: v.resumePr === 'pending' ? 'pending' : v.resumePr ? prView(repo, v.resumePr) : null,
      stopPrPending: v.stopPrPending,
      notInCode: v.notInCode,
    })),
    restartNeeded: [...d.restartNeeded()],
    drift: { checkedAt: drift.checkedAt, items: driftItems(ctx.factory.lastProblems(), drift) },
  };
}
