// The control-repo pull request of an onboarding run (plan-v0.3 §3.4 step 4; invariant 26).
// The service, not the agent, writes it: the files come from `SpecApi.renderOnboarding` over the
// protected head's `.factory/` and the validated, masked report, and must be exactly the new
// `apps.<name>` entry, its Policy triggers and the report. Plumbing only, in a scratch repo whose
// objects borrow the mirror's; pushed to `controlBranch(key, run)` (inside `factory/**`); opened
// first, before the app-repo pull request; never merged by the service. A secret finding (the
// agent's report, or the service's own scan of the repo's committed tree, `secrets.ts`), a bad
// report or hidden text throws `OnboardRefused` before anything is written.
// v0.5 3.4 step 4: the gate gaps are computed here from the new repo (`gaps.ts`), passed to the
// rendering as `serviceGaps`, and a rendered Policy that changes `autoMerge` is refused.
// v0.8 3.5 (V8-7, inv-77): a rendered Policy must give the app exactly its level's triggers and
// leave every other app as it was (always). With `v08` deps: the history secret scan must be clean
// or acknowledged by the accepted estimate; the level (1 to 4) is the service's own assessment
// (`levels.ts`, `repo-facts.ts`); step 3's aggregates (`history.ts`) feed step 5's drafts
// (`drafts.ts`: `HANDOVER.md`, `conventions`, `verify-<app>`), added beside the three files.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  type AppReviews,
  type BriefOnboardApp,
  ciRunnerLabelsFor,
  controlBranch,
  type EffectiveConfig,
  type FACTORY_FILES,
  FIXTURE_PATHS_LISTED,
  fixtureHits,
  type HistoryAggregates,
  LEVEL_1_UNTESTED,
  LEVEL_TRIGGERS,
  type OnboardGapCode,
  type OnboardLevelV08,
  type OnboardReport,
  onboardingReportPath,
  type Repo,
  RepoSchema,
  type Run,
  type RunPatch,
  type RunReason,
  type ScanFindingLike,
  type SpecApi,
  type StoreQueries,
  TRAILER_REFS,
  TRAILER_RUN,
  type WorkItem,
} from '@asf/api';
import { commitFiles, type Forge, ForgeError, git, type Pr } from '@asf/seams';
import { parse } from 'yaml';
import type { AppliedConfig, ControlPublisher, ServiceConfig, ServiceLogger } from '../context.js';
import { denyFor } from '../mounts.js';
import {
  CONTROL_PR_LINES_MAX,
  CONVENTIONS_SKILL_PATH,
  HANDOVER_PATH,
  HISTORY_SCAN_LIMITS,
  verifySkillPath,
} from './constants.js';
import { type OnboardOfsDeps, publishOnboardingOfs } from './control-ofs.js';
import { draftFiles } from './drafts.js';
import { canonicalRepoUrl, safePath } from './estimate.js';
import { onboardGateGaps } from './gaps.js';
import { readHistory } from './history.js';
import { ackState, type HistoryScan, scanHistory } from './history-secrets.js';
import { type Assessment, assessLevel, triggersKept } from './levels.js';
import { type RepoFactsDeps, readRepoFacts, readReviewsMark } from './repo-facts.js';
import { checkReport, hasHiddenText } from './report.js';
import { type CommitScan, repoFixtures, scanCommit } from './secrets.js';

const FACTORY_YAML: (typeof FACTORY_FILES)[number] = '.factory/factory.yaml';
const LOCAL_POLICY: (typeof FACTORY_FILES)[number] = '.factory/policies/local.yaml';
const FACTORY_LOCK: (typeof FACTORY_FILES)[number] = '.factory/factory.lock';

export const ONBOARD_REFUSALS = [
  /** The report failed its schema (before or after masking). */
  'invalid-report',
  /**
   * A secret finding: the agent's report, or the service's own scan of the repo's committed tree
   * (M1). No pull request at all (onboarding §3).
   */
  'secret-finding',
  /** A free-text field or the rendered report carries hidden text. */
  'hidden-text',
  /** The run is not an onboarding run, or is no longer `running`. */
  'not-onboarding',
  'run-ended',
  /** The run, its repo, the applied config or the control repo's `.factory/` could not be read. */
  'unreadable',
  /** The app is in the applied config already (someone else listed it meanwhile). */
  'app-exists',
  /** `renderOnboarding` refused, or returned a file outside the three it may write. */
  'render',
  /** The control branch exists with a different tree: nothing is forced. */
  'branch-moved',
  /**
   * v0.8 (onboarding §3): the history secret scan found something (or stopped at its bounds) that
   * the accepted estimate does not acknowledge with the same fingerprint. No pull request.
   */
  'history-unacknowledged',
  /** v0.8 (onboarding §4): the service's own level checks leave no level (a secret in the tree). */
  'no-level',
] as const;
export type OnboardRefusal = (typeof ONBOARD_REFUSALS)[number];

