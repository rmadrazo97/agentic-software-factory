// plan-ofs WP7d (§7.7, §7.1 rows 7, 45, 46; §10 S26): the drift checks the service runs on an OFS
// install. A legacy install never reaches this file.
// - `rulesets`: the live protection of the control repo's default branch, and its branch-creation
//   rule, against what `core/github/rulesets/*.json` commits. Weaker blocks applying a new `.factory`
//   commit; the last valid config is kept (apply, `refreshOfs`). A read that fails is weaker (fail
//   closed). On an app repo the same comparison is a notice.
// - `app-installation`: the App is installed on every repository in code (a notice).
// - `slots`: `x-asf.operations.liveSteps` needs `liveSteps - 1` slot VMs bound in `host.yaml`
//   `vm.slots` (refused at apply, as the start merge would refuse it).
// The comparison reads only what `Forge.branchRules` and `probeRefCreate` can see; what they cannot
// see is listed in `RULESETS_UNOBSERVED` (the WP7d owner questions).
import { randomBytes } from 'node:crypto';
import type { AppReviews, EffectiveConfig, FactoryFormat, HostConfig, Repo, SpecProblem } from '@asf/api';
import { type BranchRules, type Forge, ForgeError } from '@asf/seams';
import type { ServiceLogger } from './context.js';

/** The rule of a control-repo apply refused for weaker live protection (§7.7). */
export const RULESETS_RULE = 'rulesets-weaker';
/** A control-repo rules read that failed (retried; never a pass). */
export const RULESETS_UNREADABLE_RULE = 'rulesets-unreadable';
export const APP_INSTALLATION_RULE = 'app-installation';
export const SLOTS_RULE = 'slots';

/**
 * What `core/github/rulesets/*.json` asks of a repo, in the terms the forge seam can read back.
 * `drift.test.ts` derives this object from the committed JSON (`expectedFromRulesets`) and checks
 * it is equal, so a change to a ruleset file that this check could not follow fails a test.
 */
export interface ExpectedRules {
  defaultBranch: {
    requiresPR: boolean;
    /** The fewest approvals ruleset 1 asks for. */
    approvals: number;
    codeOwnerReview: boolean;
    blocksForcePush: boolean;
    blocksDeletion: boolean;
  };
  /** Ruleset 2: creating a branch outside `factory/**` is refused. */
  refusesOtherBranchCreation: boolean;
}

export const COMMITTED_RULES: ExpectedRules = Object.freeze({
  defaultBranch: Object.freeze({
    requiresPR: true,
    approvals: 1,
    codeOwnerReview: true,
    blocksForcePush: true,
    blocksDeletion: true,
  }),
  refusesOtherBranchCreation: true,
});

/**
 * The committed settings the forge seam cannot read back, so the check cannot compare them. They
 * are reported in the PR as owner questions, never silently treated as passing.
 */
export const RULESETS_UNOBSERVED: readonly string[] = Object.freeze([
  '1-default-branch.json pull_request.dismiss_stale_reviews_on_push',
  '1-default-branch.json pull_request.require_last_push_approval',
  '1-default-branch.json pull_request.allowed_merge_methods',
  '1-default-branch.json bypass_actors (only "the App cannot bypass" is read)',
  '2-other-branches.json update and deletion rules',
  '3-tags.json (no seam reads tag rules)',
]);

type Json = Record<string, unknown>;

/** One drift refusal at the API boundary (the shape `apply-ofs.ts` `ofsProblem` builds). */
function driftProblem(rule: string, file: string, message: string, fix: string): SpecProblem {
  return { file, line: null, rule, layer: 'resolve', message, fix };
}

/** Decision 75: the app's `reviews` mark (as `gates.ts` `reviewsOf` reads it). */
function reviewsMark(config: Pick<EffectiveConfig, 'policy'>, app: string): AppReviews {
  return Object.hasOwn(config.policy.apps, app) && config.policy.apps[app]?.reviews === 'optional'
    ? 'optional'
    : 'required';
}
const isRec = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `ExpectedRules` from the parsed committed ruleset files (by `name`). Throws on a shape it cannot read. */
export function expectedFromRulesets(files: readonly unknown[]): ExpectedRules {
  const byName = new Map<string, Json>();
  for (const f of files) if (isRec(f) && typeof f.name === 'string') byName.set(f.name, f);
  const rulesOf = (name: string): Json[] => {
    const r = byName.get(name);
    if (r?.enforcement !== 'active' || !Array.isArray(r.rules)) throw new Error(`ruleset ${name} unreadable`);
    return r.rules.filter(isRec);
  };
  const one = rulesOf('asf-default-branch');
  const has = (rules: Json[], type: string) => rules.some((x) => x.type === type);
  const pr = one.find((x) => x.type === 'pull_request');
  const params = pr && isRec(pr.parameters) ? pr.parameters : {};
  const two = rulesOf('asf-other-branches');
  return {
    defaultBranch: {
      requiresPR: pr !== undefined,
      approvals:
        typeof params.required_approving_review_count === 'number' ? params.required_approving_review_count : 0,
      codeOwnerReview: params.require_code_owner_review === true,
      blocksForcePush: has(one, 'non_fast_forward'),
      blocksDeletion: has(one, 'deletion'),
    },
    refusesOtherBranchCreation: has(two, 'creation'),
  };
}

