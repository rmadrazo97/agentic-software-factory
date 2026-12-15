// plan-ofs WP6b (§6.1, §9): `FactoryApi.load`, the whole ASF profile over one OFS tree as the service
// applies it. The tree is the `.factory/` folder read at one commit (`Forge.readProtectedTree`), as
// bytes by path. In order, each layer only when the one before it produced no error:
// - O1–O5 (`@asf/ofs`, `asf` strictness: links, anchors, limits and hidden characters refused, A0);
// - A1 (every `x-asf` slot against its schema) and A2 (the profile table) over every document;
// - A3: the layout and path rules (§4.1), lock v2 (`readLock`), the lock against `x-asf.packs`, the
//   blueprint against the vendored fragments (§6.4), and every lock-listed file against its hash
//   (`packFromVendored`: `vendored-file-changed`), which also builds the packs (§8.6);
// - A4 + A5 (`effectiveFromOfs`): the guardrails, the `EffectiveConfig` and the code half of the
//   service config (`CodeSettings`, stored as `applied_settings`);
// - the host checks of WP6a (§7.3, S23, S25), when the host half is given.
// The upstream re-verification (§8.1) needs the forge and runs in the service; this function is pure.
import type { EffectiveConfig, LockedPack, Repo, SpecProblem } from '@asf/api';
import { type Diagnostic, loadOfsTree, memoryTreeFs, type OfsDoc, type OfsTree, parseYamlResource } from '@asf/ofs';
import { packsAllowOf } from './allow.js';
import { type BlueprintFragment, checkBlueprint } from './blueprint.js';
import { diag, type FactoryDiagnostic, hasErrors } from './diagnostics.js';
import { type CodeSettings, effectiveFromOfs } from './effective.js';
import { checkLayout } from './fixed.js';
import {
  type CodeDestinations,
  type CodeSecretRefs,
  checkHostTrust,
  checkSecretBindings,
  checkSecretsBound,
  checkTrustAnchorsInCode,
  type HostBindingView,
  type HostTrustView,
} from './host-checks.js';
import type { PackPin } from './install.js';
import { type FactoryLockV2, LOCK_FILE, lockListed, readLock } from './lock.js';
import { packFromVendored, type VendoredPacks } from './pack-from-vendored.js';
import { checkProfile, type ProfileDocId } from './profile-table.js';
import { checkXAsf, type XAsfSchemaFile } from './schemas.js';
import { vendoredBlueprint } from './vendor.js';