/**
 * The run reason a caller (V3-10) fails the run with. A secret finding has no reason of its own
 * in §2: `checks` (a fixed check failed). The forge refusing or moving is `interrupted`.
 */
export const ONBOARD_REFUSAL_REASON: Readonly<Record<OnboardRefusal, RunReason>> = {
  'invalid-report': 'harness',
  'secret-finding': 'checks',
  'hidden-text': 'hidden-text',
  'not-onboarding': 'harness',
  'run-ended': 'killed',
  unreadable: 'interrupted',
  'app-exists': 'checks',
  render: 'forbidden-path',
  'branch-moved': 'interrupted',
  'history-unacknowledged': 'checks',
  'no-level': 'checks',
};

/** `publishOnboarding` refused: nothing was pushed and no pull request was opened or changed. */
export class OnboardRefused extends Error {
  override readonly name = 'OnboardRefused';
  readonly reason: RunReason;
  constructor(readonly check: OnboardRefusal) {
    super(`onboarding refused: ${check}`);
    this.reason = ONBOARD_REFUSAL_REASON[check];
  }
}

/** The run patch the publisher writes (`RunPatch.controlPrNumber`, applied from request V3-14). */
export type ControlPrPatch = RunPatch;

export interface ControlPublisherDeps {
  config: Pick<ServiceConfig, 'controlRepo'>;
  store: Pick<StoreQueries, 'getRun' | 'getWorkItem'> & {
    updateRun(id: string, patch: ControlPrPatch): Promise<Run>;
  };
  forge: Pick<
    Forge,
    'readProtected' | 'mirror' | 'listBranches' | 'push' | 'openOrUpdatePR' | 'defaultBranch' | 'branchRules'
  >;
  factory: Pick<AppliedConfig, 'current'>;
  spec: Pick<SpecApi, 'renderOnboarding'>;
  log?: ServiceLogger;
  /** Where scratch repos are made (default: the OS temp folder). */
  scratchRoot?: string;
  /** v0.8 3.5 (V8-7): the history gate, levels 3 and 4 and step 5's drafts. Absent: v0.5's publisher. */
  v08?: OnboardV08Deps;
  /**
   * plan-ofs WP7c (§7.6): onboarding on the settings writer, used only while the applied tree is
   * OFS (`control-ofs.ts`). Absent, or a legacy tree: the legacy render below, unchanged.
   */
  ofs?: OnboardOfsDeps;
}

/** What the v0.8 part of the publisher reads besides `ControlPublisherDeps`. */
export interface OnboardV08Deps {
  /** The accepted estimate (its acceptance line acknowledges the history scan's findings). */
  store: Pick<StoreQueries, 'getAcceptedBrief'>;
  /** The full forge and the owner, for identity's CI credential check (`gates/ci-check.ts`). */
  forge: RepoFactsDeps['forge'];
  owner: RepoFactsDeps['owner'];
  /** v0.8 (correctness review 1): the linked account; a client organisation's installation passes. */
  account?: RepoFactsDeps['account'];
  /** The history window's end. */
  now: () => Date;
}

