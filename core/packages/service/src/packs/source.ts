// `PackSource` (plan-v0.3 §3.5, invariant 24): the pack that runs is the locked one. In order:
// the URL passes `packs.allow` (`not-allowed`), the mirror holds exactly the locked commit
// (`fetch`; #4: fetched by that commit, else through its tag, so no branch has to reach it), its
// tree hashes to the lock's content hash (`hash`), and `loadPack` builds a `CorePack` from the
// files (`invalid`). Only then is it cached, in memory and on disk, by hash and commit.
// A refusal caches nothing; the caller logs `pack.refused` and keeps the last valid version.
import {
  type AddOnPack,
  type AddOnPackContents,
  type CorePack,
  type LockedPack,
  OFFICIAL_PACK_PREFIX,
  type PackOrigin,
  type SpecApi,
} from '@asf/api';
import type { Forge } from '@asf/seams';
import { PackRefused, type PackSource } from '../context.js';
import { packAllowed, packRepo } from './allow.js';
import { DiskPackCache } from './cache.js';
import type { NewProductContents } from './new-product.js';
import { DEFAULT_PACK_TREE_LIMITS, OBJECT_ID, type PackTree, type PackTreeLimits, readPackTree } from './tree.js';

const CONTENT_HASH = /^sha256:[0-9a-f]{64}$/;
/** A release tag, as `factory install` locks one (`PACK_TAG` there); any other `ref` is a commit. */
const PACK_TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/**
 * `loadPack` (spec, V3-2): a `CorePack` from the pack's files only (`PACK_READ_PATHS`), reading
 * text and never importing, building or executing anything. Throws to refuse. The pack it returns
 * must carry `origin` as its `source`.
 */
export type PackLoader = (i: { files: ReadonlyMap<string, Buffer>; origin: PackOrigin }) => CorePack;

export interface PackSourceOptions {
  /** #4: `mirrorCommit`, so the locked commit is fetched itself, not only what branches reach. */
  forge: Pick<Forge, 'mirrorCommit'> & Partial<Pick<Forge, 'resolveTag'>>;
  /** `SpecApi.treeHash`: the same function `factory install` uses. */
  treeHash: SpecApi['treeHash'];
  loadPack: PackLoader;
  /**
   * v0.8 agentic defence (VS-6): `loadAddOnPack` (spec) for the `security` alias. Absent: the
   * add-on never loads (`loadSecurity` refuses `invalid`).
   */
  loadAddOn?: (i: { files: ReadonlyMap<string, Buffer>; lock: LockedPack<'security'> }) => AddOnPackContents;
  /**
   * v1.x NPR (wave 3 wiring): the `new-product` pack's reader (`loadAddOnPack` for the skill, then
   * `newProductSkillFiles`). Absent: `loadNewProduct` refuses `invalid`.
   */
  loadNewProductPack?: (i: {
    files: ReadonlyMap<string, Buffer>;
    lock: LockedPack<'new-product'>;
  }) => NewProductContents;
  /** AU-19: `loadAddOnPack` (spec) for the `visual` alias. Absent: `loadVisual` refuses `invalid`. */
  loadVisualPack?: (i: { files: ReadonlyMap<string, Buffer>; lock: LockedPack<'visual'> }) => AddOnPackContents;
  /**
   * `packs.allow` of the configuration the lock was read with (`EffectivePolicy.packsAllow`), when
   * `load` is not given one. Absent or undefined: the built-in default `[OFFICIAL_PACK_PREFIX]`.
   */
  packsAllow?: () => readonly string[] | undefined;
  /** `ServiceConfig.packCacheDir`: the on-disk cache. Absent: memory only. */
  cacheDir?: string;
  limits?: Partial<PackTreeLimits>;
  /** Loaded packs kept in memory (default 8). */
  memoryEntries?: number;
}

export class LockedPackSource implements PackSource {
  private readonly memory = new Map<string, CorePack>();
  private readonly inFlight = new Map<string, Promise<CorePack>>();
  private readonly disk: DiskPackCache | null;
  private readonly limits: PackTreeLimits;
  private readonly memoryEntries: number;

