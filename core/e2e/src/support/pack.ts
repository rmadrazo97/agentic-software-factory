// v0.3 §3.5: core as a pinned pack. The scenarios' factory pins `packs.core` to a pack repo the
// FakeForge serves, built from the real `packs/core` files the service would fetch (only what
// `loadPack` reads), and the control repo holds the matching `.factory/factory.lock`. Without
// both, every run fails start check `lock` (first start after v0.2).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LockedPack, PackTreeEntry, Repo } from '@asf/api';
import { git } from '@asf/seams';
import type { FakeForge } from '@asf/seams/fakes';
import { formatLock, spec } from '@asf/spec';

export const PACK_REPO: Repo = { owner: 'asf-packs', name: 'core' };
export const PACK_URL = `https://github.com/${PACK_REPO.owner}/${PACK_REPO.name}`;
export const PACK_TAG = 'v0.1.0';

/** The repo's `packs/core` folder (the pack's source). */
const PACK_DIR = fileURLToPath(new URL('../../../../packs/core/', import.meta.url));
/** What a published pack holds (V3-16: `git archive HEAD:packs/core pack.yaml agents skills kit`). */
const PUBLISHED = ['pack.yaml', 'agents', 'skills', 'kit'];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** The core pack's files, path → content, as published to the pack repo. */
export function corePackFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const top of PUBLISHED) {
    const abs = join(PACK_DIR, top);
    const paths = top.includes('.') ? [abs] : walk(abs);
    for (const p of paths) files[relative(PACK_DIR, p).split('\\').join('/')] = readFileSync(p, 'utf8');
  }
  return files;
}

/** The lock entry for `commit` of `repo`: its tree hashed as `factory install` and apply hash it. */
export async function lockFor(forge: FakeForge, repo: Repo, ref: string, commit: string): Promise<LockedPack> {
  const { gitDir } = await forge.mirror(repo);
  const out = (await git(['ls-tree', '-r', '-z', commit], { gitDir })).stdout;
  const entries: PackTreeEntry[] = out
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [meta = '', path = ''] = line.split('\t');
      const [mode = '', , blobSha = ''] = meta.split(' ');
      return { mode, path, blobSha };
    });
  return {
    alias: 'core',
    git: `https://github.com/${repo.owner}/${repo.name}`,
    ref,
    commit,
    contentHash: spec.treeHash(entries),
  };
}

/** Publishes the core pack (or `files`) at `PACK_TAG` and returns its lock entry. */
export async function publishPack(
  forge: FakeForge,
  files: Record<string, string> = corePackFiles(),
  repo: Repo = PACK_REPO,
  tag: string = PACK_TAG,
): Promise<LockedPack> {
  const { commit } = await forge.addPackRepo(repo, files, tag);
  return lockFor(forge, repo, tag, commit);
}

/** `.factory/factory.lock` for `core` (what `factory install --update` writes), and `security` when pinned. */
export function lockText(
  core: LockedPack,
  security?: LockedPack<'security'>,
  newProduct?: LockedPack<'new-product'>,
): string {
  return formatLock({
    lockVersion: 1,
    packs: { core, ...(security ? { security } : {}), ...(newProduct ? { 'new-product': newProduct } : {}) },
  });
}

// ---- v1.x NPR (wave 3 wiring): the new-product add-on pack, pinned beside core ----

export const NEW_PRODUCT_PACK_REPO: Repo = { owner: 'asf-packs', name: 'new-product' };
export const NEW_PRODUCT_PACK_URL = `https://github.com/${NEW_PRODUCT_PACK_REPO.owner}/${NEW_PRODUCT_PACK_REPO.name}`;
const NEW_PRODUCT_DIR = fileURLToPath(new URL('../../../../packs/new-product/', import.meta.url));