export function createControlPublisher(deps: ControlPublisherDeps): ControlPublisher {
  const refuse = (check: OnboardRefusal, runId: string): OnboardRefused => {
    deps.log?.warn('onboard.control_refused', { runId, check });
    return new OnboardRefused(check);
  };

  return {
    async publishOnboarding(runId: string, raw: OnboardReport): Promise<{ pr: Pr }> {
      const checked = checkReport(raw);
      if (!checked.ok) throw refuse(checked.check, runId);
      const report = checked.report;

      const run = await deps.store.getRun(runId);
      if (!run) throw refuse('unreadable', runId);
      if (run.state !== 'running') throw refuse('run-ended', runId);
      const item = await deps.store.getWorkItem(run.workItemId);
      if (!item) throw refuse('unreadable', runId);
      if (item.route !== 'onboard' || item.app !== run.app) throw refuse('not-onboarding', runId);
      const repo = onboardRepo(item);
      if (!repo) throw refuse('unreadable', runId);
      const config = deps.factory.current();
      if (!config) throw refuse('unreadable', runId);
      // M1: the service's own scan of the commit the run started from, whatever the agent
      // reported. Any finding opens nothing; an unreadable tree is not known to be clean. Issue 24:
      // findings in the fixture paths the applied config declares for the repo are counted apart.
      const declared = repoFixtures(config, repo);
      const treeHits = await scanRepo(deps, repo, run, declared?.fixtures ?? [], refuse);
      if (Object.hasOwn(config.apps, run.app)) throw refuse('app-exists', runId);

      // Decision 75: the repo's review mark as the service reads it (recorded in the pull request).
      const reviews = await readReviewsMark(deps.forge, repo);
      // v0.8: the history gate, the service's level and step 3's aggregates.
      let v08: V08Facts | null = null;
      if (deps.v08) {
        v08 = await v08Facts(
          deps,
          deps.v08,
          { run, itemId: item.id, repo, report, config, reviews, fixtures: declared?.fixtures ?? [] },
          refuse,
        );
      }
      const level: OnboardLevelV08 = v08 ? v08.assessment.level : report.level;

      // plan-ofs WP7c: an OFS tree takes the writer path; every check above has run.
      if (deps.ofs && deps.ofs.format() === 'ofs') {
        return publishOfs(
          deps,
          deps.ofs,
          { runId, run, item, repo, report, reviews, level, declared, treeHits, v08 },
          refuse,
        );
      }

      const control = deps.config.controlRepo;
      const draftPaths = [HANDOVER_PATH, CONVENTIONS_SKILL_PATH, verifySkillPath(run.app)];
      let base: { commit: string; files: Map<string, Buffer | null> };
      try {
        base = await deps.forge.readProtected(control, [
          FACTORY_YAML,
          LOCAL_POLICY,
          FACTORY_LOCK,
          ...(v08 ? draftPaths : []),
        ]);
      } catch {
        throw refuse('unreadable', runId);
      }
      const factoryYaml = base.files.get(FACTORY_YAML);
      const localPolicy = base.files.get(LOCAL_POLICY);
      if (!factoryYaml || !localPolicy) throw refuse('unreadable', runId);

      // v0.5 3.4 step 4: the gate gaps the service read itself, never the agent's report.
      const serviceGaps = await onboardGateGaps(deps.forge, repo);
      // `OnboardingRender.level` is 1 to 4; levels 3 and 4 render `LEVEL_TRIGGERS[level]`.
      const rendered = deps.spec.renderOnboarding({
        factoryYaml,
        localPolicy,
        factoryLock: base.files.get(FACTORY_LOCK) ?? null,
        app: run.app,
        repo,
        level,
        report,
        key: item.key,
        serviceGaps,
        ...(reviews === 'optional' ? { reviews } : {}),
        ...(declared ? { secretScan: { ...declared, hits: fixtureHits(treeHits), paths: treeHits } } : {}),
        ...(v08?.onboardApp ? { onboardApp: v08.onboardApp } : {}),
      });
      if (!rendered.ok) {
        deps.log?.warn('onboard.render_problems', { runId, problems: rendered.problems.length });
        throw refuse('render', runId);
      }
      const rendered3 = controlFiles(rendered.files, run.app);
      if (!rendered3) throw refuse('render', runId);
      // v0.5 3.4 step 4: the service-written Policy never holds `autoMerge.apps` it did not find.
      if (!autoMergeKept(localPolicy, rendered3[LOCAL_POLICY] ?? '', run.app)) throw refuse('render', runId);
      // v0.8 (inv-77): the app gets exactly its level's triggers; no other app's entry moves.
      if (!triggersKept(localPolicy, rendered3[LOCAL_POLICY] ?? '', run.app, level)) throw refuse('render', runId);
      // Decision 75: the app's `reviews` is exactly what the service read; no other app's moves.
      if (!reviewsKept(rendered3[LOCAL_POLICY] ?? '', run.app, reviews)) throw refuse('render', runId);
      // Level 1 (and only level 1) marks the app `untested`: no auto-accept, no auto-merge.
      if (!untestedKept(rendered3[LOCAL_POLICY] ?? '', run.app, level === 1)) throw refuse('render', runId);
      const reportText = rendered3[onboardingReportPath(run.app)] ?? '';
      if (hasHiddenText(reportText)) throw refuse('hidden-text', runId);
      let files: Record<string, string> = rendered3;
      if (v08) {
        const present = new Set(draftPaths.filter((p) => (base.files.get(p) ?? null) !== null));
        const drafts = draftFiles({
          app: run.app,
          key: item.key,
          report,
          assessment: v08.assessment,
          facts: { app: run.app, history: v08.history },
          present,
        });
        if (Object.values(drafts).some(hasHiddenText)) throw refuse('hidden-text', runId);
        // Onboarding §1: hand-reviewable, under 400 lines for the app's report and drafts together.
        const lines = [reportText, ...Object.values(drafts)].reduce((n, t) => n + t.split('\n').length, 0);
        if (lines > CONTROL_PR_LINES_MAX) throw refuse('render', runId);
        files = { ...rendered3, ...drafts };
      }

      const branch = controlBranch(item.key, run.id);
      const { gitDir: mirror } = await deps.forge.mirror(control);
      const scratch = await createScratch(mirror, deps.scratchRoot);
      try {
        const commit = await commitFiles(scratch.gitDir, {
          parent: base.commit,
          files,
          message: commitMessage(item.key, run.id, run.app),
        });
        const existing = (await deps.forge.listBranches(control)).find((b) => b.name === branch) ?? null;
        await ensureStillRunning(deps, runId, refuse);
        if (existing) {
          // A requeued run publishes again (§3.3: side effects are idempotent). The same files on
          // the branch are reused; anything else is a branch someone moved: never forced.
          if (!(await sameTree(scratch.gitDir, existing.sha, commit))) throw refuse('branch-moved', runId);
        } else {
          try {
            await deps.forge.push(control, scratch.gitDir, commit, branch, null);
          } catch (err) {
            if (err instanceof ForgeError && ['head-moved', 'not-fast-forward', 'refused-branch'].includes(err.code)) {
              throw refuse('branch-moved', runId);
            }
            throw err;
          }
        }
        await ensureStillRunning(deps, runId, refuse);
        const pr = await deps.forge.openOrUpdatePR(control, {
          branch,
          title: prTitle(item.key, run.app),
          body: prBody({
            key: item.key,
            runId: run.id,
            app: run.app,
            repo,
            report,
            paths: Object.keys(files),
            serviceGaps,
            reviews,
            ...(declared ? { fixtureHits: treeHits } : {}),
            ...(v08
              ? {
                  v08: {
                    assessment: v08.assessment,
                    history: v08.history,
                    scan: v08.scan,
                    licenceCheck: v08.licenceCheck,
                  },
                }
              : {}),
          }),
        });
        const stored = await deps.store.updateRun(run.id, { controlPrNumber: pr.number });
        if (stored.controlPrNumber !== pr.number) {
          // A store that dropped the column: the finish tick still finds the PR by its branch.
          deps.log?.warn('onboard.control_pr_unrecorded', { runId, pr: pr.number });
        }
        deps.log?.info('onboard.control_published', { runId, pr: pr.number, level });
        return { pr };
      } finally {
        await scratch.cleanup();
      }
    },
  };
}