  constructor(private readonly o: PackSourceOptions) {
    this.disk = o.cacheDir ? new DiskPackCache(o.cacheDir, o.treeHash) : null;
    this.limits = { ...DEFAULT_PACK_TREE_LIMITS, ...o.limits };
    this.memoryEntries = Math.max(1, o.memoryEntries ?? 8);
  }

  /**
   * Loads the locked pack. `allow` is the `packs.allow` of the configuration being applied; the
   * allow check runs on every call, before any cache.
   */
  async load(l: LockedPack, allow?: readonly string[]): Promise<CorePack> {
    const prefixes = allow ?? this.o.packsAllow?.() ?? [OFFICIAL_PACK_PREFIX];
    if (!packAllowed(l.git, prefixes)) throw new PackRefused('not-allowed');
    if (!OBJECT_ID.test(l.commit)) throw new PackRefused('fetch');
    if (!CONTENT_HASH.test(l.contentHash)) throw new PackRefused('hash');

    const key = `${l.git}\n${l.commit}\n${l.contentHash}`;
    const vendored = this.vendoredOf<CorePack>('core', key);
    if (vendored) return vendored;
    const hit = this.memory.get(key);
    if (hit) return hit;
    this.refuseAfterOfs();
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const p = this.fetchAndLoad(l).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    const pack = await p;
    this.remember(key, pack);
    return pack;
  }

  private readonly addOns = new Map<string, AddOnPackContents>();

  /** v0.8 agentic defence (VS-6): the pinned security pack, checked as the core pack is. */
  async loadSecurity(l: LockedPack<'security'>, allow?: readonly string[]): Promise<AddOnPackContents> {
    const prefixes = allow ?? this.o.packsAllow?.() ?? [OFFICIAL_PACK_PREFIX];
    if (!packAllowed(l.git, prefixes)) throw new PackRefused('not-allowed');
    if (!OBJECT_ID.test(l.commit)) throw new PackRefused('fetch');
    if (!CONTENT_HASH.test(l.contentHash)) throw new PackRefused('hash');
    const key = `${l.git}\n${l.commit}\n${l.contentHash}`;
    const vendored = this.vendoredOf<AddOnPackContents>('security', key);
    if (vendored) return vendored;
    const hit = this.addOns.get(key);
    if (hit) return hit;
    this.refuseAfterOfs();
    const tree = await this.fetchTree(l as unknown as LockedPack);
    if (!this.o.loadAddOn) throw new PackRefused('invalid');
    let pack: AddOnPackContents;
    try {
      pack = this.o.loadAddOn({ files: tree.files, lock: l });
    } catch {
      throw new PackRefused('invalid');
    }
    this.addOns.set(key, pack);
    while (this.addOns.size > this.memoryEntries) {
      const oldest = this.addOns.keys().next().value;
      if (oldest === undefined) break;
      this.addOns.delete(oldest);
    }
    return pack;
  }

  loadedSecurity(l: LockedPack<'security'>): AddOnPackContents | null {
    const key = `${l.git}\n${l.commit}\n${l.contentHash}`;
    return this.vendoredOf<AddOnPackContents>('security', key) ?? this.addOns.get(key) ?? null;
  }

  private readonly newProducts = new Map<string, NewProductContents>();