/** Where live protection is weaker than `expected`, as short reasons (never a value). Stronger is fine. */
export function weakerThanCommitted(
  live: BranchRules,
  expected: ExpectedRules['defaultBranch'],
  reviews: AppReviews = 'required',
): string[] {
  const out: string[] = [];
  if (expected.requiresPR && live.requiresPR !== true) out.push('a pull request is not required');
  // Decision 75: a repo the factory's Policy marks `reviews: optional` may relax the two review rules.
  if (reviews !== 'optional') {
    if (!(live.approvals >= expected.approvals)) out.push(`fewer than ${expected.approvals} approval(s) required`);
    if (expected.codeOwnerReview && live.codeOwnerReview !== true) out.push('code-owner review is not required');
  }
  if (expected.blocksForcePush && live.blocksForcePush !== true) out.push('force pushes are not blocked');
  if (expected.blocksDeletion && live.blocksDeletion !== true) out.push('deletion is not blocked');
  // `null`: the bypass list could not be read (fail closed).
  if (live.appCanBypass !== false) out.push('the App may bypass the rules');
  return out;
}

export type RulesetsForge = Pick<Forge, 'defaultBranch' | 'branchRules' | 'probeRefCreate'>;

const FIX =
  'restore the committed rulesets (core/github/rulesets/*.json) on the control repo: poc-setup.sh --init-repo';

/**
 * §7.7 `rulesets` on the control repo: `[]` when live protection is at least what is committed.
 * Weaker is `rulesets-weaker`; a read that fails, or a forge without the reads, is
 * `rulesets-unreadable` (fail closed, and retried like weaker). The branch-creation probe (a real
 * ref-create GitHub must refuse) runs only when the branch rules were read and passed.
 * `reviews`: the control repo's own mark in the commit being applied (`controlRepoReviewsOf`).
 */
export async function controlRulesetsProblems(
  forge: Partial<RulesetsForge>,
  repo: Repo,
  expected: ExpectedRules = COMMITTED_RULES,
  probeRef: () => string = () => `asf-probe/${randomBytes(6).toString('hex')}`,
  reviews: AppReviews = 'required',
): Promise<SpecProblem[]> {
  const weaker = (reason: string) =>
    driftProblem(
      RULESETS_RULE,
      'github:rulesets',
      `the control repo's live protection is weaker than committed: ${reason}`,
      FIX,
    );
  const unreadable = (reason: string) =>
    driftProblem(
      RULESETS_UNREADABLE_RULE,
      'github:rulesets',
      `the control repo's live protection could not be checked: ${reason}`,
      'make the control repo and its rules readable by the App; apply checks again by itself',
    );
  if (!forge.defaultBranch || !forge.branchRules || !forge.probeRefCreate) {
    return [unreadable('the forge cannot read the rules')];
  }
  try {
    const { name } = await forge.defaultBranch(repo);
    const live = await forge.branchRules(repo, name);
    // Decision 75: a control repo marked `reviews: optional` may require 0 approvals, and only
    // that: its CODEOWNERS may give the owner just the config, so code-owner review stays required.
    const want =
      reviews === 'optional'
        ? { ...expected.defaultBranch, approvals: 0, codeOwnerReview: true }
        : expected.defaultBranch;
    const out = weakerThanCommitted(live, want).map(weaker);
    if (out.length > 0) return out;
  } catch {
    return [unreadable('the default branch rules could not be read')];
  }
  if (expected.refusesOtherBranchCreation) {
    try {
      if ((await forge.probeRefCreate(repo, probeRef())) !== 'refused') {
        return [weaker('a branch outside factory/** can be created')];
      }
    } catch {
      return [unreadable('the branch-creation rule could not be checked')];
    }
  }
  return [];
}

