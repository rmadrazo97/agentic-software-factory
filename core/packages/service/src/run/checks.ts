// Start checks the worker runs on a claimed run before its next step (plan §12 "queued",
// §13 invariants 1, 8, 14, 16; plan-v0.3 §3.4, §3.5, invariants 24 and 26). Each check fails
// closed: missing data means "do not start". The harness pin, preflight and sandbox `create`
// checks run in the executor, for every step.
//
// v0.3: `lock`, the applied config names a locked core pack and `PackSource` loads exactly that
// pack (there is no built-in fallback: until the lock pull request is merged every run stays
// queued); `agents-md`, an app is live only with `AGENTS.md` at its protected head (an
// onboarding run is the one that writes it). An onboarding run's app is not in `factory.yaml`
// yet: its repo is the item's request text, it must be the owner's and the name unused.
//
// v0.7 (plan-v0.7 3.1, 3.4, 3.6; V7-6): a run whose route the applied model map no longer selects
// is cancelled `route-changed` (no run crosses the switch); on a key route the route must be wired,
// the budget's preflight pass (the provider limit and tier, inv-68), the key read and keep the API-key
// form (inv-63), and usage mode needs a dollar cap. Each such refusal keeps the run queued.
import {
  type Brief,
  type CorePack,
  type EffectiveConfig,
  type ItemRoute,
  isFactoryBranch,
  type Repo,
  type Run,
  type StartCheck,
  type WorkItem,
} from '@asf/api';
import { inLinkedAccount } from '../account.js';
import { isCuratorBranch } from '../context/branch.js';
import { PackRefused, type ServiceContext } from '../context.js';
import { sandboxStartGate } from '../gates/sandbox.js';
import { trackerUpdatesOf } from '../items/updates-port.js';
import { installGate } from '../ops/rules.js';
import { packsAllowOf } from '../packs/allow.js';
import { meterModeFor, routeChanged, runBudgetUsd } from './key-route.js';
import { checkedModelKey, LeaseRefused, type ModelKeyReader, readModelKey } from './lease.js';
import { levelsOn } from './level.js';
import { laneOpenPrLimit, utcDayStart } from './limits.js';

export type StartCheckResult =
  | {
      ok: true;
      config: EffectiveConfig;
      /** The locked core pack the run's steps use (invariant 24). */
      pack: CorePack;
      /** The app's repo: `factory.yaml`'s, or (route `onboard`) the new repo. */
      repo: Repo;
      /** The run's accepted brief (invariant 13). */
      brief: Brief;
      route: ItemRoute;
    }
  | {
      ok: false;
      check: StartCheck;
      rules: string[];
      /** The run cannot ever pass this check: fail it now instead of leaving it queued. */
      fatal: boolean;
      /** v0.7 (3.6 step 3): cancel the run with this reason instead of failing it. */
      cancel?: 'route-changed';
    };

const RULE_RE = /^[a-z0-9-]{1,64}$/;
const MAX_RULES = 20;
const AGENTS_MD = 'AGENTS.md';

function refuse(check: StartCheck, rules: string[], fatal = false): Extract<StartCheckResult, { ok: false }> {
  const clean = rules.map((r) => (RULE_RE.test(r) ? r : 'unknown-rule')).slice(0, MAX_RULES);
  return { ok: false, check, rules: clean.length > 0 ? clean : [check], fatal };
}

type CheckCtx = Pick<
  ServiceContext,
  'config' | 'store' | 'factory' | 'gates' | 'clock' | 'forge' | 'packSource' | 'sandbox' | 'proxy'
> &
  Partial<Pick<ServiceContext, 'routes' | 'budget'>>;

export interface StartCheckOptions {
  /** v0.7: the key file reader (default `readModelKey`; tests pass a fixture). */
  readKey?: ModelKeyReader;
}

