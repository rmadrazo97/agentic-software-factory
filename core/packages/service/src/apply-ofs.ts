// plan-ofs WP6b (§7.2, §7.8, §8.1, §8.4, §11.2): the service's apply of an OFS control repo. Apply
// (`apply.ts`) detects the format of the protected head's `.factory/factory.yaml` by content; only an
// OFS tree, or a legacy tree after an OFS apply (`legacy-format-downgrade`), reaches this file. A
// legacy tree on a legacy install never does: it takes the legacy path, unchanged.
//
// An OFS version applies only when, in order:
// 1. `host.yaml` exists and is valid, for the same control repo (`host-not-migrated`, §7.2);
// 2. the whole `.factory/` folder reads at the commit (`Forge.readProtectedTree`: no link, no submodule);
// 3. the CODEOWNERS file GitHub uses holds exactly `* @<host owner>` (`codeowners-changed`, §7.8),
//    or, when the control repo's own app entry is `reviews: optional` (decision 75), owner-only
//    rules that cover `.factory/`, `.github/` and `CODEOWNERS`;
// 4. `FactoryApi.load` accepts the tree (O1–A5, the lock, the vendored bytes, the host checks);
// 5. every pinned pack, fetched at its locked commit through `packs.allow` and hashed against the
//    lock, is exactly what is vendored (`vendored-upstream-mismatch`, §8.1: `factory install --frozen`
//    run by the service against upstream, so a vendored file and its lock hash changed together are
//    still refused);
// 6. the host file and the code half make a valid service config (the start merge, run now), and
//    the legacy apply checks hold (credential registry, write-once tiers, MAP, add-on skills).
// Any refusal keeps the last valid config (inv-24). Packs then come from the vendored files (§8.6).
import type {
  AddOnPack,
  CorePack,
  EffectiveConfig,
  HostConfig,
  LockedPack,
  PackRefusal,
  Repo,
  SpecProblem,
} from '@asf/api';
import {
  CODEOWNERS_MAX_BYTES,
  CODEOWNERS_PATHS,
  type CodeownersFile,
  checkCodeowners,
  type FactoryLockV2,
  frozenDifferences,
  type LoadedFactory,
  loadFactory,
  OFS_TREE_PREFIX,
  type PackPin,
  planInstall,
  toSpecProblem,
} from '@asf/factory';
import { type Forge, git, ProtectedTreeRefused } from '@asf/seams';
import { parse as parseYaml } from 'yaml';
import { type AppliedSettings, appliedSettingsOf, harnessAuthSecretNameOf, mergeHostConfig } from './config.js';

// WP6c: kept here for the callers that imported it from this module; it lives in config.ts, which `factory migrate` loads.
export { appliedSettingsOf };

import type { NewProductContents } from './context.js';
import { PackRefused } from './context.js';
import { slotsProblem } from './drift.js';

/** The tree file whose content says the format (§11.2). */
export const FACTORY_YAML_PATH = '.factory/factory.yaml';

/**
 * §11.2: the format of a `factory.yaml` by content. OFS only when it is one YAML mapping with a
 * `schemaVersion` key and no `apiVersion` key; anything else (legacy, unreadable, absent) is
 * `legacy`, so it takes the legacy path exactly as before. Never throws.
 */
export function treeFormatOf(bytes: Buffer | Uint8Array | null | undefined): 'legacy' | 'ofs' {
  if (!bytes) return 'legacy';
  try {
    const doc: unknown = parseYaml(Buffer.from(bytes).toString('utf8'), {
      schema: 'core',
      uniqueKeys: false,
      maxAliasCount: 0,
    });
    if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return 'legacy';
    return Object.hasOwn(doc, 'schemaVersion') && !Object.hasOwn(doc, 'apiVersion') ? 'ofs' : 'legacy';
  } catch {
    return 'legacy';
  }
}

/** One apply-time refusal at the API boundary. */
export function ofsProblem(rule: string, file: string, message: string, fix: string): SpecProblem {
  return { file, line: null, rule, layer: 'resolve', message, fix };
}

export const DOWNGRADE_PROBLEM: SpecProblem = ofsProblem(
  'legacy-format-downgrade',
  FACTORY_YAML_PATH,
  'the control repo holds a legacy tree, but this install has applied an OFS tree; a downgrade is refused',
  'restore the OFS tree (revert the change that brought the legacy files back)',
);

