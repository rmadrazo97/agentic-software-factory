// `factory install` for OFS trees (plan-ofs §8.2, §8.4, WP5), the pure half. The CLI reads
// `factory.yaml`, fetches each pinned pack at its ref with the person's own git (refusing symlinks
// and submodules through the legacy tree hash), and hands the fetched `ofs/` and `x-asf/` files here.
// This module checks the pins (`packs.allow`, tags or SHAs only), checks each pack's manifest and
// `provides` (a pack cannot govern: S3, the install half), maps its files to their vendored paths
// (§8.3), builds the blueprint union (§6.4) and lock v2, and plans the writes and deletes:
//
// - a vendored path that holds a file the old lock does not list is never overwritten
//   (`install-would-overwrite-local`), unless its bytes are already the vendored bytes;
// - a path the old lock lists that the new install does not vendor is deleted (§8.4 step 5);
// - nothing else is touched.
//
// Every check runs before anything is written: a refused plan writes nothing. `--frozen` uses the
// same plan and only compares (`frozenDifferences`).
import { ADD_ON_PACKS, isAddOnPack, isPackPath } from '@asf/api';
import { type Diagnostic, parseMarkdownResource, parseYamlResource, sha256 } from '@asf/ofs';
import { isPlainPackUrl, packUrlAllowed } from './allow.js';
import { type BlueprintFragment, blueprintUnion, checkBlueprint } from './blueprint.js';
import { diag, type FactoryDiagnostic } from './diagnostics.js';
import {
  type FactoryLockV2,
  formatLock,
  isTagRef,
  isVendoredShape,
  LOCK_FILE,
  lockListed,
  PINNED_REF,
} from './lock.js';
import type { VendoredLockPack } from './pack-from-vendored.js';
import { PACK_OFS_MANIFEST, vendoredPath } from './vendor.js';

/** One `x-asf.packs.<alias>` of `factory.yaml`. */
export interface PackPin {
  readonly alias: string;
  readonly git: string;
  readonly ref: string;
  readonly path?: string;
}

/** A pack fetched at its pin: the commit the ref names, the legacy content hash, and its OFS output. */
export interface FetchedPack {
  readonly pin: PackPin;
  readonly commit: string;
  /** `sha256:<hex>`, the legacy tree hash over the pack subtree (`LockedPack.contentHash`). */
  readonly contentHash: string;
  /** The pack's files under `ofs/` and `x-asf/`, pack-relative, as fetched. */
  readonly files: ReadonlyMap<string, Uint8Array>;
}

/** What install will do. Paths are relative to `.factory/`. */
export interface InstallPlan {
  readonly lock: FactoryLockV2;
  readonly lockText: string;
  /** The blueprint union to write into `factory.yaml` (§6.4). */
  readonly blueprint: Record<string, unknown>;
  readonly fragments: readonly BlueprintFragment[];
  /** Every vendored file and its bytes. */
  readonly vendored: ReadonlyMap<string, Uint8Array>;
  /** The files to write: new, or a lock-listed file whose bytes change. */
  readonly writes: ReadonlyMap<string, Uint8Array>;
  /** Lock-listed files the new install no longer vendors (§8.4 step 5). */
  readonly deletes: readonly string[];
}

export type PlanResult = { ok: true; plan: InstallPlan } | { ok: false; diagnostics: FactoryDiagnostic[] };

const FY = 'factory.yaml';
const FIX_GOVERN =
  'a pack ships workers, worker skills, pack skills, stage files, its blueprint fragment, the core kit and assets only, each listed in pack.ofs.yaml provides (§8.2)';
const FIX_PIN = 'pin a release tag vX.Y.Z or a full commit SHA; branches are refused';
const FIX_ALLOW = 'point the pack at an allowed source, or allow it with x-asf.policy.packs.allow';

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const enc = new TextEncoder();
const hashOf = (b: Uint8Array): string => `sha256:${sha256(b)}`;
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((x, i) => x === (b[i] as number));
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * The pins, before any fetch (§8.4 steps 1–2): `core` pinned; every alias a pack the service loads;
 * a plain https git URL that passes `packs.allow`; a release tag or full SHA (never a branch); and a
 * folder path of relative segments.
 */