export async function runStartChecks(
  ctx: CheckCtx,
  run: Run,
  item: WorkItem,
  opts: StartCheckOptions = {},
): Promise<StartCheckResult> {
  const config = ctx.factory.current();
  if (!config) return refuse('config-invalid', ['no-applied-config']);
  // v0.7 (3.6 step 3): a queued run on a route the applied model map no longer selects never starts.
  if (routeChanged(run, config))
    return { ...refuse('config-invalid', ['route-changed'], true), cancel: 'route-changed' };
  // Invariant 13: the run reads only its stored, accepted snapshot; nothing else will do.
  const brief = await ctx.store.getBrief(run.briefId);
  if (brief?.status !== 'accepted' || brief.workItemId !== item.id)
    return refuse('config-invalid', ['no-accepted-brief'], true);
  // v0.4 §3.4: a brief the expiry sweep redacted is no snapshot to run from.
  if (brief.redactedAt) return refuse('config-invalid', ['text-expired'], true);
  const route = brief.body.route;
  const onboarding = route === 'onboard';

  let repo: Repo;
  if (onboarding) {
    // §3.4: the app is added by the onboarding pull requests; until then it is not in the config.
    if (config.apps[run.app]) return refuse('config-invalid', ['app-exists'], true);
    // v0.8 (inv-70): the item's repository column (`onboard_repo`), set when it was created.
    const found = item.onboardRepo ?? null;
    if (!found) return refuse('config-invalid', ['repo-unreadable'], true);
    repo = found;
  } else {
    const app = config.apps[run.app];
    if (!app) return refuse('config-invalid', ['unknown-app']);
    // v0.8 (3.6, inv-77): an event item's run starts only on a kind the app's merged Policy lists.
    const trigger = item.eventKind ? run.trigger : 'request';
    if (!config.policy.apps[run.app]?.triggers.includes(trigger))
      return refuse('config-invalid', ['trigger-not-allowed']);
    repo = app.repo;
  }

  const state = await ctx.store.getFactoryState();
  if (state.paused) return refuse('paused', ['paused']);
  // v0.8 (3.1, inv-82's runtime half): an install that dumps (`deploy.dump`, install.sh's
  // service.yaml) starts no lane but `session` until one restore check has passed. Not fatal: the
  // run stays queued and starts once `factory-admin restore --check` passes.
  if (ctx.config.deploy?.dump && installGate(run.lane, state.restoreCheckedAt ?? null))
    return refuse('install-incomplete', ['install-incomplete']);

  // Invariant 1: only the owner's items, on repos in the owner's account, start anything. v0.8
  // (3.5, inv-78): with `policy.levels`, a level-holder's item starts too; the worker reads the
  // accountable person's level again at each step start and parks the run when it is gone.
  // v0.8 (3.6): an event item has no person behind it (its brief is the service's own fixed fields).
  if (item.app !== run.app || (!item.eventKind && !levelsOn(config) && item.requesterId !== ctx.config.owner.id))
    return refuse('owner-mismatch', ['not-owner'], true);
  // v0.8 (correctness review 1): on a client organisation the repo is the organisation's.
  if (!inLinkedAccount(ctx.config, repo)) return refuse('owner-mismatch', ['repo-not-owned'], true);

  if (!ctx.config.extraUsageOffConfirmedAt) return refuse('extra-usage-unconfirmed', ['extra-usage-unconfirmed']);

  // A run's tier and model ID are frozen at accept: when they are no longer allowed, this run
  // fails (`retry` makes a run on the current model) and the runs behind it go on (M2).
  const ceilings = config.policy.ceilings;
  if (!ceilings.models.includes(run.modelTier)) return refuse('model-not-allowed', ['model-not-allowed'], true);
  if (config.models.tiers[run.modelTier] !== run.modelId)
    return refuse('model-not-allowed', ['model-id-mismatch'], true);

  const over: string[] = [];
  if (config.runner.maxTurns > ceilings.maxTurns) over.push('max-turns');
  if (config.runner.timeoutMinutes > ceilings.timeoutMinutes) over.push('timeout-minutes');
  if (config.lane.maxOpenPRs > ceilings.maxOpenPRs) over.push('max-open-prs');
  if (over.length > 0) return refuse('limits-over-ceiling', over);

  // v0.6 (3.6, inv-50, runtime 1; V6-8's gate): the isolation floor, an adapter whose network is
  // closed, the lane within its egress ceilings, a configured and wired proxy. What the adapter
  // delivers below the run's floor fails it (decision 18); a configuration gap keeps it queued.
  const gate = sandboxStartGate({
    config,
    delivered: ctx.sandbox.delivers(),
    deploy: ctx.config.deploy,
    proxy: ctx.proxy,
  });
  if (!gate.ok) return refuse(gate.check, gate.rules, gate.fatal);

  const keyRoute = await keyRouteChecks(ctx, run, config, opts);
  if (keyRoute) return keyRoute;

  // Invariant 24: the pack that runs is the locked one. No lock, or a pack that does not load,
  // keeps every run queued until a valid lock is applied (§3.5: no built-in fallback).
  const lock = await lockedPack(ctx, config);
  if ('rules' in lock) return refuse('lock', lock.rules);

  // A run resumed after `answer`, an accept or a requeue was counted by its first step (§3.1
  // step 3, §3.3): the cap neither counts nor stops it.
  const continued = (await ctx.store.listSteps({ runId: run.id })).length > 0;
  if (!continued && (await dailyRunsUsed(ctx)) >= ctx.config.dailyRunCap) return refuse('daily-cap', ['daily-cap']);

  // The run's own pull request (a resumed spec run, a requeued run) does not count against it.
  const open = await openLanePrs(ctx, config, run.lane, run.prNumber === null ? null : { repo, number: run.prNumber });
  if (open === null) return refuse('lane-full', ['lane-unreadable']);
  if (open >= laneOpenPrLimit(config)) return refuse('lane-full', ['lane-full']);
  // AU-12: `apps.<n>.maxParallelRuns` (absent: no check). Two runs of one app do not start at once:
  // this run waits in the queue while that many of the app's runs are running or waiting.
  // Autonomy review fixes (C-L4): only work in flight counts: a run that is running, or waits on its
  // CI or review (a fix runs as `running`). A run parked on an answer, an accept or a level does not.
  const maxParallel = onboarding ? undefined : config.apps[run.app]?.maxParallelRuns;
  if (maxParallel !== undefined) {
    const live = await ctx.store.listRuns({ states: ['running', 'waiting'], app: run.app, limit: 1000 });
    let busy = live.filter((r) => r.id !== run.id && countsAsParallel(r));
    // R-M3 (a): a follow-up does not wait behind its own parent's run waiting on CI or review (with
    // `maxParallelRuns: 1` it would queue until the parent merged). Only the direct parent's waiting
    // run is left out; a running one, and every other run, still count. Unreadable: counted.
    if (busy.length >= maxParallel) {
      const parent = await followUpParentOf(ctx, item.id);
      if (parent !== null) busy = busy.filter((r) => !(r.workItemId === parent && r.state === 'waiting'));
    }
    if (busy.length >= maxParallel) return refuse('app-busy', ['app-parallel-runs']);
  }

  // §3.4 step 6: an app is live only once `AGENTS.md` is at its protected head.
  if (!onboarding) {
    let agents: Buffer | null | undefined;
    try {
      agents = (await ctx.forge.readProtected(repo, [AGENTS_MD])).files.get(AGENTS_MD);
    } catch {
      return refuse('agents-md', ['agents-md-unreadable']);
    }
    if (!agents) return refuse('agents-md', ['agents-md-missing']);
  }

  // Invariant 14: the CI credential check passes before any unattended run. A throw is a fail.
  // §3.4 step 2: an onboarding run checks the new repo (the gates resolve it for the app).
  let ci: Awaited<ReturnType<ServiceContext['gates']['ciCheck']>>;
  try {
    ci = onboarding ? await ctx.gates.ciCheck(run.app, repo) : await ctx.gates.ciCheck(run.app);
  } catch {
    return refuse('ci-check', ['ci-check-unavailable']);
  }
  if (!ci.passed || ci.treeSha === null) {
    const rules = [...new Set(ci.failures.map((f) => f.rule))];
    return refuse('ci-check', rules.length > 0 ? rules : ['ci-check-failed']);
  }

  return { ok: true, config, pack: lock.pack, repo, brief, route };
}