/** What the OFS apply needs beyond the legacy apply's deps (each absent one refuses fail-closed). */
export interface OfsApplyDeps {
  readonly controlRepo: Repo;
  readonly forge: Pick<Forge, 'mirror'> & Partial<Pick<Forge, 'readProtectedTree'>>;
  /** Loads `host.yaml` (throws when it is missing or invalid). Absent: every OFS commit is refused. */
  readonly host?: () => Promise<HostConfig>;
  /** The pack source's OFS reads (`LockedPackSource`). Absent: a locked tree is refused. */
  readonly packs?: {
    ofsPackFiles?(l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]): Promise<Map<string, Uint8Array>>;
    /** §8.1: the commit the lock's `ref` names upstream now (a tag asked of the forge). */
    resolveRef?(l: LockedPack<'core' | AddOnPack>): Promise<string>;
    adoptVendored?(v: {
      core?: { lock: LockedPack; pack: CorePack };
      security?: { lock: LockedPack<'security'>; pack: import('@asf/api').AddOnPackContents };
      visual?: { lock: LockedPack<'visual'>; pack: import('@asf/api').AddOnPackContents };
      newProduct?: { lock: LockedPack<'new-product'>; contents: NewProductContents };
    }): void;
  };
}

export type OfsVersion =
  | {
      ok: true;
      config: EffectiveConfig;
      pack: CorePack | null;
      settings: AppliedSettings;
      host: HostConfig;
      loaded: LoadedFactory;
    }
  | { ok: false; problems: SpecProblem[] };

const PACK_PROBLEM: Record<PackRefusal, string> = {
  'not-allowed': 'is outside packs.allow',
  fetch: 'could not be fetched at its locked commit',
  hash: 'does not hash to the locked content hash',
  invalid: 'has files the reader refuses',
};

/** The lock's pin of `alias` as a `LockedPack`. */
function lockedOf(lock: FactoryLockV2, alias: string): LockedPack<'core' | AddOnPack> | null {
  const e = (lock.packs as Readonly<Record<string, FactoryLockV2['packs']['core'] | undefined>>)[alias];
  if (!e) return null;
  return {
    alias: alias as 'core' | AddOnPack,
    git: e.git,
    ref: e.ref,
    commit: e.commit,
    contentHash: e.contentHash,
    ...(e.path === undefined ? {} : { path: e.path }),
  };
}

/**
 * §8.1: every pinned pack fetched at its locked commit (allow, the commit itself, the tree hash),
 * then `factory install --frozen` against what was fetched: the lock, every vendored byte, every
 * lock-listed path, the blueprint union, `pack-cannot-govern` and no stray vendored file. Any
 * difference is `vendored-upstream-mismatch`.
 */
