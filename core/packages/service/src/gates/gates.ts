// `Gates` (context.ts; WP-14): the CI credential check, cached per `.github` tree SHA and the
// other CODEOWNERS files GitHub reads, the merge tier and (v0.5) the report-only auto-merge
// report. Built by WP-10's wiring with `createGates(ctx)`: every dependency is read when a method
// runs, so the context may be completed after the call.

import { createHash } from 'node:crypto';
import { AppNameSchema, type AppReviews, ciRunnerLabelsFor, type EffectiveConfig, type Repo } from '@asf/api';
import { git } from '@asf/seams';
import { linkedAccount } from '../account.js';
import type { CiCheckResult, Gates, ServiceContext } from '../context.js';
import { appTier } from '../mounts.js';
import { reportAutoMerge } from './automerge.js';
import { readProtectedTree, runCiCheck } from './ci-check.js';
import { CODEOWNERS_PATHS } from './codeowners.js';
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

function sameRepo(a: Repo, b: Repo): boolean {
  return a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();
}

function closed(rule: string, file: string, fix: string): CiCheckResult {
  return { passed: false, treeSha: null, failures: [{ file, line: null, rule, fix }] };
}

export function createGates(deps: GatesDeps): Gates {
  return {
    async ciCheck(app: string, onboardRepo?: Repo): Promise<CiCheckResult> {
      const config = deps.factory.current();
      if (!config) {
        return closed('config-unavailable', '.factory/factory.yaml', 'apply a valid .factory/ at the control repo');
      }
      if (!AppNameSchema.safeParse(app).success) {
        return closed('unknown-app', '.factory/factory.yaml', 'add the app under spec.apps');
      }
      // §3.4 step 2 (request V3-10): an onboarding run's app is not listed yet; its repo comes from
      // the caller. A listed app keeps its configured repo, and a different `onboardRepo` fails.
      const listed = config.apps[app]?.repo;
      if (listed && onboardRepo && !sameRepo(listed, onboardRepo)) {
        return closed('repo-mismatch', '.factory/factory.yaml', 'the app is listed with another repo');
      }
      const repo = listed ?? onboardRepo;
      if (!repo) return closed('unknown-app', '.factory/factory.yaml', 'add the app under spec.apps');
      const target = { repo };
      // Decision 75: the applied Policy's mark for this app (an onboarding app has none yet).
      const reviews = reviewsOf(config, app);
      // Draft decision 94: the owner's declared self-hosted runner labels for this repo (by URL, so
      // an onboarding repo with no app entry has them too).
      const ciRunners = ciRunnerLabelsFor(config.policy.ciRunners, repo);
      const tree = await readProtectedTree(deps.forge, target.repo);
      const now = deps.clock.now();
      const key = tree ? await ciCheckKey(tree.gitDir, tree.head, tree.treeSha, reviews, ciRunners) : null;
      if (tree && key) {
        const cached = await deps.store.getAppCheck(app, CI_CHECK_NAME, key).catch(() => null);
        const ttl = cached?.result === 'pass' ? CI_CHECK_TTL_MS.pass : CI_CHECK_TTL_MS.fail;
        if (cached && now.getTime() - cached.at.getTime() < ttl && now.getTime() >= cached.at.getTime()) {
          return { passed: cached.result === 'pass', treeSha: tree.treeSha, failures: cached.details };
        }
      }
      const run = await runCiCheck(
        {
          forge: deps.forge,
          repo: target.repo,
          owner: deps.config.owner,
          account: linkedAccount(deps.config),
          reviews,
          ciRunners,
        },
        tree,
      );
      const passed = run.treeSha !== null && run.failures.length === 0;
      if (run.treeSha && key) await record(deps, app, { key, treeSha: run.treeSha }, passed, run.failures, now);
      return { passed, treeSha: run.treeSha, failures: run.failures };
    },

    tier(i) {
      // v1.x MAP: with app roots, each run app's files relative to its root (MAP off: as before).
      return appTier(
        {
          app: i.app,
          pr: i.pr,
          checks: i.checks,
          config: i.config,
          diffTruncated: i.diffTruncated,
        },
        chooseTier,
      );
    },

    // v0.5 3.6: report only, pure, fail closed (`automerge.ts`).
    autoMergeReport(i) {
      return reportAutoMerge(i);
    },
  };
}

/** Decision 75: the app's `reviews` mark in `config`'s Policy; anything but `optional` is `required`. */
export function reviewsOf(config: Pick<EffectiveConfig, 'policy'>, app: string): AppReviews {
  return Object.hasOwn(config.policy.apps, app) && config.policy.apps[app]?.reviews === 'optional'
    ? 'optional'
    : 'required';
}

/**
 * The cache key of a check result (m5): the `.github` tree plus the blob of every CODEOWNERS path
 * outside it that GitHub reads (`CODEOWNERS`, `docs/CODEOWNERS`), so a change to any file rule 2
 * reads is a new key and is checked at once. Null when the head cannot be read (no caching).
 * Decision 75: a repo marked review-optional is checked under other rules, so the mark is part of
 * the key (a `required` key is v0.7's, unchanged): a changed mark is checked at once.
 * Draft decision 94: so are the declared runner labels (lower-cased, sorted; none declared leaves
 * the key as before).
 */
export async function ciCheckKey(
  gitDir: string,
  head: string,
  treeSha: string,
  reviews: AppReviews = 'required',
  ciRunners: readonly string[] = [],
): Promise<string | null> {
  const parts = ['ci-check-key-v1', treeSha];
  if (reviews === 'optional') parts.push('reviews-optional');
  const runners = [...new Set(ciRunners.map((l) => l.toLowerCase()))].sort();
  if (runners.length > 0) parts.push(`ci-runners:${runners.join(',')}`);
  try {
    for (const path of CODEOWNERS_PATHS) {
      if (path.startsWith('.github/')) continue;
      const r = await git(['rev-parse', '--verify', '--quiet', `${head}:${path}`], { gitDir, check: false });
      parts.push(r.code === 0 ? r.stdout.trim() : '-');
    }
  } catch {
    return null;
  }
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

async function record(
  deps: GatesDeps,
  app: string,
  checked: { key: string; treeSha: string },
  passed: boolean,
  failures: CheckFailure[],
  at: Date,
): Promise<void> {
  try {
    await deps.store.putAppCheck({
      app,
      checkName: CI_CHECK_NAME,
      // `app_checks.tree_sha` holds the cache key (a SHA-256 over the tree and CODEOWNERS blobs).
      treeSha: checked.key,
      result: passed ? 'pass' : 'fail',
      details: failures,
      at,
    });
    await deps.store.appendLog({
      event: 'ci_check.result',
      data: { app, treeSha: checked.treeSha, passed, failures: failures.length },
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