export function checkPins(pins: readonly PackPin[], allow: readonly string[]): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  if (!pins.some((p) => p.alias === 'core')) {
    out.push(
      diag('lock-pack-pin', FY, 'x-asf.packs pins no core pack', 'add x-asf.packs.core with git and ref', {
        path: 'x-asf.packs',
      }),
    );
  }
  for (const p of pins) {
    const at = { path: `x-asf.packs.${p.alias}` };
    if (p.alias !== 'core' && !isAddOnPack(p.alias)) {
      out.push(
        diag(
          'lock-pack-pin',
          FY,
          `x-asf.packs.${p.alias}: the service loads core and the add-on packs ${ADD_ON_PACKS.join(', ')}`,
          'remove the other pack',
          at,
        ),
      );
      continue;
    }
    if (!isPlainPackUrl(p.git)) {
      out.push(diag('lock-pack-pin', FY, `x-asf.packs.${p.alias}.git is not a plain https URL`, FIX_ALLOW, at));
    } else if (!packUrlAllowed(p.git, allow)) {
      out.push(
        diag(
          'lock-pack-not-allowed',
          FY,
          `pack ${p.alias}'s git URL ${p.git} does not pass packs.allow`,
          FIX_ALLOW,
          at,
        ),
      );
    }
    if (!PINNED_REF.test(p.ref)) {
      out.push(
        diag(
          'lock-ref-not-pinned',
          FY,
          `x-asf.packs.${p.alias}.ref ${JSON.stringify(p.ref)} is not a tag vX.Y.Z or a full commit SHA`,
          FIX_PIN,
          at,
        ),
      );
    }
    if (p.path !== undefined && !isPackPath(p.path)) {
      out.push(
        diag(
          'lock-pack-pin',
          FY,
          `x-asf.packs.${p.alias}.path is not a folder of the repo (relative segments, no "." or "..")`,
          `set it to a folder such as packs/${p.alias}, or remove it for the repo root`,
          at,
        ),
      );
    }
  }
  return out;
}

/** A `provides.assets` glob (`templates/**`, or an exact path) against an asset path. */
function assetCovered(globs: readonly string[], asset: string): boolean {
  return globs.some((g) => (g.endsWith('/**') ? asset.startsWith(g.slice(0, -2)) : g === asset));
}

interface Manifest {
  workers: string[];
  stages: string[];
  skills: string[];
  blueprint: boolean;
  kit: string[];
  assets: string[];
}

/** `ofs/pack.ofs.yaml`: name = alias, requires OFS 0.1 and profile 1, version = the tag's. */
function readManifest(pack: FetchedPack, out: FactoryDiagnostic[]): Manifest | null {
  const { alias, ref } = pack.pin;
  const file = `${alias}:${PACK_OFS_MANIFEST}`;
  const fix = 'the pack must ship ofs/pack.ofs.yaml as `build:ofs` writes it (§8.2)';
  const raw = pack.files.get(PACK_OFS_MANIFEST);
  if (!raw) {
    out.push(diag('lock-pack-manifest', file, `pack ${alias} at ${ref} has no ${PACK_OFS_MANIFEST}`, fix));
    return null;
  }
  const ds: Diagnostic[] = [];
  const doc = parseYamlResource(PACK_OFS_MANIFEST, new TextDecoder().decode(raw), 'asf', ds);
  if (!doc) {
    out.push(diag('lock-pack-manifest', file, `pack ${alias}'s manifest does not read: ${ds[0]?.message ?? ''}`, fix));
    return null;
  }
  const m = doc.value;
  const problems: string[] = [];
  if (m.name !== alias) problems.push(`its name is ${JSON.stringify(m.name)}, not ${alias}`);
  const req = isRecord(m.requires) ? m.requires : {};
  if (req.ofs !== '0.1' || req.asfProfile !== 1) problems.push('it does not require ofs "0.1" and asfProfile 1');
  if (typeof m.version !== 'string') problems.push('it has no version');
  else if (isTagRef(ref) && `v${m.version}` !== ref) problems.push(`its version ${m.version} is not the tag ${ref}`);
  const p = isRecord(m.provides) ? m.provides : null;
  if (!p) problems.push('it has no provides');
  if (problems.length > 0) {
    out.push(diag('lock-pack-manifest', file, `pack ${alias}'s manifest: ${problems.join('; ')}`, fix));
    return null;
  }
  return {
    workers: strings(p?.workers),
    stages: strings(p?.stages),
    skills: strings(p?.skills),
    blueprint: p?.blueprint === true,
    kit: strings(p?.kit),
    assets: strings(p?.assets),
  };
}

