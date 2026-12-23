// Protected-head apply of `.factory/` (plan §3 step 1, §9): read the three files at the control
// repo's protected head, validate them with `@asf/spec`, check the model map is write-once, and
// only then make them current. A bad commit never replaces the last valid version; it is
// recorded (`factory_state.last_failed_commit`, a `config.refused` row) and its problems are
// served by the `config` action and `status`.
// v0.3 §3.5 (invariant 24): a version whose lock names a pack applies only with that pack, fetched
// at the locked commit, hashed and loaded (`PackSource`); a refused pack refuses the version, so
// the last valid configuration and its pack stay. A listed `core:<policy>` is combined from the
// loaded pack (invariant 25). No lock: the configuration applies with no pack, and every run
// fails start check `lock` (first start after v0.2).
import {
  ApiError,
  type AppDisplay,
  AppDisplayNameSchema,
  type ConfigView,
  type CorePack,
  DELIVERED_ISOLATION,
  type DeployConfig,
  decisionDoorOn,
  decisionDoorsOf,
  type EffectiveConfig,
  EGRESS_ORDER,
  FACTORY_FILES,
  FACTORY_LOCK_FILE,
  type FactoryFormat,
  type FactoryState,
  type HostConfig,
  INJECTION_MODE,
  isKeyRoute,
  type LockedPack,
  MCP_SESSION_PATH,
  mask,
  type PackRefusal,
  type PolicySpec,
  type Repo,
  relatedApps,
  routeOf,
  type SpecApi,
  type SpecProblem,
  type SpecResult,
  type Store,
  StoreConflictError,
} from '@asf/api';
import { checkModelMap, type LoadedFactory, toSpecProblem } from '@asf/factory';
import type { Forge } from '@asf/seams';
import { withPackAgentTools } from '@asf/spec';
import {
  adoptOfsPacks,
  controlRepoReviewsOf,
  DOWNGRADE_PROBLEM,
  FACTORY_YAML_PATH,
  loadOfsVersion,
  type OfsApplyDeps,
  ofsProblem,
  restartNeededKeys,
  treeFormatOf,
  vendoredAddOnLoaders,
} from './apply-ofs.js';
import { type AppliedSettings, mergeHostConfig } from './config.js';
import {
  type AppliedConfig,
  PackRefused,
  type PackSource,
  type ServiceContext,
  type ServiceLogger,
} from './context.js';
import { unregisteredCredentialProblems } from './credentials/index.js';
import {
  controlRulesetsProblems,
  onlyRulesetsProblems,
  RULESETS_RULE,
  type RulesetsForge,
  rulesetsBackoffMs,
} from './drift.js';
import { loadMap, mapConfigProblems, mapOn } from './mounts.js';
import { packsAllowOf } from './packs/allow.js';
import { reviewKitNotice } from './review/kit-notice.js'; // autonomy review fixes (C-L5)
import { dailyRunCapOf } from './run/limits.js';
// AU-8: the listed local skills are read with the factory files.
// Issue 14: add-on pack skills are checked at apply.
import { addOnSkillProblems } from './skills/app-skills.js';
import { readFactoryFilesAt, withListedSkills } from './skills/read.js';

/** The pack source apply uses: `LockedPackSource.load` with the `packs.allow` of the version being applied. */
export interface ApplyPackSource {
  load(l: LockedPack, allow?: readonly string[]): Promise<CorePack>;
  /** v1.x NPR (wave 3 wiring): the pinned new-product pack; absent, a version that pins it is refused. */
  loadNewProduct?: PackSource['loadNewProduct'];
  /** AU-19: the pinned visual pack; absent, a version that pins it is refused. */
  loadVisual?: PackSource['loadVisual'];
  /** Issue 14: the pinned security pack, read at apply only when a skills list names one of its skills. */
  loadSecurity?: PackSource['loadSecurity'];
  /** plan-ofs WP6b (§8.1): a pinned pack's `ofs/` and `x-asf/` output at its locked commit. */
  ofsPackFiles?: NonNullable<OfsApplyDeps['packs']>['ofsPackFiles'];
  /** plan-ofs WP6b (§8.1): the commit the lock's ref names upstream now. */
  resolveRef?: NonNullable<OfsApplyDeps['packs']>['resolveRef'];
  /** plan-ofs WP6b (§8.6): an OFS apply's vendored packs become what the loaders return. */
  adoptVendored?: NonNullable<OfsApplyDeps['packs']>['adoptVendored'];
}