/** The OFS root inside the control repo (§4.1); every path below is relative to it. */
export const OFS_TREE_PREFIX = '.factory/';

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The host half the load checks the code against (WP6a's `host.yaml`; only what the checks read). */
export interface LoadHostView {
  readonly secrets: Readonly<Record<string, HostBindingView>>;
  readonly trust: HostTrustView;
}

export interface LoadFactoryInput {
  /** Every file of `.factory/` at `commit`, by path relative to it. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly commit: string;
  /** §5.9: the control repository (service: `host.yaml controlRepo`). */
  readonly controlRepo: Repo;
  /** The host half; absent: the host checks are skipped (the CLI, before a host exists). */
  readonly host?: LoadHostView;
}

/** What an accepted tree gives the service. */
export interface LoadedFactory {
  /** The `EffectiveConfig` (with `lane.agentTools` from the vendored core pack, as the legacy apply adds). */
  readonly config: EffectiveConfig;
  /** The code half of the service config (§7.1a), stored as `factory_state.applied_settings`. */
  readonly settings: CodeSettings;
  /** `x-asf.models.seat.extraUsageOffConfirmedAt` (§7.1 row 37), null when unset. */
  readonly extraUsageOffConfirmedAt: string | null;
  /** Lock v2, null for a lock-less tree (§8.4: every run then fails start check `lock`). */
  readonly lock: FactoryLockV2 | null;
  readonly lockText: string | null;
  /** The packs built from the vendored files (§8.6); null for a lock-less tree. */
  readonly packs: VendoredPacks | null;
  /** `x-asf.packs` in file order and the effective `packs.allow`, for the upstream re-verification. */
  readonly pins: readonly PackPin[];
  readonly allow: readonly string[];
  /** `factory.yaml`'s `blueprint`, as parsed. */
  readonly blueprint: unknown;
  readonly notices: readonly SpecProblem[];
}

export type FactoryLoadResult = { ok: true; loaded: LoadedFactory } | { ok: false; problems: SpecProblem[] };

/** §6.1: a `@asf/factory` diagnostic at the API boundary (`SpecProblemSchema`; `path` dropped). */
export function toSpecProblem(d: FactoryDiagnostic): SpecProblem {
  return {
    file: `${OFS_TREE_PREFIX}${d.file}`,
    line: d.line ?? null,
    rule: d.code,
    layer: d.layer,
    message: d.message,
    fix: d.fix,
  };
}

/** §6.1: an `@asf/ofs` diagnostic at the API boundary. */
function ofsProblem(d: Diagnostic): SpecProblem {
  return {
    file: `${OFS_TREE_PREFIX}${d.file}`,
    line: d.line,
    rule: d.code,
    layer: d.layer,
    message: d.message,
    fix: d.fix,
  };
}

const errorsOf = <T extends { severity: string }>(ds: readonly T[]): T[] => ds.filter((d) => d.severity === 'error');
const noticesOf = <T extends { severity: string }>(ds: readonly T[]): T[] => ds.filter((d) => d.severity !== 'error');

/** A1 + A2 over every document of the tree (each `x-asf` slot against its own schema). */
function profileProblems(tree: OfsTree, factory: OfsDoc): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const x = (schema: XAsfSchemaFile, value: unknown, file: string, at: string) => {
    if (value !== undefined) out.push(...checkXAsf(schema, value, file, at));
  };
  const p = (doc: ProfileDocId, value: unknown, file: string) => out.push(...checkProfile(doc, value, file));
  const f = factory.value;
  p('factory.schema.json', f, 'factory.yaml');
  x('factory.x-asf.schema.json', f['x-asf'], 'factory.yaml', 'x-asf');
  (Array.isArray(f.repositories) ? f.repositories : []).forEach((r, i) => {
    x('repository.x-asf.schema.json', isRecord(r) ? r['x-asf'] : undefined, 'factory.yaml', `repositories[${i}].x-asf`);
  });
  const wd = isRecord(f.workerDefaults) ? f.workerDefaults : {};
  const harness = isRecord(wd.harness) ? wd.harness : {};
  x('harness.x-asf.schema.json', harness['x-asf'], 'factory.yaml', 'workerDefaults.harness.x-asf');
  x('worker-defaults.x-asf.schema.json', wd['x-asf'], 'factory.yaml', 'workerDefaults.x-asf');
  if (isRecord(f.networkPolicy)) {
    x('network.x-asf.schema.json', f.networkPolicy['x-asf'], 'factory.yaml', 'networkPolicy.x-asf');
  }
  (Array.isArray(f.integrations) ? f.integrations : []).forEach((it, i) => {
    x(
      'integration.x-asf.schema.json',
      isRecord(it) ? it['x-asf'] : undefined,
      'factory.yaml',
      `integrations[${i}].x-asf`,
    );
  });
  const blueprint = isRecord(f.blueprint) ? f.blueprint : {};
  const visitStages = (stages: unknown, at: string) => {
    if (!isRecord(stages)) return;
    for (const [name, stage] of Object.entries(stages)) {
      if (!isRecord(stage)) continue;
      x('stage.x-asf.schema.json', stage['x-asf'], 'factory.yaml', `${at}.${name}.x-asf`);
      visitStages(stage.stages, `${at}.${name}.stages`);
    }
  };
  visitStages(blueprint.stages, 'blueprint.stages');
  for (const [name, doc] of tree.workers) {
    const file = `workers/${name}/worker.md`;
    p('worker.schema.json', doc.value, file);
    x('worker.x-asf.schema.json', doc.value['x-asf'], file, 'x-asf');
  }
  for (const [name, doc] of tree.automations) {
    const file = `automations/${name}/automation.md`;
    p('automation.schema.json', doc.value, file);
    x('automation.x-asf.schema.json', doc.value['x-asf'], file, 'x-asf');
  }
  for (const [name, doc] of tree.runners) {
    const file = `runners/${name}.yaml`;
    p('runner.schema.json', doc.value, file);
    x('runner.x-asf.schema.json', doc.value['x-asf'], file, 'x-asf');
  }
  for (const [name, doc] of tree.webhooks) {
    const file = `webhooks/${name}.yaml`;
    p('webhook.schema.json', doc.value, file);
    x('webhook.x-asf.schema.json', doc.value['x-asf'], file, 'x-asf');
  }
  return out;
}

