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
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  controlBranch,
  type FACTORY_FILES,
  type OnboardGapCode,
  type OnboardReport,
  onboardingReportPath,
  type Repo,
  type Run,
  type RunPatch,
  type RunReason,
  repoOfOnboardUrl,
  type SpecApi,
  type StoreQueries,
  TRAILER_REFS,
  TRAILER_RUN,
} from '@asf/api';
import { commitFiles, type Forge, ForgeError, git, type Pr } from '@asf/seams';
import { parse } from 'yaml';
import type { AppliedConfig, ControlPublisher, ServiceConfig, ServiceLogger } from '../context.js';
import { canonicalRepoUrl } from './estimate.js';
import { onboardGateGaps } from './gaps.js';
import { checkReport, hasHiddenText } from './report.js';
import { type CommitScan, scanCommit } from './secrets.js';

const FACTORY_YAML: (typeof FACTORY_FILES)[number] = '.factory/factory.yaml';
const LOCAL_POLICY: (typeof FACTORY_FILES)[number] = '.factory/policies/local.yaml';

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
  store: Pick<StoreQueries, 'getRun' | 'getWorkItem' | 'getText'> & {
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
      const repo = await onboardRepo(deps, item.requestTextId);
      if (!repo) throw refuse('unreadable', runId);
      // M1: the service's own scan of the commit the run started from, whatever the agent
      // reported. Any finding opens nothing; an unreadable tree is not known to be clean.
      await scanRepo(deps, repo, run, refuse);
      const config = deps.factory.current();
      if (!config) throw refuse('unreadable', runId);
      if (Object.hasOwn(config.apps, run.app)) throw refuse('app-exists', runId);

      const control = deps.config.controlRepo;
      let base: { commit: string; files: Map<string, Buffer | null> };
      try {
        base = await deps.forge.readProtected(control, [FACTORY_YAML, LOCAL_POLICY]);
      } catch {
        throw refuse('unreadable', runId);
      }
      const factoryYaml = base.files.get(FACTORY_YAML);
      const localPolicy = base.files.get(LOCAL_POLICY);
      if (!factoryYaml || !localPolicy) throw refuse('unreadable', runId);

      // v0.5 3.4 step 4: the gate gaps the service read itself, never the agent's report.
      const serviceGaps = await onboardGateGaps(deps.forge, repo);
      const rendered = deps.spec.renderOnboarding({
        factoryYaml,
        localPolicy,
        app: run.app,
        repo,
        level: report.level,
        report,
        key: item.key,
        serviceGaps,
      });
      if (!rendered.ok) {
        deps.log?.warn('onboard.render_problems', { runId, problems: rendered.problems.length });
        throw refuse('render', runId);
      }
      const files = controlFiles(rendered.files, run.app);
      if (!files) throw refuse('render', runId);
      // v0.5 3.4 step 4: the service-written Policy never holds `autoMerge.apps` it did not find.
      if (!autoMergeKept(localPolicy, files[LOCAL_POLICY] ?? '', run.app)) throw refuse('render', runId);
      const reportText = files[onboardingReportPath(run.app)] ?? '';
      if (hasHiddenText(reportText)) throw refuse('hidden-text', runId);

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
          }),
        });
        const stored = await deps.store.updateRun(run.id, { controlPrNumber: pr.number });
        if (stored.controlPrNumber !== pr.number) {
          // A store that dropped the column: the finish tick still finds the PR by its branch.
          deps.log?.warn('onboard.control_pr_unrecorded', { runId, pr: pr.number });
        }
        deps.log?.info('onboard.control_published', { runId, pr: pr.number, level: report.level });
        return { pr };
      } finally {
        await scratch.cleanup();
      }
    },
  };
}

/** The new repo, read back from the item's request text (the canonical URL `onboard` stored). */
export async function onboardRepo(
  deps: { store: Pick<StoreQueries, 'getText'> },
  requestTextId: string | null,
): Promise<Repo | null> {
  if (!requestTextId) return null;
  const url = await deps.store.getText(requestTextId);
  if (url === null) return null;
  const repo = repoOfOnboardUrl(url.trim());
  // Only the exact canonical form the action wrote: anything else was not written by `onboard`.
  return repo && canonicalRepoUrl(repo) === url.trim() ? repo : null;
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

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * The service's secret scan (`secrets.ts`) of the app repo at the run's start commit (its pushed
 * head on a requeued run, so `AGENTS.md` files already pushed are scanned too). Logs counts only.
 */
async function scanRepo(
  deps: ControlPublisherDeps,
  repo: Repo,
  run: Run,
  refuse: (c: OnboardRefusal, runId: string) => OnboardRefused,
): Promise<void> {
  let scan: CommitScan;
  try {
    const { gitDir } = await deps.forge.mirror(repo);
    scan = await scanCommit(gitDir, run.headSha ?? run.appCommit);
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
}): string {
  const r = i.report;
  const triggers = r.level === 2 ? 'request' : 'none (session only)';
  return [
    `Onboarding of app \`${i.app}\` (${i.key}, run \`${i.runId}\`): the control-repo pull request.`,
    '',
    `- Repository: ${canonicalRepoUrl(i.repo)}`,
    `- Level: ${r.level}; proposed triggers: ${triggers}`,
    `- Baseline: build ${r.baseline.build ? 'passed' : 'failed'}; ${r.baseline.failing} failing and ${r.baseline.flaky} flaky tests`,
    `- Commands found: ${r.commands.length}; gaps: ${r.gaps.length}; AGENTS.md files: ${r.agentsMd.length}`,
    ...(i.serviceGaps === undefined
      ? []
      : [`- Gate gaps the service found itself: ${i.serviceGaps.length === 0 ? 'none' : i.serviceGaps.join(', ')}`]),
    `- Files: ${[...i.paths]
      .sort()
      .map((p) => `\`${p}\``)
      .join(', ')}`,
    '',
    'Secret scan: the service ran the fixed rules itself over every blob of the repo’s tree at the run’s start commit and found nothing.',
    'Written by the service from the onboard step’s report. The level is the agent’s report of the fixed scripts’ output: a claim, checked by you when you merge.',
    'The service merges neither onboarding pull request. The app goes live when this one and the app repo’s `AGENTS.md` pull request are both merged.',
  ].join('\n');
}