/** plan-ofs WP7c: the OFS path (`control-ofs.ts`), from the facts the shared checks above found. */
async function publishOfs(
  deps: ControlPublisherDeps,
  ofs: OnboardOfsDeps,
  f: {
    runId: string;
    run: Run;
    item: WorkItem;
    repo: Repo;
    report: OnboardReport;
    reviews: AppReviews;
    level: OnboardLevelV08;
    declared: ReturnType<typeof repoFixtures>;
    treeHits: ScanFindingLike[];
    v08: V08Facts | null;
  },
  refuse: (check: OnboardRefusal, runId: string) => OnboardRefused,
): Promise<{ pr: Pr }> {
  const { run, item, repo, report, v08 } = f;
  const serviceGaps = await onboardGateGaps(deps.forge, repo);
  const { pr } = await publishOnboardingOfs(ofs, {
    controlRepo: deps.config.controlRepo,
    run: { id: run.id, app: run.app },
    itemKey: item.key,
    repo,
    level: f.level,
    report,
    reviews: f.reviews,
    serviceGaps,
    ...(f.declared ? { secretScan: { ...f.declared, hits: fixtureHits(f.treeHits), paths: f.treeHits } } : {}),
    v08: v08 ? { assessment: v08.assessment, history: v08.history } : null,
    ...(v08?.onboardApp ? { onboardApp: v08.onboardApp } : {}),
    commitMessage: commitMessage(item.key, run.id, run.app),
    title: prTitle(item.key, run.app),
    bodyOf: (paths) =>
      prBody({
        key: item.key,
        runId: run.id,
        app: run.app,
        repo,
        report,
        paths,
        serviceGaps,
        reviews: f.reviews,
        ...(f.declared ? { fixtureHits: f.treeHits } : {}),
        ...(v08
          ? {
              v08: { assessment: v08.assessment, history: v08.history, scan: v08.scan, licenceCheck: v08.licenceCheck },
            }
          : {}),
      }),
    refuse: (check) => refuse(check, f.runId),
    ensureRunning: () => ensureStillRunning(deps, f.runId, refuse),
    ...(deps.log ? { log: deps.log } : {}),
  });
  const stored = await deps.store.updateRun(run.id, { controlPrNumber: pr.number });
  if (stored.controlPrNumber !== pr.number)
    deps.log?.warn('onboard.control_pr_unrecorded', { runId: run.id, pr: pr.number });
  deps.log?.info('onboard.control_published', { runId: run.id, pr: pr.number, level: f.level, format: 'ofs' });
  return { pr };
}

