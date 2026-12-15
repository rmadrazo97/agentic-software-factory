// `factory.lock` v2 (plan-ofs §8.3, WP5): where each pinned pack came from (`git`, `ref`, `path`,
// `commit`, the legacy `contentHash` over the pack subtree) and every file it vendored into
// `.factory/`, by path, with the sha256 of its bytes. `factory install` writes it; apply (WP6b) and
// `packFromVendored` (WP4) read it. Lock v1 is read only by the legacy path and `factory migrate`.
//
// The lock is input from a pull request, and install deletes the files it lists, so the reader is
// strict: one YAML mapping (O2, `asf` strictness), no unknown key, `core` pinned, a known alias for
// every add-on, a tag or full SHA for every ref, and every listed path a safe path of the vendored
// shape its pack can write (never `factory.yaml`, an automation, a runner, a webhook, a local skill
// outside `skills/`, another pack's `x-asf/packs/<other>/`). A path listed by two packs is refused.
import { ADD_ON_PACKS, isAddOnPack, isPackPath } from '@asf/api';
import { type Diagnostic, parseYamlResource } from '@asf/ofs';
import { z } from 'zod';
import { diag, type FactoryDiagnostic } from './diagnostics.js';
import type { VendoredLock, VendoredLockPack } from './pack-from-vendored.js';

/** The lock's path, relative to the OFS root (`.factory/`). */
export const LOCK_FILE = 'factory.lock';
export const LOCK_VERSION = 2;

/** Lock v2: `packFromVendored`'s `VendoredLock` plus its version. */
export interface FactoryLockV2 extends VendoredLock {
  readonly lockVersion: 2;
}

/** The order packs are written in: core, then the add-ons in `ADD_ON_PACKS` order. */
export const LOCK_PACK_ORDER: readonly string[] = ['core', ...ADD_ON_PACKS];