/**
 * v0.7: the key route's start checks (none on `seat`). A route not wired, a budget preflight
 * refusal (`budget-over-tier`, `provider-limit-mismatch`, ...), a key that is missing, unreadable or
 * not in the API-key form, or usage mode without a dollar cap: the run stays queued until fixed.
 */
async function keyRouteChecks(
  ctx: CheckCtx,
  run: Run,
  config: EffectiveConfig,
  opts: StartCheckOptions,
): Promise<Extract<StartCheckResult, { ok: false }> | null> {
  if (run.route === 'seat') return null;
  const route = ctx.routes?.[run.route];
  if (!route || route.name !== run.route) return refuse('sandbox-refused', ['route-not-wired']);
  if (!ctx.budget) return refuse('config-invalid', ['budget-not-wired']);
  let refusals: { rule: string }[];
  try {
    refusals = ctx.budget.preflight();
  } catch {
    refusals = [{ rule: 'budget-unavailable' }];
  }
  if (refusals.length > 0)
    return refuse(
      'config-invalid',
      refusals.map((r) => r.rule),
    );
  const mode = run.meterMode ?? meterModeFor(ctx.config.deploy, config.models.provider);
  if (mode === 'usage' && (run.budgetUsd ?? runBudgetUsd(config)) === null)
    return refuse('limits-over-ceiling', ['max-budget-missing']);
  try {
    await checkedModelKey(ctx.config.deploy, route, null, opts.readKey ?? readModelKey);
  } catch (err) {
    return refuse('preflight', [err instanceof LeaseRefused ? err.rule : 'key-unreadable']);
  }
  return null;
}