interface V08Facts {
  assessment: Extract<Assessment, { ok: true }>;
  /** The repo's own licence check (3.7): false proposes the kit's `licence-check`; null: could not tell. */
  licenceCheck: boolean | null;
  history: HistoryAggregates | null;
  scan: Extract<HistoryScan, { ok: true }> & { state: 'clean' | 'acknowledged' };
  /** The accepted estimate's colour and related apps for the new entry. Null: none. */
  onboardApp: BriefOnboardApp | null;
}

/**
 * v0.8: the history gate (the scan at the run's start commit against the accepted estimate's
 * fingerprint), the service's level from fixed checks, and step 3's aggregates. Refuses before
 * anything is written.
 */
async function v08Facts(
  deps: ControlPublisherDeps,
  v: OnboardV08Deps,
  i: {
    run: Run;
    itemId: string;
    repo: Repo;
    report: OnboardReport;
    config: EffectiveConfig;
    reviews: AppReviews;
    /** Issue 24: the repo's declared fixture globs, as the estimate's scan used them. */
    fixtures: readonly string[];
  },
  refuse: (c: OnboardRefusal, runId: string) => OnboardRefused,
): Promise<V08Facts> {
  const runId = i.run.id;
  let gitDir: string;
  let scan: HistoryScan;
  try {
    gitDir = (await deps.forge.mirror(i.repo)).gitDir;
    scan = await scanHistory(gitDir, i.run.appCommit, HISTORY_SCAN_LIMITS, i.fixtures);
  } catch {
    throw refuse('unreadable', runId);
  }
  if (!scan.ok) throw refuse('unreadable', runId);
  let acceptance: readonly string[] | null = null;
  let onboardApp: BriefOnboardApp | null = null;
  try {
    const accepted = (await v.store.getAcceptedBrief(i.itemId))?.body;
    acceptance = accepted?.acceptance ?? null;
    onboardApp = accepted?.onboardApp ?? null;
  } catch {
    throw refuse('unreadable', runId);
  }
  const state = ackState(scan, acceptance);
  if (state === 'unacknowledged') {
    deps.log?.warn('onboard.history_unacknowledged', {
      runId,
      findings: scan.findings.reduce((n, f) => n + f.count, 0),
      truncated: scan.truncated,
    });
    throw refuse('history-unacknowledged', runId);
  }
  const policy = i.config.policy;
  // v1.x MAP (fix round): deny as the checkout reads it, under the repo's app roots too.
  const deny = denyFor(i.config, i.repo);
  let history: HistoryAggregates | null;
  try {
    history = await readHistory({
      gitDir,
      head: i.run.appCommit,
      now: v.now(),
      mode: policy.history ?? 'none',
      deny,
    });
  } catch {
    throw refuse('unreadable', runId);
  }
  // Decision 75: the CI credential check under the mark this pull request records; draft decision
  // 94: and the repo's declared self-hosted runner labels.
  const facts = await readRepoFacts(
    {
      forge: v.forge,
      owner: v.owner,
      ...(v.account ? { account: v.account } : {}),
      reviews: i.reviews,
      ciRunners: ciRunnerLabelsFor(policy.ciRunners, i.repo),
    },
    i.repo,
    i.run.appCommit,
  );
  // The checked report keeps `smoke`; absent (a v0.3 report) is null, so level 3 fails closed.
  const assessment = assessLevel({
    sandbox: {
      reportLevel: i.report.level,
      build: i.report.baseline.build,
      failing: i.report.baseline.failing,
      smoke: i.report.smoke ?? null,
    },
    secrets: { treeClean: true, history: state },
    repo: facts,
    denyCount: deny.length,
  });
  if (!assessment.ok) throw refuse('no-level', runId);
  deps.log?.info('onboard.level_assessed', { runId, level: assessment.level, failed: assessment.failed.length });
  return { assessment, licenceCheck: facts.licenceCheck ?? null, history, scan: { ...scan, state }, onboardApp };
}