/** `x-asf.packs` (the pins, in file order) and the effective `packs.allow` (§8.4). */
export function pinsOfFactory(f: Rec): { pins: PackPin[]; allow: readonly string[] } {
  const xa = isRecord(f['x-asf']) ? f['x-asf'] : {};
  const packs = isRecord(xa.packs) ? xa.packs : {};
  const pins: PackPin[] = Object.entries(packs).map(([alias, v]) => {
    const p = isRecord(v) ? v : {};
    return { alias, git: str(p.git) ?? '', ref: str(p.ref) ?? '', ...(str(p.path) ? { path: str(p.path) } : {}) };
  });
  const policy = isRecord(xa.policy) ? xa.policy : {};
  const own = isRecord(policy.packs) && Array.isArray(policy.packs.allow) ? policy.packs.allow : undefined;
  return { pins, allow: packsAllowOf(own?.filter((a): a is string => typeof a === 'string')) };
}

/** §8.4: the lock must agree with `x-asf.packs` (the same aliases; git, ref and path each equal). */
function lockAgrees(lock: FactoryLockV2, pins: readonly PackPin[]): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const fix = 'run `factory install --update` and merge the change in a pull request';
  const entries = lock.packs as Readonly<Record<string, { git: string; ref: string; path?: string } | undefined>>;
  const pinned = new Set(pins.map((p) => p.alias));
  for (const p of pins) {
    const e = entries[p.alias];
    if (!e) {
      out.push(diag('lock-stale', LOCK_FILE, `factory.lock has no entry for the pinned pack ${p.alias}`, fix));
      continue;
    }
    if (e.git !== p.git || e.ref !== p.ref || (e.path ?? '') !== (p.path ?? '')) {
      out.push(diag('lock-stale', LOCK_FILE, `factory.lock's ${p.alias} entry differs from x-asf.packs`, fix));
    }
  }
  for (const alias of Object.keys(entries)) {
    if (!pinned.has(alias)) {
      out.push(diag('lock-stale', LOCK_FILE, `factory.lock lists ${alias}, which x-asf.packs does not pin`, fix));
    }
  }
  return out;
}

/** The lock's pin of one pack as the service's `LockedPack`. */
function lockedOf<A extends 'core' | 'security' | 'new-product' | 'visual'>(
  lock: FactoryLockV2,
  alias: A,
): LockedPack<A> | undefined {
  const e = (lock.packs as Readonly<Record<string, FactoryLockV2['packs']['core'] | undefined>>)[alias];
  if (!e) return undefined;
  return {
    alias,
    git: e.git,
    ref: e.ref,
    commit: e.commit,
    contentHash: e.contentHash,
    ...(e.path === undefined ? {} : { path: e.path }),
  };
}