  /** v1.x NPR (wave 3 wiring): the pinned new-product pack, checked as the core pack is. */
  async loadNewProduct(l: LockedPack<'new-product'>, allow?: readonly string[]): Promise<NewProductContents> {
    const prefixes = allow ?? this.o.packsAllow?.() ?? [OFFICIAL_PACK_PREFIX];
    if (!packAllowed(l.git, prefixes)) throw new PackRefused('not-allowed');
    if (!OBJECT_ID.test(l.commit)) throw new PackRefused('fetch');
    if (!CONTENT_HASH.test(l.contentHash)) throw new PackRefused('hash');
    const key = `${l.git}\n${l.commit}\n${l.contentHash}`;
    const vendored = this.vendoredOf<NewProductContents>('new-product', key);
    if (vendored) return vendored;
    const hit = this.newProducts.get(key);
    if (hit) return hit;
    this.refuseAfterOfs();
    const tree = await this.fetchTree(l as unknown as LockedPack);
    if (!this.o.loadNewProductPack) throw new PackRefused('invalid');
    let pack: NewProductContents;
    try {
      pack = this.o.loadNewProductPack({ files: tree.files, lock: l });
    } catch {
      throw new PackRefused('invalid');
    }
    this.newProducts.set(key, pack);
    while (this.newProducts.size > this.memoryEntries) {
      const oldest = this.newProducts.keys().next().value;
      if (oldest === undefined) break;
      this.newProducts.delete(oldest);
    }
    return pack;
  }

  // ---- AU-19 ----
  private readonly visuals = new Map<string, AddOnPackContents>();

  /** AU-19: the pinned visual pack, checked as the core pack is (allow, commit, tree hash, its text). */
  async loadVisual(l: LockedPack<'visual'>, allow?: readonly string[]): Promise<AddOnPackContents> {
    const prefixes = allow ?? this.o.packsAllow?.() ?? [OFFICIAL_PACK_PREFIX];
    if (!packAllowed(l.git, prefixes)) throw new PackRefused('not-allowed');
    if (!OBJECT_ID.test(l.commit)) throw new PackRefused('fetch');
    if (!CONTENT_HASH.test(l.contentHash)) throw new PackRefused('hash');
    const key = `${l.git}\n${l.commit}\n${l.contentHash}`;
    const vendored = this.vendoredOf<AddOnPackContents>('visual', key);
    if (vendored) return vendored;
    const hit = this.visuals.get(key);
    if (hit) return hit;
    this.refuseAfterOfs();
    const tree = await this.fetchTree(l as unknown as LockedPack);
    if (!this.o.loadVisualPack) throw new PackRefused('invalid');
    let pack: AddOnPackContents;
    try {
      pack = this.o.loadVisualPack({ files: tree.files, lock: l });
    } catch {
      throw new PackRefused('invalid');
    }
    this.visuals.set(key, pack);
    while (this.visuals.size > this.memoryEntries) {
      const oldest = this.visuals.keys().next().value;
      if (oldest === undefined) break;
      this.visuals.delete(oldest);
    }
    return pack;
  }
  // ---- end AU-19 ----

  // ---- plan-ofs WP6b (§8.1, §8.6) ----