/**
 * The new repo: the item's `onboard_repo` column, which `onboard` wrote when it created the item
 * (v0.8 inv-70: no request text). Only on an onboarding item; it never changes (a database rule).
 */
export function onboardRepo(item: Pick<WorkItem, 'route' | 'onboardRepo'>): Repo | null {
  if (item.route !== 'onboard' || !item.onboardRepo) return null;
  const r = RepoSchema.safeParse(item.onboardRepo);
  return r.success ? r.data : null;
}

/**
 * The rendered files, or null when they are not exactly what the service may write: both
 * `.factory/` files and the app's report, nothing else (defence in depth over `renderOnboarding`'s
 * own "adds exactly one app" check).
 */
export function controlFiles(files: Record<string, string>, app: string): Record<string, string> | null {
  const allowed = new Set<string>([FACTORY_YAML, LOCAL_POLICY, onboardingReportPath(app)]);
  const keys = Object.keys(files);
  if (keys.length !== allowed.size || !keys.every((k) => allowed.has(k))) return null;
  if (keys.some((k) => typeof files[k] !== 'string' || (files[k] as string).length === 0)) return null;
  return { ...files };
}

/**
 * v0.5 3.4 step 4 (defence in depth over `renderOnboarding`): the rendered local Policy's
 * `spec.mergeTiers.autoMerge` is exactly the protected head's, and its `apps` does not list the
 * new app. The service never adds an app to the auto-merge report's list; the owner does, by hand.
 * Unparsable YAML is refused.
 */
export function autoMergeKept(base: Buffer | string, rendered: string, app: string): boolean {
  const block = (text: string): { ok: boolean; value: unknown } => {
    try {
      const doc: unknown = parse(text);
      const spec = isRecord(doc) ? doc.spec : undefined;
      const tiers = isRecord(spec) ? spec.mergeTiers : undefined;
      return { ok: true, value: isRecord(tiers) ? tiers.autoMerge : undefined };
    } catch {
      return { ok: false, value: undefined };
    }
  };
  const before = block(base.toString());
  const after = block(rendered);
  if (!before.ok || !after.ok || !isDeepStrictEqual(before.value, after.value)) return false;
  const apps = isRecord(after.value) ? after.value.apps : undefined;
  return !(Array.isArray(apps) && apps.includes(app));
}

/**
 * Defence in depth over `renderOnboarding`: the rendered local Policy's entry for the new app has
 * `untested: true` exactly at level 1, and no `untested` otherwise. Unparsable YAML is refused.
 */
export function untestedKept(rendered: string, app: string, untested: boolean): boolean {
  try {
    const doc: unknown = parse(rendered);
    const spec = isRecord(doc) ? doc.spec : undefined;
    const apps = isRecord(spec) ? spec.apps : undefined;
    const entry = isRecord(apps) ? apps[app] : undefined;
    if (!isRecord(entry)) return false;
    return untested ? entry.untested === true : !Object.hasOwn(entry, 'untested');
  } catch {
    return false;
  }
}

/**
 * Decision 75 (defence in depth over `renderOnboarding`): the rendered local Policy's entry for the
 * new app has `reviews: optional` exactly when the service read the repo as review-optional, and
 * no `reviews` otherwise. Unparsable YAML is refused.
 */
