// The pack cache on disk (plan-v0.3 §6: files keyed by content hash, rebuilt from the forge). One
// JSON file per content hash and commit holds the tree listing and the files `loadPack` reads, so
// no pack path is ever used as a file name. The commit is part of the key: a lock pairing a known
// hash with another commit is fetched and checked, never served from here (invariant 24). A read
// is trusted only after it is verified again: the listing must hash to the key and every file must
// be the blob its entry names. Anything else is a miss.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PackTreeEntry, SpecApi } from '@asf/api';
import { isPackReadPath, OBJECT_ID, type PackTree } from './tree.js';

const CONTENT_HASH = /^sha256:([0-9a-f]{64})$/;

interface CacheFile {
  v: 1;
  contentHash: string;
  commit: string;
  entries: PackTreeEntry[];
  files: Record<string, string>;
}

/** git's object id of a blob: SHA-1 or SHA-256 (by the length of `like`) of `blob <len>\0<bytes>`. */
export function gitBlobId(content: Buffer, like: string): string {
  const algo = like.length === 64 ? 'sha256' : 'sha1';
  return createHash(algo).update(`blob ${content.length}\0`).update(content).digest('hex');
}

function isEntry(e: unknown): e is PackTreeEntry {
  if (typeof e !== 'object' || e === null) return false;
  const r = e as Record<string, unknown>;
  return typeof r.mode === 'string' && typeof r.path === 'string' && typeof r.blobSha === 'string';
}

export class DiskPackCache {
  constructor(
    private readonly dir: string,
    private readonly treeHash: SpecApi['treeHash'],
  ) {}

  private file(contentHash: string, commit: string): string | null {
    const m = CONTENT_HASH.exec(contentHash);
    return m && OBJECT_ID.test(commit) ? join(this.dir, `${m[1]}.${commit}.json`) : null;
  }

  /** The verified tree for `contentHash` at `commit`, or null (absent, unreadable or not matching). */
  async get(contentHash: string, commit: string): Promise<PackTree | null> {
    const path = this.file(contentHash, commit);
    if (!path) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      return null;
    }
    return this.verify(parsed, contentHash, commit);
  }

  private verify(parsed: unknown, contentHash: string, commit: string): PackTree | null {
    if (typeof parsed !== 'object' || parsed === null) return null;
    const c = parsed as Partial<CacheFile>;
    if (
      c.v !== 1 ||
      c.contentHash !== contentHash ||
      c.commit !== commit ||
      !Array.isArray(c.entries) ||
      !c.entries.every(isEntry)
    ) {
      return null;
    }
    if (typeof c.files !== 'object' || c.files === null) return null;
    let hash: string;
    try {
      hash = this.treeHash(c.entries);
    } catch {
      return null;
    }
    if (hash !== contentHash) return null;
    const byPath = new Map(c.entries.map((e) => [e.path, e]));
    const want = c.entries.filter((e) => isPackReadPath(e.path));
    const names = Object.keys(c.files);
    if (names.length !== want.length) return null;
    const files = new Map<string, Buffer>();
    for (const name of names) {
      const entry = byPath.get(name);
      const b64 = c.files[name];
      if (!entry || !isPackReadPath(name) || typeof b64 !== 'string') return null;
      const content = Buffer.from(b64, 'base64');
      if (gitBlobId(content, entry.blobSha) !== entry.blobSha) return null;
      files.set(name, content);
    }
    return { entries: c.entries.map(({ mode, path, blobSha }) => ({ mode, path, blobSha })), files };
  }

  /** Writes the tree under `contentHash` and `commit` (a temp file, then a rename). Best effort. */
  async put(contentHash: string, commit: string, tree: PackTree): Promise<boolean> {
    const path = this.file(contentHash, commit);
    if (!path) return false;
    const body: CacheFile = {
      v: 1,
      contentHash,
      commit,
      entries: [...tree.entries],
      files: Object.fromEntries([...tree.files].map(([p, b]) => [p, b.toString('base64')])),
    };
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await writeFile(tmp, JSON.stringify(body), { mode: 0o600 });
      await rename(tmp, path);
      return true;
    } catch {
      return false;
    }
  }
}