  /**
   * The pack's built OFS output (`ofs/**`, `x-asf/**`, pack-relative) at the locked commit, for the
   * upstream re-verification: the same checks as `load` (allow, the commit itself, the tree hash
   * against the lock's content hash), and nothing is cached or loaded.
   */
  async ofsPackFiles(l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]): Promise<Map<string, Uint8Array>> {
    const prefixes = allow ?? this.o.packsAllow?.() ?? [OFFICIAL_PACK_PREFIX];
    if (!packAllowed(l.git, prefixes)) throw new PackRefused('not-allowed');
    if (!OBJECT_ID.test(l.commit)) throw new PackRefused('fetch');
    if (!CONTENT_HASH.test(l.contentHash)) throw new PackRefused('hash');
    const tree = await this.fetchTree(l as unknown as LockedPack, isOfsOutputPath);
    return new Map([...tree.files].map(([p, b]) => [p, new Uint8Array(b)]));
  }

  /**
   * The Skills & tools screen (`skills-catalogue/`): the pack's `skills/<name>/SKILL.md` files (what
   * `loadPack` and `loadAddOnPack` read as skills, pack-relative) at the locked commit, with the same
   * checks as `ofsPackFiles` (allow, the commit itself, the tree hash of the whole tree against the
   * lock). No other file is read. Shown only: nothing is loaded or cached here.
   */
  async packReadFiles(l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]): Promise<Map<string, Uint8Array>> {
    const prefixes = allow ?? this.o.packsAllow?.() ?? [OFFICIAL_PACK_PREFIX];
    if (!packAllowed(l.git, prefixes)) throw new PackRefused('not-allowed');
    if (!OBJECT_ID.test(l.commit)) throw new PackRefused('fetch');
    if (!CONTENT_HASH.test(l.contentHash)) throw new PackRefused('hash');
    const tree = await this.fetchTree(l as unknown as LockedPack, isSkillFilePath);
    return new Map([...tree.files].map(([p, b]) => [p, new Uint8Array(b)]));
  }

  /**
   * The Agents screen (`agents/`): the pack's kit parts and agent cards (`kit/*.md`, `agents/*.md`,
   * pack-relative) at the locked commit, with the same checks as `ofsPackFiles` (allow, the commit
   * itself, the tree hash of the whole tree against the lock). Shown only: nothing is loaded or cached.
   */
  async packTextFiles(l: LockedPack<'core' | AddOnPack>, allow?: readonly string[]): Promise<Map<string, Uint8Array>> {
    const prefixes = allow ?? this.o.packsAllow?.() ?? [OFFICIAL_PACK_PREFIX];
    if (!packAllowed(l.git, prefixes)) throw new PackRefused('not-allowed');
    if (!OBJECT_ID.test(l.commit)) throw new PackRefused('fetch');
    if (!CONTENT_HASH.test(l.contentHash)) throw new PackRefused('hash');
    const tree = await this.fetchTree(l as unknown as LockedPack, isKitOrCardFilePath);
    return new Map([...tree.files].map(([p, b]) => [p, new Uint8Array(b)]));
  }

  /**
   * plan-ofs WP6b (§8.6): an OFS apply's packs, built from the vendored files by `packFromVendored`
   * after the upstream re-verification passed, become what `load` and the add-on loaders return for
   * the same lock entry (git, commit, content hash). Nothing is fetched or written to disk.
   */
  adoptVendored(v: {
    core?: { lock: LockedPack; pack: CorePack };
    security?: { lock: LockedPack<'security'>; pack: AddOnPackContents };
    visual?: { lock: LockedPack<'visual'>; pack: AddOnPackContents };
    newProduct?: { lock: LockedPack<'new-product'>; contents: NewProductContents };
  }): void {
    const key = (l: { git: string; commit: string; contentHash: string }) => `${l.git}\n${l.commit}\n${l.contentHash}`;
    this.ofsAdopted = true;
    if (v.core) this.keepVendored('core', key(v.core.lock), v.core.pack);
    if (v.security) this.keepVendored('security', key(v.security.lock), v.security.pack);
    if (v.visual) this.keepVendored('visual', key(v.visual.lock), v.visual.pack);
    if (v.newProduct) this.keepVendored('new-product', key(v.newProduct.lock), v.newProduct.contents);
  }

  /**
   * §8.1: the commit the lock's `ref` names upstream now. A SHA ref is itself; a release tag is
   * asked of the forge (`resolveTag`), never taken from the lock. Anything else refuses.
   */
  async resolveRef(l: LockedPack<'core' | AddOnPack>): Promise<string> {
    if (OBJECT_ID.test(l.ref)) return l.ref;
    if (!PACK_TAG.test(l.ref) || !this.o.forge.resolveTag) throw new PackRefused('fetch');
    const repo = packRepo(l.git);
    if (!repo) throw new PackRefused('not-allowed');
    try {
      return await this.o.forge.resolveTag(repo, l.ref);
    } catch {
      throw new PackRefused('fetch');
    }
  }

  // Packs built from vendored files, kept apart from the evicting caches (§8.6). Once an OFS tree
  // has applied, a pack that is in neither is refused, never rebuilt from the pack's legacy files.
  private readonly vendored = new Map<string, unknown>();
  private ofsAdopted = false;
  private static readonly VENDORED_ENTRIES = 64;

  private keepVendored(kind: string, key: string, pack: unknown): void {
    const k = `${kind}\n${key}`;
    this.vendored.delete(k);
    this.vendored.set(k, pack);
    while (this.vendored.size > LockedPackSource.VENDORED_ENTRIES) {
      const oldest = this.vendored.keys().next().value;
      if (oldest === undefined) break;
      this.vendored.delete(oldest);
    }
  }

  private vendoredOf<T>(kind: string, key: string): T | undefined {
    return this.vendored.get(`${kind}\n${key}`) as T | undefined;
  }

  private refuseAfterOfs(): void {
    if (this.ofsAdopted) throw new PackRefused('fetch');
  }

  private remember(key: string, pack: CorePack): void {
    this.memory.delete(key);
    this.memory.set(key, pack);
    while (this.memory.size > this.memoryEntries) {
      const oldest = this.memory.keys().next().value;
      if (oldest === undefined) break;
      this.memory.delete(oldest);
    }
  }

  private async fetchAndLoad(l: LockedPack): Promise<CorePack> {
    const origin: PackOrigin = { commit: l.commit, contentHash: l.contentHash };
    const cached = (await this.disk?.get(l.contentHash, l.commit)) ?? null;
    const tree = cached ?? (await this.fetchTree(l));
    const pack = this.build(tree, origin);
    if (!cached) await this.disk?.put(l.contentHash, l.commit, tree);
    return pack;
  }

  private async fetchTree(l: LockedPack, readPath?: (path: string) => boolean): Promise<PackTree> {
    const repo = packRepo(l.git);
    if (!repo) throw new PackRefused('not-allowed');
    let gitDir: string;
    try {
      // #4: the locked commit itself (by SHA, or through its tag when the forge refuses a SHA), so
      // a commit no branch reaches still loads. The tag only helps the fetch: what is read below is
      // `l.commit`, and its tree must hash to the lock.
      ({ gitDir } = await this.o.forge.mirrorCommit(repo, l.commit, PACK_TAG.test(l.ref) ? { tag: l.ref } : {}));
    } catch {
      throw new PackRefused('fetch');
    }
    const tree =
      readPath === undefined
        ? await readPackTree(gitDir, l.commit, this.limits, l.path) // AU-11: `path` pins a subtree
        : await readPackTree(gitDir, l.commit, this.limits, l.path, readPath);
    let hash: string;
    try {
      hash = this.o.treeHash(tree.entries);
    } catch {
      throw new PackRefused('hash');
    }
    if (hash !== l.contentHash) throw new PackRefused('hash');
    return tree;
  }

  private build(tree: PackTree, origin: PackOrigin): CorePack {
    let pack: CorePack;
    try {
      pack = this.o.loadPack({ files: tree.files, origin });
    } catch {
      throw new PackRefused('invalid');
    }
    // The pack that runs names the locked commit and hash, or it is not the locked one.
    if (pack.source?.commit !== origin.commit || pack.source.contentHash !== origin.contentHash) {
      throw new PackRefused('invalid');
    }
    return pack;
  }
}

/**
 * The Agents read's pack files (legacy tree): the kit parts `kit/<part>.md` and the agent cards
 * `agents/<name>.md`, what `loadPack` and `loadAddOnPack` compose a step's kit text from.
 */
export function isKitOrCardFilePath(path: string): boolean {
  return /^(?:kit|agents)\/[^/]+\.md$/.test(path);
}

/** A pack's skill file, `skills/<name>/SKILL.md` (the Skills & tools read's only pack files). */
export function isSkillFilePath(path: string): boolean {
  return /^skills\/[^/]+\/SKILL\.md$/.test(path);
}

/** plan-ofs WP6b: a pack's built OFS output (§8.2), which install vendors and apply re-verifies. */
export function isOfsOutputPath(path: string): boolean {
  return (path.startsWith('ofs/') || path.startsWith('x-asf/')) && path.length > 'x-asf/'.length;
}

export function createPackSource(o: PackSourceOptions): LockedPackSource {
  return new LockedPackSource(o);
}
