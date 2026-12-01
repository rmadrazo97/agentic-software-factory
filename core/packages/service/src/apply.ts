// Protected-head apply of `.factory/` (plan §3 step 1, §9): read the three files at the control
// repo's protected head, validate them with `@asf/spec`, check the model map is write-once, and
// only then make them current. A bad commit never replaces the last valid version; it is
// recorded (`factory_state.last_failed_commit`, a `config.refused` row) and its problems are
// served by the `config` action and `status`.
import {
  ApiError,
  type ConfigView,
  type EffectiveConfig,
  FACTORY_FILES,
  type Repo,
  type SpecApi,
  type SpecProblem,
  type Store,
  StoreConflictError,
} from '@asf/api';
import { type Forge, git } from '@asf/seams';
import type { AppliedConfig, ServiceContext, ServiceLogger } from './context.js';

export interface ApplyDeps {
  controlRepo: Repo;
  forge: Pick<Forge, 'readProtected' | 'mirror'>;
  spec: SpecApi;
  store: Pick<Store, 'getFactoryState' | 'setApplied' | 'setLastFailed'>;
  log: ServiceLogger;
}

export interface RefreshResult {
  applied: boolean;
  commit: string;
  problems: SpecProblem[];
}

/** `AppliedConfig` plus what the `config` action and health show. */
export interface FactoryConfig extends AppliedConfig {
  /** The protected head seen by the last refresh (null before the first one). */
  headCommit(): string | null;
}

/** The rule a store-side write-once refusal maps to (same as spec's). */
const TIER_CHANGED_RULE = 'model-map.tier-changed';

function problemRules(problems: readonly SpecProblem[]): string[] {
  return [...new Set(problems.map((p) => p.rule))];
}

/**
 * Reads the three files at `commit` from the forge's mirror (restart fallback: the head is bad,
 * the last applied commit was good). Plumbing only; the mirror runs no hook.
 */
async function readAtCommit(
  forge: Pick<Forge, 'mirror'>,
  repo: Repo,
  commit: string,
): Promise<Map<string, Buffer | null>> {
  const { gitDir } = await forge.mirror(repo);
  const files = new Map<string, Buffer | null>();
  for (const path of FACTORY_FILES) {
    const r = await git(['cat-file', 'blob', `${commit}:${path}`], { gitDir, check: false });
    files.set(path, r.code === 0 ? r.stdoutBuffer : null);
  }
  return files;
}