/** Every place the code names a secret (§7.3), for the binding checks. */
function secretRefsOf(f: Rec, tree: OfsTree): CodeSecretRefs {
  const xa = isRecord(f['x-asf']) ? f['x-asf'] : {};
  const deployment = isRecord(xa.deployment) ? xa.deployment : {};
  const credentials = (Array.isArray(deployment.credentials) ? deployment.credentials : [])
    .filter(isRecord)
    .filter((c) => typeof c.secret === 'string')
    .map((c) => ({ name: str(c.name) ?? '', secret: str(c.secret) ?? '', host: str(c.host) ?? '' }));
  const wd = isRecord(f.workerDefaults) ? f.workerDefaults : {};
  const auth = isRecord(wd.harness) && isRecord(wd.harness.auth) ? wd.harness.auth : {};
  const webhooks = [...tree.webhooks.entries()]
    .filter(([, d]) => typeof d.value.secretName === 'string')
    .map(([name, d]) => ({ name, secretName: d.value.secretName as string }));
  return {
    ...(credentials.length > 0 ? { credentials } : {}),
    ...(typeof auth.secretName === 'string' ? { harnessAuthSecretName: auth.secretName } : {}),
    ...(webhooks.length > 0 ? { webhooks } : {}),
  };
}

/** The destination-naming protected settings of `x-asf.deployment` (§7.1 rows 15, 19, 20, 25). */
function destinationsOf(f: Rec): CodeDestinations {
  const xa = isRecord(f['x-asf']) ? f['x-asf'] : {};
  return destinationsOfDeployment(xa.deployment);
}

function destinationsOfDeployment(deployment: unknown): CodeDestinations {
  const d = isRecord(deployment) ? deployment : {};
  const out: Record<string, unknown> = {};
  if (d.dump !== undefined) out.dump = d.dump;
  if (d.pages !== undefined) out.pages = d.pages;
  if (d.image !== undefined) out.image = d.image;
  if (d.openrouter !== undefined) out.openrouter = d.openrouter;
  return out as CodeDestinations;
}

/**
 * plan-ofs WP6b (review of #204): the trust checks of `load`, run again at start over the stored
 * `x-asf.deployment` (`factory_state.applied_settings.deployment`) against the `host.yaml` start
 * reads now: every destination inside `trust.*`, and no trust anchor in code. Errors only.
 */
export function settingsTrustProblems(deployment: unknown, trust: LoadHostView['trust']): FactoryDiagnostic[] {
  return errorsOf([
    ...checkHostTrust(destinationsOfDeployment(deployment), trust),
    ...checkTrustAnchorsInCode(deployment),
  ]);
}

