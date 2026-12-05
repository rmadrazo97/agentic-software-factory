// A test double of `@asf/spec`'s `readLock` and `treeHash`, written from their contract in
// `@asf/api` (`SpecApi`), for the `install` tests while the real ones may still be wave-A
// placeholders. `install.test.ts` runs the same cases against the real `spec` once it is built,
// so the two cannot drift unseen. Test code only.
import { createHash } from 'node:crypto';
import {
  type AddOnPack,
  type FactoryLock,
  isAddOnPack,
  isPackPath,
  type LockedPack,
  type PackTreeEntry,
  type SpecProblem,
} from '@asf/api';
import { parse } from 'yaml';
import type { SpecLock } from '../deps.js';

const GIT = /^https:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/;
const REF = /^(v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)|[0-9a-f]{40})$/;
const COMMIT = /^[0-9a-f]{40}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;

function bad(message: string): { ok: false; problems: SpecProblem[] } {
  return {
    ok: false,
    problems: [{ file: '.factory/factory.lock', line: null, rule: 'schema.lock', layer: 'schema', message, fix: '-' }],
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export const testSpecLock: SpecLock = {
  readLock(bytes) {
    if (bytes === null) return bad('no lock');
    let doc: unknown;
    try {
      doc = parse(bytes.toString('utf8'));
    } catch {
      return bad('not YAML');
    }
    if (!isRecord(doc) || doc.lockVersion !== 1 || !isRecord(doc.packs)) return bad('not a lock');
    const aliases = Object.keys(doc.packs);
    // P-L: core, and the add-on packs the service loads (each with its own entry).
    if (Object.keys(doc).length !== 2 || aliases[0] !== 'core' || aliases.some((a) => a !== 'core' && !isAddOnPack(a)))
      return bad('unknown keys');
    const entries: Record<string, LockedPack<'core' | AddOnPack>> = {};
    for (const alias of aliases) {
      const c = doc.packs[alias];
      // AU-11 (#4): `path` (a folder of the pack's repo) is optional.
      const keys = Object.keys(isRecord(c) ? c : {})
        .filter((k) => k !== 'path')
        .sort()
        .join();
      if (!isRecord(c) || keys !== 'commit,contentHash,git,ref') return bad(`bad ${alias}`);
      const { git, ref, commit, contentHash, path } = c;
      if (path !== undefined && (typeof path !== 'string' || !isPackPath(path))) return bad('path');
      if (typeof git !== 'string' || !GIT.test(git)) return bad('git');
      if (typeof ref !== 'string' || !REF.test(ref)) return bad('ref');
      if (typeof commit !== 'string' || !COMMIT.test(commit)) return bad('commit');
      if (typeof contentHash !== 'string' || !HASH.test(contentHash)) return bad('contentHash');
      entries[alias] = {
        alias: alias as 'core' | AddOnPack,
        git,
        ref,
        commit,
        contentHash,
        ...(typeof path === 'string' ? { path } : {}),
      };
    }
    const lock = { lockVersion: 1, packs: entries } as unknown as FactoryLock;
    return { ok: true, lock };
  },
  treeHash(entries: readonly PackTreeEntry[]) {
    const sorted = [...entries].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
    const text = sorted.map((e) => `${e.mode} ${e.path} ${e.blobSha}\n`).join('');
    return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
  },
};