/**
 * Why `pack` may not vendor `to` (S3 install half), or null when it may. `own` is the pack's own
 * workers: those whose `worker.md` it ships with `x-asf.pack` equal to its alias. The manifest's
 * `provides` must also cover the path, but it never makes a worker the pack's own.
 */
function governs(alias: string, m: Manifest, own: ReadonlySet<string>, to: string): string | null {
  const w = /^workers\/([^/]+)\/(worker\.md|skills\/([^/]+)\/.+)$/.exec(to);
  if (w) {
    const worker = w[1] as string;
    if (!own.has(worker))
      return `worker ${worker} is not one of its own workers (a worker.md with x-asf.pack: ${alias})`;
    if (!m.workers.includes(worker)) return `worker ${worker} is not in provides.workers`;
    const skill = w[3];
    if (skill !== undefined && !skill.startsWith(`${alias}-`))
      return `worker skill ${skill} is not named ${alias}-<name>`;
    return null;
  }
  const stage = /^stages\/([^/]+)\.md$/.exec(to)?.[1];
  if (stage !== undefined) return m.stages.includes(stage) ? null : `stage file ${stage} is not in provides.stages`;
  const skill = /^skills\/([^/]+)\/.+$/.exec(to)?.[1];
  if (skill !== undefined) {
    if (!skill.startsWith(`${alias}-`)) return `skill ${skill} is not named ${alias}-<name>`;
    return m.skills.includes(skill) ? null : `skill ${skill} is not in provides.skills`;
  }
  if (to === `x-asf/packs/${alias}/blueprint.yaml`) return m.blueprint ? null : 'provides.blueprint is not true';
  const kit = /^x-asf\/kit\/([^/]+)$/.exec(to)?.[1];
  if (kit !== undefined) {
    if (alias !== 'core') return 'only the core pack ships the kit';
    return m.kit.includes(kit) ? null : `kit file ${kit} is not in provides.kit`;
  }
  const assets = `x-asf/packs/${alias}/assets/`;
  if (to.startsWith(assets)) {
    return assetCovered(m.assets, to.slice(assets.length)) ? null : 'the asset is not in provides.assets';
  }
  return 'it is not a workers, stages, skills, kit or assets path';
}

/** A vendored path's segments: no folder that starts with a dot, and no `.git*` file. */
function hiddenSegment(to: string): boolean {
  const segs = to.split('/');
  const file = segs[segs.length - 1] as string;
  return segs.slice(0, -1).some((s) => s.startsWith('.')) || file.startsWith('.git');
}

/** Stage targets of an edge list (`to`): a string or `[{stage, when}]`. */
function edgeTargets(to: unknown): string[] | null {
  if (typeof to === 'string') return [to];
  if (!Array.isArray(to)) return null;
  const out: string[] = [];
  for (const e of to) {
    if (!isRecord(e) || typeof e.stage !== 'string') return null;
    out.push(e.stage);
  }
  return out;
}

/** The keys an add-on's entry stage may hold (§8.2): text for people, its worker, prompt and edges. */
const ADD_ON_STAGE_KEYS = ['displayName', 'description', 'inputs', 'outputs', 'worker', 'prompt', 'to', 'x-asf'];
/** The one stage file of another pack an add-on stage may name: core's scan rules (§6.4, §8.2). */
const SHARED_STAGE_FILES = ['stages/scan.md'];