export function reviewsKept(rendered: string, app: string, reviews: AppReviews): boolean {
  try {
    const doc: unknown = parse(rendered);
    const spec = isRecord(doc) ? doc.spec : undefined;
    const apps = isRecord(spec) ? spec.apps : undefined;
    const entry = isRecord(apps) ? apps[app] : undefined;
    if (!isRecord(entry)) return false;
    return reviews === 'optional' ? entry.reviews === 'optional' : !Object.hasOwn(entry, 'reviews');
  } catch {
    return false;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * The service's secret scan (`secrets.ts`) of the app repo at the run's start commit (its pushed
 * head on a requeued run, so `AGENTS.md` files already pushed are scanned too). Logs counts only.
 * Issue 24: returns the hits in the declared fixture paths, per rule; any other finding refuses.
 */
async function scanRepo(
  deps: ControlPublisherDeps,
  repo: Repo,
  run: Run,
  fixtures: readonly string[],
  refuse: (c: OnboardRefusal, runId: string) => OnboardRefused,
): Promise<ScanFindingLike[]> {
  let scan: CommitScan;
  try {
    const { gitDir } = await deps.forge.mirror(repo);
    scan = await scanCommit(gitDir, run.headSha ?? run.appCommit, fixtures);
  } catch {
    throw refuse('unreadable', run.id);
  }
  if (!scan.ok) throw refuse('unreadable', run.id);
  if (scan.findings.length > 0) {
    deps.log?.warn('onboard.secret_findings', {
      runId: run.id,
      findings: scan.findings.reduce((n, f) => n + f.count, 0),
      files: new Set(scan.findings.map((f) => f.path)).size,
    });
    throw refuse('secret-finding', run.id);
  }
  if (scan.fixtures.length > 0) {
    deps.log?.info('onboard.secret_fixtures', {
      runId: run.id,
      hits: scan.fixtures.reduce((n, h) => n + h.count, 0),
    });
  }
  return scan.fixtures;
}

async function ensureStillRunning(
  deps: ControlPublisherDeps,
  runId: string,
  refuse: (c: OnboardRefusal, runId: string) => OnboardRefused,
): Promise<void> {
  const now = await deps.store.getRun(runId);
  if (now?.state !== 'running') throw refuse('run-ended', runId);
}

async function sameTree(gitDir: string, a: string, b: string): Promise<boolean> {
  const tree = async (c: string): Promise<string | null> => {
    const r = await git(['rev-parse', '--verify', '--quiet', `${c}^{tree}`], { gitDir, check: false });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const ta = await tree(a);
  return ta !== null && ta === (await tree(b));
}

/** A bare scratch repo borrowing the mirror's objects (`objects/info/alternates`), as publish does. */
async function createScratch(mirror: string, root?: string): Promise<{ gitDir: string; cleanup: () => Promise<void> }> {
  const format = (await git(['rev-parse', '--show-object-format'], { gitDir: mirror })).stdout.trim();
  const dir = await mkdtemp(join(root ?? tmpdir(), 'asf-onboard-'));
  const gitDir = join(dir, 'scratch.git');
  try {
    await git(['init', '-q', '--bare', '--template=', `--object-format=${format}`, gitDir]);
    await writeFile(join(gitDir, 'objects', 'info', 'alternates'), `${resolve(mirror, 'objects')}\n`, { mode: 0o600 });
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  return { gitDir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

function commitMessage(key: string, runId: string, app: string): string {
  return [
    `${key}: onboard app ${app}`,
    '',
    'Factory onboarding: the apps entry, its Policy triggers and the onboarding report, written by the service.',
    '',
    `${TRAILER_REFS}: ${key}`,
    `${TRAILER_RUN}: ${runId}`,
  ].join('\n');
}

/** Issue 24: fixture hits per rule as fixed text around rule names and numbers. */
function hitsText(hits: readonly ScanFindingLike[]): string {
  return fixtureHits(hits)
    .map((h) => `${h.count} ${h.rule}`)
    .join(', ');
}

function historyFixtures(scan: Pick<V08Facts['scan'], 'fixtures'>): string {
  const hits = scan.fixtures ?? [];
  return hits.length === 0
    ? ''
    : ` outside the declared fixtures (fixture hits: ${hitsText(hits)}, in ${new Set(hits.map((h) => h.path)).size} path(s))`;
}

/** Issue 24: the tree's fixture hits as `rule path count` lines (paths as code, capped). */
function fixturePathLines(hits: readonly ScanFindingLike[]): string[] {
  if (hits.length === 0) return [];
  const listed = hits.slice(0, FIXTURE_PATHS_LISTED).map((h) => `  - ${h.rule} \`${safePath(h.path)}\` ${h.count}`);
  const more = hits.length - listed.length;
  return ['- Fixture hits by path:', ...listed, ...(more > 0 ? [`  - and ${more} more`] : [])];
}

/** The v0.8 lines of the body: fixed text around codes and numbers. */
function v08Lines(v: Pick<V08Facts, 'assessment' | 'history' | 'scan' | 'licenceCheck'>): string[] {
  const failed = v.assessment.failed;
  const h = v.history;
  const licence =
    v.licenceCheck === true
      ? '- Licence check: the repo runs its own; name its status in `mergeTiers.*.require`'
      : v.licenceCheck === false
        ? '- Licence check: none found; proposed: commit the kit’s `licence-check` workflow and add `licence-check` to `mergeTiers.*.require` (install checklist §4)'
        : '- Licence check: could not tell; see the install checklist §4';
  return [
    `- Level checks the service ran itself that failed: ${failed.length === 0 ? 'none' : failed.join(', ')}`,
    ...(v.assessment.level === 4
      ? ['- Level 4: the app may be listed in `mergeTiers.autoMerge.apps`, by you, in your own pull request']
      : []),
    v.scan.state === 'clean'
      ? `- History secret scan: ${v.scan.blobs} blobs in ${v.scan.commits} commits, no findings${historyFixtures(v.scan)}`
      : `- History secret scan: ${v.scan.findings.length} finding(s)${v.scan.truncated ? ', stopped at its bounds' : ''}, acknowledged by the accepted estimate${historyFixtures(v.scan)}`,
    h === null
      ? '- History: not analysed (`dataBoundaries.history: none`)'
      : `- History: ${h.window.commits} commits by ${h.contributors} people; ${h.hotspots.length} hotspots, ${h.areas.filter((a) => a.fullReview).length} areas suggested for \`full-review\`; aggregates are not committed`,
    licence,
  ];
}

export function prTitle(key: string, app: string): string {
  return `${key}: onboard app ${app} (control repo)`;
}

/** Fixed service text around validated names and numbers; the report's free text is only in the file. */
export function prBody(i: {
  key: string;
  runId: string;
  app: string;
  repo: Repo;
  report: OnboardReport;
  paths: readonly string[];
  /** v0.5: the gate gaps the service computed (codes only); absent before v0.5. */
  serviceGaps?: readonly OnboardGapCode[];
  /** v0.8: the service's level, the history scan's state and step 3's counts. */
  v08?: Pick<V08Facts, 'assessment' | 'history' | 'scan' | 'licenceCheck'>;
  /** Decision 75: the repo's review mark the service read; absent or `required`: no line. */
  reviews?: AppReviews;
  /** Issue 24: the tree scan's hits in the declared fixture paths; absent: none declared. */
  fixtureHits?: readonly ScanFindingLike[];
}): string {
  const r = i.report;
  const level: OnboardLevelV08 = i.v08 ? i.v08.assessment.level : r.level;
  const granted = LEVEL_TRIGGERS[level];
  const triggers = granted.length === 0 ? 'none (session only)' : granted.join(', ');
  return [
    `Onboarding of app \`${i.app}\` (${i.key}, run \`${i.runId}\`): the control-repo pull request.`,
    '',
    `- Repository: ${canonicalRepoUrl(i.repo)}`,
    `- Level: ${level}; proposed triggers: ${triggers}`,
    // Said plainly: level 1 takes requests with nothing to check them.
    ...(level === 1 ? [`- ${LEVEL_1_UNTESTED}`] : []),
    ...(i.v08 ? v08Lines(i.v08) : []),
    `- Baseline: build ${r.baseline.build ? 'passed' : 'failed'}; ${r.baseline.failing} failing and ${r.baseline.flaky} flaky tests`,
    `- Commands found: ${r.commands.length}; gaps: ${r.gaps.length}; AGENTS.md files: ${r.agentsMd.length}`,
    ...(i.serviceGaps === undefined
      ? []
      : [`- Gate gaps the service found itself: ${i.serviceGaps.length === 0 ? 'none' : i.serviceGaps.join(', ')}`]),
    ...(i.reviews === 'optional'
      ? [
          '- Required reviews: off on this repository, so the Policy marks it `reviews: optional` (decision 75): low-risk auto-merge may merge there with no approval once switched on (never while the app is `untested`). Delete that line to keep reviews required.',
        ]
      : []),
    ...fixturePathLines(i.fixtureHits ?? []),
    `- Files: ${[...i.paths]
      .sort()
      .map((p) => `\`${p}\``)
      .join(', ')}`,
    '',
    i.fixtureHits === undefined
      ? 'Secret scan: the service ran the fixed rules itself over every blob of the repo’s tree at the run’s start commit and found nothing.'
      : `Secret scan: the service ran the fixed rules itself over every blob of the repo’s tree at the run’s start commit and found nothing outside the fixture paths your policy declares for this repo (\`onboarding.secretScan\`); in them it counted ${i.fixtureHits.length === 0 ? 'no hits' : hitsText(i.fixtureHits)}. The onboarding report lists the globs and their reason.`,
    'Written by the service from the onboard step’s report. The level is the agent’s report of the fixed scripts’ output: a claim, checked by you when you merge.',
    'The service merges neither onboarding pull request. The app goes live when this one and the app repo’s `AGENTS.md` pull request (with its first context notes, `context/product.md` and `context/terms.md`, when the agent wrote them) are both merged.',
  ].join('\n');
}