export function createAppliedConfig(deps: ApplyDeps): FactoryConfig {
  let current: EffectiveConfig | null = null;
  let lastProblems: SpecProblem[] = [];
  let head: string | null = null;
  let restored = false;
  let inFlight: Promise<RefreshResult> | null = null;

  /** Validates files read at `commit` against the stored (write-once) model map. */
  function validate(
    files: Map<string, Buffer | null>,
    commit: string,
    storedModelMap: Record<string, string>,
  ): { ok: true; config: EffectiveConfig } | { ok: false; problems: SpecProblem[] } {
    const loaded = deps.spec.load({ files, commit, controlRepo: deps.controlRepo });
    if (!loaded.ok) return { ok: false, problems: loaded.problems };
    const mapProblems = deps.spec.checkModelMap(storedModelMap, loaded.config.models.tiers);
    if (mapProblems.length > 0) return { ok: false, problems: mapProblems };
    return { ok: true, config: loaded.config };
  }

  async function refuse(commit: string, problems: SpecProblem[], alreadyRecorded: boolean): Promise<RefreshResult> {
    lastProblems = problems;
    if (!alreadyRecorded) {
      await deps.store.setLastFailed({
        commit,
        problems: problems.length,
        rules: problemRules(problems),
        actor: 'service',
      });
      deps.log.warn('config.refused', { problems: problems.length });
    }
    return { applied: false, commit, problems };
  }

  /**
   * After a restart with a bad head: bring back the last applied commit, if it still validates.
   * Returns whether the answer is final (restored, or refused by validation); a read that failed
   * is tried again on the next refresh (m2).
   */
  async function restoreApplied(appliedCommit: string, modelMap: Record<string, string>): Promise<boolean> {
    try {
      const files = await readAtCommit(deps.forge, deps.controlRepo, appliedCommit);
      const v = validate(files, appliedCommit, modelMap);
      if (v.ok) {
        current = v.config;
        deps.log.info('config.restored');
      } else {
        deps.log.warn('config.restore_refused', { problems: v.problems.length });
      }
      return true;
    } catch (e) {
      deps.log.warn('config.restore_failed', { error: e instanceof Error ? e.name : 'unknown' });
      return false;
    }
  }

  async function doRefresh(): Promise<RefreshResult> {
    const { commit, files } = await deps.forge.readProtected(deps.controlRepo, [...FACTORY_FILES]);
    head = commit;
    const state = await deps.store.getFactoryState();
    // Nothing new: the current version is this commit, or this commit was already refused.
    if (current !== null && current.commit === commit) return { applied: true, commit, problems: [] };
    if (current !== null && state.lastFailedCommit === commit && lastProblems.length > 0) {
      return { applied: false, commit, problems: lastProblems };
    }

    const v = validate(files, commit, state.modelMap);
    if (!v.ok) {
      const result = await refuse(commit, v.problems, state.lastFailedCommit === commit);
      if (current === null && !restored && state.appliedCommit !== null && state.appliedCommit !== commit) {
        restored = await restoreApplied(state.appliedCommit, state.modelMap);
      }
      return result;
    }

    if (state.appliedCommit !== commit) {
      try {
        await deps.store.setApplied({
          controlRepo: deps.controlRepo,
          commit,
          modelMap: v.config.models.tiers,
          actor: 'service',
        });
      } catch (e) {
        // A concurrent writer stored another ID for a tier: the store's write-once check holds.
        if (e instanceof StoreConflictError && e.code === 'version') {
          return refuse(
            commit,
            [
              {
                file: '.factory/models.yaml',
                line: null,
                rule: TIER_CHANGED_RULE,
                layer: 'guardrails',
                message: 'a tier changes its model ID; tier IDs are write-once',
                fix: 'Keep the applied model ID and add a new tier name for the new model.',
              },
            ],
            false,
          );
        }
        throw e;
      }
      deps.log.info('config.applied');
    }
    current = v.config;
    lastProblems = [];
    return { applied: true, commit, problems: [] };
  }

  return {
    current: () => current,
    lastProblems: () => lastProblems,
    headCommit: () => head,
    refresh(): Promise<RefreshResult> {
      // One apply at a time: the loop and a `config { refresh }` call share the same promise.
      if (!inFlight) {
        inFlight = doRefresh().finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
}

const GITHUB = 'https://github.com';

/** The `config` action's view of the applied configuration. */
export async function buildConfigView(ctx: ServiceContext, mcpUrl: string): Promise<ConfigView> {
  const state = await ctx.store.getFactoryState();
  const cfg = ctx.factory.current();
  return {
    controlRepo: ctx.config.controlRepo,
    owner: { login: ctx.config.owner.login, id: ctx.config.owner.id },
    appliedCommit: cfg?.commit ?? state.appliedCommit,
    lastFailedCommit: state.lastFailedCommit,
    problems: ctx.factory.lastProblems(),
    apps: cfg
      ? Object.entries(cfg.apps)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, { repo }]) => ({ name, repo, url: `${GITHUB}/${repo.owner}/${repo.name}` }))
      : [],
    runner: cfg
      ? {
          harnessType: cfg.runner.harness.type,
          harnessVersion: cfg.runner.harness.version,
          modelTier: cfg.runner.model,
          modelId: cfg.models.tiers[cfg.runner.model] ?? null,
          maxTurns: cfg.runner.maxTurns,
          timeoutMinutes: cfg.runner.timeoutMinutes,
        }
      : null,
    lanes: cfg
      ? {
          development: { maxOpenPRs: cfg.lane.maxOpenPRs },
          attended: cfg.attended ? { maxOpenPRs: cfg.attended.maxOpenPRs } : null,
        }
      : null,
    dailyRunCap: ctx.config.dailyRunCap,
    paused: state.paused,
    session: { kitText: ctx.pack.sessionKitText, mcpUrl },
  };
}

/** The `config` action: `refresh: true` runs the same apply as the loop first. */
export async function configAction(
  ctx: ServiceContext,
  mcpUrl: string,
  input: { refresh?: boolean | undefined },
): Promise<ConfigView> {
  if (input.refresh) {
    try {
      await ctx.factory.refresh();
    } catch {
      throw new ApiError('unavailable', 'the control repo could not be read', 'forge-unavailable');
    }
  }
  return buildConfigView(ctx, mcpUrl);
}