/**
 * An add-on's fragment holds only disconnected entry stages staffed by its own workers (§8.2): no
 * root keys, no pipeline stage, no edge into or out of another pack's stage, no key beyond an entry
 * stage's, and a prompt file and `skill:` parts that are its own files (or core's `stages/scan.md`).
 */
function addOnFragmentProblems(
  own: ReadonlySet<string>,
  vendored: ReadonlyMap<string, Uint8Array>,
  fragment: unknown,
): string[] {
  if (!isRecord(fragment)) return ['the fragment is not a mapping'];
  const out: string[] = [];
  for (const k of Object.keys(fragment)) if (k !== 'stages') out.push(`it sets blueprint ${k}`);
  const stages = isRecord(fragment.stages) ? fragment.stages : {};
  const names = new Set(Object.keys(stages));
  for (const [name, stage] of Object.entries(stages)) {
    if (!isRecord(stage)) {
      out.push(`stage ${name} is not a mapping`);
      continue;
    }
    for (const k of Object.keys(stage)) if (!ADD_ON_STAGE_KEYS.includes(k)) out.push(`stage ${name} sets ${k}`);
    const worker = typeof stage.worker === 'string' ? stage.worker : null;
    if (worker === null || !own.has(worker)) {
      out.push(`stage ${name} is staffed by ${String(stage.worker)}, not one of its own workers`);
    }
    const file = isRecord(stage.prompt) && typeof stage.prompt.file === 'string' ? stage.prompt.file : null;
    if (file === null) out.push(`stage ${name} has no prompt file`);
    else if (!vendored.has(file) && !SHARED_STAGE_FILES.includes(file)) {
      out.push(`stage ${name}'s prompt file ${file} is not one of its own files`);
    }
    const x = stage['x-asf'];
    if (x !== undefined) {
      if (!isRecord(x)) out.push(`stage ${name}'s x-asf is not a mapping`);
      else {
        for (const k of Object.keys(x)) if (k !== 'compose') out.push(`stage ${name} sets x-asf.${k}`);
        for (const part of Array.isArray(x.compose) ? x.compose : []) {
          if (typeof part !== 'string' || !part.startsWith('skill:')) continue;
          const s = part.slice('skill:'.length);
          const mine =
            vendored.has(`skills/${s}/SKILL.md`) ||
            (worker !== null && vendored.has(`workers/${worker}/skills/${s}/SKILL.md`));
          if (!mine) out.push(`stage ${name}'s ${part} is not one of its own skills`);
        }
      }
    }
    const to = edgeTargets(stage.to);
    if (to === null) out.push(`stage ${name} has no edge list`);
    else for (const t of to) if (t !== 'end' && !names.has(t)) out.push(`stage ${name} leads into ${t}`);
  }
  return out;
}

interface Checked {
  vendored: Map<string, Uint8Array>;
  fragment: BlueprintFragment | null;
  own: Set<string>;
  manifest: Manifest;
}