/**
 * Autonomy review fixes (C-L4): whether a run counts against `apps.<n>.maxParallelRuns`: running
 * (a step, a fix included), or waiting on its CI or review. A run parked on an answer, an accept or
 * a level holds no work in flight, so it does not keep the app's next run in the queue.
 */
export function countsAsParallel(run: Pick<Run, 'state' | 'waitKind'>): boolean {
  if (run.state === 'running') return true;
  return run.state === 'waiting' && (run.waitKind === 'ci' || run.waitKind === 'review');
}

/** R-M3 (a): the parent item's ID when `workItemId` is an AU-2 follow-up; null otherwise or unreadable. */
async function followUpParentOf(ctx: Pick<ServiceContext, 'store'>, workItemId: string): Promise<string | null> {
  const port = trackerUpdatesOf(ctx.store);
  if (!port) return null;
  try {
    return (await port.followUpOf(workItemId))?.parentWorkItemId ?? null;
  } catch {
    return null;
  }
}

/**
 * The applied config's locked core pack, loaded through `PackSource` (fetched at the locked
 * commit, tree-hashed, files only) under the config's own `packs.allow`, exactly as apply loaded
 * it (M2: a pack a local line allows runs; one it does not is refused here and at apply). The
 * loaded pack must name the locked commit and hash.
 */
export async function lockedPack(
  ctx: Pick<ServiceContext, 'packSource'>,
  config: EffectiveConfig,
): Promise<{ pack: CorePack } | { rules: string[] }> {
  const lock = config.pack;
  if (!lock) return { rules: ['no-lock'] };
  let pack: CorePack;
  try {
    pack = await ctx.packSource.load(lock, packsAllowOf(config));
  } catch (err) {
    return { rules: [err instanceof PackRefused ? `pack-${err.check}` : 'pack-unavailable'] };
  }
  if (pack.source?.commit !== lock.commit || pack.source.contentHash !== lock.contentHash)
    return { rules: ['pack-not-locked'] };
  return { pack };
}

/**
 * What the daily run cap counts today (UTC): runs started, plus v0.2's session review attempts
 * (run-less `verify` steps, §3.3), each of which costs one run (§12 call e).
 */
export async function dailyRunsUsed(ctx: Pick<ServiceContext, 'store' | 'clock'>): Promise<number> {
  const since = utcDayStart(ctx.clock.now());
  const [runs, sessionReviews] = await Promise.all([
    ctx.store.countRunsStartedSince(since),
    ctx.store.countSessionVerifyStepsSince(since),
  ]);
  return runs + sessionReviews;
}

/**
 * Open pull requests on the lane (M3), across every app: the lane's live runs with a PR, plus
 * every open `factory/**` PR on the apps' repos, which counts the PRs that failed, expired and
 * killed runs leave open. `except` (the claimed run's own pull request) is not counted. Null
 * when a repo cannot be read (fail closed: do not start).
 */
export async function openLanePrs(
  ctx: Pick<ServiceContext, 'store' | 'forge'>,
  config: EffectiveConfig,
  lane: Run['lane'],
  except: { repo: Repo; number: number } | null = null,
): Promise<number | null> {
  const repoKey = (r: { owner: string; name: string }) => `${r.owner}/${r.name}`.toLowerCase();
  const open = new Set<string>();
  for (const r of await ctx.store.listRuns({ states: ['running', 'waiting'] })) {
    if (r.lane !== lane || r.prNumber === null) continue;
    const repo = config.apps[r.app]?.repo;
    open.add(`${repo ? repoKey(repo) : `app:${r.app}`}#${r.prNumber}`);
  }
  // `factory/**` is the request lane's branch space (§11 ruleset 2); sessions use `session/`.
  if (lane === 'development') {
    const repos = new Map(Object.values(config.apps).map((a) => [repoKey(a.repo), a.repo]));
    for (const [key, repo] of repos) {
      try {
        for (const pr of await ctx.forge.listOpenPRs(repo)) {
          // v1.x CUR (fix round, correctness review w23 finding 1): a curator proposal's pull
          // request is held to its own lane (one per repo, CUR-2), never a development slot.
          if (isFactoryBranch(pr.headRef) && !isCuratorBranch(pr.headRef)) open.add(`${key}#${pr.number}`);
        }
      } catch {
        return null;
      }
    }
  }
  if (except) open.delete(`${repoKey(except.repo)}#${except.number}`);
  return open.size;
}