async function verifyUpstream(
  deps: OfsApplyDeps,
  files: ReadonlyMap<string, Uint8Array>,
  loaded: LoadedFactory,
): Promise<SpecProblem[]> {
  const lock = loaded.lock;
  if (!lock || loaded.lockText === null) return [];
  const fetch = deps.packs?.ofsPackFiles;
  const resolveRef = deps.packs?.resolveRef;
  if (!fetch || !resolveRef) {
    return [
      ofsProblem(
        'vendored-upstream-mismatch',
        `${OFS_TREE_PREFIX}factory.lock`,
        'the vendored packs could not be verified against upstream (no pack source)',
        'restart the service with its pack source wired',
      ),
    ];
  }
  const fetched: { pin: PackPin; commit: string; contentHash: string; files: Map<string, Uint8Array> }[] = [];
  for (const pin of loaded.pins) {
    const l = lockedOf(lock, pin.alias);
    if (!l) continue; // `load` already refused a pin the lock lacks.
    // The locked commit must be what the ref names upstream now: a vendored tree and lock pointed
    // at another commit of the same repo (an untagged branch) under the same tag is refused here.
    let named: string;
    try {
      named = await resolveRef(l);
    } catch {
      return [
        ofsProblem(
          'vendored-upstream-mismatch',
          `${OFS_TREE_PREFIX}factory.lock`,
          `the ${pin.alias} pack's ref ${l.ref} could not be resolved upstream`,
          'pin a release tag the pack repository has, then run factory install --update',
        ),
      ];
    }
    if (named !== l.commit) {
      return [
        ofsProblem(
          'vendored-upstream-mismatch',
          `${OFS_TREE_PREFIX}factory.lock`,
          `the ${pin.alias} pack's locked commit is not the commit ${l.ref} names upstream`,
          'run `factory install --update` from a clean checkout and merge that change; never edit factory.lock',
        ),
      ];
    }
    try {
      fetched.push({ pin, commit: l.commit, contentHash: l.contentHash, files: await fetch(l, loaded.allow) });
    } catch (e) {
      const check: PackRefusal = e instanceof PackRefused ? e.check : 'fetch';
      return [
        {
          file: `${OFS_TREE_PREFIX}factory.lock`,
          line: null,
          rule: `pack.${check}`,
          layer: 'resolve',
          message: `the ${pin.alias} pack ${PACK_PROBLEM[check]}`,
          fix: 'check the pin and its lock entry, then run factory install --frozen locally',
        },
      ];
    }
  }
  const mismatch = (message: string): SpecProblem =>
    ofsProblem(
      'vendored-upstream-mismatch',
      `${OFS_TREE_PREFIX}factory.lock`,
      `the vendored packs differ from upstream at the locked commits: ${message}`,
      'run `factory install --update` from a clean checkout and merge that change; never edit vendored files',
    );
  const plan = planInstall({
    pins: loaded.pins,
    allow: loaded.allow,
    fetched,
    oldLock: lock,
    existing: files,
    frozen: true,
  });
  if (!plan.ok) return plan.diagnostics.filter((d) => d.severity === 'error').map((d) => mismatch(d.message));
  const diffs = frozenDifferences({
    plan: plan.plan,
    existing: files,
    lockText: loaded.lockText,
    blueprint: loaded.blueprint,
  });
  return diffs.filter((d) => d.severity === 'error').map((d) => mismatch(d.message));
}

/**
 * Decision 75: the control repo's own reviews mark. `optional` only when at least one app entry
 * names the control repo and every such entry is marked `reviews: optional`.
 */
export function controlRepoReviewsOf(
  config: Pick<EffectiveConfig, 'apps' | 'policy'>,
  controlRepo: Repo,
): 'required' | 'optional' {
  const same = (a: Repo) =>
    a.owner.toLowerCase() === controlRepo.owner.toLowerCase() &&
    a.name.toLowerCase() === controlRepo.name.toLowerCase();
  const names = Object.keys(config.apps).filter((n) => {
    const repo = config.apps[n]?.repo;
    return repo !== undefined && same(repo);
  });
  const optional = (n: string) => Object.hasOwn(config.policy.apps, n) && config.policy.apps[n]?.reviews === 'optional';
  return names.length > 0 && names.every(optional) ? 'optional' : 'required';
}