/** The new-product pack's files as published (`pack.yaml` and the skill folder). */
export function newProductPackFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const top of ['pack.yaml', 'skills']) {
    const abs = join(NEW_PRODUCT_DIR, top);
    const paths = top.includes('.') ? [abs] : walk(abs);
    for (const p of paths) files[relative(NEW_PRODUCT_DIR, p).split('\\').join('/')] = readFileSync(p, 'utf8');
  }
  return files;
}

/** Publishes the new-product pack (or `files`) at `PACK_TAG` and returns its lock entry. */
export async function publishNewProductPack(
  forge: FakeForge,
  files: Record<string, string> = newProductPackFiles(),
): Promise<LockedPack<'new-product'>> {
  const { commit } = await forge.addPackRepo(NEW_PRODUCT_PACK_REPO, files, PACK_TAG);
  const core = await lockFor(forge, NEW_PRODUCT_PACK_REPO, PACK_TAG, commit);
  return { ...core, alias: 'new-product' };
}

// ---- v0.8 agentic defence (VS-6): the security add-on pack, pinned beside core ----

export const SECURITY_PACK_REPO: Repo = { owner: 'asf-packs', name: 'security' };
export const SECURITY_PACK_URL = `https://github.com/${SECURITY_PACK_REPO.owner}/${SECURITY_PACK_REPO.name}`;
const SECURITY_DIR = fileURLToPath(new URL('../../../../packs/security/', import.meta.url));

/** The security pack's files as `loadAddOnPack` reads them (`pack.yaml`, `agents/`, `skills/`). */
export function securityPackFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const top of ['pack.yaml', 'agents', 'skills']) {
    const abs = join(SECURITY_DIR, top);
    const paths = top.includes('.') ? [abs] : walk(abs);
    for (const p of paths) files[relative(SECURITY_DIR, p).split('\\').join('/')] = readFileSync(p, 'utf8');
  }
  return files;
}

/** Publishes the security pack at `PACK_TAG` and returns its lock entry. */
export async function publishSecurityPack(forge: FakeForge): Promise<LockedPack<'security'>> {
  const { commit } = await forge.addPackRepo(SECURITY_PACK_REPO, securityPackFiles(), PACK_TAG);
  const core = await lockFor(forge, SECURITY_PACK_REPO, PACK_TAG, commit);
  return { ...core, alias: 'security' };
}

// ---- plan-ofs WP4: packs that also ship their OFS output (`ofs/`, `x-asf/`) ----

/** The packs that ship OFS output, and each one's folder. `visual` is not a workspace package. */
export const OFS_PACK_DIRS = {
  core: PACK_DIR,
  security: SECURITY_DIR,
  'new-product': NEW_PRODUCT_DIR,
  visual: fileURLToPath(new URL('../../../../packs/visual/', import.meta.url)),
} as const;
export type OfsPackAlias = keyof typeof OFS_PACK_DIRS;

/** What each pack published before WP4 (what `loadPack` / `loadAddOnPack` read). */
const LEGACY_PUBLISHED: Readonly<Record<OfsPackAlias, readonly string[]>> = {
  core: PUBLISHED,
  security: ['pack.yaml', 'agents', 'skills'],
  'new-product': ['pack.yaml', 'skills'],
  visual: ['pack.yaml', 'skills'],
};

/**
 * A pack's files as a tag from R1 ships them: the legacy files and the OFS output `build:ofs`
 * committed (`ofs/`, `x-asf/`). The existing scenarios keep publishing the legacy files only.
 */
export function ofsPackFiles(alias: OfsPackAlias): Record<string, string> {
  const dir = OFS_PACK_DIRS[alias];
  const files: Record<string, string> = {};
  for (const top of [...LEGACY_PUBLISHED[alias], 'ofs', 'x-asf']) {
    const abs = join(dir, top);
    let paths: string[];
    try {
      paths = top.includes('.') ? [abs] : walk(abs);
    } catch {
      continue; // a pack with no x-asf/ output
    }
    for (const p of paths) files[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8');
  }
  return files;
}