/** The spec loads apply needs for a listed `core:<policy>` (V3-2: `validateFactory`, `loadWithPack`). */
export interface PackPolicyLoads {
  /** The version without pack policies (only noted), to read its lock and `packs.allow` first. */
  preview(i: { files: Map<string, Buffer | null>; commit: string; controlRepo: Repo }): SpecResult;
  /** The version with the loaded pack's policies combined under the floor rule. */
  withPack(i: {
    files: Map<string, Buffer | null>;
    commit: string;
    controlRepo: Repo;
    packPolicies: ReadonlyMap<string, PolicySpec>;
  }): SpecResult;
}

export interface ApplyDeps {
  controlRepo: Repo;
  /** plan-ofs WP6b: `readProtectedTree` reads an OFS tree; absent, an OFS commit cannot apply. */
  forge: Pick<Forge, 'readProtected' | 'mirror'> &
    Partial<Pick<Forge, 'readProtectedTree'>> &
    // plan-ofs WP7d (§7.7): the `rulesets` drift check of an OFS apply; absent, a new OFS commit is refused.
    Partial<RulesetsForge>;
  spec: SpecApi;
  /** plan-ofs WP6b: `getFactoryFormat` and `setAppliedOfs` are read and written for OFS trees only. */
  store: Pick<Store, 'getFactoryState' | 'setApplied' | 'setLastFailed'> &
    Partial<Pick<Store, 'appendLog' | 'getFactoryFormat' | 'setAppliedOfs'>>;
  log: ServiceLogger;
  /**
   * v0.3: loads the locked pack. Absent (v0.2 tests): a version with a lock is applied without its
   * pack, and `pack()` stays null, so every run still fails start check `lock`.
   */
  packSource?: ApplyPackSource;
  /** v0.3: absent, a listed `core:<policy>` stays refused (`resolve.pack-policy-unloaded`). */
  packPolicies?: PackPolicyLoads;
  /** v0.8 (inv-79): the deployment, whose credential registry every name an app lists must be in. */
  deploy?: DeployConfig;
  /**
   * plan-ofs WP6b (§7.2): loads `host.yaml` (throws when it is missing or invalid). Absent: every
   * OFS commit is refused `host-not-migrated`. A legacy tree never calls it.
   */
  host?: () => Promise<HostConfig>;
  /**
   * plan-ofs WP6b (§7.1a): what this process started on: the applied format, and for `ofs` the code
   * half it merged. Absent: the format is read from the store on the first new commit.
   */
  startedWith?: { format: FactoryFormat; settings: AppliedSettings | null };
  /** plan-ofs WP7d: milliseconds now, for the rules-check backoff. Absent: `Date.now`. */
  now?: () => number;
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
  /** v0.3: the locked pack of the current version (null: none applied, or the version has no lock). */
  pack(): CorePack | null;
  /** plan-ofs WP6b: the format of the current version (`legacy` until an OFS tree applies). */
  format(): FactoryFormat;
  /**
   * plan-ofs WP6b (§7.1a): the applied code-half keys that take effect only at the next start, and
   * differ from what this process started with (`host.yaml`: it still runs on `service.yaml`).
   */
  restartNeeded(): readonly string[];
  /** plan-ofs WP7a (§7.1a): the current OFS version's `x-asf.operations`; null on a legacy install. */
  operations(): Readonly<Record<string, unknown>> | null;
}

/** The rule a store-side write-once refusal maps to (same as spec's). */
const TIER_CHANGED_RULE = 'model-map.tier-changed';
const PACK_POLICY_UNLOADED_RULE = 'resolve.pack-policy-unloaded';

const PACK_REFUSAL_TEXT: Record<PackRefusal, { message: string; fix: string }> = {
  'not-allowed': {
    message: 'the locked pack URL is outside packs.allow',
    fix: 'Pin a pack under an allowed URL, or add its URL to packs.allow in the local policy.',
  },
  fetch: {
    message: 'the locked pack commit could not be fetched',
    fix: 'Check that the pack repo has the commit and the App can read it, then run factory install --update.',
  },
  hash: {
    message: 'the pack tree does not hash to the locked content hash',
    fix: 'Run factory install --frozen locally; if the pack changed, review it and run factory install --update.',
  },
  invalid: {
    message: 'the locked pack has files the loader refuses',
    fix: 'Fix the pack (pack lint) and pin the fixed commit with factory install --update.',
  },
};

/** A refused pack as a problem of the version (`file:line rule message fix`). */
export function packProblem(check: PackRefusal): SpecProblem {
  return {
    file: FACTORY_LOCK_FILE,
    line: null,
    rule: `pack.${check}`,
    layer: 'resolve',
    ...PACK_REFUSAL_TEXT[check],
  };
}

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
  // AU-8 (issues 14, 29): the FACTORY_FILES and the local skills factory.yaml lists, at `commit`.
  return readFactoryFilesAt(forge, repo, commit);
}