/** The live-state rules: a refusal made only of these is checked again later, never revalidated. */
export const RETRYABLE_RULES: readonly string[] = Object.freeze([RULESETS_RULE, RULESETS_UNREADABLE_RULE]);

/** True when every problem is a live-protection refusal: the same commit is checked again later. */
export function onlyRulesetsProblems(problems: readonly SpecProblem[]): boolean {
  return problems.length > 0 && problems.every((p) => RETRYABLE_RULES.includes(p.rule));
}

/** The wait before the next rules check of a held commit, by attempt: 1, 2, 5, then 15 minutes. */
export const RULESETS_BACKOFF_MS: readonly number[] = Object.freeze([60_000, 120_000, 300_000, 900_000]);
export function rulesetsBackoffMs(attempt: number): number {
  return RULESETS_BACKOFF_MS[Math.min(Math.max(attempt, 0), RULESETS_BACKOFF_MS.length - 1)] as number;
}

/** One drift notice (never blocks): the check, the repo or app it is about, and why. */
export interface DriftNotice {
  check: typeof RULESETS_RULE | typeof APP_INSTALLATION_RULE;
  app: string;
  reason: string;
}

/**
 * §7.7 notices over the repositories in code: `app-installation` (the App must be installed on
 * each, §7.1 row 46) and `rulesets` on app repos (weaker than committed, §7.1 row 45). The control
 * repo's rulesets are apply's (`controlRulesetsProblems`), so a repo equal to it is skipped there.
 * The other half of row 46 (an extra installed repository) needs a forge read the seam does not
 * have yet (WP7d owner question).
 */
export async function appDriftNotices(
  forge: Pick<Forge, 'installation' | 'defaultBranch' | 'branchRules'>,
  config: Pick<EffectiveConfig, 'apps' | 'policy'>,
  controlRepo: Repo,
  expected: ExpectedRules = COMMITTED_RULES,
): Promise<DriftNotice[]> {
  const out: DriftNotice[] = [];
  const same = (a: Repo, b: Repo) =>
    a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();
  for (const [app, a] of Object.entries(config.apps).sort(([x], [y]) => x.localeCompare(y))) {
    try {
      await forge.installation(a.repo);
    } catch (e) {
      // Only the forge's own "not found" means not installed; anything else is a failed read.
      const reason =
        e instanceof ForgeError && e.code === 'not-found'
          ? 'the App is not installed on the repository'
          : 'the installation could not be read';
      out.push({ check: APP_INSTALLATION_RULE, app, reason });
      continue;
    }
    if (same(a.repo, controlRepo)) continue;
    try {
      const { name } = await forge.defaultBranch(a.repo);
      const live = await forge.branchRules(a.repo, name);
      for (const reason of weakerThanCommitted(live, expected.defaultBranch, reviewsMark(config, app))) {
        out.push({ check: RULESETS_RULE, app, reason });
      }
    } catch {
      out.push({ check: RULESETS_RULE, app, reason: 'the default branch rules could not be read' });
    }
  }
  return out;
}

/** Logs each notice once (`drift.notice`); returns them for the caller. Never throws. */
export async function logAppDrift(
  log: Pick<ServiceLogger, 'warn'>,
  run: () => Promise<DriftNotice[]>,
): Promise<DriftNotice[]> {
  try {
    const notices = await run();
    for (const n of notices) log.warn('drift.notice', { check: n.check, app: n.app, reason: n.reason });
    return notices;
  } catch (e) {
    log.warn('drift.unreadable', { error: e instanceof Error ? e.name : 'unknown' });
    return [];
  }
}

/**
 * Start's hook (`main.ts`): on an OFS install with an applied config, the app notices are read and
 * logged in the background. A legacy install reads nothing and logs nothing. Returns the run (or
 * null when nothing runs), so a test can wait for it.
 */
export function startupDriftNotices(
  factory: { format(): FactoryFormat; current(): Pick<EffectiveConfig, 'apps' | 'policy'> | null },
  forge: Pick<Forge, 'installation' | 'defaultBranch' | 'branchRules'>,
  controlRepo: Repo,
  log: Pick<ServiceLogger, 'warn'>,
): Promise<DriftNotice[]> | null {
  const applied = factory.current();
  if (factory.format() !== 'ofs' || applied === null) return null;
  return logAppDrift(log, () => appDriftNotices(forge, applied, controlRepo));
}

