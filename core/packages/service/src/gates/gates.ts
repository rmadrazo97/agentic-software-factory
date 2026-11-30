// `Gates` (context.ts; WP-14): the CI credential check, cached per `.github` tree SHA, and the
// merge tier. Built by WP-10's wiring with `createGates(ctx)`: every dependency is read when a
// method runs, so the context may be completed after the call.
import { AppNameSchema } from '@asf/api';
import type { CiCheckResult, Gates, ServiceContext } from '../context.js';
import { readProtectedTree, runCiCheck } from './ci-check.js';
import { chooseTier } from './tier.js';
import type { CheckFailure } from './workflows.js';

/** The `app_checks.check_name` of the CI credential check. */
export const CI_CHECK_NAME = 'ci-credentials';

/**
 * How long a stored result stands for the same `.github` tree. Rules 1 to 3 read settings the
 * tree does not hold (installation, rulesets, the probe), so a pass is re-checked hourly; a
 * failure is re-checked after a minute, so a fix shows up at once and a failing start check does
 * not probe the forge on every tick.
 */
export const CI_CHECK_TTL_MS = { pass: 60 * 60 * 1000, fail: 60 * 1000 } as const;

export type GatesDeps = Pick<ServiceContext, 'forge' | 'store' | 'config' | 'factory' | 'clock' | 'log'>;

function closed(rule: string, file: string, fix: string): CiCheckResult {
  return { passed: false, treeSha: null, failures: [{ file, line: null, rule, fix }] };
}

export function createGates(deps: GatesDeps): Gates {
  return {
    async ciCheck(app: string): Promise<CiCheckResult> {
      const config = deps.factory.current();
      if (!config) {
        return closed('config-unavailable', '.factory/factory.yaml', 'apply a valid .factory/ at the control repo');
      }
      const target = config.apps[app];
      if (!target || !AppNameSchema.safeParse(app).success) {
        return closed('unknown-app', '.factory/factory.yaml', 'add the app under spec.apps');
      }
      const tree = await readProtectedTree(deps.forge, target.repo);
      const now = deps.clock.now();
      if (tree) {
        const cached = await deps.store.getAppCheck(app, CI_CHECK_NAME, tree.treeSha).catch(() => null);
        const ttl = cached?.result === 'pass' ? CI_CHECK_TTL_MS.pass : CI_CHECK_TTL_MS.fail;
        if (cached && now.getTime() - cached.at.getTime() < ttl && now.getTime() >= cached.at.getTime()) {
          return { passed: cached.result === 'pass', treeSha: cached.treeSha, failures: cached.details };
        }
      }
      const run = await runCiCheck({ forge: deps.forge, repo: target.repo, owner: deps.config.owner }, tree);
      const passed = run.treeSha !== null && run.failures.length === 0;
      if (run.treeSha) await record(deps, app, run.treeSha, passed, run.failures, now);
      return { passed, treeSha: run.treeSha, failures: run.failures };
    },

    tier(i) {
      return chooseTier({
        app: i.app,
        pr: i.pr,
        checks: i.checks,
        config: i.config,
        diffTruncated: i.diffTruncated,
      });
    },
  };
}

async function record(
  deps: GatesDeps,
  app: string,
  treeSha: string,
  passed: boolean,
  failures: CheckFailure[],
  at: Date,
): Promise<void> {
  try {
    await deps.store.putAppCheck({
      app,
      checkName: CI_CHECK_NAME,
      treeSha,
      result: passed ? 'pass' : 'fail',
      details: failures,
      at,
    });
    await deps.store.appendLog({
      event: 'ci_check.result',
      data: { app, treeSha, passed, failures: failures.length },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: passed ? 'ok' : 'refused',
      reason: null,
      actor: 'service',
    });
  } catch {
    // The result stands either way; only the cache and its log row are lost.
    deps.log.warn('ci_check.record_failed', { app });
  }
}