export function createAppliedConfig(deps: ApplyDeps): FactoryConfig {
  let current: EffectiveConfig | null = null;
  let currentPack: CorePack | null = null;
  let lastProblems: SpecProblem[] = [];
  let head: string | null = null;
  let restored = false;
  let inFlight: Promise<RefreshResult> | null = null;
  // plan-ofs WP6b: the stored format (null: not read yet) and what waits for a restart.
  let knownFormat: FactoryFormat | null = deps.startedWith?.format ?? null;
  let currentFormat: FactoryFormat = 'legacy';
  let restartKeys: readonly string[] = [];
  // plan-ofs WP7a (§7.1a): the applied `x-asf.operations` of the current OFS version (null: legacy, or
  // nothing applied yet). Until the first apply of this process, an OFS start's own (same commit).
  let currentOps: Readonly<Record<string, unknown>> | null =
    deps.startedWith?.format === 'ofs' && deps.startedWith.settings ? opsOf(deps.startedWith.settings) : null;
  // plan-ofs WP7d: the version held only for the control repo's live rules, and when to check again.
  let heldForRules: {
    commit: string;
    v: Extract<Awaited<ReturnType<typeof validateOfs>>, { ok: true }>;
    attempt: number;
    nextAt: number;
  } | null = null;
  const clock = deps.now ?? (() => Date.now());

  async function logPack(event: 'pack.applied' | 'pack.refused', data: { commit: string } | { check: PackRefusal }) {
    try {
      await deps.store.appendLog?.({
        event,
        data,
        workItemId: null,
        runId: null,
        stepId: null,
        decision: event === 'pack.applied' ? 'ok' : 'refused',
        reason: null,
        actor: 'service',
      } as Parameters<Store['appendLog']>[0]);
    } catch (e) {
      deps.log.error('config.pack_log_failed', { error: e instanceof Error ? e.name : 'unknown' });
    }
  }

  /** The locked pack of `config` (fetched, hashed, loaded), or the check that refused it. */
  async function loadPackOf(
    config: EffectiveConfig,
  ): Promise<{ ok: true; pack: CorePack } | { ok: false; check: PackRefusal }> {
    const lock = config.pack;
    if (!lock || !deps.packSource) throw new Error('no lock or pack source');
    try {
      const pack = await deps.packSource.load(lock, packsAllowOf(config));
      return { ok: true, pack };
    } catch (e) {
      // Anything but a typed refusal is a fetch failure: fail closed, the last version stays.
      const check: PackRefusal = e instanceof PackRefused ? e.check : 'fetch';
      deps.log.warn('config.pack_refused', { check });
      await logPack('pack.refused', { check });
      return { ok: false, check };
    }
  }

  /** `spec.load`, or for a listed `core:<policy>`, the version with its loaded pack's policies. */
  async function loadVersion(
    files: Map<string, Buffer | null>,
    commit: string,
  ): Promise<{ ok: true; config: EffectiveConfig; pack: CorePack | null } | { ok: false; problems: SpecProblem[] }> {
    const target = { files, commit, controlRepo: deps.controlRepo };
    const loaded = deps.spec.load(target);
    if (loaded.ok) {
      if (!loaded.config.pack || !deps.packSource) return { ok: true, config: loaded.config, pack: null };
      const p = await loadPackOf(loaded.config);
      // v0.5 §3.1 step 1 (request V5-2): `lane.agentTools` from the loaded pack's Agent, which
      // `spec.load` never sees. A version without a pack keeps it absent (no `raise` tool).
      return p.ok
        ? { ok: true, config: withPackAgentTools(loaded.config, p.pack), pack: p.pack }
        : { ok: false, problems: [packProblem(p.check)] };
    }
    const onlyPackPolicies = loaded.problems.every((p) => p.rule === PACK_POLICY_UNLOADED_RULE);
    if (!onlyPackPolicies || !deps.packPolicies || !deps.packSource) return { ok: false, problems: loaded.problems };
    // A pack policy needs the pack, and the pack needs the version's lock and `packs.allow`.
    const preview = deps.packPolicies.preview(target);
    if (!preview.ok) return { ok: false, problems: preview.problems };
    if (!preview.config.pack) return { ok: false, problems: loaded.problems };
    const p = await loadPackOf(preview.config);
    if (!p.ok) return { ok: false, problems: [packProblem(p.check)] };
    const withPack = deps.packPolicies.withPack({
      ...target,
      packPolicies: new Map(Object.entries(p.pack.policies ?? {})),
    });
    if (!withPack.ok) return { ok: false, problems: withPack.problems };
    // The pack the policies came from must be the one the full version locks.
    const same =
      withPack.config.pack?.commit === preview.config.pack.commit &&
      withPack.config.pack?.contentHash === preview.config.pack.contentHash;
    if (!same) return { ok: false, problems: loaded.problems };
    return { ok: true, config: withPackAgentTools(withPack.config, p.pack), pack: p.pack };
  }

  /** Validates files read at `commit` (and its pack) against the stored (write-once) model map. */
  async function validate(
    files: Map<string, Buffer | null>,
    commit: string,
    storedModelMap: Record<string, string>,
  ): Promise<{ ok: true; config: EffectiveConfig; pack: CorePack | null } | { ok: false; problems: SpecProblem[] }> {
    const loaded = await loadVersion(files, commit);
    if (!loaded.ok) return loaded;
    // v0.8 (inv-79): an app that lists a credential the registry does not hold fails apply.
    const unregistered = unregisteredCredentialProblems(loaded.config, deps.deploy);
    if (unregistered.length > 0) return { ok: false, problems: unregistered };
    const mapProblems = deps.spec.checkModelMap(storedModelMap, loaded.config.models.tiers);
    if (mapProblems.length > 0) return { ok: false, problems: mapProblems };
    // v1.x MAP (inv-X-4): app roots or readers that are on and wrong refuse the version, naming MAP
    // (validate refuses most of this first; this holds whatever produced the configuration).
    // inv-X-2 (fix round): `@asf/multi-app` loads here, by a dynamic import, only for a version
    // that sets a MAP field; a version that cannot load it is refused (fail closed).
    if (mapOn(loaded.config)) {
      try {
        await loadMap();
      } catch {
        return {
          ok: false,
          problems: [
            {
              file: '.factory/factory.yaml',
              line: null,
              rule: 'MAP.config',
              layer: 'guardrails',
              message: 'MAP: module-unavailable',
              fix: 'Remove apps.*.path and Policy apps.*.readers, or reinstall the factory image.',
            },
          ],
        };
      }
    }
    const multiApp = mapConfigProblems(loaded.config).map(
      (line): SpecProblem => ({
        file: '.factory/factory.yaml',
        line: null,
        rule: 'MAP.config',
        layer: 'guardrails',
        message: line,
        fix: 'Give each app its own root in its repo, and list only other apps in readers.',
      }),
    );
    if (multiApp.length > 0) return { ok: false, problems: multiApp };
    // v1.x NPR (inv-X-4): a pinned new-product pack loads now (allow, commit, tree hash, its text), or
    // the version is refused naming the pack; the last valid version stays. With no pack source at
    // all (a read-only CLI apply), no pack loads, the core pack's included, as before.
    const np = loaded.config.addOnPacks?.['new-product'];
    if (np && deps.packSource) {
      let check: PackRefusal | 'unavailable' | null = null;
      if (!deps.packSource.loadNewProduct) check = 'unavailable';
      else {
        try {
          await deps.packSource.loadNewProduct(np, packsAllowOf(loaded.config));
        } catch (err) {
          check = err instanceof PackRefused ? err.check : 'unavailable';
        }
      }
      if (check !== null) {
        return {
          ok: false,
          problems: [
            {
              file: FACTORY_LOCK_FILE,
              line: null,
              rule: `pack.new-product-${check}`,
              layer: 'resolve',
              message: `the pinned new-product pack did not load (${check})`,
              fix: 'Check the new-product pin (source, commit, content hash), or remove it from factory.yaml and the lock.',
            },
          ],
        };
      }
    }
    // ---- AU-19 (inv-X-4): a pinned visual pack loads now, or the version is refused naming it. ----
    const vp = loaded.config.addOnPacks?.visual;
    if (vp && deps.packSource) {
      let check: PackRefusal | 'unavailable' | null = null;
      if (!deps.packSource.loadVisual) check = 'unavailable';
      else {
        try {
          await deps.packSource.loadVisual(vp, packsAllowOf(loaded.config));
        } catch (err) {
          check = err instanceof PackRefused ? err.check : 'unavailable';
        }
      }
      if (check !== null) {
        return {
          ok: false,
          problems: [
            {
              file: FACTORY_LOCK_FILE,
              line: null,
              rule: `pack.visual-${check}`,
              layer: 'resolve',
              message: `the pinned visual pack did not load (${check})`,
              fix: 'Check the visual pin (source, commit, content hash), or remove it from factory.yaml and the lock.',
            },
          ],
        };
      }
    }
    // ---- end AU-19 ----
    // Issue 14: every add-on pack a skills list names loads now and ships each named skill, and
    // each app's skill text stays under the cap; else the version is refused (the last valid one
    // stays), so a typo never refuses every step of every app at run time.
    if (deps.packSource) {
      const skillProblems = await addOnSkillProblems(deps.packSource, loaded.config);
      if (skillProblems.length > 0) return { ok: false, problems: skillProblems };
    }
    return loaded;
  }

  /** Makes a validated version current; logs `pack.applied` when its pack is new. */
  async function makeCurrent(config: EffectiveConfig, pack: CorePack | null): Promise<void> {
    const before = currentPack?.source?.commit ?? null;
    current = config;
    currentPack = pack;
    const commit = pack?.source?.commit ?? null;
    if (commit !== null && commit !== before) await logPack('pack.applied', { commit });
    // Autonomy review fixes (C-L5): the review agent on with a pack that cannot run it is named at
    // every apply (start-up included), never left to show only as reviews that never come.
    const notice = reviewKitNotice(config, pack);
    if (notice) deps.log.warn('config.notice', { ...notice });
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
      // plan-ofs WP6b (§9): after an OFS apply, the restart fallback reads the applied commit's tree.
      if ((await storedFormat()) === 'ofs') return restoreOfs(appliedCommit, modelMap);
      const files = await readAtCommit(deps.forge, deps.controlRepo, appliedCommit);
      const v = await validate(files, appliedCommit, modelMap);
      if (v.ok) {
        await makeCurrent(v.config, v.pack);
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

  // ---- plan-ofs WP6b: the OFS branch (`apply-ofs.ts`) ----

  /** The stored format, read once (only this apply changes it while the process runs). */
  async function storedFormat(): Promise<FactoryFormat> {
    if (knownFormat !== null) return knownFormat;
    if (!deps.store.getFactoryFormat) {
      knownFormat = 'legacy';
      return knownFormat;
    }
    knownFormat = (await deps.store.getFactoryFormat()).format;
    return knownFormat;
  }

  const ofsDeps = (): OfsApplyDeps => ({
    controlRepo: deps.controlRepo,
    forge: deps.forge,
    ...(deps.host ? { host: deps.host } : {}),
    ...(deps.packSource
      ? {
          packs: {
            ...(deps.packSource.ofsPackFiles
              ? { ofsPackFiles: deps.packSource.ofsPackFiles.bind(deps.packSource) }
              : {}),
            ...(deps.packSource.adoptVendored
              ? { adoptVendored: deps.packSource.adoptVendored.bind(deps.packSource) }
              : {}),
            ...(deps.packSource.resolveRef ? { resolveRef: deps.packSource.resolveRef.bind(deps.packSource) } : {}),
          },
        }
      : {}),
  });

  /** An OFS version through the OFS steps, then the legacy apply's own checks on its config. */
  async function validateOfs(
    commit: string,
    storedModelMap: Record<string, string>,
  ): Promise<
    | { ok: true; config: EffectiveConfig; pack: CorePack | null; settings: AppliedSettings; loaded: LoadedFactory }
    | { ok: false; problems: SpecProblem[] }
  > {
    const v = await loadOfsVersion(ofsDeps(), commit);
    if (!v.ok) return v;
    let merged: DeployConfig | undefined;
    try {
      merged = mergeHostConfig(v.host, v.settings).deploy;
    } catch {
      merged = undefined; // `loadOfsVersion` already ran the merge; it passed.
    }
    const unregistered = unregisteredCredentialProblems(v.config, merged);
    if (unregistered.length > 0) return { ok: false, problems: unregistered };
    const mapProblems = checkModelMap(storedModelMap, v.config.models.tiers).map(toSpecProblem);
    if (mapProblems.length > 0) return { ok: false, problems: mapProblems };
    if (mapOn(v.config)) {
      try {
        await loadMap();
      } catch {
        return {
          ok: false,
          problems: [
            ofsProblem('MAP.config', FACTORY_YAML_PATH, 'MAP: module-unavailable', 'reinstall the factory image'),
          ],
        };
      }
    }
    const multiApp = mapConfigProblems(v.config).map((line) =>
      ofsProblem(
        'MAP.config',
        FACTORY_YAML_PATH,
        line,
        'Give each app its own root in its repo, and list only other apps in readers.',
      ),
    );
    if (multiApp.length > 0) return { ok: false, problems: multiApp };
    // The version's own vendored add-ons, not the pack source: nothing is adopted before it applies.
    const skillProblems = await addOnSkillProblems(vendoredAddOnLoaders(v.loaded), v.config);
    if (skillProblems.length > 0) return { ok: false, problems: skillProblems };
    return { ok: true, config: v.config, pack: v.pack, settings: v.settings, loaded: v.loaded };
  }

  /** Makes an OFS version current and computes what waits for a restart (§7.1a). */
  async function makeCurrentOfs(
    config: EffectiveConfig,
    pack: CorePack | null,
    settings: AppliedSettings,
    loaded: LoadedFactory,
  ) {
    // §8.6: every check passed (and the store took the write-once tiers): its packs become current.
    adoptOfsPacks(ofsDeps(), loaded);
    await makeCurrent(config, pack);
    currentFormat = 'ofs';
    knownFormat = 'ofs';
    currentOps = opsOf(settings);
    const started = deps.startedWith?.format === 'ofs' ? (deps.startedWith.settings ?? null) : null;
    const keys = restartNeededKeys(started, settings);
    if (keys.join(',') !== restartKeys.join(',') && keys.length > 0) {
      deps.log.warn('config.restart_needed', { keys: keys.join(',') });
    }
    restartKeys = keys;
  }

  async function refreshOfs(commit: string, state: FactoryState): Promise<RefreshResult> {
    // plan-ofs WP7d: a commit held only for the control repo's live rules is not validated again
    // (no upstream fetch that could replace the retryable refusal); only the rules are, with backoff.
    const held = heldForRules !== null && heldForRules.commit === commit ? heldForRules : null;
    if (held && clock() < held.nextAt) return { applied: false, commit, problems: lastProblems };
    const v = held ? held.v : await validateOfs(commit, state.modelMap);
    if (!v.ok) {
      const result = await refuse(commit, v.problems, state.lastFailedCommit === commit);
      if (current === null && !restored && state.appliedCommit !== null && state.appliedCommit !== commit) {
        restored = await restoreApplied(state.appliedCommit, state.modelMap);
      }
      return result;
    }
    // plan-ofs WP7d (§7.7 `rulesets`, S26): a new commit applies only while the control repo's live
    // protection is at least what is committed; the last valid config is kept. The applied commit
    // itself (a restart) is never refused for it.
    if (state.appliedCommit !== commit) {
      const drift = await controlRulesetsProblems(
        deps.forge,
        deps.controlRepo,
        undefined,
        undefined,
        controlRepoReviewsOf(v.config, deps.controlRepo),
      );
      if (drift.length > 0) {
        const attempt = held ? held.attempt + 1 : 0;
        heldForRules = { commit, v, attempt, nextAt: clock() + rulesetsBackoffMs(attempt) };
        deps.log.warn('config.held_for_rules', { rule: drift[0]?.rule ?? RULESETS_RULE, attempt });
        const result = await refuse(commit, drift, state.lastFailedCommit === commit);
        if (current === null && !restored && state.appliedCommit !== null) {
          restored = await restoreApplied(state.appliedCommit, state.modelMap);
        }
        return result;
      }
    }
    heldForRules = null;
    if (!deps.store.setAppliedOfs) throw new Error('the store cannot record an OFS apply');
    if (state.appliedCommit !== commit || (await storedFormat()) !== 'ofs') {
      try {
        await deps.store.setAppliedOfs({
          controlRepo: deps.controlRepo,
          commit,
          modelMap: v.config.models.tiers,
          appliedSettings: storedSettings(v.settings, v.config),
          actor: 'service',
        });
      } catch (e) {
        if (e instanceof StoreConflictError && e.code === 'version') {
          return refuse(
            commit,
            [
              ofsProblem(
                TIER_CHANGED_RULE,
                FACTORY_YAML_PATH,
                'a tier changes its model ID; tier IDs are write-once',
                'Keep the applied model ID and add a new tier name for the new model.',
              ),
            ],
            false,
          );
        }
        throw e;
      }
      deps.log.info('config.applied');
    }
    await makeCurrentOfs(v.config, v.pack, v.settings, v.loaded);
    lastProblems = [];
    return { applied: true, commit, problems: [] };
  }

  /** The restart fallback of an OFS install: the applied commit's tree, if it still validates. */
  async function restoreOfs(appliedCommit: string, modelMap: Record<string, string>): Promise<boolean> {
    try {
      const v = await validateOfs(appliedCommit, modelMap);
      if (v.ok) {
        await makeCurrentOfs(v.config, v.pack, v.settings, v.loaded);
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
    const read = await deps.forge.readProtected(deps.controlRepo, [...FACTORY_FILES]);
    const commit = read.commit;
    head = commit;
    const state = await deps.store.getFactoryState();
    // Nothing new: the current version is this commit, or this commit was already refused.
    if (current !== null && current.commit === commit) return { applied: true, commit, problems: [] };
    // plan-ofs WP7d: a refusal for live protection only is checked again (the rules may be restored).
    if (
      current !== null &&
      state.lastFailedCommit === commit &&
      lastProblems.length > 0 &&
      !onlyRulesetsProblems(lastProblems)
    ) {
      return { applied: false, commit, problems: lastProblems };
    }
    // plan-ofs WP6b (§11.2): an OFS tree, or a legacy tree once an OFS tree has applied, takes the
    // OFS branch. A legacy tree on a legacy install goes on below, exactly as before.
    if (treeFormatOf(read.files.get(FACTORY_YAML_PATH)) === 'ofs') return refreshOfs(commit, state);
    if ((await storedFormat()) === 'ofs') {
      const result = await refuse(commit, [DOWNGRADE_PROBLEM], state.lastFailedCommit === commit);
      if (current === null && !restored && state.appliedCommit !== null && state.appliedCommit !== commit) {
        restored = await restoreApplied(state.appliedCommit, state.modelMap);
      }
      return result;
    }

    // AU-8 (issues 14, 29): plus the local skills factory.yaml lists, at the same commit (none: unchanged).
    const files = await withListedSkills(deps.forge, deps.controlRepo, commit, read.files);

    const v = await validate(files, commit, state.modelMap);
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
    await makeCurrent(v.config, v.pack);
    lastProblems = [];
    return { applied: true, commit, problems: [] };
  }

  return {
    current: () => current,
    lastProblems: () => lastProblems,
    headCommit: () => head,
    pack: () => currentPack,
    format: () => currentFormat,
    restartNeeded: () => restartKeys,
    operations: () => currentOps,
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

/**
 * What an OFS apply stores: the code half and, only while it is on, `access.fromGitHub`, for a restart
 * that cannot read the control repository (`main.ts` `consoleNeedsPerson`). Off: the code half alone.
 */
function storedSettings(settings: AppliedSettings, config: EffectiveConfig): Record<string, unknown> {
  const on = config.policy.access?.fromGitHub === true;
  return { ...settings, ...(on ? { accessFromGitHub: true } : {}) };
}

/** plan-ofs WP7a: an applied code half's `operations` (`{}` when the tree sets none). */
function opsOf(settings: AppliedSettings): Readonly<Record<string, unknown>> {
  const ops = (settings as { operations?: unknown }).operations;
  return typeof ops === 'object' && ops !== null && !Array.isArray(ops) ? (ops as Record<string, unknown>) : {};
}

const GITHUB = 'https://github.com';

/**
 * The door URL a session is given (request V3-7 #3): the MCP door's read-only `/session`
 * endpoint, never `/mcp` (the launcher forces the path too).
 */
export function sessionMcpUrl(mcpUrl: string): string {
  try {
    const u = new URL(mcpUrl);
    u.pathname = MCP_SESSION_PATH;
    return u.toString();
  } catch {
    return mcpUrl;
  }
}

/**
 * An app's `display` as `/v1/config` serves it: the colour, and the name masked (invariant 15). A
 * name the mask changes out of shape (`AppDisplayNameSchema`) is left out, so the doors show the id.
 * Neither set: no `display` key (X-1).
 */
function displayView(display: AppDisplay | undefined): { display?: AppDisplay } {
  const color = display?.color;
  const masked = display?.name === undefined ? undefined : mask(display.name);
  const name = masked !== undefined && AppDisplayNameSchema.safeParse(masked).success ? masked : undefined;
  if (color === undefined && name === undefined) return {};
  return { display: { ...(color !== undefined ? { color } : {}), ...(name !== undefined ? { name } : {}) } };
}

/** The `config` action's view of the applied configuration. */
export async function buildConfigView(
  ctx: ServiceContext,
  mcpUrl: string,
  /** Whether the service holds the console door's token (GH-120). */
  consoleToken = false,
  /** What `access` says while nothing is applied: the last applied switch, for the console (`main.ts`). */
  switchLastOn = false,
): Promise<ConfigView> {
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
          .map(([name, { repo, triggers, path, display }]) => {
            // The app's related apps both ways: those it lists and those that list it.
            const related = relatedApps(cfg.apps, name);
            return {
              name,
              repo,
              url: `${GITHUB}/${repo.owner}/${repo.name}`,
              ...(triggers ? { triggers: [...triggers] } : {}),
              ...(path ? { path } : {}),
              ...displayView(display),
              ...(related.length > 0 ? { related } : {}),
            };
          })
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
    dailyRunCap: dailyRunCapOf(ctx),
    paused: state.paused,
    session: { kitText: ctx.pack.sessionKitText, mcpUrl: sessionMcpUrl(mcpUrl) },
    pack: cfg?.pack ? packView(cfg.pack) : null,
    oauth: ctx.config.oauth ? { issuer: ctx.config.oauth.issuer } : null,
    sandbox: sandboxView(ctx, cfg),
    budget: await budgetView(ctx),
    // Context auto-merge: whether curator context pull requests merge with no person (read-only).
    ...(cfg ? { context: { autoMerge: cfg.policy?.context?.autoMerge === true } } : {}),
    // Remote MCP door P6: what the public listener serves beyond fields-only reads (read-only).
    ...(cfg
      ? {
          remoteMcp: {
            text: cfg.policy?.remoteMcp?.text === true,
            write: cfg.policy?.remoteMcp?.write === true,
          },
        }
      : {}),
    // GitHub sign-in F1: `access.fromGitHub`, served only while it is on. Absent, as before: off.
    // With nothing applied yet, the console is told the last applied one (`switchLastOn`).
    ...((cfg ? cfg.policy?.access?.fromGitHub === true : switchLastOn) ? { access: { fromGitHub: true } } : {}),
    // GH-115 part 1: the effective decision doors and where they come from (default or policy).
    decisionDoors: {
      doors: decisionDoorsOf(cfg),
      origin: cfg?.policy?.decisionDoorsSet === true ? 'policy' : 'default',
    },
    ...(consoleToken && ctx.config.identityApp && decisionDoorOn(cfg, 'console')
      ? { consoleSignIn: { clientId: ctx.config.identityApp.clientId, kind: ctx.config.identityApp.kind } }
      : {}),
  };
}

/**
 * The `config` pack block: the applied `packs.core` pin. GH-107: `git` and `path` (which the
 * resolve layer held equal to factory.yaml's `packs.core`) are left out when unset or empty.
 */
export function packView(pack: LockedPack): NonNullable<ConfigView['pack']> {
  return {
    ref: pack.ref,
    commit: pack.commit,
    contentHash: pack.contentHash,
    ...(pack.git ? { git: pack.git } : {}),
    ...(pack.path ? { path: pack.path } : {}),
  };
}

/**
 * v0.7 (3.3, 3.4; request V7-8 §2): the `config` budget block: the budget's own view (route, mode,
 * month, provider limit and tier, prices; null on `seat`) and the notices sent this UTC month, so
 * every door can post each notice once (the day notice included). A failed notices read leaves the
 * list out (a door then falls back to the month's level); it never fails the `config` action.
 */
async function budgetView(
  ctx: Pick<ServiceContext, 'budget' | 'store' | 'clock' | 'log'>,
): Promise<ConfigView['budget']> {
  const now = ctx.clock.now();
  let view: ConfigView['budget'];
  try {
    view = ctx.budget.view?.(now) ?? null;
  } catch {
    ctx.log.warn('config.budget_view_failed', {});
    return null;
  }
  if (!view) return null;
  try {
    const notices = await ctx.store.noticesOf(now.toISOString().slice(0, 7));
    return { ...view, notices: notices.slice(0, 64) };
  } catch {
    ctx.log.warn('config.notices_unreadable', {});
    return view;
  }
}

/**
 * v0.6 §5: the `config` sandbox block (V6-11). Null when no sandbox adapter is configured (the PoC
 * VM default: no run starts) or what the adapter reports is not a known value (never a guess).
 * Mirrors are read-only (the proxy ends TLS and allows `GET`/`HEAD` only) until spike ID-2 names
 * a tool whose mirror must become a tunnel; injection is always `off` (inv-54).
 */
function sandboxView(
  ctx: Pick<ServiceContext, 'config' | 'sandbox'>,
  cfg: EffectiveConfig | null,
): ConfigView['sandbox'] {
  const deploy = ctx.config.deploy?.sandbox;
  if (!deploy) return null;
  const d = ctx.sandbox.delivers();
  const isolation = (DELIVERED_ISOLATION as readonly string[]).includes(d.isolation) ? d.isolation : null;
  const egress = (EGRESS_ORDER as readonly string[]).includes(d.egress) ? d.egress : null;
  if (!isolation || !egress || !/^[a-z0-9-]{1,40}$/.test(ctx.sandbox.adapter)) return null;
  const lane = cfg?.lane.sandbox;
  return {
    adapter: ctx.sandbox.adapter,
    delivers: {
      isolation: isolation as (typeof DELIVERED_ISOLATION)[number],
      egress: egress as (typeof EGRESS_ORDER)[number],
    },
    // `seat`: the harness in the seat box (candidate A); a key route: inside the microVM (v0.7 3.5).
    containment:
      cfg && isKeyRoute(routeOf(cfg.models.provider, cfg.models.plan) ?? 'seat') ? 'in-sandbox' : 'candidate-a',
    lane: lane ? { isolation: lane.isolation, egress: lane.egress, allowHosts: [...lane.allowHosts] } : null,
    mirrors: deploy.mirrors.map((host) => ({ host, readOnly: true })),
    injection: INJECTION_MODE,
  };
}

/** The `config` action: `refresh: true` runs the same apply as the loop first. */
export async function configAction(
  ctx: ServiceContext,
  mcpUrl: string,
  input: { refresh?: boolean | undefined },
  consoleToken = false,
  switchLastOn = false,
): Promise<ConfigView> {
  if (input.refresh) {
    try {
      await ctx.factory.refresh();
    } catch {
      throw new ApiError('unavailable', 'the control repo could not be read', 'forge-unavailable');
    }
  }
  return buildConfigView(ctx, mcpUrl, consoleToken, switchLastOn);
}