/** `FactoryApi.load` (§9): every layer over one tree; problems instead of a throw on user input. */
export function loadFactory(i: LoadFactoryInput): FactoryLoadResult {
  const refused = (ds: readonly FactoryDiagnostic[]): FactoryLoadResult => ({
    ok: false,
    problems: errorsOf(ds).map(toSpecProblem),
  });
  // O1–O5 (A0 by `asf` strictness).
  const entries: Record<string, Uint8Array> = {};
  for (const [path, bytes] of i.files) entries[path] = bytes;
  const ofs = loadOfsTree(memoryTreeFs(entries), { strictness: 'asf', defaultHarnessType: 'claude-code' });
  const ofsErrors = errorsOf(ofs.diagnostics);
  if (ofsErrors.length > 0 || !ofs.tree?.factory) {
    const problems = ofsErrors.map(ofsProblem);
    if (problems.length === 0) {
      problems.push({
        file: `${OFS_TREE_PREFIX}factory.yaml`,
        line: null,
        rule: 'missing-resource-file',
        layer: 'parse',
        message: 'the tree has no factory.yaml',
        fix: 'add .factory/factory.yaml',
      });
    }
    return { ok: false, problems };
  }
  const tree = ofs.tree;
  const factory = ofs.tree.factory;
  const f = factory.value;
  const notices: SpecProblem[] = noticesOf(ofs.diagnostics).map(ofsProblem);

  // A1 + A2.
  const a12 = profileProblems(tree, factory);
  if (hasErrors(a12)) return refused(a12);

  // A3: lock, layout, pins, blueprint, vendored bytes.
  const lockBytes = i.files.get(LOCK_FILE);
  const lockText = lockBytes === undefined ? null : new TextDecoder().decode(lockBytes);
  let lock: FactoryLockV2 | null = null;
  if (lockText !== null) {
    const r = readLock(lockText);
    if (!r.ok) return refused(r.diagnostics);
    lock = r.lock;
  }
  const { pins, allow } = pinsOfFactory(f);
  const a3: FactoryDiagnostic[] = [];
  a3.push(
    ...checkLayout({ paths: [...i.files.keys()].sort(), lockListed: lock ? new Set(lockListed(lock).keys()) : null }),
  );
  if (lock) {
    a3.push(...lockAgrees(lock, pins));
    const fragments: BlueprintFragment[] = [];
    for (const alias of Object.keys(lock.packs)) {
      const bytes = i.files.get(vendoredBlueprint(alias));
      if (bytes === undefined) continue;
      const parsed = loadFragment(alias, new TextDecoder().decode(bytes));
      if (parsed) fragments.push(parsed);
    }
    a3.push(...checkBlueprint({ blueprint: f.blueprint, fragments }));
  }
  if (hasErrors(a3)) return refused(a3);
  let packs: VendoredPacks | null = null;
  if (lock) {
    const built = packFromVendored(i.files, lock);
    if (!built.ok) return refused(built.diagnostics);
    packs = built.value;
  }

  // A4 + A5.
  const effective = effectiveFromOfs(tree, {
    commit: i.commit,
    controlRepo: i.controlRepo,
    packs: lock
      ? {
          pack: lockedOf(lock, 'core') ?? null,
          ...(lockedOf(lock, 'security') ? { security: lockedOf(lock, 'security') } : {}),
          ...(lockedOf(lock, 'new-product') ? { newProduct: lockedOf(lock, 'new-product') } : {}),
          ...(lockedOf(lock, 'visual') ? { visual: lockedOf(lock, 'visual') } : {}),
          ...(packs ? { agentTools: packs.core.agents.implementer.tools ?? [] } : {}),
        }
      : { pack: null },
  });
  notices.push(...noticesOf(effective.notices).map(toSpecProblem));
  if (!effective.ok) {
    const problems = errorsOf(effective.problems).map(toSpecProblem);
    return {
      ok: false,
      problems:
        problems.length > 0
          ? problems
          : [toSpecProblem(diag('required-in-v0.1', 'factory.yaml', 'the tree could not be read', ''))],
    };
  }

  // The host checks (S23, S25).
  if (i.host) {
    const xa = isRecord(f['x-asf']) ? f['x-asf'] : {};
    const refs = secretRefsOf(f, tree);
    const host = [
      ...checkSecretBindings(refs, i.host.secrets),
      // plan-ofs WP7d (§7.7): the model secret unbound refuses; any other name is a notice.
      ...checkSecretsBound(refs, i.host.secrets),
      ...checkHostTrust(destinationsOf(f), i.host.trust),
      ...checkTrustAnchorsInCode(xa.deployment),
    ];
    if (hasErrors(host)) return refused(host);
    notices.push(...noticesOf(host).map(toSpecProblem));
  }

  const xa = isRecord(f['x-asf']) ? f['x-asf'] : {};
  const models = isRecord(xa.models) ? xa.models : {};
  const seat = isRecord(models.seat) ? models.seat : {};
  return {
    ok: true,
    loaded: {
      config: effective.config,
      settings: effective.settings,
      extraUsageOffConfirmedAt: str(seat.extraUsageOffConfirmedAt) ?? null,
      lock,
      lockText,
      packs,
      pins,
      allow,
      blueprint: f.blueprint,
      notices,
    },
  };
}

/** A vendored blueprint fragment, as `checkBlueprint` takes it (an unreadable one is left out, and
 * the blueprint then differs from the union, so A3 still refuses the tree). */
function loadFragment(pack: string, text: string): BlueprintFragment | null {
  const doc = parseYamlResource(vendoredBlueprint(pack), text, 'asf', []);
  return doc ? { pack, blueprint: doc.value } : null;
}