const PACK_TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const FULL_SHA = /^[0-9a-f]{40}$/;
/** A pinned ref: a release tag `vX.Y.Z` or a full commit SHA. Never a branch (§8.4 step 2). */
export const PINNED_REF = /^(v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)|[0-9a-f]{40})$/;
export const isTagRef = (ref: string): boolean => PACK_TAG.test(ref);
export const isShaRef = (ref: string): boolean => FULL_SHA.test(ref);
const GIT_URL = /^https:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A safe relative path: `/`-separated, no empty, `.` or `..` segment, no backslash or control character. */
export function isSafeRelPath(p: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (p === '' || p.length > 1024 || p.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(p)) return false;
  return p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/**
 * Whether `pack` may vendor `path` at all: the shapes §8.3's mapping produces (`workers/`, `stages/`,
 * its own `skills/<pack>-*`, core's `x-asf/kit/`, and its own `x-asf/packs/<pack>/`). Everything
 * else is refused in a lock.
 */
export function isVendoredShape(pack: string, path: string): boolean {
  if (!isSafeRelPath(path)) return false;
  return (
    /^workers\/[^/]+\/(worker\.md|skills\/[^/]+\/.+)$/.test(path) ||
    /^stages\/[^/]+\.md$/.test(path) ||
    // A pack skill is named for its pack (§5.4): a local skill is never lock-listed, so never deleted.
    (path.startsWith(`skills/${pack}-`) && /^skills\/[^/]+\/.+$/.test(path)) ||
    (pack === 'core' && /^x-asf\/kit\/[^/]+$/.test(path)) ||
    path.startsWith(`x-asf/packs/${pack}/`)
  );
}

const PackSchema = z.strictObject({
  git: z.string().regex(GIT_URL),
  ref: z.string().regex(PINNED_REF),
  path: z
    .string()
    .refine((p) => isPackPath(p))
    .optional(),
  commit: z.string().regex(COMMIT),
  contentHash: z.string().regex(HASH),
  files: z.record(z.string(), z.string().regex(HASH)),
});

const LockSchema = z.strictObject({
  lockVersion: z.literal(LOCK_VERSION),
  packs: z.record(z.string(), PackSchema),
});

const FIX = 'restore factory.lock from git (never edit it by hand), or delete it and run `factory install --update`';

export type ReadLockResult = { ok: true; lock: FactoryLockV2 } | { ok: false; diagnostics: FactoryDiagnostic[] };

function bad(message: string, path?: string): ReadLockResult {
  return { ok: false, diagnostics: [diag('lock-invalid', LOCK_FILE, message, FIX, path ? { path } : {})] };
}

/** Reads lock v2 from its text. Any problem refuses the whole lock (`lock-invalid`). */
export function readLock(text: string): ReadLockResult {
  const ds: Diagnostic[] = [];
  const doc = parseYamlResource(LOCK_FILE, text, 'asf', ds);
  if (!doc) return bad(`factory.lock is not one YAML mapping: ${ds[0]?.message ?? 'unreadable'}`);
  if (doc.value.lockVersion !== LOCK_VERSION) {
    return bad(
      doc.value.lockVersion === 1
        ? 'factory.lock is lock v1 (the legacy format); an OFS tree needs lock v2'
        : 'factory.lock has no lockVersion: 2',
      'lockVersion',
    );
  }
  const parsed = LockSchema.safeParse(doc.value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const at = issue?.path.join('.') ?? '';
    return bad(`factory.lock: ${at ? `${at}: ` : ''}${issue?.message ?? 'invalid'}`, at || undefined);
  }
  const packs = parsed.data.packs;
  if (!packs.core) return bad('factory.lock pins no core pack', 'packs');
  const owner = new Map<string, string>();
  for (const [alias, entry] of Object.entries(packs)) {
    if (alias !== 'core' && !isAddOnPack(alias)) {
      return bad(`factory.lock pins ${alias}, which is not a pack the service loads`, `packs.${alias}`);
    }
    for (const path of Object.keys(entry.files)) {
      if (!isVendoredShape(alias, path)) {
        return bad(
          `factory.lock lists ${JSON.stringify(path)} for ${alias}: not a path a pack vendors`,
          `packs.${alias}.files`,
        );
      }
      const other = owner.get(path);
      if (other !== undefined) return bad(`factory.lock lists ${path} for both ${other} and ${alias}`);
      owner.set(path, alias);
    }
  }
  const ordered: Record<string, VendoredLockPack> = {};
  for (const alias of LOCK_PACK_ORDER) {
    const e = packs[alias];
    if (e) ordered[alias] = { ...e, ...(e.path === undefined ? {} : { path: e.path }) } as VendoredLockPack;
  }
  return { ok: true, lock: { lockVersion: 2, packs: ordered } as unknown as FactoryLockV2 };
}

const q = (s: string): string => JSON.stringify(s);
const byBytes = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The lock's text: deterministic, every string quoted (a commit of digits never reads back as a
 * number), packs in `LOCK_PACK_ORDER`, files sorted by path.
 */
export function formatLock(lock: FactoryLockV2): string {
  const lines = [
    '# Written by `factory install` (plan-ofs §8.3). Do not edit: run `factory install --update`.',
    `lockVersion: ${LOCK_VERSION}`,
    'packs:',
  ];
  const packs = lock.packs as Readonly<Record<string, VendoredLockPack | undefined>>;
  for (const alias of LOCK_PACK_ORDER) {
    const e = packs[alias];
    if (!e) continue;
    lines.push(
      `  ${alias}:`,
      `    git: ${q(e.git)}`,
      `    ref: ${q(e.ref)}`,
      ...(e.path === undefined ? [] : [`    path: ${q(e.path)}`]),
      `    commit: ${q(e.commit)}`,
      `    contentHash: ${q(e.contentHash)}`,
    );
    const files = Object.keys(e.files).sort(byBytes);
    if (files.length === 0) lines.push('    files: {}');
    else {
      lines.push('    files:');
      for (const f of files) lines.push(`      ${q(f)}: ${q(e.files[f] as string)}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

/** Every lock-listed path, with the pack that vendored it. */
export function lockListed(lock: VendoredLock | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!lock) return out;
  for (const [alias, e] of Object.entries(lock.packs as Readonly<Record<string, VendoredLockPack | undefined>>)) {
    for (const f of Object.keys(e?.files ?? {})) out.set(f, alias);
  }
  return out;
}