/**
 * §7.1 row 7, §7.7 `slots`: `liveSteps` live steps need `liveSteps - 1` slot VMs beside `vm` in
 * `host.yaml` (`vm.slots`). Null when enough are bound, or `liveSteps` is not set.
 */
export function slotsProblem(liveSteps: unknown, host: Pick<HostConfig, 'vm'>): SpecProblem | null {
  if (typeof liveSteps !== 'number') return null;
  const bound = host.vm.slots?.length ?? 0;
  if (liveSteps - 1 <= bound) return null;
  return driftProblem(
    SLOTS_RULE,
    '.factory/factory.yaml',
    `x-asf.operations.liveSteps is ${liveSteps}, which needs ${liveSteps - 1} slot VM(s) in host.yaml vm.slots; ${bound} bound`,
    'create the slot VMs (scripts/poc-setup.sh --slots <n>) and bind them in host.yaml, or lower liveSteps',
  );
}

/** plan-ofs WP7b: the app notices as last read, and when (null: not read yet). */
export interface AppDriftRead {
  notices: readonly DriftNotice[];
  checkedAt: string | null;
  /** The last read failed (after `checkedAt`, if any): when. Null: the last read succeeded, or none ran. */
  failedAt: string | null;
}

/**
 * plan-ofs WP7b: the `operations` action's app drift read. Read only while the action is served (the
 * same gate: the applied tree is OFS, `operations()` non-null) and a config is applied; null
 * otherwise. Unlike `logAppDrift` a failure is not swallowed: it is logged (`drift.unreadable`) and
 * thrown, so the cache shows it. Each notice is logged once per process (`logged`).
 */
export function operationsDriftRead(
  factory: {
    operations?(): Readonly<Record<string, unknown>> | null;
    current(): Pick<EffectiveConfig, 'apps' | 'policy'> | null;
  },
  forge: Pick<Forge, 'installation' | 'defaultBranch' | 'branchRules'>,
  controlRepo: Repo,
  log: Pick<ServiceLogger, 'warn'>,
  logged: Set<string> = new Set(),
): Promise<DriftNotice[]> | null {
  const applied = factory.current();
  if ((factory.operations?.() ?? null) === null || applied === null) return null;
  return appDriftNotices(forge, applied, controlRepo).then(
    (notices) => {
      for (const n of notices) {
        const key = JSON.stringify([n.check, n.app, n.reason]);
        if (logged.has(key)) continue;
        logged.add(key);
        log.warn('drift.notice', { check: n.check, app: n.app, reason: n.reason });
      }
      return notices;
    },
    (e: unknown) => {
      log.warn('drift.unreadable', { error: e instanceof Error ? e.name : 'unknown' });
      throw e;
    },
  );
}

/**
 * plan-ofs WP7b: keeps the last app drift notices for the `operations` action, so a call never reads
 * the forge itself. `refresh` runs `read` (one at a time; a null run, such as a legacy install, leaves
 * nothing read). `current` answers the last result and starts a background refresh when it is older
 * than `maxAgeMs` or was never read; after a failed read, not before `failureBackoffMs` (so a broken
 * forge is not read on every call). A failed read keeps the last result and records when it failed.
 * Never throws.
 */
export class AppDriftCache {
  private last: { notices: DriftNotice[]; at: Date } | null = null;
  private failedAt: Date | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly read: () => Promise<DriftNotice[]> | null,
    private readonly now: () => Date,
    private readonly maxAgeMs = 15 * 60_000,
    private readonly failureBackoffMs = 60_000,
  ) {}

  refresh(): Promise<void> {
    if (this.running) return this.running;
    const run = (async () => {
      try {
        const p = this.read();
        if (p === null) return;
        const notices = await p;
        this.last = { notices, at: this.now() };
        this.failedAt = null;
      } catch {
        // The last result is kept; the failure is shown, and retried after the backoff.
        this.failedAt = this.now();
      }
    })().finally(() => {
      this.running = null;
    });
    this.running = run;
    return run;
  }

  current(): AppDriftRead {
    const now = this.now().getTime();
    const last = this.last;
    const failed = this.failedAt;
    const due =
      failed !== null
        ? now - failed.getTime() >= this.failureBackoffMs
        : last === null || now - last.at.getTime() >= this.maxAgeMs;
    if (due) void this.refresh();
    return {
      notices: last?.notices ?? [],
      checkedAt: last ? last.at.toISOString() : null,
      failedAt: failed ? failed.toISOString() : null,
    };
  }
}
