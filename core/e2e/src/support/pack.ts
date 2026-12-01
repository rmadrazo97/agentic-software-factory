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

/** `.factory/factory.lock` for `core` (what `factory install --update` writes). */
export function lockText(core: LockedPack): string {
  return formatLock({ lockVersion: 1, packs: { core } });
}