/** One pack's vendored files and fragment, or why it may not be installed. */
function vendorChecked(pack: FetchedPack, out: FactoryDiagnostic[]): Checked | null {
  const { alias } = pack.pin;
  const before = out.length;
  const m = readManifest(pack, out);
  if (!m) return null;
  const govern = (what: string, why: string) =>
    out.push(diag('pack-cannot-govern', `${alias}:${what}`, `pack ${alias} may not ship ${what}: ${why}`, FIX_GOVERN));
  // Its own workers: a worker.md it ships that names it (`x-asf.pack`). The manifest decides nothing here.
  const own = new Set<string>();
  for (const [rel, bytes] of pack.files) {
    const w = /^ofs\/workers\/([^/]+)\/worker\.md$/.exec(rel)?.[1];
    if (w === undefined) continue;
    const doc = parseMarkdownResource(rel, new TextDecoder().decode(bytes), 'asf', []);
    const x = doc && isRecord(doc.value['x-asf']) ? doc.value['x-asf'] : null;
    if (x?.pack === alias) own.add(w);
    else govern(rel, `its x-asf.pack is ${JSON.stringify(x?.pack)}, not ${alias}`);
  }
  const vendored = new Map<string, Uint8Array>();
  for (const [rel, bytes] of [...pack.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (rel === PACK_OFS_MANIFEST) continue;
    const to = vendoredPath(alias, rel);
    if (to === null) {
      govern(rel, 'it maps to no vendored path (§8.3)');
      continue;
    }
    const why =
      governs(alias, m, own, to) ??
      (isVendoredShape(alias, to) ? null : 'it maps to no vendored path (§8.3)') ??
      (hiddenSegment(to) ? 'a folder starting with a dot, or a .git file' : null);
    if (why) govern(rel, why);
    else vendored.set(to, bytes);
  }
  let fragment: BlueprintFragment | null = null;
  const bp = vendored.get(`x-asf/packs/${alias}/blueprint.yaml`);
  if (m.blueprint && !bp) govern('ofs/blueprint.yaml', 'provides.blueprint is true and the pack ships none');
  if (bp) {
    const ds: Diagnostic[] = [];
    const doc = parseYamlResource('ofs/blueprint.yaml', new TextDecoder().decode(bp), 'asf', ds);
    if (!doc) {
      out.push(
        diag(
          'lock-pack-manifest',
          `${alias}:ofs/blueprint.yaml`,
          `pack ${alias}'s blueprint fragment does not read: ${ds[0]?.message ?? ''}`,
          FIX_GOVERN,
        ),
      );
    } else {
      if (alias !== 'core') {
        for (const why of addOnFragmentProblems(own, vendored, doc.value)) govern('ofs/blueprint.yaml', why);
      }
      fragment = { pack: alias, blueprint: doc.value };
    }
  }
  return out.length > before ? null : { vendored, fragment, own, manifest: m };
}

/** A path as a case-insensitive file system and NFC normalisation see it. */
const folded = (p: string): string => p.normalize('NFC').toLowerCase();

/** The packs whose skill names are reserved (`skills/<pack>-*`, §6.10 `reserved-skill-prefix`). */
const PACK_ALIASES: readonly string[] = ['core', ...ADD_ON_PACKS];
const reservedSkill = (p: string): string | undefined => {
  const dir = /^skills\/([^/]+)\//.exec(p)?.[1];
  return dir === undefined ? undefined : PACK_ALIASES.find((a) => dir.startsWith(`${a}-`));
};

/** The plan of `factory install --update` (and the target `--frozen` compares against). */
export function planInstall(i: {
  readonly pins: readonly PackPin[];
  readonly allow: readonly string[];
  readonly fetched: readonly FetchedPack[];
  /** The lock on disk, already read; null when there is none (or `--no-lock` wrote none). */
  readonly oldLock: FactoryLockV2 | null;
  /** Every file under `.factory/` now, by relative path. */
  readonly existing: ReadonlyMap<string, Uint8Array>;
  /**
   * `--frozen`: the plan is only compared, never written, so a person's change is a difference to
   * report (`frozenDifferences`), not a write to refuse.
   */
  readonly frozen?: boolean;
}): PlanResult {
  const out = checkPins(i.pins, i.allow);
  if (out.length > 0) return { ok: false, diagnostics: out };
  const order = (a: string) => ['core', ...ADD_ON_PACKS].indexOf(a);
  const fetched = [...i.fetched].sort((a, b) => order(a.pin.alias) - order(b.pin.alias));
  const vendored = new Map<string, Uint8Array>();
  const from = new Map<string, string>();
  const foldedFrom = new Map<string, string>();
  const fragments: BlueprintFragment[] = [];
  const packs: Record<string, VendoredLockPack> = {};
  /** Worker and stage names, by the pack that provides them: one pack each. */
  const workerOf = new Map<string, string>();
  const stageOf = new Map<string, string>();
  const govern = (file: string, message: string) => out.push(diag('pack-cannot-govern', file, message, FIX_GOVERN));
  for (const pack of fetched) {
    const r = vendorChecked(pack, out);
    if (!r) continue;
    const { alias, git, ref, path } = pack.pin;
    for (const w of new Set([...r.own, ...r.manifest.workers])) {
      const other = workerOf.get(w);
      if (other !== undefined) govern(`workers/${w}`, `packs ${other} and ${alias} both provide worker ${w}`);
      else workerOf.set(w, alias);
    }
    const fragStages =
      isRecord(r.fragment?.blueprint) && isRecord(r.fragment.blueprint.stages)
        ? Object.keys(r.fragment.blueprint.stages)
        : [];
    for (const st of new Set([...r.manifest.stages, ...fragStages])) {
      const other = stageOf.get(st);
      if (other !== undefined) govern(`stages/${st}`, `packs ${other} and ${alias} both provide stage ${st}`);
      else stageOf.set(st, alias);
    }
    const files: Record<string, string> = {};
    for (const [to, bytes] of r.vendored) {
      const other = from.get(to);
      if (other !== undefined) {
        govern(to, `packs ${other} and ${alias} both vendor ${to}: a pack holds only its own files`);
        continue;
      }
      const twin = foldedFrom.get(folded(to));
      if (twin !== undefined) {
        out.push(
          diag(
            'case-duplicate',
            to,
            `${to} and ${twin} are the same path on a case-insensitive file system`,
            FIX_GOVERN,
          ),
        );
        continue;
      }
      from.set(to, alias);
      foldedFrom.set(folded(to), to);
      vendored.set(to, bytes);
      files[to] = hashOf(bytes);
    }
    if (r.fragment) fragments.push(r.fragment);
    packs[alias] = {
      git,
      ref,
      ...(path === undefined ? {} : { path }),
      commit: pack.commit,
      contentHash: pack.contentHash,
      files,
    };
  }
  if (out.length > 0) return { ok: false, diagnostics: out };
  const union = blueprintUnion(fragments);
  if (!union.blueprint) return { ok: false, diagnostics: union.diagnostics };
  const lock = { lockVersion: 2, packs } as unknown as FactoryLockV2;

  // Writes and deletes (§8.4 step 5). Install replaces or removes only what it wrote: a file the old
  // lock lists AND whose bytes are still the ones it lists. Anything else is a person's file.
  const listed = lockListed(i.oldLock);
  const oldHash = new Map<string, string>();
  for (const e of Object.values((i.oldLock?.packs ?? {}) as Readonly<Record<string, VendoredLockPack | undefined>>)) {
    for (const [f, h] of Object.entries(e?.files ?? {})) oldHash.set(f, h);
  }
  const untouched = (p: string, now: Uint8Array) => listed.has(p) && oldHash.get(p) === hashOf(now);
  const local = (p: string, why: string) =>
    i.frozen ||
    out.push(
      diag(
        'install-would-overwrite-local',
        p,
        `${p} ${why}`,
        'move or delete the local file (or restore the vendored one), then run `factory install --update` again',
      ),
    );
  const existingFolded = new Map([...i.existing.keys()].map((p) => [folded(p), p]));
  const writes = new Map<string, Uint8Array>();
  for (const [to, bytes] of vendored) {
    const twin = existingFolded.get(folded(to));
    if (twin !== undefined && twin !== to) {
      out.push(
        diag('case-duplicate', to, `${to} would collide with ${twin} on a case-insensitive file system`, FIX_GOVERN),
      );
      continue;
    }
    const now = i.existing.get(to);
    if (now !== undefined && sameBytes(now, bytes)) continue;
    if (now !== undefined && !untouched(to, now)) {
      local(
        to,
        listed.has(to)
          ? `was changed since install wrote it (its bytes differ from factory.lock), and pack ${from.get(to)} vendors a new one`
          : `is a local file (not in factory.lock) and pack ${from.get(to)} vendors a different one there`,
      );
      continue;
    }
    writes.set(to, bytes);
  }
  const deletes: string[] = [];
  for (const p of [...listed.keys()].sort()) {
    const now = i.existing.get(p);
    if (vendored.has(p) || now === undefined) continue;
    if (untouched(p, now) || i.frozen) deletes.push(p);
    else
      local(p, 'was changed since install wrote it (its bytes differ from factory.lock); install will not delete it');
  }
  // A local skill may not take a pack's name (`skills/<pack>-*`): only a pack's lock entry holds one.
  for (const p of [...i.existing.keys()].sort()) {
    const a = reservedSkill(p);
    if (i.frozen || a === undefined || vendored.has(p) || deletes.includes(p) || listed.has(p)) continue;
    out.push(
      diag(
        'reserved-skill-prefix',
        p,
        `${p} is a local skill named like pack ${a}'s skills (${a}-*)`,
        'rename the local skill folder; skills/<pack>-* is reserved for vendored pack skills',
      ),
    );
  }
  if (out.length > 0) return { ok: false, diagnostics: out };
  return {
    ok: true,
    plan: { lock, lockText: formatLock(lock), blueprint: union.blueprint, fragments, vendored, writes, deletes },
  };
}

/**
 * Whether `factory.yaml`'s `blueprint` is already exactly the union install writes (key order and
 * inert text included). `--update` rewrites it when not, and `--frozen` reports it: one comparison.
 */
export function blueprintIsInstalled(now: unknown, union: unknown): boolean {
  return JSON.stringify(now) === JSON.stringify(union);
}

/** Paths under these prefixes must all be lock-listed (§8.4 apply); `x-asf/onboarding/` is local. */
const VENDORED_ONLY = ['workers/', 'stages/', 'x-asf/'] as const;
const LOCAL_UNDER_X_ASF = /^x-asf\/onboarding\/[^/]+\/report\.md$/;

/**
 * `factory install --frozen` (§8.4): everything `--update` would change, as lines; empty when the
 * tree already is the install. The blueprint is compared as `--update` compares it (exactly), and
 * structurally too, so a real difference is named as apply names it (`blueprint-differs`).
 */
export function frozenDifferences(i: {
  readonly plan: InstallPlan;
  readonly existing: ReadonlyMap<string, Uint8Array>;
  /** The lock's text on disk; null when there is none. */
  readonly lockText: string | null;
  /** `factory.yaml`'s `blueprint` as parsed. */
  readonly blueprint: unknown;
}): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const fix = 'run `factory install --update` and merge the change in a pull request';
  const stale = (file: string, message: string) => out.push(diag('lock-stale', file, message, fix));
  if (i.lockText === null) stale(LOCK_FILE, 'there is no factory.lock');
  else if (i.lockText !== i.plan.lockText) stale(LOCK_FILE, 'factory.lock differs from the pinned packs');
  for (const [to, bytes] of i.plan.vendored) {
    const now = i.existing.get(to);
    if (now === undefined) stale(to, `${to} is missing`);
    else if (!sameBytes(now, bytes)) stale(to, `${to} differs from the pinned pack`);
  }
  for (const p of i.plan.deletes) stale(p, `${p} is vendored by no pinned pack`);
  for (const p of [...i.existing.keys()].sort()) {
    if (i.plan.vendored.has(p) || i.plan.deletes.includes(p) || LOCAL_UNDER_X_ASF.test(p)) continue;
    if (VENDORED_ONLY.some((v) => p.startsWith(v)) || reservedSkill(p) !== undefined) {
      stale(p, `${p} is not lock-listed; only skills/<name>/ (not a pack's name) may be local`);
    }
  }
  const structural = checkBlueprint({ blueprint: i.blueprint, fragments: i.plan.fragments });
  out.push(...structural);
  if (structural.length === 0 && !blueprintIsInstalled(i.blueprint, i.plan.blueprint)) {
    stale(FY, 'blueprint is not written as install writes it (order or text for people)');
  }
  return out;
}

/** The bytes of a text file, as install compares them. */
export const textBytes = (s: string): Uint8Array => enc.encode(s);