/** Steps 1–6 above, for the tree at `commit` (the head, or the applied commit on restart). */
export async function loadOfsVersion(deps: OfsApplyDeps, commit: string): Promise<OfsVersion> {
  // 1. host.yaml (§7.2).
  let host: HostConfig;
  try {
    if (!deps.host) throw new Error('no host file');
    host = await deps.host();
  } catch {
    return {
      ok: false,
      problems: [
        ofsProblem(
          'host-not-migrated',
          FACTORY_YAML_PATH,
          'the control repo holds an OFS tree, but host.yaml is missing or invalid',
          'run `factory migrate --write` in the control repo checkout, then restart the service',
        ),
      ],
    };
  }
  if (
    host.controlRepo.owner.toLowerCase() !== deps.controlRepo.owner.toLowerCase() ||
    host.controlRepo.name.toLowerCase() !== deps.controlRepo.name.toLowerCase()
  ) {
    return {
      ok: false,
      problems: [
        ofsProblem(
          'host-not-migrated',
          FACTORY_YAML_PATH,
          'host.yaml names another control repo than the one this service applies',
          'make host.yaml controlRepo the control repo the service runs on, then restart the service',
        ),
      ],
    };
  }

  // 2. The whole `.factory/` at the commit.
  if (!deps.forge.readProtectedTree) throw new Error('the forge cannot read a protected tree');
  let files: Map<string, Uint8Array>;
  try {
    const t = await deps.forge.readProtectedTree(deps.controlRepo, OFS_TREE_PREFIX, commit);
    files = new Map(t.entries.map((e) => [e.path, new Uint8Array(e.bytes)]));
  } catch (e) {
    if (!(e instanceof ProtectedTreeRefused)) throw e;
    const rule = {
      symlink: 'symlink-refused',
      gitlink: 'gitlink-refused',
      'too-large': 'tree-too-large',
      invalid: 'bad-encoding',
    }[e.code];
    return {
      ok: false,
      problems: [ofsProblem(rule, '.factory', `.factory/ could not be read: ${e.message}`, 'remove it')],
    };
  }

  // 3. CODEOWNERS (§7.8), at the same commit.
  const codeowners = await readCodeownersAt(deps.forge, deps.controlRepo, commit);
  let co = checkCodeowners(codeowners, host.owner.login);

  // 4. FactoryApi.load.
  const r = loadFactory({
    files,
    commit,
    controlRepo: deps.controlRepo,
    host: { secrets: host.secrets, trust: host.trust },
  });
  // Decision 75: a control repo whose own app entry is `reviews: optional` may instead give only
  // its config to the owner. Asked only when `* @owner` is refused, so a `required` repo (or a tree
  // that does not load) is checked and reported exactly as before.
  if (co.length > 0 && r.ok && controlRepoReviewsOf(r.loaded.config, deps.controlRepo) === 'optional') {
    co = checkCodeowners(codeowners, host.owner.login, 'optional');
  }
  if (co.length > 0) {
    return { ok: false, problems: co.map((d) => ({ ...toSpecProblem(d), file: d.file })) };
  }
  if (!r.ok) return { ok: false, problems: r.problems };
  const loaded = r.loaded;

  // 5. Upstream re-verification (§8.1).
  const upstream = await verifyUpstream(deps, files, loaded);
  if (upstream.length > 0) return { ok: false, problems: upstream };

  // 6. The start merge, run now (a commit that applies also starts).
  const settings = appliedSettingsOf(loaded, harnessAuthSecretNameOf(files));
  // plan-ofs WP7d (§7.7 `slots`): every live step past the first needs its own bound slot VM.
  const slots = slotsProblem(settings.operations?.liveSteps, host);
  if (slots) return { ok: false, problems: [slots] };
  try {
    mergeHostConfig(host, settings);
  } catch (e) {
    const fields = (e as { fields?: unknown }).fields;
    const named = Array.isArray(fields) && fields.length > 0 ? ` (${fields.join(', ')})` : '';
    return {
      ok: false,
      problems: [
        {
          file: FACTORY_YAML_PATH,
          line: null,
          rule: 'x-asf-schema',
          layer: 'schema',
          message: `the code half and host.yaml do not make a service config${named}: ${
            e instanceof Error ? e.message : 'invalid'
          }`,
          fix: 'fix x-asf.deployment, x-asf.operations or the runner in code, or the binding in host.yaml',
        },
      ],
    };
  }

  const packs = loaded.packs;
  return { ok: true, config: loaded.config, pack: packs?.core ?? null, settings, host, loaded };
}

/**
 * §7.8: the CODEOWNERS file in effect at `commit`, read from the mirror by object: the first of the
 * three locations present in the commit's tree decides. Too large, not a regular file (a link, a
 * submodule) or unreadable there refuses; it never falls through to the next location.
 */
export async function readCodeownersAt(
  forge: Pick<Forge, 'mirror'>,
  repo: Repo,
  commit: string,
): Promise<CodeownersFile> {
  const { gitDir } = await forge.mirror(repo);
  for (const path of CODEOWNERS_PATHS) {
    const ls = await git(['ls-tree', '-l', '-z', '--full-tree', commit, '--', path], { gitDir, check: false });
    if (ls.code !== 0) return { path, refused: 'the commit could not be listed' };
    const rec = ls.stdoutBuffer.toString('utf8').split('\0')[0] ?? '';
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    const [mode, type, sha, size] = (tab < 0 ? '' : rec.slice(0, tab)).trim().split(/ +/);
    if (tab < 0 || rec.slice(tab + 1) !== path) return { path, refused: 'the listing is malformed' };
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755'))
      return { path, refused: 'it is not a regular file' };
    const n = Number(size);
    if (!Number.isSafeInteger(n) || n > CODEOWNERS_MAX_BYTES) return { path, refused: 'it is too large' };
    const blob = await git(['cat-file', 'blob', sha as string], { gitDir, check: false });
    if (blob.code !== 0 || blob.stdoutBuffer.length !== n) return { path, refused: 'it could not be read' };
    return { path, bytes: new Uint8Array(blob.stdoutBuffer) };
  }
  return null;
}

/**
 * §8.6: makes a verified version's vendored packs what the pack source's loaders return. Called
 * only after every apply check passed (the version is about to become current).
 */
export function adoptOfsPacks(deps: OfsApplyDeps, loaded: LoadedFactory): void {
  const packs = loaded.packs;
  if (!packs || !loaded.lock || !deps.packs?.adoptVendored) return;
  const lock = loaded.lock;
  const core = lockedOf(lock, 'core') as LockedPack | null;
  const sec = lockedOf(lock, 'security') as LockedPack<'security'> | null;
  const vis = lockedOf(lock, 'visual') as LockedPack<'visual'> | null;
  const np = lockedOf(lock, 'new-product') as LockedPack<'new-product'> | null;
  deps.packs.adoptVendored({
    ...(core ? { core: { lock: core, pack: packs.core } } : {}),
    ...(sec && packs.addOns.security ? { security: { lock: sec, pack: packs.addOns.security } } : {}),
    ...(vis && packs.addOns.visual ? { visual: { lock: vis, pack: packs.addOns.visual } } : {}),
    ...(np && packs.addOns['new-product']
      ? {
          newProduct: { lock: np, contents: { pack: packs.addOns['new-product'], files: packs.newProductFiles ?? {} } },
        }
      : {}),
  });
}

/**
 * The add-on loaders of a version not yet current: its own vendored packs, matched by lock entry
 * (apply's add-on skill check reads these, never the pack source, so nothing is adopted early).
 */
export function vendoredAddOnLoaders(loaded: LoadedFactory) {
  const packs = loaded.packs;
  const same = (l: { git: string; commit: string; contentHash: string }, alias: string) => {
    const e = loaded.lock ? lockedOf(loaded.lock, alias) : null;
    return e !== null && e.git === l.git && e.commit === l.commit && e.contentHash === l.contentHash;
  };
  return {
    loadSecurity: async (l: LockedPack<'security'>) => {
      const p = packs?.addOns.security;
      if (!p || !same(l, 'security')) throw new PackRefused('invalid');
      return p;
    },
    loadNewProduct: async (l: LockedPack<'new-product'>): Promise<NewProductContents> => {
      const p = packs?.addOns['new-product'];
      if (!p || !same(l, 'new-product')) throw new PackRefused('invalid');
      return { pack: p, files: packs?.newProductFiles ?? {} };
    },
  };
}

/**
 * §7.1a `restart-needed`: the keys of the applied code half that differ from what this process
 * started with (`null`: it started on a legacy `service.yaml`, so every key needs the restart onto
 * `host.yaml`). Empty: nothing waits for a restart.
 */
export function restartNeededKeys(started: AppliedSettings | null, applied: AppliedSettings): string[] {
  if (started === null) return ['host.yaml'];
  const a = startTimeView(started);
  const b = startTimeView(applied);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => canonical(a[k]) !== canonical(b[k])).sort();
}

/**
 * plan-ofs WP7a (§7.1a): the operations that take effect at apply, not at the next start. A change to
 * them alone needs no restart.
 */
export const AT_APPLY_OPERATIONS = ['paused', 'pauseReason', 'pausedApps', 'dailyRunCap'] as const;

/** The code half without the at-apply operations (an `operations` left empty is dropped) and the stored switch. */
function startTimeView(s: AppliedSettings): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(s as Record<string, unknown>) };
  delete out.accessFromGitHub;
  const ops = out.operations;
  if (typeof ops === 'object' && ops !== null && !Array.isArray(ops)) {
    const rest: Record<string, unknown> = { ...(ops as Record<string, unknown>) };
    for (const k of AT_APPLY_OPERATIONS) delete rest[k];
    if (Object.keys(rest).length === 0) delete out.operations;
    else out.operations = rest;
  }
  return out;
}

/** JSON with object keys sorted (the store's `jsonb` does not keep key order). */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}
